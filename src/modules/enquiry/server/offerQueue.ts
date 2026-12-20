import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { autoLostPicks } from '@/lib/enquiry/autoLost';
import {
  BATCH_DECISIONS,
  approvedNotSent,
  daysToAutoClose,
  docketDuplicates,
  keepOpenUntil,
  toMarkWon,
  wonNote,
  type ApprovedNotSent,
  type BatchDecision,
  type DocketDuplicate,
} from '@/lib/enquiry/offerQueue';
import { autoLostInputs, getAutoLostDays, istToday } from './autoLost';

// Fix 31 (Puja 06-12-2026): enquiries / offers – approved offers not sent, one docket per enquiry, PO = Won, and the
// Regret? batch list. Every change is in edit_logs. The Send button goes through the offer auto-send path, so
// plan_settings.offer_auto_send OFF = logged "would send" (nothing is mailed to a party).

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const OPEN = ['CREATED', 'LINKED'];

// ------------------------------------------------------------------ (a) approved – not sent

export async function approvedNotSentList(): Promise<ApprovedNotSent[]> {
  const intakes = await prisma.enquiryIntake.findMany({
    where: { status: { in: OPEN }, outcome: null, docketId: { not: null } },
    select: { id: true, docketId: true, docketNo: true, partyName: true, subject: true, status: true, outcome: true },
  });
  const ids = [...new Set(intakes.map((r) => r.docketId!))];
  if (!ids.length) return [];
  const [orders, runs, snaps, sends, dockets] = await Promise.all([
    prisma.order.findMany({ where: { docketId: { in: ids } }, select: { docketId: true } }),
    prisma.bomCheckRun.findMany({ where: { docketId: { in: ids } }, orderBy: { id: 'desc' }, select: { docketId: true, status: true } }),
    prisma.quotationSnapshot.findMany({ where: { docketId: { in: ids } }, orderBy: { rev: 'desc' }, select: { docketId: true, status: true, quotedOn: true } }),
    prisma.offerSend.findMany({ where: { docketId: { in: ids } }, orderBy: { id: 'desc' }, select: { docketId: true, status: true, reason: true, createdAt: true } }),
    prisma.dockerPartyName.findMany({ where: { id: { in: ids } }, select: { id: true, docketNoQtnNo: true, partyName: true } }),
  ]);
  const ordered = new Set(orders.map((o) => o.docketId));
  const lastRun = new Map<number, string>();
  for (const r of runs) if (!lastRun.has(r.docketId)) lastRun.set(r.docketId, r.status);
  return approvedNotSent(
    intakes.map((r) => {
      const d = r.docketId!;
      const sn = snaps.filter((s) => s.docketId === d);
      const sd = sends.filter((s) => s.docketId === d);
      const last = sd[0];
      const dk = dockets.find((x) => x.id === d);
      return {
        intakeId: r.id,
        docketId: d,
        docketNo: dk?.docketNoQtnNo ?? r.docketNo,
        party: r.partyName ?? dk?.partyName ?? null,
        subject: r.subject,
        status: r.status,
        outcome: r.outcome,
        ordered: ordered.has(d),
        checkStatus: lastRun.get(d) ?? null,
        quotationApprovedOn: ymd(sn.find((s) => s.status === 'APPROVED')?.quotedOn ?? null),
        sent: sn.some((s) => s.status === 'SENT') || sd.some((s) => s.status === 'SENT'),
        lastSend: last ? { status: last.status, reason: last.reason, at: last.createdAt.toISOString() } : null,
      };
    }),
  );
}

/**
 * Send button (Admin): the offer is generated on the latest approved BOM check and goes through the offer auto-send
 * rules (releaseHeldOffer). With OFFER_AUTO_SEND off the result is a logged "would send" – nothing is mailed.
 */
export async function sendApprovedOffers(docketIds: number[], user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin (Puja) can send an offer.');
  const ids = [...new Set(docketIds)].slice(0, 50);
  if (!ids.length) throw new UserError('Tick at least one offer.');
  const { releaseHeldOffer } = await import('@/modules/offer/server/send');
  const out: { docketId: number; ok: boolean; result: string }[] = [];
  for (const id of ids) {
    try {
      const r = await releaseHeldOffer(id, user);
      const a = r.decision.action;
      out.push({ docketId: id, ok: a === 'SEND' || a === 'WOULD_SEND', result: `${a === 'SEND' ? 'Sent' : a === 'WOULD_SEND' ? 'Would send (auto-send off – not mailed)' : a === 'HELD' ? 'Held' : a}: ${r.skipped ?? r.decision.reason}` });
    } catch (e) {
      out.push({ docketId: id, ok: false, result: (e as Error).message.slice(0, 300) });
    }
  }
  return out;
}

// ------------------------------------------------------------------ (b) one docket = one enquiry

export async function docketDuplicateList(): Promise<DocketDuplicate[]> {
  const rows = await prisma.enquiryIntake.findMany({
    where: { docketId: { not: null }, classification: 'ENQUIRY', status: { in: OPEN } },
    select: { id: true, docketId: true, docketNo: true, status: true, classification: true, enquiryNo: true, subject: true, partyName: true, mailDate: true },
  });
  return docketDuplicates(rows.map((r) => ({ id: r.id, docketId: r.docketId, docketNo: r.docketNo, status: r.status, classification: r.classification, enquiryNo: r.enquiryNo, subject: r.subject, party: r.partyName, mailDate: ymd(r.mailDate) })));
}

export const DUP_ACTIONS = ['OWN_NUMBER', 'SAME_ENQUIRY'] as const;
export type DupAction = (typeof DUP_ACTIONS)[number];

/**
 * Admin settles an enquiry that shares its docket with another enquiry: OWN_NUMBER = it gets its own new docket number
 * (items from its mail), SAME_ENQUIRY = it is the same enquiry sent again (status DUPLICATE, linked to the first).
 */
export async function resolveDocketDuplicate(intakeId: number, action: string, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can renumber an enquiry.');
  if (!(DUP_ACTIONS as readonly string[]).includes(action)) throw new UserError('Choose "Own docket no." or "Same enquiry".');
  const group = (await docketDuplicateList()).find((g) => g.others.some((o) => o.id === intakeId));
  if (!group) throw new UserError('This enquiry no longer shares its docket with another enquiry.');
  const r = await prisma.enquiryIntake.findUnique({ where: { id: intakeId }, select: { id: true, status: true, docketId: true, docketNo: true } });
  if (!r) throw new UserError('Enquiry not found.');
  if (action === 'SAME_ENQUIRY') {
    await prisma.$transaction(async (tx) => {
      await tx.enquiryIntake.update({ where: { id: intakeId }, data: { status: 'DUPLICATE', error: `Same enquiry as #${group.keep.id} on ${group.docketNo ?? 'its docket'} (Admin ${user.name})` } });
      await tx.$executeRaw(sql`UPDATE enquiry_intakes SET dup_of_id = ${group.keep.id} WHERE id = ${intakeId}`).catch(() => 0);
      await tx.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'status', oldValue: `${r.status} on ${r.docketNo ?? ''}`, newValue: `DUPLICATE of enquiry #${group.keep.id} (${group.docketNo ?? ''}) – one docket = one enquiry`, ...auditUser(user) } });
    });
    return { intakeId, action, docketNo: r.docketNo };
  }
  // OWN_NUMBER: off the shared docket, then a new docket number (same allocation as a new enquiry, logged there too).
  await prisma.$transaction(async (tx) => {
    await tx.enquiryIntake.update({ where: { id: intakeId }, data: { status: 'BACKLOG', docketId: null, docketNo: null } });
    await tx.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'docket_no', oldValue: `${r.status} on ${r.docketNo ?? ''}`, newValue: `taken off ${r.docketNo ?? ''} (shared with enquiry #${group.keep.id}) – own docket number to follow`, ...auditUser(user) } });
  });
  try {
    const { createDocketForIntake } = await import('./intake');
    const made = await createDocketForIntake(intakeId, user.name);
    await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'docket_no', oldValue: r.docketNo ?? '', newValue: `${made.docketNo} (renumbered by Admin – ${r.docketNo ?? ''} stays with enquiry #${group.keep.id})`, ...auditUser(user) } });
    return { intakeId, action, docketNo: made.docketNo };
  } catch (e) {
    // Put it back on the shared docket: nothing half-done.
    await prisma.enquiryIntake.update({ where: { id: intakeId }, data: { status: r.status, docketId: r.docketId, docketNo: r.docketNo } });
    await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'docket_no', oldValue: '', newValue: `restored to ${r.docketNo ?? ''} – new number failed: ${(e as Error).message.slice(0, 200)}`, ...auditUser(user) } });
    throw e;
  }
}

// ------------------------------------------------------------------ (c) PO booked = enquiry Won

type Tx = Pick<Prisma.TransactionClient, 'enquiryIntake' | 'editLog'>;

/** An order booked against a docket: its enquiry mails are marked PO received (Won), logged. Never throws into the order. */
export async function markEnquiryWon(tx: Tx, docketId: number, poNumber: string, byName: string, userId: number | null = null): Promise<number> {
  const rows = await tx.enquiryIntake.findMany({ where: { docketId }, select: { id: true, classification: true, status: true, outcome: true } });
  const ids = toMarkWon(rows);
  const note = wonNote(poNumber, istToday());
  for (const id of ids) {
    const old = rows.find((r) => r.id === id)?.outcome ?? '';
    await tx.enquiryIntake.update({ where: { id }, data: { outcome: 'PO', outcomeNote: note } });
    await tx.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: id, fieldName: 'outcome', oldValue: old, newValue: `PO (Won – offered): ${note}`, userId, userName: byName } });
  }
  return ids.length;
}

/** Daily (with the auto-close job): enquiries whose docket already has an order but are not marked Won yet. */
export async function backfillEnquiryWon(byName: string): Promise<{ marked: number }> {
  const orders = await prisma.order.findMany({ orderBy: { id: 'asc' }, select: { docketId: true, poNumber: true } });
  const byDocket = new Map<number, string>();
  for (const o of orders) if (o.docketId && !byDocket.has(o.docketId)) byDocket.set(o.docketId, o.poNumber);
  if (!byDocket.size) return { marked: 0 };
  const open = await prisma.enquiryIntake.findMany({ where: { docketId: { in: [...byDocket.keys()] }, OR: [{ outcome: null }, { outcome: { not: 'PO' } }], classification: 'ENQUIRY' }, select: { docketId: true } });
  let marked = 0;
  for (const d of new Set(open.map((r) => r.docketId!))) marked += await markEnquiryWon(prisma, d, byDocket.get(d)!, byName);
  return { marked };
}

// ------------------------------------------------------------------ (d) Regret? batch list

export interface RegretRow {
  id: number;
  docketId: number | null;
  docketNo: string | null;
  party: string | null;
  subject: string | null;
  basis: 'DUE' | 'RECEIVED' | 'OFFER_SENT';
  basisDate: string;
  daysPast: number;
  autoCloseIn: number;
}

/** Open enquiries past their due date (else received / offer sent) without a PO – oldest first; Keep open hides them. */
export async function regretList(): Promise<{ days: number; rows: RegretRow[] }> {
  const { days } = await getAutoLostDays();
  const { rows, inputs } = await autoLostInputs();
  const picks = autoLostPicks(inputs, istToday(), 0);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    days,
    rows: picks.map((p) => {
      const r = byId.get(p.id);
      return { ...p, docketId: r?.docketId ?? null, docketNo: r?.docketNo ?? null, party: r?.partyName ?? null, subject: r?.subject ?? null, autoCloseIn: daysToAutoClose(p.daysPast, days) };
    }),
  };
}

/**
 * Puja's one action on the ticked enquiries: REGRET / LOST (reason; Lost also a reason code) through the normal close
 * (setEnquiryOutcome, logged), or KEEP_OPEN = no auto-close for another plan_settings.enquiry_auto_lost_days days.
 */
export async function batchEnquiryDecision(idsRaw: unknown[], decision: string, reason: string, code: string | null, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin (Puja) can decide these enquiries.');
  if (!(BATCH_DECISIONS as readonly string[]).includes(decision)) throw new UserError('Choose Regret, Lost or Keep open.');
  const ids = [...new Set(idsRaw.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
  if (!ids.length) throw new UserError('Tick at least one enquiry.');
  const why = reason.trim().slice(0, 500);
  const d = decision as BatchDecision;
  if (d !== 'KEEP_OPEN' && !why) throw new UserError(`Give the reason for ${d === 'REGRET' ? 'the regret' : 'losing them'}.`);
  const open = await prisma.enquiryIntake.findMany({ where: { id: { in: ids }, outcome: null }, select: { id: true } });
  const openIds = new Set(open.map((r) => r.id));
  let done = 0;
  const skipped: number[] = ids.filter((i) => !openIds.has(i));
  if (d === 'KEEP_OPEN') {
    const { days } = await getAutoLostDays();
    const until = keepOpenUntil(istToday(), days);
    for (const id of openIds) {
      try {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw(
            sql`INSERT INTO enquiry_keep_open (intake_id, keep_until, reason, by_name) VALUES (${id}, ${until}::date, ${why || null}, ${user.name})
                ON CONFLICT (intake_id) DO UPDATE SET keep_until = EXCLUDED.keep_until, reason = EXCLUDED.reason, by_name = EXCLUDED.by_name, created_at = now()`,
          );
          await tx.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: id, fieldName: 'keep_open', oldValue: '', newValue: `Keep open till ${until.split('-').reverse().join('-')} (Regret? list)${why ? `: ${why}` : ''}`, ...auditUser(user) } });
        });
        done++;
      } catch (e) {
        console.error('[regret list] keep open', id, e);
        throw new UserError('Keep open is not in the database yet (migration 20261211160000_enquiry_offer_fix31 not applied – set up by the app on its next start).');
      }
    }
    return { decision: d, done, skipped };
  }
  const { setEnquiryOutcome } = await import('./intake');
  for (const id of openIds) {
    await setEnquiryOutcome(id, d, `${why} (Regret? list)`, user, d === 'LOST' ? { reasonCode: code } : {});
    done++;
  }
  return { decision: d, done, skipped };
}

/**
 * Offers mailed from the Ceebuild mailbox by hand (Puja 20-12-2026): for every "Approved – not sent" docket the mail
 * archive is searched by docket no.; a thread carrying the app's offer PDF of the docket records the offer as SENT
 * (offer_sends mode MAIL, the thread and file named, edit_logs). Daily with `enquiry-auto-lost` and on the button.
 */
export async function syncOffersSentByMail(byName: string): Promise<{ checked: number; marked: { docketNo: string; fileName: string; date: string | null }[]; errors: string[] }> {
  const { mailDbConfigured, searchMailThreads } = await import('@/lib/mailDb');
  const { offerFileInThreads } = await import('@/lib/enquiry/offerQueue');
  if (!mailDbConfigured()) return { checked: 0, marked: [], errors: ['Mail archive not configured (MAIL_API_URL).'] };
  const list = await approvedNotSentList();
  const marked: { docketNo: string; fileName: string; date: string | null }[] = [];
  const errors: string[] = [];
  for (const r of list) {
    if (!r.docketNo) continue;
    try {
      const hit = offerFileInThreads(r.docketNo, await searchMailThreads(r.docketNo, 30));
      if (!hit) continue;
      const at = hit.date ? new Date(hit.date) : new Date();
      const row = await prisma.offerSend.create({
        data: {
          docketId: r.docketId,
          docketNo: r.docketNo,
          partyName: r.party,
          mode: 'MAIL',
          status: 'SENT',
          reason: `Sent from the mailbox – found in mail "${(hit.subject ?? '').slice(0, 150)}" with ${hit.fileName}`.slice(0, 500),
          fileName: hit.fileName.slice(0, 300),
          messageId: hit.threadId,
          decidedByName: byName,
          sentAt: Number.isNaN(at.getTime()) ? new Date() : at,
        },
      });
      await prisma.editLog
        .create({ data: { tableName: 'offer_sends', recordId: row.id, fieldName: 'status', oldValue: 'Approved – not sent', newValue: `SENT (mail ${hit.threadId})`, userName: byName } })
        .catch(() => null);
      marked.push({ docketNo: r.docketNo, fileName: hit.fileName, date: hit.date });
    } catch (e) {
      errors.push(`${r.docketNo}: ${(e as Error).message.slice(0, 150)}`);
    }
  }
  return { checked: list.length, marked, errors };
}

/** Admin: the offer went out by mail but the archive has no offer PDF of the docket – record it as sent with a remark. */
export async function markOfferSentByHand(docketId: number, remark: string, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can mark an offer as sent.');
  const note = remark.trim();
  if (note.length < 3) throw new UserError('Write where / when it was sent (mail subject or date).');
  const r = (await approvedNotSentList()).find((x) => x.docketId === docketId);
  if (!r) throw new UserError('This docket is not in "Approved – not sent".');
  const row = await prisma.offerSend.create({ data: { docketId, docketNo: r.docketNo, partyName: r.party, mode: 'MAIL', status: 'SENT', reason: `Sent by mail (marked by ${user.name}): ${note}`.slice(0, 500), decidedByName: user.name, sentAt: new Date() } });
  await prisma.editLog.create({ data: { tableName: 'offer_sends', recordId: row.id, fieldName: 'status', oldValue: 'Approved – not sent', newValue: `SENT by mail: ${note}`.slice(0, 500), userId: user.id, userName: user.name } });
  return { id: row.id };
}
