import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { receiptGapDoc } from '@/lib/finance/steelRecon';
import { familyOfSection } from '@/lib/fix/genericSteel';
import { BACKFILL_NO_PREFIX } from '@/lib/inspection/inspectionBackfill';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';
import { STEEL_STOCK_FROM_DEFAULT } from '@/lib/satya/stockCheck';
import {
  MIS_CAT,
  cashCategory,
  lineValue,
  monthEnd,
  monthlyPurchaseMis,
  poBalanceValue,
  steelCategory,
  type MisAppReceipt,
  type MisCashBuy,
  type MisGrnLot,
  type MisPendingPo,
  type MisPoLine,
  type MisTallyLine,
} from '@/lib/purchase/monthlyMis';
import { partyResolver } from '@/modules/accounts/server/partyMap';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { tallyHref } from '@/modules/finance/server/tally';
import { fixStates } from '@/modules/fix/server/records';
import { itemMapLookup, rmItemTest } from '@/modules/fix/server/itemMap';
import { execSettings } from '@/modules/orderExec/server/common';
import { pendingAsOn, purchaseLines, type PLine } from '@/modules/purchase/server/section';
import { kgPerMOf } from '@/modules/rm/server/receiptWeight';
import { monthlyMis as proposalMis } from './extras';

// Monthly purchase MIS (Puja 11-12-2026) – one server function: loads the month's rows and runs the pure
// monthlyPurchaseMis (src/lib/purchase/monthlyMis.ts). Read only. Sources:
//   Tally T05 purchase vouchers (tl_purchase)            – purchases booked (the basis)
//   RM receipts / lots (rm_receipts, rm_receipt_lots)     – received; not matched to T05 = bill pending (added, marked)
//   bought-out receipts (edit_logs of bo_indent_lines.received_qty), emergency / small cash buys (purchase_cash_buys)
//   indent lines with a Tally PO no. (purchaseLines: RM + bought-out, mail POs included) – POs placed / pending
// Booked or not = matchReceipts of the steel check (Accounts daily mail): RM receipts against the same Tally lines.

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const num = (d: Prisma.Decimal | number | null | undefined) => (d === null || d === undefined ? null : Number(d));
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000);
const istToday = () => istDay(new Date());

async function safe<T>(what: string, p: Promise<T>, fallback: T, warnings: string[]): Promise<T> {
  try {
    return await p;
  } catch (e) {
    warnings.push(`${what}: ${(e as Error).message.slice(0, 200)}`);
    return fallback;
  }
}

export async function purchaseMonthlyMis(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError('Month is yyyy-mm.');
  const today = istToday();
  const start = `${month}-01`;
  const end = monthEnd(month);
  const warnings: string[] = [];
  const [exec, recon, isRm, look, resolve, steelFix, fromSetting] = await Promise.all([
    execSettings(),
    reconSettings(),
    rmItemTest(),
    itemMapLookup(),
    partyResolver(),
    fixStates('steel').catch(() => new Map()),
    prisma.accSetting.findUnique({ where: { key: 'STEEL_STOCK_FROM' }, select: { textValue: true } }).catch(() => null),
  ]);
  const lateDays = Number(exec.VENDOR_LATE_DAYS ?? 3) || 0;
  const stockFromTxt = fromSetting?.textValue?.trim();
  const stockFrom = stockFromTxt && /^\d{4}-\d{2}-\d{2}$/.test(stockFromTxt) ? stockFromTxt : STEEL_STOCK_FROM_DEFAULT;
  // Matching window: receipts of the month ± W days compete for the vouchers; a bill can be booked up to a year later.
  const w = Math.min(60, Math.max(15, recon.poWaitDays));
  const rFrom = addDays(start, -w);
  const rTo = addDays(end, w);
  const tFrom = addDays(start, -2 * w);
  const tTo = addDays(end, 365);

  const [cov, lastRun, tl, rec, boLogs, cash, lines] = await Promise.all([
    safe('Tally T05 period', prisma.$queryRaw<{ lo: Date | null; hi: Date | null }[]>(Prisma.sql`SELECT min(voucher_date) AS lo, max(voucher_date) AS hi FROM tl_purchase`), [], warnings),
    prisma.tlLoadRun.aggregate({ where: { reportCode: 'T05', dryRun: false }, _max: { finishedAt: true, startedAt: true } }).catch(() => null),
    safe(
      'Tally T05 vouchers',
      prisma.tlPurchase.findMany({
        where: { voucherDate: { gte: tFrom, lte: tTo } },
        select: { id: true, guid: true, voucherNo: true, voucherDate: true, partyName: true, supplierInvoiceNo: true, orderRef: true, ledgerName: true, itemName: true, narration: true, qty: true, uom: true, amount: true },
      }),
      [],
      warnings,
    ),
    safe(
      'RM receipts',
      prisma.rmReceipt.findMany({
        where: { receiptDate: { gte: rFrom, lte: rTo }, NOT: { receiptNo: { startsWith: BACKFILL_NO_PREFIX, mode: 'insensitive' } } },
        select: {
          id: true, receiptNo: true, receiptDate: true, supplier: true, vendorId: true, invoiceNo: true, indentId: true,
          indent: { select: { supplierPromisedDate: true, indentNo: true } },
          lots: { select: { id: true, sectionKey: true, sectionLabel: true, nos: true, measuredLengthMm: true, wtKg: true, decision: true, indentLineId: true } },
        },
      }),
      [],
      warnings,
    ),
    safe('Bought-out receipts', prisma.editLog.findMany({ where: { tableName: 'bo_indent_lines', fieldName: 'received_qty', createdAt: { gte: rFrom, lte: rTo } }, select: { id: true, recordId: true, oldValue: true, newValue: true, createdAt: true } }), [], warnings),
    safe('Cash buys', prisma.purchaseCashBuy.findMany({ where: { deletedAt: null, status: { not: 'REJECTED' }, buyDate: { gte: rFrom, lte: rTo } } }), [], warnings),
    safe('Purchase orders (indent lines)', purchaseLines({ includeClosed: true }), [] as PLine[], warnings),
  ]);

  // ---- Tally T05 lines
  const tallyLines: MisTallyLine[] = tl.map((p) => ({
    id: String(p.id),
    guid: p.guid,
    voucherNo: p.voucherNo,
    date: ymd(p.voucherDate)!,
    party: p.partyName,
    invoiceNo: p.supplierInvoiceNo,
    orderRef: p.orderRef,
    ledgerName: p.ledgerName,
    itemName: p.itemName,
    narration: p.narration,
    qty: num(p.qty),
    uom: p.uom,
    amount: num(p.amount),
    rm: isRm(p.itemName),
    notSteel: look(p.itemName)?.notSteel ?? false,
    href: tallyHref('tl_purchase', p.id),
  }));

  // ---- RM receipts: kg as the steel check (lot weight, else length × nos × kg/m); rate = the PO / indent line rate
  const lineIds = [...new Set(rec.flatMap((r) => r.lots.map((l) => l.indentLineId).filter((x): x is number => !!x)))];
  const indentIds = [...new Set(rec.map((r) => r.indentId).filter((x): x is number => !!x))];
  const [indentLines, kgpm, vendors] = await Promise.all([
    lineIds.length || indentIds.length
      ? prisma.rmIndentLine.findMany({ where: { OR: [{ id: { in: lineIds } }, { indentId: { in: indentIds } }] }, select: { id: true, indentId: true, sectionKey: true, orderRate: true, deliveryDate: true } })
      : Promise.resolve([]),
    kgPerMOf(rec.flatMap((r) => r.lots.map((l) => l.sectionKey))),
    prisma.partyMaster.findMany({ where: { id: { in: [...new Set(rec.map((r) => r.vendorId).filter((x): x is number => !!x))] } }, select: { id: true, name: true } }),
  ]);
  const lineById = new Map(indentLines.map((l) => [l.id, l]));
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
  const lineOfLot = (r: (typeof rec)[number], l: (typeof rec)[number]['lots'][number]) =>
    (l.indentLineId ? lineById.get(l.indentLineId) : undefined) ??
    indentLines.find((x) => x.indentId === r.indentId && x.sectionKey.toUpperCase() === l.sectionKey.toUpperCase() && x.orderRate !== null) ??
    indentLines.find((x) => x.indentId === r.indentId && x.sectionKey.toUpperCase() === l.sectionKey.toUpperCase());
  const lotKg = (l: (typeof rec)[number]['lots'][number]) => num(l.wtKg) ?? (l.nos * l.measuredLengthMm * (kgpm.get(l.sectionKey) ?? 0)) / 1000;

  const receipts: MisAppReceipt[] = [];
  const grnLots: MisGrnLot[] = [];
  for (const r of rec) {
    const date = ymd(r.receiptDate)!;
    const supplier = r.supplier ?? (r.vendorId ? vendorName.get(r.vendorId) ?? null : null);
    // Tracked by the indent no. only (Puja 11-12-2026, rule 240): the receipt opens the RM indent register filtered to its
    // indent (received lines), never the order page.
    const indentNo = r.indent?.indentNo ?? null;
    const href = indentNo ? indentRegisterHref(indentNo) : '/planning/indent';
    const key = `rc:${r.id}`;
    const parts: MisAppReceipt['parts'] = [];
    for (const l of r.lots) {
      const kg = lotKg(l);
      const line = lineOfLot(r, l);
      grnLots.push({ receiptKey: key, receiptNo: r.receiptNo, date, indentNo, supplier, section: l.sectionLabel ?? l.sectionKey, kg, decision: l.decision, due: ymd(line?.deliveryDate ?? null) ?? ymd(r.indent?.supplierPromisedDate ?? null), href });
      if (l.decision === 'REJECTED') continue; // returned – never billed
      parts.push({ category: steelCategory(familyOfSection(l.sectionKey)), kg, value: lineValue({ kg, qty: null, rate: num(line?.orderRate ?? null), rateUnit: 'KG' }) });
    }
    const kg = parts.reduce((t, p) => t + p.kg, 0);
    if (kg > 0) receipts.push({ kind: 'RM', key, doc: `RM receipt ${r.receiptNo}`, gapDoc: receiptGapDoc({ receiptNo: r.receiptNo, invoiceNo: r.invoiceNo }), date, supplier, invoiceNo: r.invoiceNo, poRef: null, kg, amountRs: null, parts, href });
  }

  // ---- bought-out receipts: each increase of "received to date" (edit_logs) on a line with a Tally PO
  const boIds = [...new Set(boLogs.map((b) => b.recordId))];
  const boLines = boIds.length ? await prisma.boIndentLine.findMany({ where: { id: { in: boIds } }, select: { id: true, description: true, orderedToName: true, orderRef: true, orderRate: true, rateUnit: true, qty: true, orderQty: true, wtKg: true } }) : [];
  const boById = new Map(boLines.map((b) => [b.id, b]));
  for (const g of boLogs) {
    const b = boById.get(g.recordId);
    const inc = (Number(g.newValue) || 0) - (Number(g.oldValue) || 0);
    if (!b || !(inc > 0)) continue;
    const qty = num(b.orderQty) ?? num(b.qty) ?? 0;
    const kg = qty > 0 && num(b.wtKg) !== null ? (num(b.wtKg)! * inc) / qty : 0;
    receipts.push({
      kind: 'BO',
      key: `bo:${g.id}`,
      doc: `Bought-out ${b.description.slice(0, 60)}${b.orderRef ? ` · PO ${b.orderRef}` : ''} · ${inc} received`,
      date: istDay(g.createdAt),
      supplier: b.orderedToName,
      invoiceNo: null,
      poRef: b.orderRef,
      kg,
      amountRs: null,
      parts: [{ category: MIS_CAT.BOUGHT_OUT, kg, value: lineValue({ kg: kg || null, qty: inc, rate: num(b.orderRate), rateUnit: b.rateUnit ?? 'NOS' }) }],
      href: '/purchase/section?v=lines',
    });
  }

  // ---- emergency / small cash buys
  const cashRows: MisCashBuy[] = cash.map((c) => ({ key: `cash:${c.id}`, buyNo: c.buyNo, kind: c.kind, date: ymd(c.buyDate)!, vendor: c.vendorName, items: c.items, amount: num(c.amount) ?? 0, status: c.status }));
  for (const c of cash) {
    const amount = num(c.amount) ?? 0;
    receipts.push({ kind: 'CASH', key: `cash:${c.id}`, doc: `${c.kind === 'EMERGENCY' ? 'Emergency buy' : 'Small cash buy'} ${c.buyNo} · ${c.items.slice(0, 60)}`, date: ymd(c.buyDate)!, supplier: c.vendorName, invoiceNo: null, poRef: null, kg: 0, amountRs: amount, parts: [{ category: cashCategory(c.category), kg: 0, value: amount }], href: '/planning/purchase?x=cash' });
  }

  // ---- POs placed (indent lines with a Tally PO no.) and pending (same list as Purchase orders › Pending as on date)
  const poLines: MisPoLine[] = lines
    .filter((l) => l.ordered && l.poDate)
    .map((l) => ({ key: l.key, src: l.src, indentNo: l.indentNo, tallyPo: l.tallyPo, vendor: l.vendorName, poDate: l.poDate, deliveryDate: l.deliveryDate, item: l.item, kg: l.src === 'RM' ? l.orderedQty : l.kg, qty: l.src === 'RM' ? l.qty : l.orderedQty, qtyUnit: l.qtyUnit, rate: l.rate, rateUnit: l.rateUnit, value: l.value, status: l.status, href: l.src === 'RM' && l.indentNo ? indentRegisterHref(l.indentNo) : '/purchase/section?v=lines' }));
  const pendAsOf = end < today ? end : today;
  const pend = await safe('Pending POs', pendingAsOn(pendAsOf, lines), [], warnings);
  const pendingRows: MisPendingPo[] = pend.map((p) => {
    const bv = poBalanceValue(p.lines.map((l) => ({ src: l.src, balance: l.balance, rate: l.rate, rateUnit: l.rateUnit, kg: l.kg, qty: l.orderedQty })));
    return { tallyPo: p.tallyPo, vendor: p.vendor, poDate: p.poDate, deliveryDate: p.deliveryDate, state: p.state, orderedKg: p.orderedKg, receivedKg: p.receivedKg, balanceKg: p.balanceKg, balanceValue: bv.value, noRateLines: bv.noRateLines, lines: p.lines.length };
  });

  const mis = monthlyPurchaseMis({
    month,
    today,
    tally: { coverage: { from: ymd(cov[0]?.lo ?? null), to: ymd(cov[0]?.hi ?? null) }, lastLoadAt: (lastRun?._max.finishedAt ?? lastRun?._max.startedAt)?.toISOString() ?? null, lines: tallyLines },
    receipts,
    grnLots,
    poLines,
    pending: { asOf: pendAsOf, rows: pendingRows },
    cash: cashRows,
    partyOf: (n) => resolve(n),
    isRm,
    matchDays: recon.poWaitDays,
    qtyTolPct: recon.qtyTolPct,
    lateDays,
    stockFrom,
    closedKeys: new Set([...steelFix].filter(([, s]) => s.state === 'CLOSED').map(([k]) => k)),
  });

  // The purchase-proposal figures (old MIS) only when that flow has data in the month.
  const proposals = await proposalMis(month).catch(() => null);
  return {
    ...mis,
    lateDays,
    matchDays: recon.poWaitDays,
    stockFrom,
    proposals: proposals && (proposals.posProposed > 0 || proposals.received > 0) ? proposals : null,
    warnings,
  };
}
export type PurchaseMonthlyMis = Awaited<ReturnType<typeof purchaseMonthlyMis>>;
