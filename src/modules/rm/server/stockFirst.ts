import 'server-only';
import { assertIndentAllowed } from '@/modules/orders/server/directDispatch';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import type { Allocation } from '@/lib/satya/openStock';
import {
  ALL_FROM_STOCK,
  kindWord,
  pendingStockBlock,
  pickOrderAllocations,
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
import { MFS_RULE, proposedPieces } from '@/lib/rm/metFromStock';
import { receivedBarRows, type ReceivedUse } from '@/lib/rm/receivedBars';
import { pieceBalance, type AlreadyCutLine, type BalanceRow } from '@/lib/rm/alreadyCut';
import type { BarPattern, IndentPlan, SectionInfo } from '@/lib/planning/cutting';
import { DRAFT_BOM_INDENT_NOTE } from '@/lib/drawingCapture/autoRead';
import { getPlanSettings } from '@/modules/settings/server';
import type { Tx } from './common';
import { receivedBarsForOrder } from './receivedBars';
import { generateIndent, netOrderPieces, pendingStockOf, planOrderIndent, strategyOf, type FromStockLine } from './indents';

// Stock first at indent creation (Puja 11-12-2026): before the RM indent is generated, the free stock (store bars,
// offcuts, unassigned cut pieces, finished parts) that the global open-stock match gives to this order is shown and
// netted off the draft. Rule 237 (Puja 11-12-2026: drafts are "not to be offered / proposed against stock"): nothing is
// allocated or requested for a draft – the matched lines are stored on it as proposed ("allocated on issue"); on Issue
// they are allocated by rule (src/modules/rm/server/metFromStock.ts) and planned for production. Pure rules:
// src/lib/rm/stockFirst.ts, src/lib/rm/metFromStock.ts.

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

/** Proposed pieces netted like approved ones (the draft only shows them: allocated on issue, rule 237). */
const asProposed = proposedPieces;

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
async function planAfterStock(orderId: number, strategy: 'MIXED' | 'STANDARD' | 'COMMON', mine: Matched[], draftBom = false) {
  const proposedFromStock = asProposed(mine);
  try {
    const r = await planOrderIndent(prisma as unknown as Tx, orderId, strategy, { proposedFromStock, lessStockBars: storeBarsTaken(mine), ...(draftBom ? { draftBom: true } : {}) });
    const balance = balanceOf(r.plan.patterns, r.fromStock, r.received, r.alreadyCut, r.input.sections);
    return { plan: r.plan, received: r.received as ReceivedUse[] | null, balance: balance as BalanceRow[] | null, note: null as string | null, allFromStock: false };
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    if (e.message === ALL_FROM_STOCK) {
      // Everything covered: the balance still shows what came from stock / was already cut.
      const n = await netOrderPieces(prisma as unknown as Tx, orderId, { proposedFromStock, ...(draftBom ? { draftBom: true } : {}) }).catch(() => null);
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

/**
 * Generate options. `draftBom` (Puja 11-12-2026 "Draft indent from draft BOM"): while the order's latest BOM is not ✓
 * Correct the draft is planned on the draft BOM – flagged, note "BOM not validated – draft indent from the draft BOM, not
 * issuable", refused on Issue and made again once the BOM is ✓ Correct. No effect when the BOM is ✓ Correct.
 */
export type GenerateOpts = { draftBom?: boolean; autoRead?: boolean };

/** The order's latest BOM is not ✓ Correct (a draft BOM; false when there is no BOM). */
async function latestBomIsDraft(orderId: number): Promise<boolean> {
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { status: true } });
  return !!u && u.status !== 'CORRECT';
}

/** Step 1 of the Generate RM indent window: what free stock goes to this order before the indent is planned. */
export async function stockFirstPreview(orderId: number, strategyIn: unknown, user: Pick<AuthUser, 'role'> | null, opts: GenerateOpts = {}): Promise<StockFirstPreview> {
  return (await previewWithPlan(orderId, strategyIn, user, opts)).preview;
}

/**
 * Dry run of Generate (Maintenance INDENT_ALL_OPEN_1112, Puja 11-12-2026): the same step 1 as stockFirstPreview plus the
 * bar lines the draft would get (`plan` null = it cannot be planned / everything covered – `allFromStock`). Nothing saved.
 */
export async function stockFirstDryRun(orderId: number, strategyIn: unknown, user: Pick<AuthUser, 'role'> | null, opts: GenerateOpts = {}): Promise<{ preview: StockFirstPreview; plan: IndentPlan | null; allFromStock: boolean }> {
  return previewWithPlan(orderId, strategyIn, user, opts);
}

async function previewWithPlan(orderId: number, strategyIn: unknown, user: Pick<AuthUser, 'role'> | null, opts: GenerateOpts = {}): Promise<{ preview: StockFirstPreview; plan: IndentPlan | null; allFromStock: boolean }> {
  const strategy = strategyOf(strategyIn ?? 'MIXED');
  const isAdmin = isAdminRole(user?.role);
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const sel = { approvalRequestId: true, markNo: true, cutLengthMm: true, pcs: true, sourceKind: true, sourceId: true, sectionKey: true, sourceLengthMm: true } as const;
  const [pendingRows, approvedRows, issued, ps, onDraft] = await Promise.all([
    prisma.stockAllocation.findMany({ where: { orderId, status: 'PENDING' }, select: sel, orderBy: { id: 'asc' } }),
    prisma.stockAllocation.findMany({ where: { orderId, status: 'APPROVED' }, select: sel, orderBy: { id: 'asc' } }),
    prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'ISSUED' }, select: { indentNo: true } }),
    getPlanSettings(),
    latestBomIsDraft(orderId),
  ]);
  const block = pendingStockBlock(pendingRows.map((p) => ({ requestId: p.approvalRequestId, markNo: p.markNo, pcs: p.pcs })), isAdmin);
  // A pending allocation holds its pieces: nothing new is proposed until it is decided.
  const { mine, dropped } = block ? { mine: [] as Matched[], dropped: [] as Matched[] } : await orderMatch(orderId);
  const after = await planAfterStock(orderId, strategy, mine, !!opts.draftBom);
  // Received bars given to the order (lot allocation): from the plan when it ran, else the bars given (not planned).
  const receivedBars = after.received ? receivedBarRows(after.received) : receivedBarRows(null, await receivedBarsForOrder(prisma, orderId).catch(() => []));
  const preview: StockFirstPreview = {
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
    bomDraft: onDraft && !!opts.draftBom,
  };
  return { preview, plan: after.plan, allFromStock: after.allFromStock };
}

/**
 * Generate (Puja 11-12-2026, rule 237). Pending allocation = refused (everyone). Nothing matched = the indent as today.
 * Stock matched = the draft nets it and stores it as proposed ("allocated on issue") – nothing is allocated, requested
 * or planned for a draft (Admin or not); on Issue the proposed lines are allocated by rule and planned for production.
 * `opts.draftBom`: see GenerateOpts – a draft planned on the draft BOM says so in the message (amber).
 */
export async function generateIndentStockFirst(orderId: number, strategyIn: unknown, remarks: unknown, user: AuthUser, opts: GenerateOpts = {}): Promise<StockFirstResult> {
  const strategy = strategyOf(strategyIn);
  const isAdmin = isAdminRole(user.role);
  await assertIndentAllowed(prisma, orderId); // OBND = direct dispatch, never an indent (Puja 19-12-2026)
  const block = pendingStockBlock(await pendingStockOf(prisma, orderId), isAdmin);
  if (block) throw new UserError(block);
  const { mine } = await orderMatch(orderId);
  const step = stockFirstStep({ pending: 0, matched: mine.length, isAdmin });
  // The flag on the indent comes from the BOM it is planned on (generateIndent); this only words the message.
  const onDraft = !!opts.draftBom && (await latestBomIsDraft(orderId));
  const draftNote = onDraft ? ` ${DRAFT_BOM_INDENT_NOTE}: it cannot be issued and is made again from the BOM automatically once Satya marks it ✓ Correct.` : '';
  const tone = onDraft ? 'amber' : 'green';
  if (step === 'GENERATE') {
    const ind = await generateIndent(orderId, strategy, remarks, user, opts);
    return { indent: ind, requestId: null, message: `Draft indent ${ind.indentNo} generated – nothing in free stock for this order.${draftNote}`, tone };
  }
  const s = stockFirstSummary(mine);
  const what = `${s.pcs} pcs of ${s.marks} mark${s.marks === 1 ? '' : 's'} (${s.kg} kg)`;
  try {
    const ind = await generateIndent(orderId, strategy, remarks, user, { ...opts, proposed: mine });
    return {
      indent: ind,
      requestId: null,
      message: `Draft indent ${ind.indentNo} generated. ${what} would be met from stock (shown on the draft, netted off what to buy) – nothing is allocated for a draft: the stock is allocated to the order and planned for production when the indent is issued (${MFS_RULE}).${draftNote}`,
      tone,
    };
  } catch (e) {
    if (e instanceof UserError && e.message === ALL_FROM_STOCK) return { indent: null, requestId: null, message: `Every piece would be covered from stock (${what}) or is already cut – no indent to buy. Nothing was allocated: ask Satya to request the stock on Open stock, or Puja allocates it there.`, tone: 'amber' };
    throw e;
  }
}
