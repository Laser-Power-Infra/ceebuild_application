import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { registerQueueApplier, submitForApproval } from '@/modules/controls/server/approvalQueue';
import type { AuthUser } from '@/lib/auth/server';
import { compareTcInternal, internalFromReportRows, tcInternalStatus, type TcInternalRow } from '@/lib/stores/tcInternal';
import { daysSince } from '@/lib/accounts/dailyMail';

// Material receipt rule (Puja 25-12-2026, voice; rule book "Material receipt"): the daily job `receipt-checks` runs the
// follow-ups the receipt checks need, never blocking production:
//  1. Bill not booked in Tally within RECEIPT_TALLY_NOTICE_DAYS (2) of the receipt -> ONE WhatsApp notice a day to the
//     Accounts group (WA_GROUP_ACCOUNTS, "CEEBUILD Accounts") listing every such receipt (date, supplier, doc, kg, days
//     pending) until booked – the same list the accounts daily mail carries (steel recon PURCHASE_NOT_IN_TALLY).
//  2. Receipt with no kanta (weighbridge) slip -> "Upload kanta slip" in one daily message to the factory group.
//  3. TC values vs OUR internal check (NABL / lab report on the lot) and the IS limit, per heat: differences are logged
//     once per lot + status (edit_logs) and listed in the factory message for QC; no internal check = "Internal check pending".
//  4. Vendor notices with a debit value: after the supplier notice and VENDOR_DEBIT_WAIT_DAYS (or the supplier's reply),
//     the debit note case goes to Puja through the approval queue (Arpan relay, rule 369). Approve = debit note raised
//     (setNoticeOutcome), Reject = no debit note, notice stays open.

const BY = 'Material receipt checks (auto)';
const sql = Prisma.sql;
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const on = (v: string | undefined) => !/^(off|false|0|no)$/i.test(String(v ?? 'ON').trim());

async function settings() {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const ex = (await execSettings()) as Record<string, string>;
  const num = (k: string, d: number) => (Number.isFinite(Number(ex[k])) && ex[k] !== '' ? Number(ex[k]) : d);
  return {
    tallyDays: num('RECEIPT_TALLY_NOTICE_DAYS', 2),
    tallyAuto: on(ex.RECEIPT_TALLY_NOTICE_AUTO_SEND),
    kantaAuto: on(ex.RECEIPT_KANTA_REMINDER_AUTO_SEND),
    debitWait: num('VENDOR_DEBIT_WAIT_DAYS', 3),
    tolPct: num('TC_INTERNAL_TOL_PCT', 10),
    accountsGroup: ex.WA_GROUP_ACCOUNTS?.trim() || 'CEEBUILD Accounts',
    factoryGroup: ex.WA_GROUP_FACTORY?.trim() || 'CEEBUILD FACTORY',
  };
}

/** One group message per kind per day (data rebuilt each run; nothing sent twice on the same day). */
async function groupOnce(kind: string, groupName: string, body: string, auto: boolean) {
  const t = today();
  const start = new Date(`${t}T00:00:00+05:30`);
  const sent = await prisma.waOutbox.findFirst({ where: { kind, groupName, createdAt: { gte: start } }, select: { id: true } });
  if (sent) return 'already today';
  const row = await prisma.waOutbox.create({ data: { kind, toNumber: null, toName: groupName, body: body.slice(0, 3800), lang: 'en', refTable: 'receipt_checks', refId: Number(t.replace(/-/g, '')), status: auto ? 'QUEUED' : 'HELD_AUTO_SEND_OFF', createdByName: BY, groupName } });
  return auto ? `queued #${row.id}` : `held (auto-send off) #${row.id}`;
}

// ---------------------------------------------------------------- 1. Tally not booked

export async function tallyNotBooked(minDays: number) {
  const { steelReconView } = await import('@/modules/finance/server/steelRecon');
  const v = await steelReconView();
  const t = today();
  return (v?.lines ?? [])
    .filter((l) => l.kind === 'PURCHASE_NOT_IN_TALLY' && !l.closed && !l.autoOk && !l.beforeApp && !/Billing differs/.test(l.note))
    .map((l) => ({ date: l.date, doc: l.doc, party: l.party, kg: l.kg, days: daysSince(l.date, t) }))
    .filter((l) => (l.days ?? 0) >= minDays)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
}

// ---------------------------------------------------------------- 2. kanta slip missing

export async function receiptsWithoutKanta(sinceDays = 30) {
  const since = new Date(Date.now() - sinceDays * 86_400_000);
  const rs = await prisma.rmReceipt.findMany({ where: { receiptDate: { gte: since } }, select: { id: true, receiptNo: true, receiptDate: true, supplier: true }, orderBy: { receiptDate: 'asc' } });
  if (!rs.length) return [];
  const refs = await prisma.$queryRaw<{ ref_id: number }[]>(sql`SELECT DISTINCT ref_id FROM weighbridge_slip_refs WHERE ref_kind = 'RM_RECEIPT' AND ref_id IN (${Prisma.join(rs.map((r) => r.id))})`).catch(() => null);
  if (refs === null) return [];
  const has = new Set(refs.map((r) => r.ref_id));
  return rs.filter((r) => !has.has(r.id)).map((r) => ({ id: r.id, receiptNo: r.receiptNo, date: r.receiptDate.toISOString().slice(0, 10), supplier: r.supplier }));
}

// ---------------------------------------------------------------- 3. TC vs internal check

export interface LotTcInternal {
  lotId: number;
  receiptId: number;
  label: string;
  heatNo: string;
  status: ReturnType<typeof tcInternalStatus>;
  rows: TcInternalRow[];
}

/** Per heat of the receipts' TCs: TC value vs our value (NABL / lab report on the lot) vs the IS limit. */
export async function tcVsInternal(receiptIds: number[], tolPct?: number): Promise<LotTcInternal[]> {
  if (!receiptIds.length) return [];
  const s = tolPct === undefined ? await settings() : null;
  const tol = tolPct ?? s!.tolPct;
  const heats = await prisma.rmTcHeat.findMany({ where: { tc: { receiptId: { in: receiptIds }, active: true }, lotId: { not: null } }, include: { tc: { select: { receiptId: true } } } });
  if (!heats.length) return [];
  const lotIds = [...new Set(heats.map((h) => h.lotId!))];
  const [lots, reports, lim, store] = await Promise.all([
    prisma.rmReceiptLot.findMany({ where: { id: { in: lotIds } }, select: { id: true, sectionLabel: true, sectionKey: true, measuredLengthMm: true, nos: true } }),
    prisma.qaRecord.findMany({ where: { lotType: 'RM_LOT', lotId: { in: lotIds }, form: 'NABL_REPORT', voidedAt: null }, orderBy: { id: 'desc' }, select: { lotId: true, data: true } }),
    prisma.tcLimit.findMany({ where: { active: true } }),
    import('@/modules/stores/server/common').then((m) => m.getStoresSettings()).catch(() => null),
  ]);
  const norm = (g: string | null | undefined) => String(g ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const report = new Map<number, Record<string, number>>();
  for (const r of reports) if (r.lotId && !report.has(r.lotId)) report.set(r.lotId, internalFromReportRows((r.data as { rows?: unknown })?.rows));
  const lotMap = new Map(lots.map((l) => [l.id, l]));
  return heats.map((h) => {
    const grade = norm(h.grade) || norm(store?.tcDefaultGrade);
    const limits = lim.filter((l) => norm(l.grade) === grade).map((l) => ({ param: l.param, min: l.minValue === null ? null : Number(l.minValue), max: l.maxValue === null ? null : Number(l.maxValue) }));
    const tc = { ...((h.chem ?? {}) as Record<string, unknown>), ...((h.mech ?? {}) as Record<string, unknown>) };
    const rows = compareTcInternal(tc, report.get(h.lotId!) ?? null, limits, tol);
    const lot = lotMap.get(h.lotId!);
    return { lotId: h.lotId!, receiptId: h.tc.receiptId, label: `${lot?.sectionLabel ?? lot?.sectionKey ?? 'lot'} ${lot?.measuredLengthMm ?? ''} mm × ${lot?.nos ?? ''}`, heatNo: h.heatNo, status: tcInternalStatus(rows), rows };
  });
}

// ---------------------------------------------------------------- 4. debit note via Arpan

async function debitCasesDue(waitDays: number) {
  const notices = await prisma.vendorNotice.findMany({ where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] }, debitAmount: { gt: 0 } }, select: { id: true, noticeNo: true, orderId: true, vendorId: true, debitAmount: true, createdAt: true, ackAt: true, vendorResponse: true } });
  const out: typeof notices = [];
  for (const n of notices) {
    const sent = await prisma.vendorMessage.count({ where: { noticeId: n.id, kind: 'NOTICE' } });
    if (!sent) continue; // the supplier hears first
    const waited = (Date.now() - n.createdAt.getTime()) / 86_400_000 >= waitDays;
    if (n.ackAt || waited) out.push(n);
  }
  return out;
}

registerQueueApplier('vendordebit', async (item, actor) => {
  if (!item.refId) return;
  if (!item.approve) return 'No debit note – the notice stays open.';
  const { setNoticeOutcome } = await import('@/modules/vendor/server/notices');
  const r = await setNoticeOutcome(item.refId, { outcome: 'DEBIT_NOTE', remarks: item.remark || 'Approved via approval queue (rule 369)', viaQueue: true }, actor as AuthUser);
  return `Debit note ${r.debitNoteNo ?? ''} raised.`;
});

// ---------------------------------------------------------------- the job

export async function runReceiptChecks() {
  const s = await settings();
  const out: Record<string, unknown> = {};
  // 1
  const tally = await tallyNotBooked(s.tallyDays).catch((e: Error) => { out.tallyError = e.message; return []; });
  out.tallyNotBooked = tally.length;
  if (tally.length) {
    const body = [`*Material received – bill not booked in Tally for ${s.tallyDays}+ days* (${tally.length})`, ...tally.slice(0, 40).map((l, i) => `${i + 1}. ${l.date ?? '-'} · ${l.party ?? 'supplier ?'} · ${l.doc}${l.kg ? ` · ${Math.round(l.kg).toLocaleString('en-IN')} kg` : ''} · ${l.days} days`), tally.length > 40 ? `… ${tally.length - 40} more on the accounts daily mail` : '', 'Please collect the bill and book the purchase in Tally today.'].filter(Boolean).join('\n');
    out.tallyNotice = await groupOnce('RECEIPT_NOT_IN_TALLY', s.accountsGroup, body, s.tallyAuto);
  }
  // 2 + 3 -> one factory message
  const noKanta = await receiptsWithoutKanta().catch(() => []);
  const recent = await prisma.rmReceipt.findMany({ where: { receiptDate: { gte: new Date(Date.now() - 60 * 86_400_000) } }, select: { id: true } });
  const tc = await tcVsInternal(recent.map((r) => r.id), s.tolPct).catch(() => [] as LotTcInternal[]);
  const bad = tc.filter((x) => x.status === 'DIFFERS' || x.status === 'OUT_OF_LIMIT');
  for (const x of bad) {
    const key = `tc_internal ${x.heatNo}`;
    const logged = await prisma.editLog.findFirst({ where: { tableName: 'rm_receipt_lots', recordId: x.lotId, fieldName: key, newValue: { startsWith: x.status } }, select: { id: true } });
    if (!logged) await prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: x.lotId, fieldName: key, oldValue: null, newValue: `${x.status}: ${x.rows.filter((r) => r.status !== 'OK').map((r) => `${r.param} TC ${r.tc ?? '-'} / ours ${r.internal ?? '-'} / IS ${r.limit ?? '-'}`).join('; ')}`.slice(0, 4000), userName: BY } });
  }
  out.noKanta = noKanta.length;
  out.tcDiffers = bad.length;
  out.tcInternalPending = tc.filter((x) => x.status === 'INTERNAL_PENDING').length;
  if (noKanta.length || bad.length) {
    const body = [
      noKanta.length ? `*Upload kanta slip* – material receipts without a weighbridge slip (${noKanta.length}):` : '',
      ...noKanta.slice(0, 25).map((r, i) => `${i + 1}. ${r.date} · ${r.receiptNo} · ${r.supplier ?? ''}`),
      bad.length ? `*Mill TC vs our check* – values differ / out of IS (${bad.length}), QC to check and raise NCR:` : '',
      ...bad.slice(0, 15).map((x, i) => `${i + 1}. ${x.label} · heat ${x.heatNo} · ${x.status === 'OUT_OF_LIMIT' ? 'our value out of IS' : 'TC and our value differ'}: ${x.rows.filter((r) => r.status !== 'OK' && r.status !== 'INTERNAL_PENDING').map((r) => `${r.param} ${r.tc ?? '-'}/${r.internal ?? '-'}`).join(', ')}`),
    ].filter(Boolean).join('\n');
    out.factoryNotice = await groupOnce('RECEIPT_CHECKS_FACTORY', s.factoryGroup, body, s.kantaAuto);
  }
  // 4
  const due = await debitCasesDue(s.debitWait).catch(() => []);
  let queued = 0;
  for (const n of due) {
    const v = n.vendorId ? await prisma.partyMaster.findUnique({ where: { id: n.vendorId }, select: { name: true } }) : null;
    const r = await submitForApproval({ source: 'vendordebit', approvalType: 'PUJA_DEBIT_NOTE', title: `Debit note ${n.noticeNo} – ${v?.name ?? 'supplier'} Rs ${Number(n.debitAmount).toLocaleString('en-IN')}`, detail: `Supplier notice sent${n.ackAt ? `, supplier replied: ${n.vendorResponse ?? ''}` : `, no reply in ${s.debitWait} days`}. Approve = debit note raised and mailed to the supplier.`, refTable: 'vendor_notices', refId: n.id, orderId: n.orderId, party: v?.name ?? null, amount: Number(n.debitAmount), href: '/admin/vendors' }, { id: 0, name: BY }).catch(() => null);
    if (r && !r.existing) queued++;
  }
  out.debitToApproval = queued;
  return out;
}
