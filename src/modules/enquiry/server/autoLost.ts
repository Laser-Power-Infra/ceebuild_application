import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { AUTO_LOST_CODE, autoLostDays, autoLostNote, autoLostPicks, type AutoLostPick } from '@/lib/enquiry/autoLost';

// Enquiry auto-close as lost (Puja 06-12-2026). Daily scheduler job `enquiry-auto-lost`: open enquiries more than
// plan_settings.enquiry_auto_lost_days (default 30) past their due date (else their received date) are closed as
// "Lost – no response (auto)" (outcome LOST, reason code NO_RESPONSE), logged in edit_logs. Reopen = the enquiry
// list's Reopen button (setEnquiryOutcome null). Closed enquiries drop out of the approvals and the cockpit actions
// (DOCKET_NOT_CLOSED below).

const sql = Prisma.sql;
const BY = 'Scheduler (automatic)';
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/** SQL: the docket `col` has no enquiry closed as Lost / Regret (held offers, BOM checks, manual prices of it). */
export const DOCKET_NOT_CLOSED = (col: Prisma.Sql) =>
  sql`NOT EXISTS (SELECT 1 FROM enquiry_intakes ce WHERE ce.docket_id = ${col} AND ce.outcome IN ('LOST', 'REGRET'))`;

/** plan_settings.enquiry_auto_lost_days (migration 20261210150000); the default before the migration. */
export async function getAutoLostDays(): Promise<{ days: number; stored: boolean }> {
  const r = await prisma.$queryRaw<{ d: number | null }[]>(sql`SELECT enquiry_auto_lost_days AS d FROM plan_settings WHERE id = 1`).catch(() => null);
  return { days: autoLostDays(r?.[0]?.d), stored: !!r?.length && r[0].d != null };
}

/** Admin changes the days; logged in edit_logs. */
export async function saveAutoLostDays(raw: unknown, user: AuthUser): Promise<{ days: number }> {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change the enquiry auto-close days.');
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 365) throw new UserError('Auto-close after: a whole number of days from 1 to 365.');
  const before = await getAutoLostDays();
  if (before.days === n && before.stored) return { days: n };
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(sql`UPDATE plan_settings SET enquiry_auto_lost_days = ${n} WHERE id = 1`);
      await tx.editLog.create({ data: { tableName: 'plan_settings', recordId: 1, fieldName: 'enquiry_auto_lost_days', oldValue: String(before.days), newValue: String(n), ...auditUser(user) } });
    });
  } catch (e) {
    console.error('[enquiry auto-lost] save', e);
    throw new UserError('The setting is not in the database yet (migration 20261210150000_enquiry_auto_lost not applied – set up by the app on its next start).');
  }
  return { days: n };
}

export interface AutoLostResult {
  date: string;
  days: number;
  dryRun: boolean;
  closed: number;
  picks: (AutoLostPick & { party: string | null; subject: string | null; docketNo: string | null })[];
}

/** Open enquiries as auto-close inputs (shared with the Regret? batch list, fix 31). */
export async function autoLostInputs() {
  const rows = await prisma.enquiryIntake.findMany({
    where: { outcome: null, status: { in: ['CREATED', 'LINKED', 'BACKLOG'] } },
    select: { id: true, status: true, outcome: true, dueDate: true, mailDate: true, createdAt: true, docketId: true, docketNo: true, partyName: true, subject: true },
  });
  const dIds = [...new Set(rows.map((r) => r.docketId).filter((x): x is number => !!x))];
  const [orders, sends, snaps] = dIds.length
    ? await Promise.all([
        prisma.order.findMany({ where: { docketId: { in: dIds } }, select: { docketId: true } }),
        prisma.offerSend.findMany({ where: { docketId: { in: dIds }, status: { in: ['SENT', 'WOULD_SEND'] } }, select: { docketId: true, sentAt: true, createdAt: true } }),
        prisma.quotationSnapshot.findMany({ where: { docketId: { in: dIds }, status: 'SENT' }, select: { docketId: true, quotedOn: true } }),
      ])
    : [[], [], []];
  const ordered = new Set(orders.map((o) => o.docketId));
  // Last offer sent per docket: a late offer waits its own full period for the party's reply.
  const sentOn = new Map<number, string>();
  const seen = (id: number | null, d: Date | null) => {
    const x = ymd(d);
    if (id && x && x > (sentOn.get(id) ?? '')) sentOn.set(id, x);
  };
  for (const s of sends) seen(s.docketId, s.sentAt ?? s.createdAt);
  for (const s of snaps) seen(s.docketId, s.quotedOn);
  // "Keep open" chosen in the Regret? list (fix 31, table enquiry_keep_open; none before the migration).
  const keep = await prisma
    .$queryRaw<{ intake_id: number; keep_until: Date }[]>(sql`SELECT intake_id, keep_until FROM enquiry_keep_open`)
    .catch(() => [] as { intake_id: number; keep_until: Date }[]);
  const keepBy = new Map(keep.map((k) => [Number(k.intake_id), ymd(k.keep_until)]));
  const inputs = rows.map((r) => ({ id: r.id, status: r.status, outcome: r.outcome, ordered: !!r.docketId && ordered.has(r.docketId), dueDate: ymd(r.dueDate), receivedOn: ymd(r.mailDate ?? r.createdAt), offerSentOn: r.docketId ? (sentOn.get(r.docketId) ?? null) : null, keepOpenUntil: keepBy.get(r.id) ?? null }));
  return { rows, inputs };
}

/** Daily job (and the Admin "run now"): closes every pick; dryRun lists them only. */
export async function runEnquiryAutoLost(opts: { dryRun?: boolean; by?: string } = {}): Promise<AutoLostResult> {
  const today = istToday();
  const { days } = await getAutoLostDays();
  const { rows, inputs } = await autoLostInputs();
  // Puja 25-12-2026: an enquiry whose offer was SENT is never auto-lost – the offer follow-up decides (keep open /
  // close via Arpan on the validity end day); auto-lost stays only for enquiries never offered.
  const sentDockets = new Set((await prisma.offerSend.findMany({ where: { status: 'SENT' }, select: { docketId: true }, distinct: ['docketId'] })).map((x) => x.docketId));
  const picks = autoLostPicks(inputs, today, days).filter((p) => { const r = rows.find((x) => x.id === p.id); return !(r?.docketId && sentDockets.has(r.docketId)); });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = picks.map((p) => ({ ...p, party: byId.get(p.id)?.partyName ?? null, subject: byId.get(p.id)?.subject ?? null, docketNo: byId.get(p.id)?.docketNo ?? null }));
  if (opts.dryRun) return { date: today, days, dryRun: true, closed: 0, picks: out };
  const by = opts.by ?? BY;
  const codeOk = await prisma.lostReasonCode.findFirst({ where: { code: AUTO_LOST_CODE } }).then(Boolean).catch(() => false);
  let closed = 0;
  for (const p of picks) {
    const note = autoLostNote(p, days, today);
    // Only when still open (a person may have closed it since the read).
    const n = await prisma.enquiryIntake.updateMany({ where: { id: p.id, outcome: null }, data: { outcome: 'LOST', outcomeNote: note } });
    if (!n.count) continue;
    closed++;
    await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: p.id, fieldName: 'outcome', oldValue: '', newValue: `LOST [${AUTO_LOST_CODE}]: ${note}`.slice(0, 4000), userId: null, userName: by } });
    if (codeOk) {
      const d = { reasonCode: AUTO_LOST_CODE, competitor: null, l1RatePerKg: null, l1ValueRs: null, ourRatePerKg: null, itemHint: null, note, byName: by, updatedAt: new Date() };
      await prisma.enquiryOutcomeDetail.upsert({ where: { intakeId: p.id }, create: { intakeId: p.id, ...d }, update: d }).catch((e) => console.error('[enquiry auto-lost] detail', e));
    }
  }
  return { date: today, days, dryRun: false, closed, picks: out };
}
