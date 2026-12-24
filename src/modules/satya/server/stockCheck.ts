import 'server-only';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { USABLE_DECISIONS } from '@/modules/rm/columns';
import { galvOverview } from '@/modules/registers/server/galvLots';
import { indentLabeller, orderIdOfIndent } from '@/modules/orders/server/indentLabel';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { normaliseClientName } from '@/lib/orders/clientRef';
import { countFrom, stockFromSetting, summarise, type StockCheckRow, type StockCheckSummary } from '@/lib/satya/stockCheck';
import { recordPhysicalCount } from './physicalStock';
import { steelStock } from './steelStock';
import { scrapYard } from '@/modules/stores/server/scrap';
import { requestStockScrap } from './scrap';

// Stock check over all four groups Management Review counts (Puja 06-12-2026): store bars / offcuts, received steel on
// orders not yet cut, loose cut pieces (all counted physically), and steel at galvanisers / job workers (challan
// balance, never counted). Factory screen: pcs and kg only, no money.

const ymd = (d: Date | null | undefined) => (d ? new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : null);
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export const stockCheckView = cache(async (): Promise<{ rows: StockCheckRow[]; summary: StockCheckSummary; today: string }> => {
  // Speed 24-12-2026: party / fabricated / scrap reads (independent of the lots) start now; rows still added in the same order.
  const partyP = Promise.all([
    galvOverview(false).catch(() => null),
    prisma.outsideChallan.findMany({ select: { direction: true, partyName: true, challanDate: true, lines: { select: { qty: true, weightKg: true } } } }).catch(() => []),
  ]);
  const fabP = Promise.all([steelStock().catch(() => null), scrapYard().catch(() => null)]);
  const [store, lots, cut, kgRows, grades, pend, label, orders, fromRow] = await Promise.all([
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }] }),
    prisma.rmReceiptLot.findMany({
      where: { decision: { in: [...USABLE_DECISIONS] }, receipt: { order: { cancelStatus: null } } },
      select: { id: true, sectionKey: true, sectionLabel: true, measuredLengthMm: true, nos: true, wtKg: true, receipt: { select: { receiptNo: true, receiptDate: true, orderId: true } } },
    }),
    prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 } } }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, label: true } }),
    prisma.stockLotGrade.findMany({ where: { lotType: { in: ['STORE', 'RECEIPT_LOT'] } }, select: { lotType: true, lotId: true, physicalVerificationPending: true, manualReason: true, updatedAt: true } }),
    prisma.approvalRequest.findMany({ where: { type: 'STOCK_SCRAP', status: 'PENDING' }, select: { refTable: true, refId: true } }),
    indentLabeller(),
    prisma.order.findMany({ select: { id: true, poNumber: true, client: true } }),
    // Opening-stock date (acc_settings STEEL_STOCK_FROM, Puja 06-12-2026): only counts from this date verify stock.
    prisma.accSetting.findUnique({ where: { key: 'STEEL_STOCK_FROM' }, select: { textValue: true } }).catch(() => null),
  ]);
  const stockFrom = stockFromSetting(fromRow?.textValue);
  const kgm = new Map(kgRows.map((s) => [s.sectionKey, Number(s.kgPerM)]));
  const secLabel = new Map(kgRows.map((s) => [s.sectionKey, s.label]));
  const orderLabel = new Map(orders.map((o) => [o.id, `PO ${o.poNumber}${o.client ? ` · ${normaliseClientName(o.client) ?? o.client}` : ''}`]));
  const grade = new Map(grades.map((g) => [`${g.lotType}:${g.lotId}`, g]));
  const pending = new Set(pend.map((p) => `${p.refTable}:${p.refId}`));
  const kgOf = (sk: string, len: number | null, pcs: number) => ((len ?? 0) / 1000) * pcs * (kgm.get(sk) ?? 0);
  const rows: StockCheckRow[] = [];

  for (const s of store) {
    const g = grade.get(`STORE:${s.id}`);
    const counted = countFrom(!!g && !g.physicalVerificationPending, ymd(g?.updatedAt), stockFrom);
    rows.push({ group: 'STORE', key: `STORE:${s.id}`, storeId: s.id, section: s.section, lengthMm: s.lengthMm, pcs: s.qty, kg: Math.round(kgOf(s.sectionKey, s.lengthMm, s.qty)), onOrder: label(s.reservedIndentNo), assignedLabel: label(s.reservedIndentNo), factoryOrder: orderIdOfIndent(s.reservedIndentNo) ? worksOrderNo(orderIdOfIndent(s.reservedIndentNo)) : (s.reservedIndentNo ?? null), location: s.location, verified: !!counted, pendingOut: pending.has(`rm_store_stock:${s.id}`), lastCount: counted, since: ymd(s.createdAt), note: s.kind === 'FULL' ? 'Full bars' : 'Offcuts' });
  }

  // Received lots: bars still uncut = lot nos − bars pulled by the cutting cards of that lot.
  // Rule 227: bars used up by an inspection backfill (cut for pieces inspected before) are not uncut stock.
  const { consumedBars, consumedOf } = await import('@/modules/rm/server/lotAllocationRead');
  const [pulled, usedUp] = await Promise.all([
    prisma.productionJob.groupBy({ by: ['sourceId'], where: { sourceType: 'RECEIPT', sourceId: { in: lots.map((l) => l.id) } }, _sum: { barsPulled: true } }).catch(() => []),
    consumedBars(lots.map((l) => l.id)),
  ]);
  const used = new Map(pulled.map((p) => [p.sourceId, p._sum.barsPulled ?? 0]));
  for (const l of lots) {
    const left = l.nos - (used.get(l.id) ?? 0) - consumedOf(usedUp, l.id);
    if (left <= 0) continue;
    const g = grade.get(`RECEIPT_LOT:${l.id}`);
    const short = g?.manualReason?.startsWith('SHORT') ?? false;
    // A grade row alone is not a count (it is also written at receipt grading): counted = verified or a short count.
    const counted = countFrom(!!g && (!g.physicalVerificationPending || short), ymd(g?.updatedAt), stockFrom);
    rows.push({ group: 'ON_ORDER', key: `LOT:${l.id}`, section: l.sectionLabel ?? secLabel.get(l.sectionKey) ?? l.sectionKey, lengthMm: l.measuredLengthMm, pcs: left, kg: Math.round(kgOf(l.sectionKey, l.measuredLengthMm, left)), onOrder: orderLabel.get(l.receipt.orderId) ?? null, factoryOrder: l.receipt.orderId ? worksOrderNo(l.receipt.orderId) : null, location: `Receipt ${l.receipt.receiptNo}`, verified: !!counted && !g!.physicalVerificationPending, pendingOut: short, lastCount: counted, since: ymd(l.receipt.receiptDate), note: short ? g!.manualReason!.replace(/^SHORT\s*/, 'Short: ') : null });
  }

  for (const c of cut) {
    const counted = countFrom(!c.physicalVerificationPending, ymd(c.updatedAt), stockFrom);
    rows.push({ group: 'CUT', key: `CUT:${c.id}`, section: c.sectionLabel ?? secLabel.get(c.sectionKey) ?? c.sectionKey, lengthMm: c.lengthMm, pcs: c.pcs, kg: Math.round(kgOf(c.sectionKey, c.lengthMm, c.pcs)), onOrder: c.fromOrderId ? (orderLabel.get(c.fromOrderId) ?? null) : null, factoryOrder: c.fromOrderId ? worksOrderNo(c.fromOrderId) : null, location: c.location, verified: !!counted, pendingOut: pending.has(`cut_piece_stock:${c.id}`), lastCount: counted, since: ymd(c.createdAt), note: c.markNo ? `Mark ${c.markNo}` : null });
  }

  // At parties: galvanisers' black due (lots / challans) + outside job workers OUT − IN.
  const [galv, outside] = await partyP;
  for (const b of galv?.balances ?? []) {
    if (b.blackDueKg < 1) continue;
    rows.push({ group: 'AT_PARTY', key: `PARTY:G:${b.party}`, section: 'Black steel for galvanising', lengthMm: null, pcs: 0, kg: Math.round(b.blackDueKg), onOrder: null, location: b.party, verified: false, pendingOut: false, lastCount: null, since: null, note: `Challan balance: sent ${Math.round(b.blackSentKg)} kg, returned ${Math.round(b.blackReturnedKg)} kg (${b.openLots} open lot(s)) – confirm with the galvaniser's statement` });
  }
  const op = new Map<string, { pcs: number; kg: number; last: string | null }>();
  for (const c of outside) {
    const cur = op.get(c.partyName) ?? { pcs: 0, kg: 0, last: null };
    const sign = c.direction === 'OUT' ? 1 : -1;
    for (const l of c.lines) {
      cur.pcs += sign * l.qty;
      cur.kg += sign * (l.weightKg ? Number(l.weightKg) : 0);
    }
    const d = ymd(c.challanDate);
    if (c.direction === 'OUT' && d && (!cur.last || d > cur.last)) cur.last = d;
    op.set(c.partyName, cur);
  }
  for (const [party, v] of op) {
    if (v.pcs <= 0) continue;
    rows.push({ group: 'AT_PARTY', key: `PARTY:O:${party}`, section: 'Pieces for outside job work', lengthMm: null, pcs: v.pcs, kg: Math.max(0, Math.round(v.kg)), onOrder: null, location: party, verified: false, pendingOut: false, lastCount: null, since: v.last, note: `Challan balance (OUT − IN)${v.kg <= 0 ? ' – challans without weight' : ''}` });
  }
  // Fabricated pieces (in process / finished, not dispatched) and the scrap yard: still stock in Tally (book figures).
  const [sum, yard] = await fabP;
  for (const r of sum?.rows ?? []) {
    if (!['CUT_ASSIGNED', 'READY', 'FOR_MODIFICATION'].includes(r.group) || !(r.kg > 0)) continue;
    rows.push({ group: 'FAB', key: `FAB:${r.key}`, section: r.section, lengthMm: r.lengthMm, pcs: r.pcs, kg: Math.round(r.kg), onOrder: r.poNumber ? `PO ${r.poNumber}${r.party ? ` · ${r.party}` : ''}` : null, factoryOrder: r.orderId ? worksOrderNo(r.orderId) : null, location: null, verified: false, pendingOut: false, lastCount: null, since: null, note: [r.markNo && `Mark ${r.markNo}`, r.stage].filter(Boolean).join(' · ') || null });
  }
  if (yard && yard.yardKg >= 1) rows.push({ group: 'SCRAP', key: 'SCRAP:YARD', section: 'Process scrap', lengthMm: null, pcs: 0, kg: Math.round(yard.yardKg), onOrder: null, location: 'Scrap yard', verified: false, pendingOut: false, lastCount: null, since: null, note: `Booked ${Math.round(yard.bookedKg)} kg − sold ${Math.round(yard.soldKg)} kg` });
  const t = today();
  return { rows, summary: summarise(rows, t, stockFrom), today: t };
});

/**
 * Physical count of one row of any physical group. Store rows: as before (short = Head Office request, also on an
 * order). Received lots: equal = verified; short = stays in the gap "short N pcs – Head Office to decide" (supplier
 * short supply / used without an entry). Cut pieces: equal = verified; short = Head Office request (not available).
 */
export async function recordStockCount(key: string, foundQty: number, user: AuthUser): Promise<string> {
  const [kind, idS] = key.split(':');
  const id = Number(idS);
  if (!Number.isInteger(id) || id <= 0) throw new UserError('Stock row missing.');
  if (!Number.isInteger(foundQty) || foundQty < 0) throw new UserError('Found pieces must be a whole number (0 or more).');
  if (kind === 'STORE') return recordPhysicalCount(id, foundQty, user);
  const view = await stockCheckView();
  const row = view.rows.find((r) => r.key === key);
  if (!row) throw new UserError('This stock row is no longer in the list – refresh.');
  if (foundQty > row.pcs) throw new UserError(`More found than the book (${row.pcs}) – add the extra pieces with "Add found stock".`);
  const missing = row.pcs - foundQty;
  if (kind === 'LOT') {
    const data = { physicalVerificationPending: missing > 0, manualReason: missing > 0 ? `SHORT ${missing} pcs (found ${foundQty} of ${row.pcs} on ${today()} by ${user.name}) – Head Office to decide` : null, updatedByName: user.name, updatedAt: new Date() };
    await prisma.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'RECEIPT_LOT', lotId: id } }, create: { lotType: 'RECEIPT_LOT', lotId: id, ...data }, update: data });
    await prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: id, fieldName: 'physical count', oldValue: `book ${row.pcs} (uncut)`, newValue: `found ${foundQty}`, ...auditUser(user) } });
    return missing ? `${row.section}: ${foundQty} of ${row.pcs} found – ${missing} pcs short, kept in the gap for Head Office (${row.factoryOrder ?? 'order'}).` : `${row.section}: ${foundQty} pcs found – verified.`;
  }
  if (kind === 'CUT') {
    await prisma.cutPieceStock.update({ where: { id }, data: { physicalVerificationPending: false, updatedAt: new Date() } });
    await prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: id, fieldName: 'physical count', oldValue: `book ${row.pcs}`, newValue: `found ${foundQty}`, ...auditUser(user) } });
    if (!missing) return `${row.section}: ${foundQty} pcs found – verified.`;
    await requestStockScrap({ source: 'CUT_PIECE', stockId: id, pcs: missing, outReason: 'NOT_FOUND', reason: `Physical count ${foundQty} of ${row.pcs} – ${missing} pcs not physically available` }, user);
    return `${row.section}: ${foundQty} of ${row.pcs} found – ${missing} pcs sent to Head Office as not physically available.`;
  }
  throw new UserError('Steel at galvanisers / job workers is not counted here – it comes from the challan balance.');
}
