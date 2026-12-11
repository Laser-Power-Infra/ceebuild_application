import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import type { Allocation } from '@/lib/satya/openStock';
import {
  ALL_FROM_STOCK,
  STOCK_FIRST_REMARK,
  kindWord,
  pendingStockBlock,
  pickOrderAllocations,
  sentToPujaText,
  sourceWords,
  stockFirstRows,
  stockFirstStep,
  stockFirstSummary,
  storeBarRows,
  storeBarsTaken,
  type RejectedAlloc,
  type StockFirstAllocView,
  type StockFirstPreview,
  type StockFirstResult,
} from '@/lib/rm/stockFirst';
import { receivedBarRows, type ReceivedUse } from '@/lib/rm/receivedBars';
import { pieceBalance, type AlreadyCutLine, type BalanceRow } from '@/lib/rm/alreadyCut';
import type { BarPattern, SectionInfo } from '@/lib/planning/cutting';
import { getPlanSettings } from '@/modules/settings/server';
import type { Tx } from './common';
import { receivedBarsForOrder } from './receivedBars';
import { generateIndent, netOrderPieces, pendingStockOf, planOrderIndent, strategyOf, type FromStockLine } from './indents';

// Stock first at indent creation (Puja 11-12-2026): before the RM indent is generated, the free stock (store bars,
// offcuts, unassigned cut pieces, finished parts) that the global open-stock match gives to this order is assigned –
// Admin: raised as the Start-from-stock request (raiseAllocationRequest) and approved at once through the approval
// decision (decideApprovalRequest: applyAllocation, edit_logs, execution plan log, plan reduction, part-drawing hook),
// then the indent is generated and nets the approved pieces; anyone else: the request goes to Puja ("Puja decides") and
// no indent is made until she decides. Pure rules: src/lib/rm/stockFirst.ts.

type Matched = Allocation & { sourceLabel: string; priorityRank: number };

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Allocations of this order Puja rejected through a request (approval_requests REJECTED) – never offered again here. */
async function rejectedFor(orderId: number): Promise<RejectedAlloc[]> {
  const rows = await prisma.stockAllocation.findMany({ where: { orderId, status: 'REJECTED', approvalRequestId: { not: null } }, select: { sourceKind: true, sourceId: true, markNo: true, approvalRequestId: true } });
  if (!rows.length) return [];
  const rej = new Set((await prisma.approvalRequest.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.approvalRequestId!))] }, status: 'REJECTED' }, select: { id: true } })).map((r) => r.id));
  return rows.filter((r) => rej.has(r.approvalRequestId!)).map((r) => ({ sourceKind: r.sourceKind, sourceId: r.sourceId, markNo: r.markNo }));
}

/** The global open-stock match (all live orders, priority rules unchanged) – this order's share. */
async function orderMatch(orderId: number): Promise<{ mine: Matched[]; dropped: Matched[] }> {
  const { computeOpenStock } = await import('@/modules/satya/server/openStock');
  const [{ allocations }, rejected] = await Promise.all([computeOpenStock(), rejectedFor(orderId)]);
  return pickOrderAllocations(allocations, orderId, rejected);
}

const asProposed = (mine: Matched[]) =>
  mine.map((a) => ({ markNo: a.markNo, lengthMm: a.cutLengthMm, pcs: a.pcs, sectionKey: a.sectionKey, source: `${sourceWords(a.sourceKind, a.sourceLabel, { sectionKey: a.sectionKey, lengthMm: a.sourceLengthMm, sourceId: a.sourceId })} – if approved` }));

/** Line-wise balance (section + cut length): required = from stock + already cut + to buy (Puja 11-12-2026). */
function balanceOf(patterns: BarPattern[], fromStock: FromStockLine[], received: ReceivedUse[], alreadyCut: AlreadyCutLine[], sections: Record<string, SectionInfo>): BalanceRow[] {
  return pieceBalance({
    patterns,
    fromStock,
    received: received.filter((u) => u.barsUsed > 0),
    alreadyCut,
    kgPerM: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v.kgPerM])),
    labels: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v.label])),
  });
}

/** The indent as it would be after the stock (planner run, nothing saved). planNote = why it cannot be planned. */
async function planAfterStock(orderId: number, strategy: 'MIXED' | 'STANDARD', mine: Matched[]) {
  const proposedFromStock = asProposed(mine);
  try {
    const r = await planOrderIndent(prisma as unknown as Tx, orderId, strategy, { proposedFromStock, lessStockBars: storeBarsTaken(mine) });
    const balance = balanceOf(r.plan.patterns, r.fromStock, r.received, r.alreadyCut, r.input.sections);
    return { plan: r.plan, received: r.received as ReceivedUse[] | null, balance: balance as BalanceRow[] | null, note: null as string | null, allFromStock: false };
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    if (e.message === ALL_FROM_STOCK) {
      // Everything covered: the balance still shows what came from stock / was already cut.
      const n = await netOrderPieces(prisma as unknown as Tx, orderId, { proposedFromStock }).catch(() => null);
      return { plan: null, received: n?.received ?? null, balance: n ? balanceOf([], n.fromStock, n.received, n.alreadyCut, n.input.sections) : null, note: 'Every piece is covered from stock or already cut – no indent needed.', allFromStock: true };
    }
    return { plan: null, received: null, balance: null, note: `The indent cannot be planned yet: ${e.message}`, allFromStock: false };
  }
}

const allocView = (a: { approvalRequestId: number | null; markNo: string; cutLengthMm: number; pcs: number; sourceKind: string; sourceId: number; sectionKey: string; sourceLengthMm: number }): StockFirstAllocView => ({
  requestId: a.approvalRequestId,
  mark: a.markNo,
  cutLengthMm: a.cutLengthMm,
  pcs: a.pcs,
  kind: kindWord(a.sourceKind),
  source: sourceWords(a.sourceKind, null, { sectionKey: a.sectionKey, lengthMm: a.sourceLengthMm, sourceId: a.sourceId }),
});

/** Step 1 of the Generate RM indent window: what free stock goes to this order before the indent is planned. */
export async function stockFirstPreview(orderId: number, strategyIn: unknown, user: Pick<AuthUser, 'role'> | null): Promise<StockFirstPreview> {
  const strategy = strategyOf(strategyIn ?? 'MIXED');
  const isAdmin = isAdminRole(user?.role);
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const sel = { approvalRequestId: true, markNo: true, cutLengthMm: true, pcs: true, sourceKind: true, sourceId: true, sectionKey: true, sourceLengthMm: true } as const;
  const [pendingRows, approvedRows, issued, ps] = await Promise.all([
    prisma.stockAllocation.findMany({ where: { orderId, status: 'PENDING' }, select: sel, orderBy: { id: 'asc' } }),
    prisma.stockAllocation.findMany({ where: { orderId, status: 'APPROVED' }, select: sel, orderBy: { id: 'asc' } }),
    prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'ISSUED' }, select: { indentNo: true } }),
    getPlanSettings(),
  ]);
  const block = pendingStockBlock(pendingRows.map((p) => ({ requestId: p.approvalRequestId, markNo: p.markNo, pcs: p.pcs })), isAdmin);
  // A pending allocation holds its pieces: nothing new is proposed until it is decided.
  const { mine, dropped } = block ? { mine: [] as Matched[], dropped: [] as Matched[] } : await orderMatch(orderId);
  const after = await planAfterStock(orderId, strategy, mine);
  // Received bars given to the order (lot allocation): from the plan when it ran, else the bars given (not planned).
  const receivedBars = after.received ? receivedBarRows(after.received) : receivedBarRows(null, await receivedBarsForOrder(prisma, orderId).catch(() => []));
  return {
    poNumber: order.poNumber,
    isAdmin,
    step: stockFirstStep({ pending: pendingRows.length, matched: mine.length, isAdmin }),
    block,
    proposed: stockFirstRows(mine),
    summary: stockFirstSummary(mine),
    notOffered: stockFirstRows(dropped),
    pending: pendingRows.map(allocView),
    approved: approvedRows.map(allocView),
    storeBars: after.plan ? storeBarRows(after.plan.stock ?? []) : [],
    receivedBars,
    indentAfter: after.plan ? { bars: after.plan.totals.bars + after.plan.totals.bufferBars, mt: r3(after.plan.totals.wtKg / 1000) } : null,
    balance: after.balance,
    planNote: after.note,
    issuedIndent: issued?.indentNo ?? null,
    minYieldPct: ps.stockMinYieldPct,
  };
}

/**
 * "Assign stock & generate" (Puja 11-12-2026). Pending allocation = refused (everyone). Nothing matched = the indent as
 * today. Admin = the Start-from-stock request raised and approved through the approval decision, then the indent. Not
 * Admin = the request goes to Puja, no indent.
 */
export async function generateIndentStockFirst(orderId: number, strategyIn: unknown, remarks: unknown, user: AuthUser): Promise<StockFirstResult> {
  const strategy = strategyOf(strategyIn);
  const isAdmin = isAdminRole(user.role);
  const block = pendingStockBlock(await pendingStockOf(prisma, orderId), isAdmin);
  if (block) throw new UserError(block);
  const { mine } = await orderMatch(orderId);
  const step = stockFirstStep({ pending: 0, matched: mine.length, isAdmin });
  if (step === 'GENERATE') {
    const ind = await generateIndent(orderId, strategy, remarks, user);
    return { indent: ind, requestId: null, message: `Draft indent ${ind.indentNo} generated – nothing in free stock for this order.`, tone: 'green' };
  }
  // The indent must be plannable with the stock netted before any stock moves (BOM / item master problems first).
  const after = await planAfterStock(orderId, strategy, mine);
  if (!after.plan && !after.allFromStock) throw new UserError(`${after.note} No stock was assigned.`);
  const s = stockFirstSummary(mine);
  const what = `${s.pcs} pcs of ${s.marks} mark${s.marks === 1 ? '' : 's'}`;
  const { raiseAllocationRequest } = await import('@/modules/satya/server/openStock');
  const req = await raiseAllocationRequest(orderId, mine, `${STOCK_FIRST_REMARK}: ${what} / ${s.kg} kg from stock before the RM indent`, user, { stockFirst: 'INDENT', ...(isAdmin ? {} : { pujaDecides: true }) });
  if (!isAdmin) return { indent: null, requestId: req.requestId, message: sentToPujaText(s.pcs, s.marks), tone: 'amber' };
  const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
  let applied: string;
  try {
    const d = await decideApprovalRequest(req.requestId, true, STOCK_FIRST_REMARK, user);
    applied = 'result' in d ? String(d.result ?? '') : '';
  } catch (e) {
    throw new UserError(`Stock request #${req.requestId} was raised but could not be approved (${(e as Error).message}) – it waits on Approvals. The indent was not generated.`);
  }
  const head = `Stock assigned (request #${req.requestId} approved): ${what}${applied ? ` – ${applied.slice(0, 300)}` : ''}`;
  try {
    const ind = await generateIndent(orderId, strategy, remarks, user);
    return { indent: ind, requestId: req.requestId, message: `${head}. Draft indent ${ind.indentNo} generated for the rest.`, tone: 'green' };
  } catch (e) {
    if (e instanceof UserError && e.message === ALL_FROM_STOCK) return { indent: null, requestId: req.requestId, message: `${head}. Every piece is covered from stock or already cut – no indent needed.`, tone: 'green' };
    if (e instanceof UserError) throw new UserError(`${head}. The indent was not generated: ${e.message}`);
    throw e;
  }
}
