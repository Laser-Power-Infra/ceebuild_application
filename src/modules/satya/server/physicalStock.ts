import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { familyOf, pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { saveStoreStock } from '@/modules/rm/server/storeStock';
import { requestStockScrap } from './scrap';
import { requestAllocation } from './openStock';

// Physical stock for the factory (Puja / user 04-12-2026):
// - The view starts from the opening stock as on 28-11-2026 (app store stock; ERP stock is not shown to the factory).
//   Until Satya enters the physical count of a row, its book-vs-physical gap stays visible.
// - Found stock is added as Cut or Uncut (audit trail); it starts free – assigning it to an order is only a proposal
//   that Puja approves (stock allocation request).
// - Physical stock is never deleted by the factory: Scrap / Rusted / Wrong stock (not physically available) go to
//   Head Office for approval (approval_requests STOCK_SCRAP), then leave the stock.
// - Stock value is traced back to its order (reserved IND-<order>-...) at the section's Costing Master RM rate.

/** Opening stock date (user 04-12-2026: "view of stock as on 28th Nov as opening stock"). */
export const OPENING_STOCK_DATE = '2026-11-28';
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
  const out = new Set(pending.map((p) => p.refId));
  const rows: PhysicalRow[] = stock.map((s) => ({
    id: s.id,
    section: s.section,
    sectionKey: s.sectionKey,
    lengthMm: s.lengthMm,
    bookQty: s.qty,
    kind: s.kind === 'FULL' ? 'UNCUT' : 'CUT',
    location: s.location,
    assignedTo: s.reservedIndentNo,
    verified: verified.has(s.id),
    outPending: out.has(s.id),
    opening: s.createdAt <= openingCutoff,
  }));
  const gap = rows.filter((r) => r.opening && !r.verified);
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
  if (s.reservedIndentNo) return `${s.section} ${s.lengthMm} mm: ${missing} pcs short on an assigned row – Puja releases it first, then mark it not available.`;
  await requestStockScrap({ source: 'STORE_OFFCUT', stockId, pcs: missing, outReason: 'NOT_FOUND', reason: `Physical count ${foundQty} of ${s.qty} – ${missing} pcs not physically available` }, user);
  return `${s.section} ${s.lengthMm} mm: ${foundQty} of ${s.qty} found – ${missing} pcs sent to Head Office as not physically available.`;
}

/** Stock found within the premises: Cut or Uncut, free; optional proposal to assign it to an order (Puja approves). */
export async function addFoundStock(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  const kind = String(input.kind) === 'UNCUT' ? 'FULL' : 'OFFCUT';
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
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, client: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }] });
  return orders.map((o) => ({ id: o.id, poNumber: o.poNumber, label: `${o.poNumber}${o.client ? ` · ${o.client}` : ''} – ${o.createdAt > openingCutoff ? 'placed by HO' : 'past open order (Tally)'}` }));
}
