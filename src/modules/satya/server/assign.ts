import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { createApprovalRequest } from '@/modules/approvalRequests/server';
import { getPlanSettings } from '@/modules/settings/server';
import { Prisma } from '@prisma/client';
import { assignedIndentNo, reservationOrderId } from '@/lib/stores/stockReservation';
import { addNeed, needText, zeroNeed, type NeedBreakdown } from '@/lib/satya/openNeed';
import { stockEarmark } from '@/lib/stores/earmark';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import type { OpenNeedResult, OrderOpenFact } from '@/modules/production/server/openNeed';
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
  /** OPEN pieces of the section that fit this length (net of dispatched, ready, in process, allocated, pending, on indent). */
  openPcs: number;
  piecesPerBar: number;
  scrapPct: number;
  lengths: number[];
  /** Breakdown of the same pieces (hover): BOM / dispatched / ready / in process / allocated / pending / on indent / OPEN. */
  need: NeedBreakdown;
  needText: string;
}

/** An order with BOM pieces of the section that is not offered, and why ("No open need", dispatched, earmarked stock …). */
export interface NotOffered {
  orderId: number;
  poNumber: string;
  why: string;
  needText: string | null;
}

export interface AssignOpts {
  /** "Replace indent": pieces of issued indent lines not yet received may be given from stock. */
  replaceIndent?: boolean;
  /** Pending requests not netted (the request the auto rule is deciding). */
  excludeRequestIds?: number[];
  /** Order facts / open need read once per run (auto-assign dry run). */
  facts?: OrderOpenFact[];
  needs?: OpenNeedResult;
}

/**
 * Orders that can use this row (Puja 11-12-2026, rule 235): live orders only (not dispatched / closed / cancelled /
 * balance moved), their OPEN pieces of the same section that fit the length – the shared open need
 * (src/modules/production/server/openNeed.ts) – with pieces per bar and scrap % (first fit, longest first). An order
 * whose OPEN is 0 is not offered ("No open need"); earmarked stock (e.g. UPCL – do not use for other orders) only to
 * its orders.
 */
export async function assignCandidates(
  stockId: number,
  opts: AssignOpts = {},
): Promise<{ row: { id: number; section: string; lengthMm: number; qty: number; assignedTo: string | null; earmark: string | null }; candidates: AssignCandidate[]; notOffered: NotOffered[]; replaceIndent: boolean }> {
  const s = await freeRow(stockId, true);
  const current = orderOfIndent(s.reservedIndentNo);
  const st = await getPlanSettings();
  const { openNeeds, earmarkOrders, earmarkSetting } = await import('@/modules/production/server/openNeed');
  // Full open quantity (Puja 09-12-2026): the forming first-off limit is for cutting, not for reserving bars.
  const [{ lines, notLive }, setting, eOrders] = await Promise.all([
    opts.needs ?? openNeeds({ sectionKey: s.sectionKey, replaceIndent: opts.replaceIndent, excludeRequestIds: opts.excludeRequestIds, excludeStockIds: [s.id], facts: opts.facts }),
    earmarkSetting().catch(() => []),
    earmarkOrders().catch(() => []),
  ]);
  const em = stockEarmark({ note: s.note, reservedOrderId: current }, setting, eOrders);
  const usable = s.lengthMm - st.endAllowanceMm;
  const by = new Map<number, { poNumber: string; client: string | null; pieces: { len: number; open: number }[]; need: NeedBreakdown; assumed: boolean }>();
  for (const d of lines) {
    if (d.sectionKey !== s.sectionKey || d.lengthMm > usable || d.orderId === current) continue;
    const c = by.get(d.orderId) ?? { poNumber: d.poNumber, client: d.client, pieces: [], need: zeroNeed(), assumed: false };
    c.pieces.push({ len: d.lengthMm, open: Math.max(0, d.need.open) });
    c.need = addNeed(c.need, d.need);
    c.assumed ||= d.assumedSupply;
    by.set(d.orderId, c);
  }
  const candidates: AssignCandidate[] = [];
  const notOffered: NotOffered[] = [];
  for (const [orderId, c] of by) {
    const needText = needLine(c.need, c.assumed, !!opts.replaceIndent);
    if (em && !em.orderIds.includes(orderId)) {
      // Rule 241: a factory screen – the earmark named by works order nos. (no tag / PO / utility).
      notOffered.push({ orderId, poNumber: c.poNumber, why: `Stock earmarked for ${em.orderIds.map(worksOrderNo).join(', ') || 'no live order'}`, needText });
      continue;
    }
    const openPcs = c.pieces.reduce((t, p) => t + p.open, 0);
    if (openPcs <= 0) {
      notOffered.push({ orderId, poNumber: c.poNumber, why: c.need.onIndent > 0 && !opts.replaceIndent ? 'No open need – the rest is on an issued indent (tick "Replace indent" to offer stock against it)' : 'No open need', needText });
      continue;
    }
    const left = c.pieces.filter((p) => p.open > 0).sort((a, b) => b.len - a.len);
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
    candidates.push({ orderId, poNumber: c.poNumber, client: c.client, openPcs, piecesPerBar: n, scrapPct: Math.round(((s.lengthMm - (usable - rem)) / s.lengthMm) * 1000) / 10, lengths: [...new Set(c.pieces.filter((p) => p.open > 0).map((p) => p.len))].sort((a, b) => b - a), need: c.need, needText });
  }
  // Orders with BOM pieces of this section that are not live (dispatched, closed, balance moved …).
  if (notLive.length) {
    const nl = await prisma.$queryRaw<{ orderId: number }[]>(Prisma.sql`SELECT DISTINCT u.order_id AS "orderId" FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id
        WHERE u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = u.order_id) AND p.section_key = ${s.sectionKey} AND NOT p.scope_removed
          AND u.order_id IN (${Prisma.join(notLive.map((o) => o.orderId))})`).catch(() => []);
    const has = new Set(nl.map((r) => r.orderId));
    for (const o of notLive) if (has.has(o.orderId) && o.orderId !== current) notOffered.push({ orderId: o.orderId, poNumber: o.poNumber, why: o.why, needText: null });
  }
  return {
    // Rule 241 (Puja 11-12-2026): the Assign page is a factory stock screen – orders by works order no. only.
    row: { id: s.id, section: s.section, lengthMm: s.lengthMm, qty: s.qty, assignedTo: s.reservedIndentNo ? (current ? worksOrderNo(current) : s.reservedIndentNo) : null, earmark: em ? `do not use for other orders – offered only to ${em.orderIds.map(worksOrderNo).join(', ') || 'no live order'}` : null },
    candidates: candidates.sort((a, b) => a.scrapPct - b.scrapPct),
    notOffered: notOffered.sort((a, b) => a.poNumber.localeCompare(b.poNumber)),
    replaceIndent: !!opts.replaceIndent,
  };
}

const needLine = (b: NeedBreakdown, assumed: boolean, replaceIndent: boolean) => needText(b, { assumedSupply: assumed, replaceIndent });

/** The factory asks to assign the row (all or some bars) to an order; Puja approves. The row is held meanwhile. */
export async function requestStockAssign(input: { stockId: number; orderId: number; pcs?: number; reason?: string; replaceIndent?: boolean }, user: AuthUser) {
  const s = await freeRow(input.stockId, true);
  const pcs = input.pcs ? Math.floor(input.pcs) : s.qty;
  if (!(pcs > 0) || pcs > s.qty) throw new UserError(`Pieces must be 1 to ${s.qty}.`);
  const { candidates, notOffered } = await assignCandidates(s.id, { replaceIndent: input.replaceIndent });
  const c = candidates.find((x) => x.orderId === input.orderId);
  if (!c) throw new UserError(notOffered.find((x) => x.orderId === input.orderId)?.why ?? 'This order has no open piece of this section that fits this length.');
  return createApprovalRequest(
    {
      type: 'STOCK_ASSIGN',
      orderId: input.orderId,
      reason:
        input.reason?.trim() ||
        `${s.reservedIndentNo ? `Reassign from ${await (await import('@/modules/orders/server/indentLabel')).indentLabel(s.reservedIndentNo)}:` : 'Free stock'} ${s.section} ${s.lengthMm} mm × ${pcs} proposed for ${c.poNumber}: ${c.piecesPerBar} pcs per bar, scrap ${c.scrapPct} %, open ${c.openPcs} pcs${input.replaceIndent ? ' – replaces pieces of the issued indent (reduce the indent)' : ''}`,
      payload: { source: 'STORE_OFFCUT', stockId: s.id, fromIndent: s.reservedIndentNo, pcs, section: s.section, lengthMm: s.lengthMm, poNumber: c.poNumber, piecesPerBar: c.piecesPerBar, scrapPct: c.scrapPct, openPcs: c.openPcs, ...(input.replaceIndent ? { replaceIndent: true } : {}) },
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
  /** Order the bars go to (shown as its works order no., rule 241); null = none. */
  orderId: number | null;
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
export async function autoAssignFreeStock(admin: AuthUser, opts: { dry: boolean; maxScrapPct?: number }): Promise<AutoAssignRow[]> {
  const held = new Set(await heldStockIds());
  const rows = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: null, notToCut: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  // Pieces already given in this run per order + section (the open need does not see this run's assignments yet).
  const taken = new Map<string, number>();
  const out: AutoAssignRow[] = [];
  // The shared open need (rule 235): order facts read once; in a dry run the need of a section too (nothing changes
  // between rows – a free row is nobody's own bar). Applying re-reads it per row (assigned bars net the next rows).
  const { orderOpenFacts, openNeeds } = await import('@/modules/production/server/openNeed');
  const facts = await orderOpenFacts();
  const needOf = new Map<string, Promise<OpenNeedResult>>();
  for (const s of rows) {
    const base = { stockId: s.id, section: s.section, lengthMm: s.lengthMm };
    if (held.has(s.id)) {
      out.push({ ...base, bars: 0, orderId: null, poNumber: null, piecesPerBar: null, scrapPct: null, note: 'On hold – request pending' });
      continue;
    }
    if (opts.dry && !needOf.has(s.sectionKey)) needOf.set(s.sectionKey, openNeeds({ sectionKey: s.sectionKey, facts }));
    const needs = opts.dry ? await needOf.get(s.sectionKey)!.catch(() => undefined) : undefined;
    const { candidates } = await assignCandidates(s.id, { facts, needs }).catch(() => ({ candidates: [] as AssignCandidate[] }));
    let left = s.qty;
    for (const c of candidates) {
      if (left <= 0) break;
      if (opts.maxScrapPct !== undefined && c.scrapPct > opts.maxScrapPct) continue; // rule 286: daily job cap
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
      out.push({ ...base, bars, orderId: c.orderId, poNumber: c.poNumber, piecesPerBar: c.piecesPerBar, scrapPct: c.scrapPct, note });
      left -= bars;
    }
    if (left === s.qty) out.push({ ...base, bars: 0, orderId: null, poNumber: null, piecesPerBar: null, scrapPct: null, note: 'No open order needs this section at this length – stays free' });
  }
  return out;
}
