import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { familyOf, pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { saveStoreStock } from '@/modules/rm/server/storeStock';
import { requestStockScrap } from './scrap';
import { requestAllocation } from './openStock';
import { clientLabel } from '@/lib/orders/clientRef';
import { foundRowProblems, foundStageOf, isRmStage } from '@/lib/stores/foundStock';
import { addFoundWip } from '@/modules/stores/server/wip';
import { indentLabel, indentLabeller } from '@/modules/orders/server/indentLabel';

// Physical stock for the factory (Puja / user 04-12-2026):
// - The view starts from the opening stock as on 28-11-2026 (app store stock; ERP stock is not shown to the factory).
//   Until Satya enters the physical count of a row, its book-vs-physical gap stays visible.
// - Found stock is added as Cut or Uncut (audit trail); it starts free – assigning it to an order is only a proposal
//   that Puja approves (stock allocation request).
// - Physical stock is never deleted by the factory: Scrap / Rusted / Wrong stock (not physically available) go to
//   Head Office for approval (approval_requests STOCK_SCRAP), then leave the stock.
// - Stock value is traced back to its order (reserved IND-<order>-...) at the section's Costing Master RM rate.

/** Opening stock (user 04-12-2026): stock as on 27-11-2026 is the opening stock of 01-12-2026. */
export const OPENING_STOCK_DATE = '2026-11-27';
/** First day of live entries after the opening stock. */
export const LIVE_FROM_DATE = '2026-12-01';
const openingCutoff = new Date(`${OPENING_STOCK_DATE}T23:59:59+05:30`);

export interface PhysicalRow {
  id: number;
  section: string;
  sectionKey: string;
  lengthMm: number;
  bookQty: number;
  kind: 'CUT' | 'UNCUT';
  location: string | null;
  assignedTo: string | null;
  verified: boolean;
  outPending: boolean;
  opening: boolean;
}

/** Store stock rows with the physical-check state; opening rows (on or before 28-11) first. */
export async function physicalStockView(): Promise<{ rows: PhysicalRow[]; gapRows: number; gapPcs: number }> {
  const stock = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, orderBy: [{ createdAt: 'asc' }, { sectionKey: 'asc' }, { lengthMm: 'desc' }] });
  const [grades, pending] = await Promise.all([
    prisma.stockLotGrade.findMany({ where: { lotType: 'STORE', lotId: { in: stock.map((s) => s.id) } }, select: { lotId: true, physicalVerificationPending: true } }),
    prisma.approvalRequest.findMany({ where: { type: 'STOCK_SCRAP', status: 'PENDING', refTable: 'rm_store_stock' }, select: { refId: true } }),
  ]);
  const verified = new Set(grades.filter((g) => !g.physicalVerificationPending).map((g) => g.lotId));
  const label = await indentLabeller();
  const out = new Set(pending.map((p) => p.refId));
  const rows: PhysicalRow[] = stock.map((s) => ({
    id: s.id,
    section: s.section,
    sectionKey: s.sectionKey,
    lengthMm: s.lengthMm,
    bookQty: s.qty,
    kind: s.kind === 'FULL' ? 'UNCUT' : 'CUT',
    location: s.location,
    assignedTo: label(s.reservedIndentNo),
    verified: verified.has(s.id),
    outPending: out.has(s.id),
    opening: s.createdAt <= openingCutoff,
  }));
  // A short count waiting for Head Office stays in the gap until approved (Puja 06-12-2026).
  const gap = rows.filter((r) => (r.opening && !r.verified) || r.outPending);
  return { rows, gapRows: gap.length, gapPcs: gap.reduce((t, r) => t + r.bookQty, 0) };
}

/**
 * Satya's physical count of one row. Equal = verified. Less = the rest is verified and the missing pieces go to
 * Head Office as "Wrong stock – physically not available" (nothing is deleted here). More = use "Add found stock".
 */
export async function recordPhysicalCount(stockId: number, foundQty: number, user: AuthUser): Promise<string> {
  const s = await prisma.rmStoreStock.findUnique({ where: { id: stockId } });
  if (!s || !s.active) throw new UserError('Stock row not found.');
  if (!Number.isInteger(foundQty) || foundQty < 0) throw new UserError('Found pieces must be a whole number (0 or more).');
  if (foundQty > s.qty) throw new UserError(`More found than the book (${s.qty}) – add the extra pieces with "Add found stock".`);
  await prisma.$transaction(async (tx) => {
    const data = { physicalVerificationPending: false, updatedByName: user.name, updatedAt: new Date() };
    await tx.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'STORE', lotId: stockId } }, create: { lotType: 'STORE', lotId: stockId, ...data }, update: data });
    await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: stockId, fieldName: 'physical count', oldValue: `book ${s.qty}`, newValue: `found ${foundQty}`, ...auditUser(user) } });
  });
  const missing = s.qty - foundQty;
  if (!missing) return `${s.section} ${s.lengthMm} mm: ${foundQty} pcs found – verified.`;
  // Puja 06-12-2026: also on an assigned row – the request is flagged "on order <PO · party>"; on approval the order's
  // reservation of those bars is released and its plan re-run.
  const onOrder = s.reservedIndentNo ? await indentLabel(s.reservedIndentNo) : null;
  await requestStockScrap({ source: 'STORE_OFFCUT', stockId, pcs: missing, outReason: 'NOT_FOUND', reason: `Physical count ${foundQty} of ${s.qty} – ${missing} pcs not physically available` }, user);
  return `${s.section} ${s.lengthMm} mm: ${foundQty} of ${s.qty} found – ${missing} pcs sent to Head Office as not physically available${onOrder ? ` (on order ${onOrder})` : ''}.`;
}

/** Stock found within the premises: Cut or Uncut, free; optional proposal to assign it to an order (Puja approves). */
export async function addFoundStock(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  // Puja 05-12-2026: the production stage replaces Cut / Uncut; after cutting the piece is semi-finished / finished.
  const stage = foundStageOf(input.stage ?? input.kind);
  if (!stage) throw new UserError('Choose the production stage (Full bar / Cut / … / Finished).');
  if (!isRmStage(stage)) {
    const lengthMm = Number(input.lengthMm);
    const pcs = Number(input.qty);
    const bad = foundRowProblems({ section: String(input.section ?? '').trim(), lengthMm: Number.isFinite(lengthMm) ? lengthMm : null, pcs: Number.isFinite(pcs) ? pcs : null, stage, stageRaw: String(input.stage ?? '') });
    if (bad.length) throw new UserError(bad.join('; '));
    const orderId = Number(input.proposeOrderId) || 0;
    const po = orderId ? (await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } }))?.poNumber : null;
    return addFoundWip({ section: String(input.section), lengthMm, pcs, stage, location: String(input.location ?? '').trim() || null, markNo: String(input.markNo ?? '').trim() || null, note: String(input.note ?? '').trim() || null, proposal: po ? `proposed for PO ${po} (Puja approves)` : null }, user);
  }
  const kind = stage === 'UNCUT' ? 'FULL' : 'OFFCUT';
  const note = `Found in premises (${user.name})${String(input.note ?? '').trim() ? ` – ${String(input.note).trim()}` : ''}`.slice(0, 300);
  await saveStoreStock({ section: input.section, lengthMm: input.lengthMm, qty: input.qty, kind, location: input.location, note }, user);
  const orderId = Number(input.proposeOrderId) || 0;
  if (!orderId) return `Added (${kind === 'FULL' ? 'uncut' : 'cut'}, free).`;
  try {
    await requestAllocation(orderId, `Found stock proposed for this order by ${user.name}`, user);
    return `Added (${kind === 'FULL' ? 'uncut' : 'cut'}). Assignment to the order proposed – Puja approves.`;
  } catch (e) {
    return `Added (${kind === 'FULL' ? 'uncut' : 'cut'}, free). Assignment not proposed: ${(e as Error).message}`;
  }
}

/** Stock value traced back to its order (IND-<order>-… reservation), at the section's Costing Master RM rate of today. */
export async function stockValueByOrder(): Promise<{ rows: { orderId: number | null; poNumber: string; kg: number; value: number | null; rateNote: string }[]; totalKg: number; totalValue: number }> {
  const [stock, rates] = await Promise.all([prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } } }), allRates()]);
  const kgm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(stock.map((s) => s.sectionKey))] } }, select: { sectionKey: true, kgPerM: true } })).map((m) => [m.sectionKey, m.kgPerM.toNumber()]));
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const orderIdOf = (ind: string | null) => {
    const n = Number(String(ind ?? '').split('-')[1]);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const by = new Map<number | null, { kg: number; value: number; unpriced: boolean }>();
  for (const s of stock) {
    const kg = ((s.lengthMm / 1000) * s.qty * (kgm.get(s.sectionKey) ?? 0));
    const fam = familyOf(s.sectionKey);
    const rate = fam ? pickRate(rates, 'RM_RATE', fam, today, false) : null;
    const k = orderIdOf(s.reservedIndentNo);
    const c = by.get(k) ?? { kg: 0, value: 0, unpriced: false };
    c.kg += kg;
    if (rate) c.value += kg * rate.value;
    else c.unpriced = true;
    by.set(k, c);
  }
  const ids = [...by.keys()].filter((x): x is number => x !== null);
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
  const rows = [...by.entries()]
    .map(([orderId, c]) => ({ orderId, poNumber: orderId ? (orders.get(orderId) ?? `Order #${orderId}`) : 'Free (no order)', kg: Math.round(c.kg * 10) / 10, value: c.value ? Math.round(c.value) : null, rateNote: c.unpriced ? 'some sections have no RM rate in the Costing Master' : 'Costing Master RM rate (no PO rate on old stock)' }))
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  return { rows, totalKg: Math.round(rows.reduce((t, r) => t + r.kg, 0) * 10) / 10, totalValue: rows.reduce((t, r) => t + (r.value ?? 0), 0) };
}

/**
 * Orders the factory may pick (user 04-12-2026): until Tally data is live, the orders marked as placed by HO after
 * the cut-off date, plus the past open orders as they stand (Tally); any gap with Tally is settled by Accounts.
 */
export async function hoOrderList(): Promise<{ id: number; poNumber: string; label: string }[]> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }] });
  return orders.map((o) => ({ id: o.id, poNumber: o.poNumber, label: `${o.poNumber}${o.client ? ` · ${clientLabel(o)}` : ''} – ${o.createdAt > openingCutoff ? 'placed by HO' : 'past open order (Tally)'}` }));
}

// ---------------------------------------------------------------- bars / offcuts used by entries (user 04-12-2026)

export interface BarUseRow {
  cardId: number;
  cardNo: string;
  cardDate: string;
  section: string;
  sectionKey: string;
  barLengthMm: number;
  source: string;
  piecesCut: number;
  piecesPerBar: number;
  barsUsed: number;
  stockId: number | null;
  bookBefore: number | null;
  bookAfter: number | null;
  done: boolean;
  note: string | null;
}

/**
 * Cutting entries since LIVE_FROM_DATE on cards whose bars come from old stock / offcuts: bars actually used =
 * ceil(pieces cut ÷ pieces per bar of the card's pattern), matched to the store row of the same section and bar length.
 * Dry run lists the proposal; apply (Admin) deducts the bars once per card (edit_logs marker "used by card <no>").
 */
export async function barsUsedByEntries(apply: boolean, user: AuthUser | null): Promise<BarUseRow[]> {
  if (apply && !isAdminRole(user?.role)) throw new UserError('Only an Admin marks the bars as used (after checking the list).');
  const since = new Date(`${LIVE_FROM_DATE}T00:00:00+05:30`);
  const ents = await prisma.cardEntry.findMany({ where: { operation: { in: ['CROPPING', 'SHEARING'] }, enteredAt: { gte: since }, cardLineId: { not: null } }, select: { cardLineId: true, qtyMade: true } });
  const lines = await prisma.planCardLine.findMany({ where: { id: { in: [...new Set(ents.map((e) => e.cardLineId!))] } }, select: { id: true, cardId: true } });
  const cardOf = new Map(lines.map((l) => [l.id, l.cardId]));
  const cutBy = new Map<number, number>();
  for (const e of ents) {
    const cid = cardOf.get(e.cardLineId!);
    if (cid) cutBy.set(cid, (cutBy.get(cid) ?? 0) + e.qtyMade);
  }
  const cards = await prisma.planCard.findMany({
    where: { id: { in: [...cutBy.keys()] } },
    select: { id: true, cardNo: true, cardDate: true, sectionKey: true, sectionLabel: true, barLengthMm: true, barsUsed: true, pieces: true, planLine: { select: { source: true } } },
    orderBy: { id: 'asc' },
  });
  const doneLogs = await prisma.editLog.findMany({ where: { tableName: 'rm_store_stock', fieldName: 'used by entries' }, select: { newValue: true } });
  const doneCards = new Set(doneLogs.map((l) => /used by card (\S+)/.exec(l.newValue ?? '')?.[1]).filter(Boolean) as string[]);
  const out: BarUseRow[] = [];
  for (const c of cards) {
    const src = String(c.planLine?.source ?? '').toLowerCase();
    if (!src.includes('old stock') && !src.includes('offcut')) continue;
    const cut = cutBy.get(c.id) ?? 0;
    const perBar = c.barsUsed && c.pieces ? Math.max(1, Math.floor(c.pieces / c.barsUsed)) : 0;
    const bars = perBar ? Math.ceil(cut / perBar) : 0;
    const done = doneCards.has(c.cardNo);
    const st = await prisma.rmStoreStock.findFirst({ where: { active: true, sectionKey: c.sectionKey, lengthMm: c.barLengthMm, qty: { gt: 0 } }, orderBy: [{ createdAt: 'asc' }] });
    const row: BarUseRow = {
      cardId: c.id, cardNo: c.cardNo, cardDate: c.cardDate.toISOString().slice(0, 10), section: c.sectionLabel ?? c.sectionKey, sectionKey: c.sectionKey, barLengthMm: c.barLengthMm, source: c.planLine?.source ?? '–',
      piecesCut: cut, piecesPerBar: perBar, barsUsed: bars, stockId: st?.id ?? null, bookBefore: st?.qty ?? null, bookAfter: st ? Math.max(0, st.qty - bars) : null, done,
      note: done ? 'already marked used' : !perBar ? 'pieces per bar not known on the card – check by hand' : !st ? 'no stock row of this section and length – already used up or entered under another length' : st.qty < bars ? `book has only ${st.qty} bar(s)` : null,
    };
    if (apply && !done && st && bars > 0) {
      const n = await prisma.$transaction((tx) => consumeBarsForCard(tx, c.id, user!.name));
      row.done = true;
      row.note = `marked used now (${n} bar(s))`;
    }
    out.push(row);
  }
  return out;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Bars used by a card's cutting (user 04-12-2026: "a cutting entry takes the bars off stock, marked against the order").
 * Bars needed = ceil(pieces cut on the card ÷ pieces per bar of its pattern); the part not yet deducted is taken off
 * the store row (the order's reserved bars first, else old stock / offcut of the same section and bar length) and
 * logged "N bar(s) used by card <no> for <PO>". Bars from a new RM receipt are followed on the RM lot, not here.
 * Idempotent: what a card already used is read back from the log. Returns the bars deducted now.
 */
export async function consumeBarsForCard(tx: Tx, cardId: number, byName: string): Promise<number> {
  const c = await tx.planCard.findUnique({ where: { id: cardId }, select: { id: true, cardNo: true, sectionKey: true, barLengthMm: true, barsUsed: true, pieces: true, planLine: { select: { source: true } }, lines: { select: { id: true, orderId: true, poNumber: true } } } });
  if (!c || !c.barsUsed || !c.pieces) return 0;
  const src = String(c.planLine?.source ?? '').toLowerCase();
  if (!src.includes('old stock') && !src.includes('offcut')) return 0;
  const lineIds = c.lines.map((l) => l.id);
  const cut = await tx.cardEntry.aggregate({ where: { cardLineId: { in: lineIds }, operation: { in: ['CROPPING', 'SHEARING'] } }, _sum: { qtyMade: true } });
  const perBar = Math.max(1, Math.floor(c.pieces / c.barsUsed));
  const need = Math.ceil((cut._sum.qtyMade ?? 0) / perBar);
  const logs = await tx.editLog.findMany({ where: { tableName: 'rm_store_stock', fieldName: 'used by entries', newValue: { contains: `used by card ${c.cardNo} ` } }, select: { newValue: true } });
  const already = logs.reduce((t, l) => t + (Number(/(\d+) bar\(s\) used by card/.exec(l.newValue ?? '')?.[1]) || 0), 0);
  let todo = need - already;
  if (todo <= 0) return 0;
  const orderIds = [...new Set(c.lines.map((l) => l.orderId))];
  const po = [...new Set(c.lines.map((l) => l.poNumber))].join(', ');
  // Puja 07-12-2026: rows waiting for delete approval are on hold – never cut.
  const delHeld = await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(tx, 'STORE_STOCK');
  const rows = await tx.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, sectionKey: c.sectionKey, lengthMm: c.barLengthMm, ...(delHeld.length ? { id: { notIn: delHeld } } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const mine = (r: (typeof rows)[number]) => orderIds.some((o) => String(r.reservedIndentNo ?? '').startsWith(`IND-${o}-`));
  const ordered = [...rows.filter(mine), ...rows.filter((r) => !r.reservedIndentNo)];
  let taken = 0;
  for (const r of ordered) {
    if (todo <= 0) break;
    const n = Math.min(todo, r.qty);
    await tx.rmStoreStock.update({ where: { id: r.id }, data: { qty: r.qty - n, active: r.qty - n > 0, updatedByName: byName } });
    await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: r.id, fieldName: 'used by entries', oldValue: String(r.qty), newValue: `${r.qty - n} – ${n} bar(s) used by card ${c.cardNo} for ${po}`.slice(0, 500), userName: byName } });
    todo -= n;
    taken += n;
  }
  return taken;
}
