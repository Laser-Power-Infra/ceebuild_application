import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { addDays, followUpOverdue, ymd } from '@/lib/cockpit/forecast';
import { firstEmail, latestComplianceAlerts, overdueReceivableGroups, qaOfferBlockers, registerFollowUpFlag, registerToAnswer } from '@/lib/cockpit/integrations';
import { compareRev } from '@/lib/approvals/register';
import { complianceStatus, COMPLIANCE_DOC_LABEL, type ComplianceDocType } from '@/lib/vendor/contractor';
import { CLIENT_LABEL_SQL, ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { getFinanceOverview, getPayablesSummary, getReceivablesSummary } from '@/modules/finance/server';
import { tallyLoaded } from '@/modules/finance/server/tally';
import type { FinanceOverview, PayablesSummary, ReceivablesSummary } from '@/modules/finance/types';
import { awaitingReplyThreads, type AwaitingReplyThread } from '@/modules/orderMails/server';
import { pendingRegister, type RegisterRow } from '@/modules/approvals/server/register';
import { listInstruments, orderQaFlags, type InstrumentView } from '@/modules/qa/server/service';
import { listCards } from '@/modules/outsideJob/server/service';
import type { OutsideCardView } from '@/modules/outsideJob/types';
import { openDataRequests } from '@/modules/setupItems/server';
import type { ActionItem, FollowUpItem } from '../types';
import { safe } from './panels';

// Sources added to the home cockpit after the finance, mail-thread, QA, approval-register, outside
// job-work and contractor-compliance modules landed (02-12-2026). Everything is loaded once, in
// parallel, and started before the slower delivery forecast so it does not add to the page time.

const sql = Prisma.sql;
const orderHref = (id: number, tab: string) => `/orders/${id}?tab=${tab}`;
const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;

export type ActionBase = Omit<ActionItem, 'daysOverdue' | 'tone'>;
/** Follow-up before the log is applied; `flagOverride` replaces the default 2-working-day rule. */
export type FollowBase = Omit<FollowUpItem, 'daysPending' | 'lastFollowUp' | 'followUps' | 'flagged' | 'subject' | 'message' | 'category'> & {
  lastReminder?: string | null;
  flagOverride?: (lastFollowUp: string | null) => boolean;
};

// ------------------------------------------------------------------ finance

export interface FinanceData {
  loaded: Record<string, boolean>;
  receivables: ReceivablesSummary | null;
  payables: PayablesSummary | null;
  /** Per-order earned / projected profit (Admin, only when Tally T01 is loaded). */
  overview: FinanceOverview | null;
}

/** Tally-based figures; each summary is read only when its report is loaded (cheap EXISTS check first). */
export async function loadFinance(opts: { money: boolean; admin: boolean }, warnings: string[]): Promise<FinanceData> {
  if (!opts.money) return { loaded: {}, receivables: null, payables: null, overview: null };
  const loaded = await tallyLoaded().catch((e) => {
    console.error('[cockpit] tally status', e);
    warnings.push('Finance (Tally): not loaded');
    return {} as Record<string, boolean>;
  });
  const fail = (label: string) => (e: unknown) => {
    console.error('[cockpit]', label, e);
    warnings.push(`${label}: not loaded`);
    return null;
  };
  const [receivables, payables, overview] = await Promise.all([
    loaded.T10 ? getReceivablesSummary().catch(fail('Receivables (T10)')) : Promise.resolve(null),
    loaded.T11 ? getPayablesSummary().catch(fail('Payables (T11)')) : Promise.resolve(null),
    opts.admin && loaded.T01 ? getFinanceOverview().catch(fail('Order profit (Tally)')) : Promise.resolve(null),
  ]);
  return { loaded, receivables, payables, overview };
}

// ------------------------------------------------------------------ other modules (raw)

export interface ExtrasData {
  mails: AwaitingReplyThread[];
  register: RegisterRow[];
  toAnswer: { id: number; orderId: number; docType: string; docNo: string; rev: string; status: string; clientComments: string | null; approvalDate: Date | null; updatedAt: Date; mailThreadLink: string | null; po: string; client: string | null }[];
  qa: { orderId: number; po: string; client: string | null; count: number; lots: { lot: string; items: string[] }[] }[];
  instruments: InstrumentView[];
  outside: OutsideCardView[];
  compliance: { partyId: number; vendor: string; email: string | null; phone: string | null; docType: string; docNo: string | null; validTo: string | null; status: string }[];
  contacts: Map<number, { email: string | null; phone: string | null }>;
  /** M21 / M22 data still owed by the handover owner / Souvik (Pending setup M-list). */
  setup: { id: number; code: string; title: string; owner: string | null; requestedOn: Date | null; targetDate: Date | null }[];
  /** Live orders planned (cards / cutting jobs / entries) without a recorded manufacturing clearance (Puja 10-12-2026). */
  noMc: { orderId: number; po: string; client: string | null; planned: string; shows: string }[];
}

async function plannedNoMc(): Promise<ExtrasData['noMc']> {
  const { plannedWithoutMc } = await import('@/modules/orders/server/mfgClearance');
  return (await plannedWithoutMc()).map((r) => ({ orderId: r.orderId, po: r.poNumber, client: r.client, planned: r.planned, shows: r.view.text }));
}

async function qaBlocking(): Promise<ExtrasData['qa']> {
  // Open orders with galvanised lots (marks ready for the next inspection offer).
  const orders = await prisma.$queryRaw<{ id: number; po: string; client: string | null }[]>(sql`
    SELECT x.id, x.po, x.client FROM (
      SELECT o.id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, ${STATUS_SQL} AS stage
      FROM orders o ${ORDER_STATS}
      WHERE o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM galv_challans g WHERE g.order_id = o.id AND g.direction = 'IN')
    ) x WHERE x.stage NOT IN (${Prisma.join([...CLOSED_STATUSES])})`);
  const out = await Promise.all(
    orders.map(async (o) => {
      const { flags, lots } = await orderQaFlags(prisma, o.id);
      const b = qaOfferBlockers(flags, lots.galvLots.flatMap((l) => l.marks));
      return { orderId: o.id, po: o.po, client: o.client, ...b };
    }),
  );
  return out.filter((x) => x.count > 0);
}

async function compliance(today: string): Promise<ExtrasData['compliance']> {
  const docs = await prisma.vendorComplianceDoc.findMany({
    where: { party: { vendorStatus: 'ACTIVE' } },
    select: { partyId: true, docType: true, docNo: true, validTo: true, party: { select: { name: true, emailPo: true, emailQuality: true, whatsapp: true, mobile: true } } },
  });
  const rows = docs.map((d) => {
    const validTo = d.validTo ? ymd(d.validTo) : null;
    return { partyId: d.partyId, vendor: d.party.name, email: d.party.emailPo ?? d.party.emailQuality, phone: d.party.whatsapp ?? d.party.mobile, docType: d.docType, docNo: d.docNo, validTo, status: complianceStatus(validTo, today) };
  });
  return latestComplianceAlerts(rows);
}

/** All non-finance sources of the new items, in parallel; a failing source only adds a warning. */
export async function loadExtras(today: string, warnings: string[]): Promise<ExtrasData> {
  const one = <T>(label: string, fn: () => Promise<T[]>) => safe<T>(label, warnings, fn);
  const [mails, register, answerRows, qa, instruments, outside, comp, setup, noMc] = await Promise.all([
    one('Mails awaiting reply', () => awaitingReplyThreads({ limit: 300 })),
    one('Approval register', () => pendingRegister()),
    one('Approval comments', () =>
      prisma.approvalRegister.findMany({
        where: { status: { in: ['Rejected', 'Approved with comments', 'Sent', 'Approved'] } },
        select: { id: true, orderId: true, docType: true, docNo: true, rev: true, status: true, clientComments: true, approvalDate: true, updatedAt: true, mailThreadLink: true },
      }),
    ),
    one('QA to be arranged', qaBlocking),
    one('Calibration register', () => listInstruments()),
    one('Outside job work', () => listCards({ status: 'OPEN' })),
    one('Contractor compliance', () => compliance(today)),
    one('Pending setup data requests', () => openDataRequests()),
    one('Manufacturing clearance', plannedNoMc),
  ]);
  const answer = registerToAnswer(answerRows, compareRev);
  const ids = [...new Set([...register.map((r) => r.orderId), ...outside.map((c) => c.orderId), ...answer.map((r) => r.orderId)])];
  const cs = ids.length
    ? await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } }, cancelStatus: true, contactEmail: true, contactPhone: true } }).catch(() => [])
    : [];
  const contacts = new Map(cs.map((c) => [c.id, { email: c.contactEmail, phone: c.contactPhone }]));
  const orderOf = new Map(cs.map((c) => [c.id, c]));
  const toAnswer = answer.flatMap((r) => {
    const o = orderOf.get(r.orderId);
    return o && !o.cancelStatus ? [{ ...r, po: o.poNumber, client: orderClientLabel(o) }] : [];
  });
  // Party contacts for the outside job-work cards.
  const partyIds = [...new Set(outside.map((c) => c.partyId).filter((x): x is number => !!x))];
  if (partyIds.length) {
    const ps = await prisma.partyMaster.findMany({ where: { id: { in: partyIds } }, select: { id: true, emailPo: true, whatsapp: true, mobile: true } }).catch(() => []);
    for (const p of ps) contacts.set(-p.id, { email: p.emailPo, phone: p.whatsapp ?? p.mobile });
  }
  return { mails, register, toAnswer, qa, instruments, outside, compliance: comp, contacts, setup, noMc };
}

// ------------------------------------------------------------------ panel items

/** Actions: mails awaiting our reply, register comments to answer, QA blockers, overdue receivables (T10), calibration overdue. */
export function extraActions(x: ExtrasData, fin: FinanceData, today: string): ActionBase[] {
  const out: ActionBase[] = [];
  for (const m of x.mails) {
    const last = m.lastDate ? m.lastDate.slice(0, 10) : null;
    out.push({
      key: `mail:${m.id}`,
      orderId: m.orderId,
      order: m.poNumber,
      client: m.client,
      action: 'Reply to mail',
      detail: `${m.subject ?? '(no subject)'} – from ${m.lastSender ?? '?'}${m.daysWaiting !== null ? `, waiting ${m.daysWaiting} d` : ''}`,
      due: last ? addDays(last, 1) : null,
      href: m.link,
      button: 'Reply',
      source: `Mail (${m.category})`,
    });
  }
  for (const r of x.toAnswer) {
    const base = r.approvalDate ? ymd(r.approvalDate) : ymd(new Date(r.updatedAt.getTime() + 5.5 * 3600000));
    out.push({
      key: `regans:${r.id}`,
      orderId: r.orderId,
      order: r.po,
      client: r.client,
      action: r.status === 'Rejected' ? `Revise and resubmit ${r.docType} ${r.docNo}` : `Answer client comments on ${r.docType} ${r.docNo} Rev ${r.rev}`,
      detail: `${r.status}${r.clientComments ? `: ${r.clientComments.slice(0, 160)}` : ''}`,
      due: addDays(base, 2),
      href: r.mailThreadLink ?? orderHref(r.orderId, 'approvals'),
      button: r.mailThreadLink ? 'Reply' : 'Open',
      source: 'Approval register',
    });
  }
  for (const q of x.qa) {
    out.push({
      key: `qa:${q.orderId}`,
      orderId: q.orderId,
      order: q.po,
      client: q.client,
      action: `Arrange ${q.count} QA item(s) before the inspection offer`,
      detail: q.lots.slice(0, 4).map((l) => `${l.lot}: ${l.items.join(', ')}`).join('; ') + (q.lots.length > 4 ? ` (+${q.lots.length - 4} lots)` : ''),
      due: today,
      href: orderHref(q.orderId, 'qa'),
      button: 'Arrange',
      source: 'QA – TO BE ARRANGED',
    });
  }
  // Production planned without a manufacturing clearance (Puja 10-12-2026): shown, never a block – get / record the MC.
  for (const m of x.noMc) {
    out.push({
      key: `mc:${m.orderId}`,
      orderId: m.orderId,
      order: m.po,
      client: m.client,
      action: 'Get / record the manufacturing clearance (MC) – production planned without it',
      detail: `${m.shows} · planned: ${m.planned}`,
      due: today,
      href: `/orders/${m.orderId}#mfg-clearance`,
      button: 'Open',
      source: 'Manufacturing clearance',
    });
  }
  for (const i of x.instruments.filter((v) => v.status === 'OVERDUE')) {
    out.push({
      key: `calib:${i.id}`,
      orderId: null,
      order: i.instrumentNo,
      client: null,
      action: `Calibrate instrument ${i.instrumentNo}`,
      detail: `${i.name ?? 'Instrument'} – calibration due ${i.dueDate ?? '–'}`,
      due: i.dueDate,
      href: '/quality/lab',
      button: 'Open',
      source: 'Calibration (F-09)',
    });
  }
  if (fin.receivables?.loaded) {
    for (const g of overdueReceivableGroups(fin.receivables.rows)) {
      out.push({
        key: `recv:${g.key}`,
        orderId: g.orderId,
        order: g.poNumber ?? g.party,
        client: g.party,
        action: 'Collect overdue receivable',
        detail: `${g.bills} bill(s), ${rs(g.amount)}, up to ${g.maxOverdueDays} d overdue (Tally T10 as on ${fin.receivables.asOnDate})`,
        due: g.oldestDue,
        href: g.orderId ? `/finance/orders/${g.orderId}` : '/finance/receivables',
        button: 'Collect',
        source: 'Receivables',
        money: true,
      });
    }
  }
  return out;
}

/** Follow-ups: register documents Sent, outside job-work past required-by, contractor documents expiring. */
export function extraFollowUps(x: ExtrasData, today: string, followupWd: number): FollowBase[] {
  const out: FollowBase[] = [];
  for (const r of x.register) {
    const c = x.contacts.get(r.orderId);
    out.push({
      key: `reg:${r.id}`,
      orderId: r.orderId,
      order: r.poNumber ?? '–',
      who: r.client ?? 'Client',
      whoType: 'Client',
      what: `Approval of ${r.docType} ${r.docNo} Rev ${r.rev}${r.title ? ` (${r.title})` : ''}`,
      sentOn: r.dateSent,
      email: firstEmail(r.sentTo) ?? c?.email ?? null,
      phone: c?.phone ?? null,
      threadUrl: r.mailThreadLink,
      href: orderHref(r.orderId, 'approvals'),
      flagOverride: (last) => registerFollowUpFlag(r.dateSent, last, today, followupWd),
    });
  }
  for (const c of x.outside.filter((v) => v.overdue)) {
    const p = c.partyId ? x.contacts.get(-c.partyId) : undefined;
    const firstOut = c.moves.filter((m) => m.direction === 'OUT').map((m) => m.date).sort()[0] ?? null;
    out.push({
      key: `ojc:${c.id}`,
      orderId: c.orderId,
      order: c.poNumber,
      who: c.partyName,
      whoType: 'Job worker',
      what: `Return of ${c.processLabel.toLowerCase()} card ${c.cardNo} – ${c.markNo}, ${c.withParty || c.qty - c.cleared} pcs (required by ${c.requiredBy})`,
      sentOn: firstOut ?? c.createdAt.slice(0, 10),
      email: p?.email ?? null,
      phone: p?.phone ?? null,
      threadUrl: null,
      href: '/production/outside',
      flagOverride: (last) => !last || last < (c.requiredBy ?? '') || followUpOverdue(null, last, today, followupWd),
    });
  }
  for (const d of x.compliance) {
    const label = COMPLIANCE_DOC_LABEL[d.docType as ComplianceDocType] ?? d.docType;
    out.push({
      key: `comp:${d.partyId}:${d.docType}`,
      orderId: null,
      order: '–',
      who: d.vendor,
      whoType: 'Contractor',
      what: `Renewed ${label}${d.docNo ? ` (${d.docNo})` : ''} – ${d.status === 'EXPIRED' ? 'expired' : 'expires'} ${d.validTo ?? ''}`,
      sentOn: null,
      email: d.email,
      phone: d.phone,
      threadUrl: null,
      href: `/admin/vendors/${d.partyId}`,
      flagOverride: (last) => d.status === 'EXPIRED' && (!last || followUpOverdue(null, last, today, followupWd)),
    });
  }
  // M21 / M22 (Puja 01-12-2026): data not yet received from the handover owner / Souvik.
  for (const q of x.setup) {
    const sent = q.requestedOn ? ymd(q.requestedOn) : null;
    out.push({
      key: `setup:${q.code}`,
      orderId: null,
      order: '–',
      who: q.owner ?? 'Handover owner',
      whoType: 'Internal',
      what: `${q.code} data: ${q.title}${q.targetDate ? ` (target ${ymd(q.targetDate).split('-').reverse().join('-')})` : ''}`,
      sentOn: sent,
      email: null,
      phone: null,
      threadUrl: null,
      href: '/admin/setup',
      flagOverride: (last) => followUpOverdue(sent, last, today, followupWd),
    });
  }
  return out;
}
