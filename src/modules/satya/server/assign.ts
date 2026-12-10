import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { createApprovalRequest } from '@/modules/approvalRequests/server';
import { getPlanSettings } from '@/modules/settings/server';
import { assignedIndentNo, assignedOrderId, netOpenByBars, reservationOrderId } from '@/lib/stores/stockReservation';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';

// Assign a free / unassigned stock row to an order (user 04-12-2026). The factory picks the order from the orders that
// can use the piece (with pieces per bar and scrap %, higher scrap allowed); Puja approves first (approval_requests
// STOCK_ASSIGN). While the request is pending the row is HELD: no daily plan, production card or production entry can
// use it (heldStockIds is excluded wherever free store stock is picked). Approved = reserved to the order (IND-<order>-STOCK).

type Db = Pick<typeof prisma, 'approvalRequest'>;

/** Store stock rows held by a pending STOCK_ASSIGN request or a pending entry delete (Puja 07-12-2026: on hold, never free). */
export async function heldStockIds(db: Db = prisma): Promise<number[]> {
  const rs = await db.approvalRequest.findMany({ where: { type: { in: ['STOCK_ASSIGN', 'ENTRY_DELETE'] }, status: { in: ['PENDING', 'APPLYING'] }, refTable: 'rm_store_stock' }, select: { refId: true } });
  return rs.map((r) => r.refId).filter((x): x is number => !!x);
}

/** The stock row; an assigned row only for a reassignment (user 04-12-2026: every assigned stock can be reassigned, management approves). */
async function freeRow(stockId: number, allowAssigned = false) {
  const s = await prisma.rmStoreStock.findUnique({ where: { id: stockId } });
  if (!s || !s.active || s.qty <= 0) throw new UserError('This stock row is no longer in the store.');
  if (s.reservedIndentNo && !allowAssigned) throw new UserError('This stock is already assigned to an order – use Reassign.');
  // Puja 07-12-2026: a row waiting for delete approval is on hold – never assigned.
  const del = await prisma.approvalRequest.findFirst({ where: { type: 'ENTRY_DELETE', status: { in: ['PENDING', 'APPLYING'] }, refTable: 'rm_store_stock', refId: stockId }, select: { id: true } });
  if (del) throw new UserError(`This stock is on hold – delete pending approval (#${del.id}).`);
  return s;
}
const orderOfIndent = reservationOrderId;

export interface AssignCandidate {
  orderId: number;
  poNumber: string;
  client: string | null;
  openPcs: number;
  piecesPerBar: number;
  scrapPct: number;
  lengths: number[];
}

/** Orders that can use this row: open pieces of the same section that fit the length; pieces per bar and scrap % (first fit, longest first). */
export async function assignCandidates(stockId: number): Promise<{ row: { id: number; section: string; lengthMm: number; qty: number; assignedTo: string | null }; candidates: AssignCandidate[] }> {
  const s = await freeRow(stockId, true);
  const current = orderOfIndent(s.reservedIndentNo);
  const st = await getPlanSettings();
  const { openDemand } = await import('@/modules/production/server/dailyPlan');
  // Full open quantity (Puja 09-12-2026): the forming first-off limit is for cutting, not for reserving bars.
  const { lines } = await openDemand(prisma, s.sectionKey, null, null, undefined, { ungated: true });
  const usable = s.lengthMm - st.endAllowanceMm;
  const by = new Map<number, { poNumber: string; client: string | null; pieces: { len: number; open: number }[] }>();
  for (const d of lines) {
    if (d.lengthMm > usable || d.orderId === current) continue;
    const c = by.get(d.orderId) ?? { poNumber: d.poNumber, client: d.client, pieces: [] };
    c.pieces.push({ len: d.lengthMm, open: d.open });
    by.set(d.orderId, c);
  }
  // Puja 09-12-2026: bars of this section already assigned to an order (IND-<order>-STOCK, not yet cut) cover its
  // open pieces first – openDemand does not see them, so without this the same pieces were covered twice.
  const assignedRows = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, sectionKey: s.sectionKey, reservedIndentNo: { endsWith: '-STOCK' }, id: { not: s.id } }, select: { reservedIndentNo: true, lengthMm: true, qty: true } });
  const barsOf = new Map<number, { lengthMm: number; qty: number }[]>();
  for (const r of assignedRows) {
    const o = assignedOrderId(r.reservedIndentNo);
    if (o) barsOf.set(o, [...(barsOf.get(o) ?? []), { lengthMm: r.lengthMm, qty: r.qty }]);
  }
  const candidates: AssignCandidate[] = [];
  for (const [orderId, c] of by) {
    const left = netOpenByBars(c.pieces, barsOf.get(orderId) ?? [], st.endAllowanceMm, st.kerfMm);
    c.pieces = left.map((p) => ({ ...p }));
    let rem = usable;
    let n = 0;
    for (const p of left) {
      while (p.open > 0 && rem >= p.len + (n ? st.kerfMm : 0)) {
        rem -= p.len + (n ? st.kerfMm : 0);
        p.open--;
        n++;
      }
    }
    if (!n) continue;
    candidates.push({ orderId, poNumber: c.poNumber, client: c.client, openPcs: c.pieces.reduce((t, p) => t + p.open, 0), piecesPerBar: n, scrapPct: Math.round(((s.lengthMm - (usable - rem)) / s.lengthMm) * 1000) / 10, lengths: [...new Set(c.pieces.map((p) => p.len))].sort((a, b) => b - a) });
  }
  return { row: { id: s.id, section: s.section, lengthMm: s.lengthMm, qty: s.qty, assignedTo: s.reservedIndentNo ? await (await import('@/modules/orders/server/indentLabel')).indentLabel(s.reservedIndentNo) : null }, candidates: candidates.sort((a, b) => a.scrapPct - b.scrapPct) };
}

/** The factory asks to assign the row (all or some bars) to an order; Puja approves. The row is held meanwhile. */
export async function requestStockAssign(input: { stockId: number; orderId: number; pcs?: number; reason?: string }, user: AuthUser) {
  const s = await freeRow(input.stockId, true);
  const pcs = input.pcs ? Math.floor(input.pcs) : s.qty;
  if (!(pcs > 0) || pcs > s.qty) throw new UserError(`Pieces must be 1 to ${s.qty}.`);
  const { candidates } = await assignCandidates(s.id);
  const c = candidates.find((x) => x.orderId === input.orderId);
  if (!c) throw new UserError('This order has no open piece of this section that fits this length.');
  return createApprovalRequest(
    {
      type: 'STOCK_ASSIGN',
      orderId: input.orderId,
      reason: input.reason?.trim() || `${s.reservedIndentNo ? `Reassign from ${await (await import('@/modules/orders/server/indentLabel')).indentLabel(s.reservedIndentNo)}:` : 'Free stock'} ${s.section} ${s.lengthMm} mm × ${pcs} proposed for ${c.poNumber}: ${c.piecesPerBar} pcs per bar, scrap ${c.scrapPct} %`,
      payload: { source: 'STORE_OFFCUT', stockId: s.id, fromIndent: s.reservedIndentNo, pcs, section: s.section, lengthMm: s.lengthMm, poNumber: c.poNumber, piecesPerBar: c.piecesPerBar, scrapPct: c.scrapPct },
    },
    user,
  );
}

/** On Puja's approval: the bars are reserved to the order (split the row when only some bars are assigned). */
export async function applyStockAssign(orderId: number, p: Record<string, unknown>, remark: string, admin: AuthUser): Promise<string> {
  const s = await freeRow(Number(p.stockId), true);
  if ((s.reservedIndentNo ?? null) !== ((p.fromIndent as string | null) ?? null)) throw new UserError('The stock changed since the request (assigned / reassigned meanwhile) – ask again.');
  const pcs = Math.min(Number(p.pcs) || s.qty, s.qty);
  const ind = assignedIndentNo(orderId);
  let splitNote = '';
  await prisma.$transaction(async (tx) => {
    if (pcs === s.qty) {
      await tx.rmStoreStock.update({ where: { id: s.id }, data: { reservedIndentNo: ind, updatedByName: admin.name } });
    } else {
      await tx.rmStoreStock.update({ where: { id: s.id }, data: { qty: s.qty - pcs, updatedByName: admin.name } });
      await tx.rmStoreStock.create({ data: { section: s.section, sectionKey: s.sectionKey, lengthMm: s.lengthMm, qty: pcs, kind: s.kind, location: s.location, note: `Assigned from stock row #${s.id}`, reservedIndentNo: ind, createdByName: admin.name, updatedByName: admin.name } });
    }
    await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: s.id, fieldName: 'reserved_indent_no', oldValue: s.reservedIndentNo, newValue: `${pcs} bar(s) to ${ind} (approved: ${remark})`.slice(0, 500), ...auditUser(admin) } });
    // Backlog 3.10 (Puja 08-12-2026): the request carries an indent line – only these bars of it become From stock.
    if (Number(p.indentLineId) > 0) {
      const { applyIndentLineSplit } = await import('@/modules/rm/server/indentSplit');
      splitNote = await applyIndentLineSplit(tx, Number(p.indentLineId), pcs, `Store row #${s.id} (${ind})`, admin);
    }
  });
  autoPartDrawingsOnEvent({ kind: 'STOCK_ALLOCATED', orderId, status: 'RESERVED' }); // backlog 1.9: after the commit
  const { generateProductionPlan } = await import('@/modules/production/server/jobs');
  await generateProductionPlan(orderId, admin, 'INCREMENTAL').catch(() => null);
  return `${pcs} bar(s) ${s.section} ${s.lengthMm} mm assigned to the order (${ind}).${splitNote ? ` ${splitNote}` : ''}`;
}

export interface AutoAssignRow {
  stockId: number;
  section: string;
  lengthMm: number;
  bars: number;
  poNumber: string | null;
  piecesPerBar: number | null;
  scrapPct: number | null;
  note: string;
}

/**
 * Auto-assign free store stock (Puja 07-12-2026: "kuch naya stock dala h satya ne usko auto assign kro"). Every free
 * row (active, not assigned, not "Not to be cut", not held by a pending request) goes to the order that uses it with
 * the lowest scrap, as many bars as that order's open pieces need; the rest of the row goes to the next order, then
 * stays free. Run by Admin (Puja = the approver), so it applies directly through applyStockAssign (edit_logs, plan
 * refresh). Dry run = the same list without saving.
 */
export async function autoAssignFreeStock(admin: AuthUser, opts: { dry: boolean }): Promise<AutoAssignRow[]> {
  const held = new Set(await heldStockIds());
  const rows = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: null, notToCut: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  // Pieces already given in this run per order + section (openDemand does not see this run's assignments yet).
  const taken = new Map<string, number>();
  const out: AutoAssignRow[] = [];
  for (const s of rows) {
    const base = { stockId: s.id, section: s.section, lengthMm: s.lengthMm };
    if (held.has(s.id)) {
      out.push({ ...base, bars: 0, poNumber: null, piecesPerBar: null, scrapPct: null, note: 'On hold – request pending' });
      continue;
    }
    const { candidates } = await assignCandidates(s.id).catch(() => ({ candidates: [] as AssignCandidate[] }));
    let left = s.qty;
    for (const c of candidates) {
      if (left <= 0) break;
      const k = `${c.orderId}|${s.sectionKey}`;
      const open = c.openPcs - (taken.get(k) ?? 0);
      if (open <= 0) continue;
      const bars = Math.min(left, Math.ceil(open / c.piecesPerBar));
      // Applied bars are seen by assignCandidates (assigned rows net the open pieces); a dry run counts them here.
      if (opts.dry) taken.set(k, (taken.get(k) ?? 0) + bars * c.piecesPerBar);
      let note = 'Will assign';
      if (!opts.dry) {
        // The row id stays with the unassigned remainder when split, so later bars of the same row keep working.
        note = await applyStockAssign(c.orderId, { stockId: s.id, fromIndent: null, pcs: bars }, 'Auto-assign of free stock (Puja 07-12-2026, lowest scrap)', admin).catch((e: Error) => `Not assigned: ${e.message}`);
      }
      out.push({ ...base, bars, poNumber: c.poNumber, piecesPerBar: c.piecesPerBar, scrapPct: c.scrapPct, note });
      left -= bars;
    }
    if (left === s.qty) out.push({ ...base, bars: 0, poNumber: null, piecesPerBar: null, scrapPct: null, note: 'No open order needs this section at this length – stays free' });
  }
  return out;
}
