import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { normRef } from '@/lib/finance/profit';
import { daysBetween } from '@/lib/accounts/dates';
import { BILL_MATCH_LABEL, galvBasisQty, galvDeductions, matchJobBill, type BillMatchStatus, type Deduction } from '@/lib/accounts/billMatch';
import { galvOverview } from '@/modules/registers/server/galvLots';
import { rateContractOn, resolveVendorByName } from '@/modules/vendor/server/master';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { tallyHref } from '@/modules/finance/server/tally';
import { accSettings, dec, Form, logCreate, sNum, sText, today, ymd } from './common';

// Bill matching beyond PO / GRN (WP5, Puja 01-12-2026 mail 7B §6 + mail E). Every Tally T06 job-work bill
// (party + bill no.) is matched to the app's movements:
//   galvaniser: OUT challans (lots) / IN links (black returned, galv received) / bill kg + amount; pick-up above
//   norm + allowance and shortages (lot closed = no return for recon_settings.jw_wait_days) are deducted;
//   job work: outside job-work challans OUT / IN (pieces back OK, kg) / bill.
// Result Matched / Difference (debit-note task) / No receipt. Only the accountant's action is stored.

export interface BillMatchRow {
  key: string;
  kind: 'GALV' | 'JOBWORK';
  party: string;
  billNo: string;
  date: string;
  challans: string[];
  matchedChallans: string[];
  billedKg: number | null;
  billedAmount: number | null;
  sentQty: number | null;
  receivedQty: number;
  basis: string;
  contractRate: number | null;
  expectedAmount: number | null;
  billRate: number | null;
  deductions: Deduction[];
  debitNote: number | null;
  status: BillMatchStatus;
  label: string;
  notes: string[];
  action: { action: string; amount: number | null; ref: string | null; remarks: string | null; by: string | null; at: string } | null;
  href: string;
}

export async function billMatchView(filter: { status?: string | null; kind?: string | null } = {}) {
  const s = await accSettings();
  const tol = { qtyPct: sNum(s, 'JOB_BILL_QTY_TOL_PCT', 1) ?? 1, ratePct: sNum(s, 'JOB_BILL_RATE_TOL_PCT', 1) ?? 1 };
  const basis = (sText(s, 'GALV_BILL_BASIS', 'GALV') ?? 'GALV').toUpperCase();
  const lossPct = sNum(s, 'GALV_ZINC_LOSS_PCT', 0) ?? 0;
  const shortRate = sNum(s, 'GALV_SHORTAGE_RATE_PER_KG', null);
  const t = today();
  const [bills, galv, recon, outCh, actions] = await Promise.all([
    prisma.tlJobwork.findMany({ orderBy: [{ voucherDate: 'desc' }, { id: 'asc' }], take: 3000 }),
    galvOverview(true),
    reconSettings(),
    prisma.outsideChallan.findMany({ where: { kind: 'JOB_WORK' }, include: { lines: { include: { card: { select: { unitWtKg: true } } } } } }),
    prisma.accBillMatchAction.findMany({ orderBy: { id: 'desc' } }),
  ]);
  const lastAction = new Map<string, (typeof actions)[number]>();
  for (const a of actions) if (!lastAction.has(a.billKey)) lastAction.set(a.billKey, a);

  // Index the galvanising lots by OUT challan and by IN challan no.
  const lotByOut = new Map<string, (typeof galv.lots)[number][]>();
  const linksByIn = new Map<string, { lot: (typeof galv.lots)[number]; link: (typeof galv.lots)[number]['links'][number] }[]>();
  for (const l of galv.lots) {
    lotByOut.set(normRef(l.challanNo), [...(lotByOut.get(normRef(l.challanNo)) ?? []), l]);
    for (const k of l.links) linksByIn.set(normRef(k.inChallanNo), [...(linksByIn.get(normRef(k.inChallanNo)) ?? []), { lot: l, link: k }]);
  }
  const ocBy = new Map<string, (typeof outCh)[number]>();
  for (const c of outCh) {
    ocBy.set(normRef(c.challanNo), c);
    if (c.partyRef) ocBy.set(normRef(c.partyRef), c);
  }

  // Group T06 lines into bills.
  const groups = new Map<string, { party: string; billNo: string; date: string; challans: Set<string>; kg: number; amount: number; hasKg: boolean; process: string; firstId: bigint }>();
  for (const b of bills) {
    const billNo = b.supplierInvoiceNo ?? b.voucherNo ?? b.guid;
    const key = `${String(b.partyName ?? '').toUpperCase().trim()}|${normRef(billNo)}`;
    const g = groups.get(key) ?? { party: b.partyName ?? '–', billNo, date: ymd(b.voucherDate)!, challans: new Set<string>(), kg: 0, amount: 0, hasKg: false, process: '', firstId: b.id };
    if (b.challanNo) for (const c of b.challanNo.split(/[,;/&]+/)) if (c.trim()) g.challans.add(c.trim());
    if (dec(b.qtyKg) !== null) {
      g.kg += dec(b.qtyKg)!;
      g.hasKg = true;
    }
    g.amount += dec(b.amount) ?? 0;
    g.process = g.process || String(b.process ?? b.itemName ?? '');
    groups.set(key, g);
  }

  const vendorCache = new Map<string, number | null>();
  const vendorId = async (name: string) => {
    if (!vendorCache.has(name)) vendorCache.set(name, await resolveVendorByName(prisma, name).catch(() => null));
    return vendorCache.get(name) ?? null;
  };
  const rateOn = async (partyId: number | null, date: string) => (partyId ? ((await rateContractOn(prisma, partyId, date).catch(() => null))?.rate?.toNumber() ?? null) : null);

  const rows: BillMatchRow[] = [];
  for (const [key, g] of groups) {
    const refs = [...g.challans];
    const outLots = refs.flatMap((c) => lotByOut.get(normRef(c)) ?? []);
    const inLinks = refs.flatMap((c) => linksByIn.get(normRef(c)) ?? []);
    const isGalv = /galv/i.test(g.process) || outLots.length > 0 || inLinks.length > 0;
    const a = lastAction.get(key);
    const action = a ? { action: a.action, amount: dec(a.debitNoteAmount), ref: a.debitNoteRef, remarks: a.remarks, by: a.createdByName, at: a.createdAt.toISOString().slice(0, 10) } : null;
    const base = { key, party: g.party, billNo: g.billNo, date: g.date, challans: refs, billedKg: g.hasKg ? Math.round(g.kg * 1000) / 1000 : null, billedAmount: Math.round(g.amount * 100) / 100, action, href: tallyHref('tl_jobwork', g.firstId) };
    if (isGalv) {
      // Lots behind the bill: OUT challans directly, else the lots of the IN challans (only those links).
      const lots = new Map<number, (typeof galv.lots)[number]>();
      outLots.forEach((l) => lots.set(l.id, l));
      inLinks.forEach((x) => lots.set(x.lot.id, x.lot));
      let blackSent = 0;
      let blackRet = 0;
      let galvRec = 0;
      for (const l of lots.values()) blackSent += l.figures.blackSentKg;
      if (outLots.length) for (const l of lots.values()) {
        blackRet += l.figures.blackReturnedKg;
        galvRec += l.figures.galvReceivedKg;
      }
      else for (const x of inLinks) {
        blackRet += x.link.blackKg;
        galvRec += x.link.galvKg ?? 0;
      }
      const pcts = [...lots.values()].map((l) => l.figures.contractZincPct).filter((p): p is number => p !== null);
      const lastIn = [...lots.values()].flatMap((l) => l.links.map((k) => k.inDate)).sort().pop() ?? null;
      const closed = outLots.length > 0 && [...lots.values()].every((l) => l.figures.status !== 'AT_GALVANISER') && !!lastIn && daysBetween(lastIn, t) > recon.jwWaitDays;
      const pid = [...lots.values()][0]?.partyId ?? (await vendorId(g.party));
      const rate = await rateOn(pid, g.date);
      const ded = galvDeductions({ blackSentKg: outLots.length ? blackSent : blackRet, blackReturnedKg: blackRet, galvReceivedKg: galvRec, normPct: pcts.length ? Math.max(...pcts) : null, lossPct, lotsClosed: closed }, rate, shortRate);
      const recv = galvBasisQty(basis, { blackReturnedKg: blackRet, galvReceivedKg: galvRec });
      const m = matchJobBill({ receivedQty: Math.round(recv * 1000) / 1000, sentQty: outLots.length ? blackSent : null, billedQty: base.billedKg, billedAmount: base.billedAmount, contractRate: rate, deductions: ded, tol });
      if (!pcts.length && lots.size) m.notes.push('Contract zinc % not set on the lot / Costing Master – pick-up not checked');
      if (!lots.size) m.notes.push(refs.length ? `Challan(s) ${refs.join(', ')} not found among galvanising challans` : 'No challan no. on the Tally bill');
      rows.push({ ...base, kind: 'GALV', matchedChallans: [...lots.values()].map((l) => l.challanNo), sentQty: outLots.length ? Math.round(blackSent * 1000) / 1000 : null, receivedQty: Math.round(recv * 1000) / 1000, basis: basis === 'BLACK' ? 'black kg returned' : 'galvanised kg received', contractRate: rate, expectedAmount: m.expectedAmount, billRate: m.billRate, deductions: m.deductions, debitNote: m.debitNote, status: m.status, label: BILL_MATCH_LABEL[m.status], notes: m.notes });
    } else {
      const chs = [...new Set(refs.map((c) => ocBy.get(normRef(c))).filter((c): c is (typeof outCh)[number] => !!c))];
      const cardIds = new Set(chs.flatMap((c) => c.lines.map((l) => l.cardId).filter((x): x is number => !!x)));
      const related = outCh.filter((c) => c.lines.some((l) => l.cardId && cardIds.has(l.cardId)));
      let sentKg = 0;
      let backKg = 0;
      let rejected = 0;
      for (const c of related)
        for (const l of c.lines) {
          if (!l.cardId || !cardIds.has(l.cardId)) continue;
          const unit = dec(l.card?.unitWtKg) ?? 0;
          const kg = dec(l.weightKg) ?? l.qty * unit;
          if (c.direction === 'OUT') sentKg += kg;
          else {
            const okQty = l.qty - l.qtyRejected;
            backKg += l.qty ? (kg * okQty) / l.qty : 0;
            rejected += l.qtyRejected;
          }
        }
      const pid = chs[0]?.partyId ?? (await vendorId(g.party));
      const rate = await rateOn(pid, g.date);
      const ded: Deduction[] = rejected ? [{ code: 'REJECTED', label: 'Pieces failed the check on return', kg: null, amount: null, note: `${rejected} pc(s) rejected – not payable` }] : [];
      const m = matchJobBill({ receivedQty: Math.round(backKg * 1000) / 1000, sentQty: Math.round(sentKg * 1000) / 1000, billedQty: base.billedKg, billedAmount: base.billedAmount, contractRate: rate, deductions: ded, tol });
      if (!chs.length) m.notes.push(refs.length ? `Challan(s) ${refs.join(', ')} not found among job-work challans` : 'No challan no. on the Tally bill');
      rows.push({ ...base, kind: 'JOBWORK', matchedChallans: related.map((c) => c.challanNo), sentQty: Math.round(sentKg * 1000) / 1000, receivedQty: Math.round(backKg * 1000) / 1000, basis: 'kg returned OK', contractRate: rate, expectedAmount: m.expectedAmount, billRate: m.billRate, deductions: m.deductions, debitNote: m.debitNote, status: m.status, label: BILL_MATCH_LABEL[m.status], notes: m.notes });
    }
  }
  const order: Record<BillMatchStatus, number> = { DIFFERENCE: 0, NO_RECEIPT: 1, MATCHED: 2 };
  rows.sort((a, b) => Number(!!a.action) - Number(!!b.action) || order[a.status] - order[b.status] || b.date.localeCompare(a.date));
  const counts = { MATCHED: 0, DIFFERENCE: 0, NO_RECEIPT: 0, open: 0 };
  for (const r of rows) {
    counts[r.status]++;
    if (r.status !== 'MATCHED' && !r.action) counts.open++;
  }
  return {
    loaded: bills.length > 0,
    basis,
    basisPending: !!s.GALV_BILL_BASIS?.pending,
    tol,
    counts,
    rows: rows.filter((r) => (!filter.status || r.status === filter.status) && (!filter.kind || r.kind === filter.kind)),
  };
}

/** Accountant's action on a bill: debit note raised (task), accepted, or explained. Logged, never deleted. */
export async function saveBillMatchAction(f: Form, user: AuthUser) {
  const action = f.oneOf('action', ['DEBIT_NOTE', 'ACCEPTED', 'EXPLAINED'] as const);
  const data = {
    billKey: f.req('key', 'Bill', 300),
    kind: f.oneOf('kind', ['GALV', 'JOBWORK'] as const),
    statusAtAction: f.oneOf('status', ['MATCHED', 'DIFFERENCE', 'NO_RECEIPT'] as const),
    action,
    debitNoteAmount: f.num('amount', 'Debit note amount'),
    debitNoteRef: f.str('ref', 80),
    remarks: f.str('remarks', 500),
    closedAt: action === 'DEBIT_NOTE' && !f.str('ref') ? null : new Date(),
    createdByName: user.name,
  };
  if (action === 'DEBIT_NOTE' && (data.debitNoteAmount === null || data.debitNoteAmount <= 0)) throw new UserError('Give the debit note amount.');
  if (action !== 'DEBIT_NOTE' && !data.remarks) throw new UserError('A remark is required.');
  const r = await prisma.accBillMatchAction.create({ data });
  await logCreate('acc_bill_match_actions', r.id, data, user);
}
