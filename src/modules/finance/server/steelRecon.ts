import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { TALLY_FROM_DATE } from '@/lib/finance/tally';
import { isRmItem, kgOfQty } from '@/lib/finance/takeover';
import { CUT_OPS } from '@/lib/satya/stock';
import { findDocKey } from '@/lib/finance/docMatch';
import { normDoc, steelMatchCandidate, steelRecon, type DocKg, type FactoryReceipt, type MonthKg, type SteelReconResult, type TallyPayment, type TallyPurchase } from '@/lib/finance/steelRecon';
import { summaryData } from '@/modules/satya/server/summary';
import { galvOverview } from '@/modules/registers/server/galvLots';
import { partyResolver } from '@/modules/accounts/server/partyMap';
import { rmItemTest } from '@/modules/fix/server/itemMap';
import { fixStates } from '@/modules/fix/server/records';
import { stockCheckView } from '@/modules/satya/server/stockCheck';
import { STEEL_STOCK_FROM_DEFAULT, STOCK_GROUP_LABEL, type StockGroup } from '@/lib/satya/stockCheck';
import { reconSettings } from './reconcile';
import { tallyHref } from './tally';
import { tallyFreshness } from './tallyFreshness';

// Steel stock Tally vs factory with the gap lines a–f (Puja 06-12-2026). Read only. Period = Tally start
// (TALLY_FROM_DATE) to the last Tally stock date; factory stock = RM steel in the factory now (uncut free + uncut on
// orders + offcuts, the Purchase & stock boxes) + our steel with galvanisers / outside job workers.

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? null : Number(d));
const RM_GROUPS = new Set(['UNCUT_FREE', 'UNCUT_ASSIGNED', 'CUT_NOT_ASSIGNED']);
const GROUP_LABEL: Record<string, string> = { UNCUT_FREE: 'Uncut bars – free', UNCUT_ASSIGNED: 'Uncut bars – on orders', CUT_NOT_ASSIGNED: 'Offcuts / free cut pieces', AT_GALV: 'With galvanisers (black due)', AT_JOBWORK: 'With outside job workers' };

/** Opening-stock date when acc_settings STEEL_STOCK_FROM is not set (Puja 06-12-2026) – one default, shared with the stock check. */
export { STEEL_STOCK_FROM_DEFAULT };
export type SteelRecon = SteelReconResult & { stockFrom: string; from: string; to: string; factoryParts: { label: string; kg: number }[]; tallyAsOn: string | null; boughtTallyKg: number; boughtFactoryKg: number; escalatePct: number };

export const steelReconView = cache(async (): Promise<SteelRecon> => {
  const from = TALLY_FROM_DATE;
  // Saved Tally item mappings first (Fix "map the item"), then the name rule.
  // Speed 24-12-2026: the reads that do not depend on each other start together (were one after another).
  const stockDateP = prisma.tlStock.aggregate({ _max: { asOnDate: true } }).catch(() => null);
  const freshP = tallyFreshness().catch(() => null);
  const chkP = stockCheckView();
  const kgpmP = prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } });
  // Read later in order; a failure still surfaces at its own await (no unhandled rejection meanwhile).
  chkP.catch(() => {});
  kgpmP.catch(() => {});
  const [isRm, states] = await Promise.all([rmItemTest(), fixStates('steel')]);
  // Tally book stock: latest stock summary date, RM steel items only (same filter as Management Review).
  const stockDate = await stockDateP;
  const asOn = ymd(stockDate?._max.asOnDate ?? null);
  let tallyKg: number | null = null;
  if (asOn) {
    const rows = await prisma.tlStock.findMany({ where: { asOnDate: new Date(asOn) }, select: { itemName: true, closingQty: true, uom: true, closingWeightKg: true } });
    let kg = 0;
    let any = false;
    for (const r of rows) {
      if (!isRm(r.itemName)) continue;
      const k = num(r.closingWeightKg) ?? kgOfQty(num(r.closingQty), r.uom);
      if (k != null) {
        kg += k;
        any = true;
      }
    }
    tallyKg = any ? kg : null;
  }
  const fresh = await freshP;
  const to = asOn ?? new Date().toISOString().slice(0, 10);
  const range = { gte: new Date(from), lte: new Date(to) };

  const [summary, receiptsRaw, purchRaw, payRaw, cutRows, sjRaw, invRaw, salesRaw, scrapApp, scrapTally, rs, setting, resolve] = await Promise.all([
    summaryData('Admin').catch(() => null),
    prisma.rmReceipt.findMany({ where: { receiptDate: range }, select: { id: true, orderId: true, receiptNo: true, receiptDate: true, supplier: true, invoiceNo: true, invoiceRate: true, lots: { select: { wtKg: true, decision: true, nos: true, measuredLengthMm: true, sectionKey: true } } } }),
    prisma.tlPurchase.findMany({ where: { voucherDate: range }, select: { id: true, guid: true, voucherNo: true, voucherDate: true, partyName: true, supplierInvoiceNo: true, itemName: true, ledgerName: true, qty: true, uom: true, amount: true } }).catch(() => []),
    prisma.tlPayment.findMany({ where: { voucherDate: { gte: new Date(from) } }, select: { partyName: true, billRef: true, voucherDate: true, amount: true, voucherNo: true } }).catch(() => []),
    prisma.$queryRaw<{ m: string; kg: number }[]>(Prisma.sql`
      SELECT to_char(pe.entry_date, 'YYYY-MM') AS m, SUM(pe.pieces * pe.length_mm / 1000.0 * sm.kg_per_m)::float AS kg
      FROM production_entries pe JOIN section_master sm ON sm.section_key = pe.section_key
      WHERE pe.operation IN (${Prisma.join(CUT_OPS)}) AND pe.length_mm IS NOT NULL AND pe.entry_date BETWEEN ${new Date(from)} AND ${new Date(to)}
      GROUP BY 1`).catch(() => []),
    prisma.tlStockJournal.findMany({ where: { voucherDate: range }, select: { voucherDate: true, direction: true, itemName: true, qty: true, uom: true } }).catch(() => []),
    prisma.invoice.findMany({ where: { invoiceDate: range }, select: { id: true, invoiceNo: true, invoiceDate: true, wtKg: true, orderId: true } }).catch(() => []),
    prisma.tlSales.findMany({ where: { voucherDate: range }, select: { id: true, voucherNo: true, voucherDate: true, voucherType: true, partyName: true, qty: true, uom: true } }).catch(() => []),
    prisma.scrapSale.findMany({ where: { deletedAt: null, saleDate: range }, select: { id: true, saleDate: true, buyer: true, challanNo: true, kg: true } }).catch(() => []),
    prisma.tlScrapSales.findMany({ where: { voucherDate: range }, select: { id: true, voucherNo: true, voucherDate: true, partyName: true, qty: true, uom: true, weightKg: true } }).catch(() => []),
    reconSettings(),
    prisma.accSetting.findMany({ where: { key: { in: ['STEEL_GAP_ESCALATE_PCT', 'BILLING_DIFF_FLAG_PCT', 'STEEL_STOCK_FROM'] } } }).catch(() => []),
    partyResolver(),
  ]);

  // Factory side = all our steel not yet sold (Puja 06-12-2026: Tally books only purchase, sale and scrap sale – the
  // rest is all stock): store, received uncut, cut pieces, fabricated not dispatched, scrap yard, at galvanisers / job
  // workers. Same figures as the Stock check and Management Review "Steel stock now".
  void summary;
  const chk = await chkP;
  const factoryParts = (Object.keys(STOCK_GROUP_LABEL) as StockGroup[]).filter((g) => chk.summary.groups[g].kg > 0).map((g) => ({ label: STOCK_GROUP_LABEL[g], kg: Math.round(chk.summary.groups[g].kg) }));
  const factoryKg = chk.summary.totalKg;

  // Factory receipts (accepted lots).
  const kgpm = new Map((await kgpmP).map((s) => [s.sectionKey, Number(s.kgPerM)]));
  const receipts: FactoryReceipt[] = receiptsRaw.map((r) => ({
    id: r.id,
    receiptNo: r.receiptNo,
    date: ymd(r.receiptDate)!,
    supplier: r.supplier,
    invoiceNo: r.invoiceNo,
    kg: r.lots.filter((l) => l.decision !== 'REJECTED').reduce((t, l) => t + (num(l.wtKg) ?? (l.nos * l.measuredLengthMm * (kgpm.get(l.sectionKey) ?? 0)) / 1000), 0),
    rate: num(r.invoiceRate),
    href: `/orders/${r.orderId}?tab=indent`,
  })).filter((r) => r.kg > 0);

  // Tally steel purchases (RM sections; steel-looking items that are not read as a section = "item not mapped").
  const purchases: TallyPurchase[] = [];
  let buyKg = 0;
  let buyRs = 0;
  for (const p of purchRaw) {
    const rm = isRm(p.itemName);
    // A voucher whose supplier bill no. is on a factory receipt is always taken, whatever its item / ledger name
    // (Puja 06-12-2026: "Tally invoice no. should have matched") – same rule as the monthly purchase MIS.
    if (!steelMatchCandidate({ itemName: p.itemName, ledgerName: p.ledgerName, invoiceNo: p.supplierInvoiceNo, party: p.partyName }, receipts, isRm, resolve)) continue;
    const kg = kgOfQty(num(p.qty), p.uom) ?? 0;
    const amount = num(p.amount) ?? 0;
    if (rm && kg > 0) {
      buyKg += kg;
      buyRs += amount;
    }
    purchases.push({ key: String(p.id), voucherNo: p.voucherNo, date: ymd(p.voucherDate)!, party: p.partyName, invoiceNo: p.supplierInvoiceNo, kg, amount, href: tallyHref('tl_purchase', p.id), itemUnmapped: !rm || kg === 0 });
  }
  const payments: TallyPayment[] = payRaw.map((p) => ({ party: p.partyName, billRef: p.billRef, date: ymd(p.voucherDate)!, amount: num(p.amount) ?? 0, voucherNo: p.voucherNo }));

  const cutByMonth: MonthKg[] = cutRows.map((r) => ({ month: r.m, kg: Number(r.kg) || 0 }));
  const tc = new Map<string, number>();
  for (const s of sjRaw) {
    const q = num(s.qty) ?? 0;
    const out = /out|consum|source|issue/i.test(s.direction ?? '') || q < 0;
    if (!out || !isRm(s.itemName)) continue;
    const kg = kgOfQty(Math.abs(q), s.uom);
    if (kg == null) continue;
    const mo = ymd(s.voucherDate)!.slice(0, 7);
    tc.set(mo, (tc.get(mo) ?? 0) + kg);
  }
  const tallyConsumedByMonth: MonthKg[] = [...tc].map(([month, kg]) => ({ month, kg }));

  // Dispatch / sales by invoice no.
  const salesBy = new Map<string, { kg: number; date: string; party: string | null; id: bigint; unit: string | null }>();
  for (const s of salesRaw) {
    if (/credit/i.test(s.voucherType ?? '')) continue;
    const k = normDoc(s.voucherNo);
    if (!k) continue;
    const cur = salesBy.get(k) ?? { kg: 0, date: ymd(s.voucherDate)!, party: s.partyName, id: s.id, unit: null };
    const k2 = kgOfQty(num(s.qty), s.uom);
    if (k2 == null && num(s.qty)) cur.unit = (s.uom ?? 'PCS').toUpperCase();
    else cur.kg += k2 ?? 0;
    salesBy.set(k, cur);
  }
  const dispatch: DocKg[] = [];
  const seenInv = new Set<string>();
  // Same no. as written, else the same number part within 7 days ("CB/26-27/045" ↔ "45") – Puja 06-12-2026.
  const salesCands = [...salesBy].map(([key, t]) => ({ key, no: key, date: t.date }));
  for (const v of invRaw) {
    const k = findDocKey(v.invoiceNo, ymd(v.invoiceDate), salesCands, seenInv)?.key ?? normDoc(v.invoiceNo);
    seenInv.add(k);
    const t = salesBy.get(k);
    dispatch.push({ doc: `Invoice ${v.invoiceNo}`, date: ymd(v.invoiceDate), party: t?.party ?? null, appKg: num(v.wtKg) ?? 0, tallyKg: t?.kg ?? 0, href: `/orders/${v.orderId}?tab=billing`, tallyUnit: t && !t.kg ? t.unit : null, ref: `inv:${v.id}` });
  }
  for (const [k, t] of salesBy) if (!seenInv.has(k) && (t.kg > 0 || t.unit)) dispatch.push({ doc: `Tally sales ${k}`, date: t.date, party: t.party, appKg: 0, tallyKg: t.kg, href: tallyHref('tl_sales', t.id), tallyUnit: t.kg ? null : t.unit, ref: `ts:${t.id}` });

  // Scrap: challan no. ↔ voucher no., else same date and kg.
  const tScrap = scrapTally.map((s) => ({ id: s.id, no: normDoc(s.voucherNo), date: ymd(s.voucherDate)!, party: s.partyName, kg: num(s.weightKg) ?? kgOfQty(num(s.qty), s.uom) ?? 0, used: false }));
  const scrap: DocKg[] = [];
  for (const a of scrapApp) {
    const no = normDoc(a.challanNo);
    const kg = num(a.kg) ?? 0;
    const date = ymd(a.saleDate)!;
    const byNo = findDocKey(a.challanNo, date, tScrap.filter((x) => !x.used).map((x) => ({ key: String(x.id), no: x.no, date: x.date })), new Set());
    const t = (byNo ? tScrap.find((x) => String(x.id) === byNo.key) : undefined) ?? tScrap.find((x) => !x.used && no && x.no === no) ?? tScrap.find((x) => !x.used && x.date === date && Math.abs(x.kg - kg) <= Math.max(1, kg * 0.01));
    if (t) t.used = true;
    scrap.push({ doc: `Scrap sale ${a.challanNo ?? `#${a.id}`}`, date, party: a.buyer, appKg: kg, tallyKg: t?.kg ?? 0, href: '/factory/scrap', ref: `sc:${a.id}` });
  }
  for (const t of tScrap) if (!t.used && t.kg > 0) scrap.push({ doc: `Tally scrap ${t.no || t.id}`, date: t.date, party: t.party, appKg: 0, tallyKg: t.kg, href: tallyHref('tl_scrap_sales', t.id), ref: `tsc:${t.id}` });

  const accNum = (k: string, dflt: number) => {
    const v = setting.find((s) => s.key === k)?.numValue;
    return v != null ? Number(v) : dflt;
  };
  const escalatePct = accNum('STEEL_GAP_ESCALATE_PCT', 2);
  // Opening-stock date (Puja 06-12-2026: comparison from 24-11-2026; older = before the app, for information).
  const fromTxt = setting.find((s) => s.key === 'STEEL_STOCK_FROM')?.textValue?.trim();
  const stockFrom = fromTxt && /^\d{4}-\d{2}-\d{2}$/.test(fromTxt) ? fromTxt : STEEL_STOCK_FROM_DEFAULT;
  const billingFlagPct = accNum('BILLING_DIFF_FLAG_PCT', 5);
  const res = steelRecon({
    tally: { asOn, kg: tallyKg, lastDataDate: fresh?.to ?? null },
    factory: { kg: factoryKg, parts: factoryParts },
    receipts,
    purchases,
    payments,
    // Tally books no production / consumption: no consumption line (Puja 06-12-2026).
    cutByMonth: [] as MonthKg[],
    tallyConsumedByMonth: [] as MonthKg[],
    dispatch,
    scrap,
    partyOf: (n) => resolve(n),
    avgRate: buyKg > 0 ? buyRs / buyKg : null,
    matchDays: rs.poWaitDays,
    qtyTolPct: rs.qtyTolPct,
    escalatePct,
    billingFlagPct,
    today: new Date().toISOString().slice(0, 10),
    closedKeys: new Set([...states].filter(([, s]) => s.state === 'CLOSED').map(([k]) => k)),
    fromDate: stockFrom,
  });
  return { ...res, stockFrom, from, to, factoryParts, tallyAsOn: asOn, boughtTallyKg: Math.round(buyKg), boughtFactoryKg: Math.round(receipts.reduce((t, r) => t + r.kg, 0)), escalatePct };
});
