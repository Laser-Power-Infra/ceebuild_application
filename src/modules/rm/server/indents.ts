import 'server-only';
import { assertIndentAllowed } from '@/modules/orders/server/directDispatch';
import { reserveStockForIndent, stockLotsFor } from './storeStock';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { fetchFacet, fetchPage, plain, type FieldSql, type TableSpec } from '@/lib/serverTable';
import { asStrategy, planWithComparison, type BarPattern, type IndentPlan, type PlanComparison, type StockLot, type StockUse, type Strategy } from '@/lib/planning/cutting';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import type { IndentDetail, IndentLineView, IndentRow, IndentSettingsSnapshot, IndentsMeta } from '../columns';
import { getPlanSettings } from '@/modules/settings/server';
import {
  ORDERED_TO_KINDS,
  applySupplierRule,
  matchReceipts,
  orderStatus,
  orderedKgOf,
  orderedToLabel,
  summariseIndent,
  supplierLength,
  supplierOf,
  type OrderedTo,
  type SupplierRule,
} from '@/lib/planning/indentView';
import { assertItemsVerified, audit, loadPlanningInput, lockOrder, nextIndentNo, type PlanningInput, type Tx } from './common';
import { alreadyCutByMark, alreadyCutWarning, netAlreadyCut, type AlreadyCutLine } from '@/lib/rm/alreadyCut';
import { madePiecesByMark } from '@/modules/production/server/openNeed';
import { routeWithSplit, sectionTotals, type RoutingConfig, type SplitConfig } from '@/lib/planning/supplierRouting';
import { netFromStock } from '@/lib/satya/openStock';
import { ALL_FROM_STOCK, fromStockText, lotsLessTaken, pendingStockBlock, storeBarsTaken, type PendingAlloc } from '@/lib/rm/stockFirst';
import { proposedPieces, type ProposedLine } from '@/lib/rm/metFromStock';
import { nestReceivedBars, receivedPiecesByMark, receivedWarning, type ReceivedUse } from '@/lib/rm/receivedBars';
import { countedLotsOf, pinCountedOnIssue, receivedBarsForOrder } from './receivedBars';
import { markKey } from '@/lib/factory/readyParts';
import { isAdminRole } from '@/lib/auth/session';
import { fromStockForOrder } from '@/modules/satya/server/openStock';
import { capSectionsToMaxBar } from '@/lib/planning/indentView';
import { checkIndent, cutsFromPatterns, type IndentMiss } from '@/lib/rm/indentCheck';
import { isNotFabricated } from '@/lib/bom/checks';
import { requireVendor, resolveVendorByName } from '@/modules/vendor/server/master';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';
import { DRAFT_BOM_INDENT_REFUSAL, draftBomRemarks, isDraftBomIndent } from '@/lib/drawingCapture/autoRead';

const sql = Prisma.sql;
/** Planning a large BOM can take longer than Prisma's 5 s default. */
const PLAN_TX = { timeout: 60_000, maxWait: 10_000 };

interface StoredPlan {
  patterns: BarPattern[];
  warnings: string[];
  /** Store offcuts / bars deducted (read by the Excel export's OFFCUT USED sheet). */
  stock?: StockUse[];
  /** Pieces netted off as approved stock allocations ("From stock", stock first – Puja 11-12-2026), with their source. */
  fromStock?: FromStockLine[];
  /** Received bars given to the order by the lot allocation and the pieces nested on them (Puja 11-12-2026); pinned on issue. */
  received?: ReceivedUse[];
  /** Pieces already cut for the order, netted off before planning (Puja 11-12-2026, src/lib/rm/alreadyCut.ts). */
  alreadyCut?: AlreadyCutLine[];
  /**
   * Rule 237 (Puja 11-12-2026): stock the order would get (open-stock match), netted off the draft but NOT allocated – a
   * draft is never offered stock; on Issue these lines are allocated by rule (src/modules/rm/server/metFromStock.ts).
   */
  proposed?: ProposedLine[];
}

export interface FromStockLine {
  markNo: string;
  lengthMm: number;
  pcs: number;
  sectionKey: string | null;
  source: string | null;
}

/** Persist a plan as an indent with its lines. */
export async function saveIndent(
  tx: Tx,
  orderId: number,
  plan: IndentPlan,
  opts: { kind: 'PRIMARY' | 'SUPPLEMENTARY'; settings: IndentSettingsSnapshot; comparison: PlanComparison | null; bomUploadId: number | null; remarks?: string | null; fromStock?: FromStockLine[]; received?: ReceivedUse[]; alreadyCut?: AlreadyCutLine[]; proposed?: ProposedLine[] },
  user: AuthUser,
) {
  await assertIndentAllowed(tx, orderId); // every indent path: OBND = direct dispatch, never an indent (Puja 19-12-2026)
  const indentNo = await nextIndentNo(tx, orderId);
  // Supplier routing (Puja 30-11): quoted sections to the route supplier at its dated rate, the rest local purchase.
  const ps = await getPlanSettings();
  const cfg: RoutingConfig = { routeSupplier: ps.rmRouteSupplier, localPurchaser: ps.rmLocalPurchaser, blockedSuppliers: ps.rmBlockedSuppliers };
  const today = new Date().toISOString().slice(0, 10);
  const quotes = cfg.routeSupplier.trim()
    ? (await tx.costRate.findMany({ where: { kind: 'RM_RATE', rateType: 'QUOTE', supplier: { not: null } } })).map((q) => ({
        id: q.id,
        kind: q.kind,
        rateType: q.rateType,
        supplier: q.supplier,
        subject: q.subject,
        value: Number(q.value),
        effectiveFrom: q.effectiveFrom.toISOString().slice(0, 10),
      }))
    : [];
  // Rev 4 §5 purchase split: sections below 2 MT in this indent are held until the section's cumulative
  // requirement (held lines on other open indents + this one) crosses 2 MT, then bought locally (Pandeyji).
  const split: SplitConfig = { splitMinKg: ps.rmSplitMinKg, smallLotPurchaser: ps.rmSmallLotPurchaser };
  const smallKeys = [...sectionTotals(plan.lines)].filter(([, kg]) => split.splitMinKg > 0 && kg < split.splitMinKg).map(([k]) => k);
  const heldLines = smallKeys.length
    ? await tx.rmIndentLine.findMany({
        where: { orderedToKind: 'HELD', indent: { status: { notIn: ['CANCELLED', 'LEGACY'] } }, sectionKey: { in: smallKeys, mode: 'insensitive' } },
        select: { id: true, indentId: true, sectionKey: true, wtKg: true },
      })
    : [];
  const heldElsewhere = new Map<string, number>();
  for (const h of heldLines) heldElsewhere.set(h.sectionKey.toUpperCase(), (heldElsewhere.get(h.sectionKey.toUpperCase()) ?? 0) + Number(h.wtKg ?? 0));
  const { routed, release } = routeWithSplit(plan.lines, quotes, cfg, split, today, heldElsewhere);
  // Routed supplier -> vendor master (by alias); the purchaser of a local purchase is not a vendor.
  const vendorOf = new Map<string, number | null>();
  for (const r of routed) if (r.kind === 'SUPPLIER' && r.name && !vendorOf.has(r.name)) vendorOf.set(r.name, await resolveVendorByName(tx, r.name));
  const now = new Date();
  const stored: StoredPlan = {
    patterns: plan.patterns,
    warnings: plan.warnings,
    ...(plan.stock ? { stock: plan.stock } : {}),
    ...(opts.fromStock?.length ? { fromStock: opts.fromStock } : {}),
    ...(opts.received?.some((u) => u.bars > 0) ? { received: opts.received.filter((u) => u.bars > 0) } : {}),
    ...(opts.alreadyCut?.some((c) => c.pcs > 0) ? { alreadyCut: opts.alreadyCut.filter((c) => c.pcs > 0) } : {}),
    ...(opts.proposed?.length ? { proposed: opts.proposed } : {}),
  };
  const indent = await tx.rmIndent.create({
    data: {
      orderId,
      indentNo,
      kind: opts.kind,
      strategy: plan.strategy,
      status: 'DRAFT',
      bomUploadId: opts.bomUploadId,
      settings: opts.settings as unknown as Prisma.InputJsonValue,
      comparison: opts.comparison ? (opts.comparison as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
      plan: stored as unknown as Prisma.InputJsonValue,
      totalBars: plan.totals.bars + plan.totals.bufferBars,
      totalWtKg: plan.totals.wtKg,
      remarks: opts.remarks ?? null,
      createdById: user.id,
      createdByName: user.name,
      lines: {
        create: plan.lines.map((l, i) => ({
          ...(routed[i].kind !== 'NOT_ORDERED'
            ? { orderedToKind: routed[i].kind, orderedToName: routed[i].name, orderRate: routed[i].rate, orderNote: routed[i].note, orderedByName: 'Supplier routing rule', orderedAt: now, vendorId: routed[i].kind === 'SUPPLIER' && routed[i].name ? (vendorOf.get(routed[i].name!) ?? null) : null }
            : {}),
          sectionKey: l.sectionKey,
          sectionLabel: l.sectionLabel,
          barLengthMm: l.barLengthMm,
          lineType: l.lineType,
          forMark: l.forMark,
          piecesPerBar: l.piecesPerBar,
          bars: l.bars,
          bufferBars: l.bufferBars,
          kgPerM: l.kgPerM,
          wtKg: l.wtKg,
        })),
      },
    },
    select: { id: true, indentNo: true },
  });
  await audit(tx, user, 'rm_indents', indent.id, 'ALL_FIELDS', 'NONE (New Record)', {
    orderId,
    indentNo,
    kind: opts.kind,
    strategy: plan.strategy,
    bars: plan.totals.bars + plan.totals.bufferBars,
    wtKg: plan.totals.wtKg,
  });
  const routedTo = routed.reduce<Record<string, number>>((a, o) => {
    const k = o.kind === 'NOT_ORDERED' ? 'not routed' : o.kind === 'HELD' ? 'Held – below 2 MT' : `${o.kind === 'SUPPLIER' ? '' : 'Local purchase – '}${o.name}`;
    a[k] = (a[k] ?? 0) + 1;
    return a;
  }, {});
  if (routed.some((o) => o.kind !== 'NOT_ORDERED')) await audit(tx, user, 'rm_indents', indent.id, 'lines ordered_to (supplier routing rule)', 'NOT_ORDERED', routedTo);
  // Cumulative requirement crossed 2 MT: release the held lines of that section on the other indents too.
  for (const r of release) {
    const ids = heldLines.filter((h) => h.sectionKey.toUpperCase() === r.sectionKey);
    if (!ids.length) continue;
    await tx.rmIndentLine.updateMany({
      where: { id: { in: ids.map((h) => h.id) }, orderedToKind: 'HELD' },
      data: { orderedToKind: 'LOCAL_PURCHASE', orderedToName: r.ordered.name, orderNote: `${r.ordered.note} (with ${indentNo})`, orderedByName: 'Purchase split rule', orderedAt: now },
    });
    for (const indentId of new Set(ids.map((h) => h.indentId)))
      await audit(tx, user, 'rm_indents', indentId, `lines ordered_to (purchase split released ${r.sectionKey})`, 'HELD', { to: `Local purchase – ${r.ordered.name}`, cumulativeKg: Math.round(r.cumulativeKg), by: indentNo });
  }
  return indent;
}

/**
 * The plan of a PRIMARY indent from the order's "✓ Correct" BOM, nothing saved (generateIndent saves it; the
 * FLAT50X6_SURPLUS_0912 job shows it in its dry run). `excludeStockIds` = store rows never offered (no longer
 * available to the order); `extraLots` = bars counted as the order's own (e.g. "if Puja approves" – report only).
 * Stock first preview (Puja 11-12-2026): `proposedFromStock` = pieces a not-yet-approved allocation would cover (netted
 * like approved ones), `lessStockBars` = bars it takes per store row (taken off the free lots) – report only.
 */
export async function planOrderIndent(
  tx: Tx,
  orderId: number,
  strategy: Strategy,
  opts: { excludeStockIds?: number[]; extraLots?: StockLot[]; proposedFromStock?: { markNo: string; lengthMm: number; pcs: number; sectionKey: string; source: string }[]; lessStockBars?: Map<number, number>; draftBom?: boolean } = {},
) {
  const { input, fromStock: fromStockLines, received, alreadyCut } = await netOrderPieces(tx, orderId, opts);
  if (!input.pieces.length) throw new UserError(ALL_FROM_STOCK);
  await assertItemsVerified(tx, input.pieces);
  const ps = await getPlanSettings();
  const rule: SupplierRule = { stepMm: ps.supplierStepMm, maxBarMm: ps.supplierMaxBarMm };
  let result;
  try {
    // Store stock of the order's sections first (Rev 2 §10); deducted from the register on issue. Puja 09-12-2026:
    // bars assigned to this order (IND-<order>-STOCK) come first, whatever the yield, and stay reserved on issue.
    const skip = new Set(opts.excludeStockIds ?? []);
    const lots = (await stockLotsFor(tx, Object.keys(input.sections), orderId)).filter((l) => !skip.has(Number(STORE_TAG.exec(String(l.note ?? ''))?.[1])));
    const stock = [...(opts.extraLots ?? []), ...lotsLessTaken(lots, opts.lessStockBars ?? new Map())];
    // Multi-piece custom bars never longer than the max bar (7 m).
    result = planWithComparison(input.pieces, capSectionsToMaxBar(input.sections, input.settings.maxCustomMm, rule), input.settings, strategy, stock);
  } catch (e) {
    throw new UserError(`Plan failed: ${(e as Error).message}`);
  }
  // Supplier length rule (plan settings): custom / over-length bars rounded up to the step; a
  // full-length member above the max bar stays one piece (flagged), every other bar <= max bar.
  const ruled = applySupplierRule(result.plan, rule, input.sections);
  const plan = { ...ruled, warnings: [...input.warnings, ...ruled.warnings] };
  return { input, plan, comparison: result.comparison, fromStock: fromStockLines, received, alreadyCut };
}

/**
 * The order's BOM pieces less what is covered before the planner (nothing saved, nothing thrown when all is covered):
 * approved stock allocations ("From stock"), received bars given to the order, then the pieces already cut for the
 * order (Puja 11-12-2026, src/lib/rm/alreadyCut.ts – the daily plan's cut count less the pieces netted the other two
 * ways, counted once). `input.pieces` = what is left to plan on store stock / new bars.
 */
export async function netOrderPieces(
  tx: Tx,
  orderId: number,
  opts: { proposedFromStock?: { markNo: string; lengthMm: number; pcs: number; sectionKey: string; source: string }[]; draftBom?: boolean } = {},
): Promise<{ input: PlanningInput; fromStock: FromStockLine[]; received: ReceivedUse[]; alreadyCut: AlreadyCutLine[] }> {
  // Rule 242: the draft indent of a BOM read on arrival is planned on the DRAFT BOM (never issued – issueIndent refuses it).
  const input = await loadPlanningInput(tx, orderId, { draftBom: opts.draftBom });
  // Open stock allocated to the order and approved by Puja (spec 7D): "From stock", netted off the indent.
  const approved = [...(await fromStockForOrder(tx, orderId)), ...(opts.proposedFromStock ?? [])];
  const fromStock = netFromStock(input.pieces, approved);
  // Source of each netted mark + length (business words) for the warning and the Excel OFFCUT USED sheet.
  const srcOf = new Map<string, { sectionKey: string; sources: Set<string> }>();
  for (const a of approved) {
    const k = `${markKey(a.markNo)}|${a.lengthMm}`;
    const e = srcOf.get(k) ?? { sectionKey: a.sectionKey, sources: new Set<string>() };
    e.sources.add(a.source);
    srcOf.set(k, e);
  }
  const fromStockLines: FromStockLine[] = fromStock.netted.map((n) => {
    const e = srcOf.get(`${markKey(n.markNo)}|${n.lengthMm}`);
    return { markNo: n.markNo, lengthMm: n.lengthMm, pcs: n.pcs, sectionKey: e?.sectionKey ?? null, source: e ? [...e.sources].join('; ') : null };
  });
  if (fromStock.netted.length) {
    input.pieces = fromStock.pieces;
    input.warnings.push(`From stock: ${fromStockText(fromStockLines)} – netted off this indent (${opts.proposedFromStock?.length ? 'approved open-stock allocation; lines "allocated on issue" are only proposed – allocated by rule when the indent is issued' : 'approved open-stock allocation'}).`);
  }
  // Received bars given to this order by the lot allocation (Puja 11-12-2026: bars received on another order's indent /
  // by priority / re-allocated by hand; never its own indent's lots): its pieces are nested on them first (measured
  // length, whatever the yield) and come off the indent. Pinned to the order when the indent is issued.
  const receivedBars = input.pieces.length ? await receivedBarsForOrder(tx, orderId) : [];
  let received: ReceivedUse[] = [];
  if (receivedBars.length) {
    const nest = nestReceivedBars(input.pieces, receivedBars, input.settings);
    received = nest.uses;
    input.pieces = nest.pieces;
    const w = receivedWarning(received);
    if (w) input.warnings.push(w);
  }
  // Already cut (Puja 11-12-2026, OZ26D08-001 "net of stock already cut"): pieces booked at cutting to the order + mark
  // (the daily plan's count) less the pieces netted above as from stock / received bars (an approved cut piece is also a
  // "From stock" cutting entry – counted once), never below 0, per mark in BOM order.
  // Rule 235 (Puja 11-12-2026): the count is the open need's "made" – the higher of the cutting entries and the pieces
  // supplied (dispatch packing lists / legacy supply records; pro rata to the kg dispatched when no mark-wise record) –
  // so pieces already supplied are never indented again. Same function as Assign to order / open-stock match.
  let alreadyCut: AlreadyCutLine[] = [];
  if (input.pieces.length) {
    const made = await madePiecesByMark(tx, orderId);
    if ([...made.values()].some((m) => m.made > 0)) {
      const netted = [...fromStock.netted, ...receivedPiecesByMark(received)];
      const ac = netAlreadyCut(input.pieces, new Map([...made].map(([mark, m]) => [mark, m.made])), netted, (sk) => input.sections[sk]?.kgPerM ?? 0, (sk) => input.sections[sk]?.label ?? null);
      alreadyCut = ac.cut;
      input.pieces = ac.pieces;
      const w = alreadyCutWarning(alreadyCut);
      if (w) input.warnings.push(w);
      const sup = [...made].filter(([, m]) => m.supplied > m.cut);
      if (sup.length && alreadyCut.length)
        input.warnings.push(
          `Supplied without a cutting entry (counted as already made): ${sup.map(([mark, m]) => `${mark} × ${m.supplied - m.cut}`).join(', ')}${sup.some(([, m]) => m.assumed) ? ' – assumed pro rata to the kg dispatched (no mark-wise dispatch record)' : ' – dispatch / legacy supply records'}.`,
        );
    }
  }
  return { input, fromStock: fromStockLines, received, alreadyCut };
}

export const strategyOf = (strategyIn: unknown): Strategy =>
  strategyIn === 'STANDARD' || strategyIn === 'MIXED' || strategyIn === 'COMMON' ? strategyIn : (() => { throw new UserError('Choose Mixed, Common lengths or 6 m only.'); })();

/** PENDING stock allocations of an order (stock first: Generate waits for Puja's decision). */
export async function pendingStockOf(db: Tx | typeof prisma, orderId: number): Promise<PendingAlloc[]> {
  return (await db.stockAllocation.findMany({ where: { orderId, status: 'PENDING' }, select: { approvalRequestId: true, markNo: true, pcs: true } })).map((p) => ({ requestId: p.approvalRequestId, markNo: p.markNo, pcs: p.pcs }));
}

/**
 * Draft PRIMARY indent from the order's "✓ Correct" BOM. Both strategies are computed for the comparison. Stock first
 * (Puja 11-12-2026): refused while the order has a PENDING stock allocation – for everyone, the indent job too (the
 * Generate button runs generateIndentStockFirst, which passes the stock the order would get as `proposed`).
 * Rule 237: `proposed` lines are netted off the draft and stored on it, never allocated here – on Issue they are
 * allocated by rule. Everything covered by them = a draft without bar lines that still carries them (issue allocates).
 * `draftBom` (Puja 11-12-2026 "Draft indent from draft BOM"): the order's latest BOM may still be a DRAFT – the draft is
 * then flagged `bomDraft` with the note in its remarks, never issued, and made again once the BOM is ✓ Correct.
 */
export async function generateIndent(orderId: number, strategyIn: unknown, remarks: unknown, user: AuthUser, opts: { proposed?: ProposedLine[]; draftBom?: boolean; autoRead?: boolean } = {}) {
  const strategy = strategyOf(strategyIn);
  const proposed = opts.proposed?.length ? opts.proposed : null;
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    await assertIndentAllowed(tx, orderId); // OBND = direct dispatch, never an indent (Puja 19-12-2026)
    const block = pendingStockBlock(await pendingStockOf(tx, orderId), isAdminRole(user.role));
    if (block) throw new UserError(block);
    const planOpts = { ...(proposed ? { proposedFromStock: proposedPieces(proposed), lessStockBars: storeBarsTaken(proposed) } : {}), ...(opts.draftBom ? { draftBom: true } : {}) };
    let r: Omit<Awaited<ReturnType<typeof planOrderIndent>>, 'comparison'> & { comparison: PlanComparison | null };
    try {
      r = await planOrderIndent(tx, orderId, strategy, planOpts);
    } catch (e) {
      if (!(proposed && e instanceof UserError && e.message === ALL_FROM_STOCK)) throw e;
      const n = await netOrderPieces(tx, orderId, planOpts);
      const totals = { bars: 0, bufferBars: 0, wtKg: 0, barWtKg: 0, netKg: 0, scrapKg: 0, yieldPct: 0 };
      const plan: IndentPlan = { strategy, lines: [], patterns: [], sections: [], totals, warnings: [...n.input.warnings, 'Nothing to buy: every piece is met from stock (proposed – allocated when this draft is issued) or already cut.'] };
      r = { input: n.input, plan, comparison: null, fromStock: n.fromStock, received: n.received, alreadyCut: n.alreadyCut };
    }
    const { input, plan, comparison, fromStock, received, alreadyCut } = r;
    return saveIndent(
      tx,
      orderId,
      plan,
      {
        kind: 'PRIMARY',
        // Rule 242 / Puja 11-12-2026 "Draft indent from draft BOM": bomDraft = the BOM it was planned on was a DRAFT (from
        // the BOM itself, whoever generated it – Issue refuses it, the BOM's validation makes it again); autoRead = made by
        // the read on arrival (its next draft replaces it).
        settings: { ...input.settings, confirmed: input.settingsConfirmed, ...(input.bomDraft ? { bomDraft: true } : {}), ...(opts.autoRead ? { autoRead: true } : {}) },
        comparison,
        bomUploadId: input.uploadId,
        remarks: draftBomRemarks(String(remarks ?? ''), !!input.bomDraft)?.slice(0, 1000) || null,
        fromStock,
        received,
        alreadyCut,
        ...(proposed ? { proposed } : {}),
      },
      user,
    );
  }, PLAN_TX);
}

async function lockIndent(tx: Tx, id: number) {
  const ind = await tx.rmIndent.findUnique({ where: { id }, select: { id: true, orderId: true, status: true, kind: true, indentNo: true } });
  if (!ind) throw new UserError('Indent not found.');
  await lockOrder(tx, ind.orderId);
  const fresh = await tx.rmIndent.findUnique({ where: { id }, select: { id: true, orderId: true, status: true, kind: true, indentNo: true } });
  if (!fresh) throw new UserError('Indent not found.');
  return fresh;
}

/**
 * Issue (lock) a draft. Only one ISSUED primary indent per order: cancel the old one to re-issue.
 * A primary indent made from an older BOM upload cannot be issued.
 */
/**
 * R96 (Puja 05-12-2026): primary indent vs approved drawing and BOM, mark by mark (every drawing mark has a BOM line
 * and an indent cut; qty per set × sets = BOM qty; indent pieces ≥ BOM qty less approved stock; section and length
 * within +0 / +20 mm). Drawing marks = the latest validated / released drawing capture of the order (none = skipped, noted).
 */
export async function indentCheckFor(indentId: number): Promise<{ misses: IndentMiss[]; notes: string[]; indentNo: string; orderId: number } | null> {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, select: { id: true, indentNo: true, orderId: true, kind: true, bomUploadId: true, plan: true } });
  if (!ind || ind.kind !== 'PRIMARY' || !ind.bomUploadId) return null;
  const [pieces, caps, stock] = await Promise.all([
    prisma.bomPiece.findMany({ where: { uploadId: ind.bomUploadId, scopeRemoved: false, clientSupply: false }, select: { markNo: true, sectionKey: true, lengthMm: true, qtyPerSet: true, sets: true, totalQty: true, raw: true } }),
    prisma.drawingCapture.findMany({ where: { orderId: ind.orderId, status: { in: ['VALIDATED', 'RELEASED'] }, supersededById: null }, orderBy: { id: 'desc' }, select: { bom: true } }),
    fromStockForOrder(prisma, ind.orderId),
  ]);
  const n = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());
  const bom = pieces.filter((p) => p.markNo?.trim()).map((p) => ({ markNo: p.markNo!.trim(), sectionKey: p.sectionKey, lengthMm: p.lengthMm, qtyPerSet: n(p.qtyPerSet), sets: n(p.sets), totalQty: n(p.totalQty), boughtOut: isNotFabricated((p.raw ?? null) as Record<string, unknown> | null) }));
  const capLines = caps.flatMap((c) => (((c.bom as { lines?: { mark?: string; category?: string }[] } | null)?.lines ?? []).filter((l) => l.category !== 'BOUGHT_OUT').map((l) => String(l.mark ?? '').trim()).filter(Boolean)));
  const fromStock = new Map<string, number>();
  // Approved stock allocations + pieces nested on received bars given to the order + pieces already cut for the order
  // (stored on the plan, Puja 11-12-2026) – the indent need only make the rest, so they are no false misses.
  const stored = ind.plan as Pick<StoredPlan, 'received' | 'alreadyCut'> | null;
  const received = [...receivedPiecesByMark(stored?.received), ...alreadyCutByMark(stored?.alreadyCut)];
  for (const s of [...stock, ...received])fromStock.set(s.markNo.toUpperCase().replace(/\s+/g, ''), (fromStock.get(s.markNo.toUpperCase().replace(/\s+/g, '')) ?? 0) + s.pcs);
  const patterns = ((ind.plan as { patterns?: BarPattern[] } | null)?.patterns ?? []) as BarPattern[];
  const r = checkIndent(bom, cutsFromPatterns(patterns), capLines.length ? [...new Set(capLines)] : null, fromStock);
  return { ...r, indentNo: ind.indentNo, orderId: ind.orderId };
}

export async function issueIndent(id: number, user: AuthUser, opts: { override?: string; skipPlan?: boolean } = {}): Promise<{ id: number; metFromStock: string | null }> {
  // Rule 237 (Puja 11-12-2026): the stock the draft would be met from is allocated by rule on Issue (never for a draft) –
  // after the cheap checks (no stock moves for a draft that cannot be issued), before R96 (which nets approved stock).
  const pre = await prisma.rmIndent.findUnique({ where: { id }, select: { orderId: true, status: true, kind: true, indentNo: true, bomUploadId: true, settings: true } });
  if (!pre) throw new UserError('Indent not found.');
  if (pre.status !== 'DRAFT') throw new UserError(`Indent ${pre.indentNo} is ${pre.status.toLowerCase()}; only drafts can be issued.`);
  // Rule 242 / Puja 11-12-2026: a draft planned on a DRAFT BOM is never issued, however it was made (read on arrival, RM
  // Indent tab, INDENT_ALL_OPEN_1112, BOM backfill) – keyed on the BOM it was planned on (stored on the indent). Validating
  // the BOM makes it again (remakeDraftBomIndents); else generate again from the ✓ Correct BOM.
  if (isDraftBomIndent(pre.settings)) throw new UserError(DRAFT_BOM_INDENT_REFUSAL(pre.indentNo));
  if (pre.kind === 'PRIMARY') {
    const other = await prisma.rmIndent.findFirst({ where: { orderId: pre.orderId, kind: 'PRIMARY', status: 'ISSUED' }, select: { indentNo: true } });
    if (other) throw new UserError(`Indent ${other.indentNo} is already issued for this order. Cancel it first to issue a new one.`);
    const latest = await prisma.bomUpload.findFirst({ where: { orderId: pre.orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
    if (!latest || latest.id !== pre.bomUploadId || latest.status !== 'CORRECT') throw new UserError('The BOM changed after this draft was made. Generate a new indent from the current BOM.');
  }
  // Rule 258 (Puja 16-12-2026): pieces taken from stock for a mark whose approved drawing is awaited – no purchase until it is in.
  const awaited = await (await import('@/modules/satya/server/yardApprovals')).drawingAwaitedMarks(pre.orderId);
  // Rule 265 (Puja 18-12-2026): never held for a drawing – noted on the issue, the client is mailed for it.
  const awaitedNote = awaited.length ? `approved drawing awaited for ${awaited.join(', ')} (client mailed – drawing follow-ups)` : null;
  const { allocateOnIssue } = await import('./metFromStock');
  const allocated = await allocateOnIssue(id, user);
  // R96: a miss blocks the issue and goes to Puja's approval list (Approve there issues it with the override logged).
  const chk = await indentCheckFor(id);
  if (chk?.misses.length && !opts.override) {
    const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
    await createApprovalRequest({ type: 'INDENT_CHECK', orderId: chk.orderId, reason: `R96 indent check: ${chk.misses.length} miss(es) on ${chk.indentNo}`, payload: { indentId: id, indentNo: chk.indentNo, misses: chk.misses.map((m) => m.detail), notes: chk.notes } }, user).catch(() => null);
    throw new UserError(`Indent check (R96) failed – sent to Puja for approval: ${chk.misses.slice(0, 4).map((m) => m.detail).join('; ')}${chk.misses.length > 4 ? ` … (+${chk.misses.length - 4})` : ''}`);
  }
  let orderId = 0;
  const out = await prisma.$transaction(async (tx) => {
    const ind = await lockIndent(tx, id);
    orderId = ind.orderId;
    if (ind.status !== 'DRAFT') throw new UserError(`Indent ${ind.indentNo} is ${ind.status.toLowerCase()}; only drafts can be issued.`);
    if (ind.kind === 'PRIMARY') {
      const other = await tx.rmIndent.findFirst({ where: { orderId: ind.orderId, kind: 'PRIMARY', status: 'ISSUED' }, select: { indentNo: true } });
      if (other) throw new UserError(`Indent ${other.indentNo} is already issued for this order. Cancel it first to issue a new one.`);
      const full = await tx.rmIndent.findUnique({ where: { id }, select: { bomUploadId: true } });
      const latest = await tx.bomUpload.findFirst({ where: { orderId: ind.orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
      if (!latest || latest.id !== full?.bomUploadId || latest.status !== 'CORRECT') {
        throw new UserError('The BOM changed after this draft was made. Generate a new indent from the current BOM.');
      }
    }
    await tx.rmIndent.update({ where: { id }, data: { status: 'ISSUED', issuedByName: user.name, issuedAt: new Date() } });
    const issued = await tx.rmIndent.findUnique({ where: { id }, select: { plan: true, indentNo: true } });
    await reserveStockForIndent(tx, (issued?.plan as { stock?: StockUse[] } | null)?.stock, issued?.indentNo ?? String(id), user);
    // Received bars the draft counted (Puja 11-12-2026): still this order's (else "generate again"), then pinned to it.
    await pinCountedOnIssue(tx, ind.orderId, issued?.indentNo ?? ind.indentNo, (issued?.plan as StoredPlan | null)?.received, user);
    await audit(tx, user, 'rm_indents', id, 'status', 'DRAFT', `${opts.override ? `ISSUED – ${opts.override}` : chk?.notes.length ? `ISSUED (R96: ${chk.notes.join(' ')})` : 'ISSUED'}${awaitedNote ? ` · ${awaitedNote}` : ''}`.slice(0, 1000));
    return { id };
  }, PLAN_TX);
  autoPartDrawingsOnEvent({ kind: 'INDENT_ISSUED', orderId }); // backlog 1.9: after the commit, in the background
  // Rule 370 (Puja 25-12-2026): our purchase PO(s) for the issued indent, in the background (never fails the issue).
  if (!process.env.NODE_TEST_CONTEXT) void import('@/modules/purchase/server/appPo').then((m) => m.makePosForIndent(id, { id: user.id, name: user.name })).catch((e: Error) => console.error('[app po]', e.message));
  // Rule 244 (new MC): the caller plans production itself right after (same planning, capped to the MC quantity).
  if (opts.skipPlan) return { ...out, metFromStock: allocated || null };
  // Rule 237: the pieces met from stock (allocated stock, the indent's store bars reserved just now, received bars given
  // to the order) go on production planning – cutting jobs + cards, released only through the gates. Never fails the issue.
  const { planMetFromStock, planReportText } = await import('@/modules/production/server/metFromStock');
  const planned = await planMetFromStock(orderId, user)
    .then(planReportText)
    .catch((e: Error) => `Production planning (met from stock) not updated: ${e.message.slice(0, 200)} – the app tries again.`);
  return { ...out, metFromStock: [allocated, planned].filter(Boolean).join(' ') || null };
}

export async function cancelIndent(id: number, reason: unknown, user: AuthUser) {
  const why = String(reason ?? '').trim().slice(0, 500);
  if (!why) throw new UserError('Give a reason for cancelling.');
  const was = await prisma.$transaction(async (tx) => {
    const ind = await lockIndent(tx, id);
    if (ind.status === 'CANCELLED') throw new UserError('Already cancelled.');
    const club = ((await tx.rmIndent.findUnique({ where: { id }, select: { plan: true } }))?.plan as { clubbed?: { no: string }[] } | null)?.clubbed?.[0];
    if (club) throw new UserError(`${ind.indentNo} shares bars with other indents (clubbed indent ${club.no}). Undo ${club.no} under Purchase › Indents › Merged plan first.`);
    await tx.rmIndent.update({ where: { id }, data: { status: 'CANCELLED', remarks: why } });
    await audit(tx, user, 'rm_indents', id, 'status', ind.status, `CANCELLED: ${why}`);
    return { indentNo: ind.indentNo, status: ind.status };
  });
  // Received bars this indent counted (COUNTED rows) are no longer pinned: the automatic allocation runs again on them.
  if (was.status === 'ISSUED') {
    const lots = await countedLotsOf(was.indentNo).catch(() => [] as number[]);
    if (lots.length) {
      const { allocateAndReserve } = await import('./lotAllocations');
      await allocateAndReserve(lots, user);
    }
  }
  return { id };
}

/** Admin: delete a draft (issued/cancelled indents are kept as record). */
export async function deleteIndent(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const ind = await lockIndent(tx, id);
    if (ind.status !== 'DRAFT') throw new UserError('Only draft indents can be deleted; cancel an issued one instead.');
    const full = await tx.rmIndent.findUnique({ where: { id }, include: { lines: true } });
    await tx.cuttingPlan.updateMany({ where: { supplementaryIndentId: id }, data: { supplementaryIndentId: null } });
    await tx.rmIndent.delete({ where: { id } });
    await audit(tx, user, 'rm_indents', id, 'DELETED', { ...full, settings: undefined, comparison: undefined, plan: undefined }, null);
    return { id };
  });
}

const num = (v: Prisma.Decimal | null) => (v === null ? null : v.toNumber());
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const STORE_TAG = /store#(\d+)/;

/** "Ordered to" of a stored line. */
function orderedOf(l: { orderedToKind: string; orderedToName: string | null; orderRef: string | null; orderDate: Date | null; orderRate: Prisma.Decimal | null; orderedBars: number | null; orderRev: string | null; orderNote: string | null }): OrderedTo {
  return {
    kind: (ORDERED_TO_KINDS as readonly string[]).includes(l.orderedToKind) ? (l.orderedToKind as OrderedTo['kind']) : 'NOT_ORDERED',
    name: l.orderedToName,
    ref: l.orderRef,
    date: ymd(l.orderDate),
    rate: num(l.orderRate),
    bars: l.orderedBars,
    rev: l.orderRev,
    note: l.orderNote,
  };
}

/**
 * Indents of an order with the section-wise summary, "Ordered to" per line and the receipts matched
 * against each line's supplier order. `money` false (Production): rates and values are left out.
 */
export async function listOrderIndents(orderId: number, money = true): Promise<IndentDetail[]> {
  return (await indentDetailsByOrder([orderId], money)).get(orderId) ?? [];
}

/**
 * listOrderIndents for several orders in one go (the RM indent register, Puja 11-12-2026): the same detail and summary
 * per order (one calculation), the reads batched. `indentIds` = only these indents (they must include each order's
 * current primary – receipts without an indent go against it).
 */
export async function indentDetailsByOrder(orderIds: number[], money = true, opts: { indentIds?: number[] } = {}): Promise<Map<number, IndentDetail[]>> {
  const out = new Map<number, IndentDetail[]>();
  if (!orderIds.length) return out;
  const [allRows, orders, settings, allReceipts] = await Promise.all([
    prisma.rmIndent.findMany({ where: { orderId: { in: orderIds }, ...(opts.indentIds ? { id: { in: opts.indentIds } } : {}) }, orderBy: { id: 'desc' }, include: { lines: { orderBy: { id: 'asc' } } } }),
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } }),
    getPlanSettings(),
    prisma.rmReceipt.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, indentId: true, supplier: true, lots: { select: { id: true, sectionKey: true, orderedLengthMm: true, nos: true, wtKg: true, decision: true } } } }),
  ]);
  const rule: SupplierRule = { stepMm: settings.supplierStepMm, maxBarMm: settings.supplierMaxBarMm };
  const plans = new Map(allRows.map((r) => [r.id, (r.plan ?? { patterns: [], warnings: [] }) as unknown as StoredPlan]));
  const allPlans = [...plans.values()];
  const stockIds = [...new Set(allPlans.flatMap((p) => (p.stock ?? []).map((s) => Number(String(s.note ?? '').match(STORE_TAG)?.[1]))).filter((x) => x > 0))];
  const sectionKeys = [
    ...new Set(
      allRows
        .flatMap((r) => r.lines.map((l) => l.sectionKey))
        .concat(allPlans.flatMap((p) => [...(p.stock ?? []).map((s) => s.sectionKey), ...(p.received ?? []).map((u) => u.sectionKey), ...(p.fromStock ?? []).flatMap((f) => (f.sectionKey ? [f.sectionKey] : [])), ...(p.alreadyCut ?? []).map((c) => c.sectionKey)])),
    ),
  ];
  const [stockRows, masters] = await Promise.all([
    stockIds.length ? prisma.rmStoreStock.findMany({ where: { id: { in: stockIds } }, select: { id: true, kind: true } }) : [],
    sectionKeys.length ? prisma.sectionMaster.findMany({ where: { sectionKey: { in: sectionKeys } }, select: { sectionKey: true, kgPerM: true } }) : [],
  ]);
  const stockKind = new Map(stockRows.map((s) => [s.id, s.kind === 'FULL' ? ('FULL' as const) : ('OFFCUT' as const)]));
  const kgmAll: Record<string, { kgPerM: number }> = Object.fromEntries(masters.map((m) => [m.sectionKey, { kgPerM: m.kgPerM.toNumber() }]));
  for (const orderId of orderIds) {
    const order = orders.find((o) => o.id === orderId);
    const rows = allRows.filter((r) => r.orderId === orderId);
    const receipts = allReceipts.filter((x) => x.orderId === orderId);
    out.set(orderId, orderIndentDetails(orderId, order ? { poNumber: order.poNumber, client: orderClientLabel(order) } : null, rows, receipts, plans, stockKind, { ...kgmAll }, rule, money));
  }
  return out;
}

type IndentWithLines = Prisma.RmIndentGetPayload<{ include: { lines: true } }>;
type ReceiptLots = { indentId: number | null; supplier: string | null; lots: { id: number; sectionKey: string; orderedLengthMm: number; nos: number; wtKg: Prisma.Decimal | null; decision: string }[] };

function orderIndentDetails(
  orderId: number,
  order: { poNumber: string; client: string | null } | null,
  rows: IndentWithLines[],
  receipts: ReceiptLots[],
  plans: Map<number, StoredPlan>,
  stockKind: Map<number, 'FULL' | 'OFFCUT'>,
  kgm: Record<string, { kgPerM: number }>,
  rule: SupplierRule,
  money: boolean,
): IndentDetail[] {
  const orderRef = { orderId, poNumber: order?.poNumber ?? String(orderId), client: order?.client ?? null };
  // Receipts with no indent go against the current primary indent (issued, else the latest draft).
  const current = rows.find((r) => r.kind === 'PRIMARY' && r.status === 'ISSUED') ?? rows.find((r) => r.kind === 'PRIMARY' && r.status === 'DRAFT');

  return rows.map((r) => {
    const stored = plans.get(r.id) ?? { patterns: [], warnings: [] };
    for (const l of r.lines) if (!kgm[l.sectionKey] && l.kgPerM) kgm[l.sectionKey] = { kgPerM: l.kgPerM.toNumber() };
    const lots = receipts.filter((x) => x.indentId === r.id || (x.indentId === null && current?.id === r.id)).flatMap((x) => x.lots.map((l) => ({ ...l, supplier: x.supplier })));
    const base = r.lines.map((l) => {
      const ordered = orderedOf(l);
      return { l, ordered, orderedBars: ordered.bars ?? l.bars + l.bufferBars };
    });
    const { byLine } = matchReceipts(
      base.map((b) => ({ id: b.l.id, sectionKey: b.l.sectionKey, barLengthMm: b.l.barLengthMm, orderedBars: b.orderedBars, kind: b.ordered.kind, supplier: b.ordered.name })),
      lots.map((l) => ({ id: l.id, sectionKey: l.sectionKey, orderedLengthMm: l.orderedLengthMm, nos: l.nos, wtKg: num(l.wtKg), supplier: l.supplier, decision: l.decision })),
    );
    const patterns = stored.patterns ?? [];
    const lines: IndentLineView[] = base.map(({ l, ordered, orderedBars }) => {
      const rec = byLine.get(l.id)!;
      const line = {
        sectionKey: l.sectionKey,
        sectionLabel: l.sectionLabel ?? l.sectionKey,
        barLengthMm: l.barLengthMm,
        lineType: l.lineType as IndentLineView['lineType'],
        forMark: l.forMark,
        piecesPerBar: l.piecesPerBar,
        bars: l.bars,
        bufferBars: l.bufferBars,
        kgPerM: num(l.kgPerM) ?? 0,
        wtKg: num(l.wtKg) ?? 0,
      };
      const orderedKg = orderedKgOf({ ...line, ordered });
      const sl = supplierLength(l.barLengthMm, line.lineType, rule);
      const marks = [...new Set(patterns.filter((p) => p.sectionKey === l.sectionKey && p.barLengthMm === l.barLengthMm && p.lineType === l.lineType).flatMap((p) => p.cuts.map((c) => c.markNo)))];
      const rate = money ? ordered.rate : null;
      return {
        ...line,
        id: l.id,
        ordered: { ...ordered, rate },
        orderedToLabel: orderedToLabel(ordered),
        supplier: supplierOf(ordered),
        status: orderStatus(ordered.kind, orderedBars, rec.receivedBars),
        orderedBars,
        orderedKg,
        orderValue: rate !== null && ordered.kind !== 'STOCK' ? Math.round(orderedKg * rate * 100) / 100 : null,
        receivedBars: rec.receivedBars,
        receivedKg: rec.receivedKg,
        receivedValue: rate !== null && rec.receivedKg > 0 ? Math.round(rec.receivedKg * rate * 100) / 100 : null,
        supplyFlag: rec.flag,
        supplierLengthMm: sl.lengthMm,
        overMax: sl.overMax,
        fullLength: sl.fullLength,
        marks,
        orderedByName: l.orderedByName,
        orderedAt: l.orderedAt?.toISOString() ?? null,
        vendorId: l.vendorId,
        deliveryDate: ymd(l.deliveryDate),
      };
    });
    const summary = summariseIndent({
      order: orderRef,
      lines,
      patterns,
      stock: (stored.stock ?? []).map((s) => {
        const id = Number(String(s.note ?? '').match(STORE_TAG)?.[1]) || null;
        const kind: 'FULL' | 'OFFCUT' = (id && stockKind.get(id)) || (String(s.note ?? '').includes('(full bars)') ? 'FULL' : 'OFFCUT');
        return { ...s, stockId: id, kind };
      }),
      sections: kgm,
      rule,
      // Puja 11-12-2026: approved allocations and received bars netted off this indent are "from stock" too.
      fromStock: stored.fromStock ?? [],
      received: stored.received ?? [],
      // Puja 11-12-2026: pieces already cut for the order (required = from stock + already cut + to buy).
      alreadyCut: stored.alreadyCut ?? [],
    });
    if (!money) {
      for (const sec of summary.sections) {
        sec.orderValue = 0;
        for (const row of sec.rows) row.orderValue = null;
      }
      summary.bySupplier = summary.bySupplier.map((v) => ({ ...v, value: null }));
      summary.totals.orderValue = 0;
    }
    return {
      id: r.id,
      orderId: r.orderId,
      indentNo: r.indentNo,
      kind: r.kind === 'SUPPLEMENTARY' ? 'SUPPLEMENTARY' : 'PRIMARY',
      strategy: asStrategy(r.strategy),
      status: (['DRAFT', 'ISSUED', 'CANCELLED'].includes(r.status) ? r.status : 'DRAFT') as IndentDetail['status'],
      settings: r.settings as unknown as IndentSettingsSnapshot,
      comparison: (r.comparison ?? null) as unknown as PlanComparison | null,
      patterns,
      warnings: stored.warnings ?? [],
      lines,
      summary,
      rule,
      order: orderRef,
      money,
      totalBars: r.totalBars,
      totalWtKg: r.totalWtKg.toNumber(),
      remarks: r.remarks,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
      issuedByName: r.issuedByName,
      issuedAt: r.issuedAt?.toISOString() ?? null,
      plannedOnDraftBom: isDraftBomIndent(r.settings),
    };
  });
}

// ------------------------------------------------------------- "Ordered to"

const optStr = (v: unknown, max: number) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

/** Parse + validate the "Ordered to" form. */
export function parseOrderedTo(i: Record<string, unknown>): OrderedTo {
  const kind = String(i.kind ?? '');
  if (!(ORDERED_TO_KINDS as readonly string[]).includes(kind)) throw new UserError('Choose what the line is ordered to.');
  const name = optStr(i.name, 120);
  if ((kind === 'SUPPLIER' || kind === 'QUOTE_AWAITED' || kind === 'LOCAL_PURCHASE') && !name) throw new UserError(kind === 'LOCAL_PURCHASE' ? 'Give who buys it locally (e.g. Avirup).' : 'Give the supplier name.');
  const dateS = optStr(i.date, 10);
  if (dateS && !/^\d{4}-\d{2}-\d{2}$/.test(dateS)) throw new UserError('Order date must be a date.');
  const rateS = String(i.rate ?? '').replace(/,/g, '').trim();
  const rate = rateS ? Number(rateS) : null;
  if (rate !== null && (!Number.isFinite(rate) || rate <= 0 || rate > 100000)) throw new UserError('Rate must be Rs/kg above 0.');
  const barsS = String(i.bars ?? '').replace(/,/g, '').trim();
  const bars = barsS ? Number(barsS) : null;
  if (bars !== null && (!Number.isInteger(bars) || bars < 0 || bars > 1_000_000)) throw new UserError('Ordered bars must be a whole number.');
  const clear = kind === 'NOT_ORDERED';
  return {
    kind: kind as OrderedTo['kind'],
    name: clear || kind === 'STOCK' ? null : name,
    ref: clear ? null : optStr(i.ref, 100),
    date: clear ? null : dateS,
    rate: clear || kind === 'STOCK' ? null : rate,
    bars: clear ? null : bars,
    rev: clear ? null : optStr(i.rev, 40),
    note: clear ? null : optStr(i.note, 200),
  };
}

/**
 * Mark indent lines "Ordered to" (bulk). Every changed field is logged in edit_logs. `keepRate`: the
 * caller cannot see money, so the stored rate stays as it is. Lines of a cancelled indent are locked.
 */
export async function setIndentLinesOrdered(lineIds: number[], input: Record<string, unknown>, user: AuthUser, opts: { keepRate: boolean }) {
  const ids = [...new Set(lineIds.filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) throw new UserError('Select the indent lines first.');
  const parsed = parseOrderedTo(input);
  const dd = String(input.deliveryDate ?? '').trim();
  if (dd && !/^\d{4}-\d{2}-\d{2}$/.test(dd)) throw new UserError('Delivery date must be a date.');
  const out = await prisma.$transaction(async (tx) => {
    // Vendor master (Puja 01-12-2026): a PO / quote line names a vendor from the master – no free text.
    // Local purchase keeps the purchaser's name (e.g. Avirup); the vendor is optional there.
    let vendorId: number | null = null;
    let o = parsed;
    if (parsed.kind === 'SUPPLIER' || parsed.kind === 'QUOTE_AWAITED' || (parsed.kind === 'LOCAL_PURCHASE' && input.vendorId)) {
      const v = await requireVendor(tx, input.vendorId, ['RM_SUPPLIER', 'BOUGHT_OUT'], 'Supplier');
      if (v.vendorStatus === 'ON_HOLD' && parsed.kind === 'SUPPLIER') throw new UserError(`${v.name} is ON HOLD in the vendor master: no new orders.`);
      vendorId = v.id;
      if (parsed.kind !== 'LOCAL_PURCHASE') o = { ...parsed, name: v.name };
    }
    const lines = await tx.rmIndentLine.findMany({ where: { id: { in: ids } }, include: { indent: { select: { status: true, indentNo: true } } } });
    if (lines.length !== ids.length) throw new UserError('Some indent lines were not found.');
    const cancelled = lines.find((l) => l.indent.status === 'CANCELLED');
    if (cancelled) throw new UserError(`Indent ${cancelled.indent.indentNo} is cancelled.`);
    const now = new Date();
    for (const l of lines) {
      const before = orderedOf(l);
      await tx.rmIndentLine.update({
        where: { id: l.id },
        data: {
          orderedToKind: o.kind,
          orderedToName: o.name,
          orderRef: o.ref,
          orderDate: o.date ? new Date(`${o.date}T00:00:00Z`) : null,
          ...(opts.keepRate ? {} : { orderRate: o.rate }),
          orderedBars: o.bars,
          orderRev: o.rev,
          orderNote: o.note,
          orderedByName: user.name,
          orderedAt: now,
          vendorId,
          deliveryDate: o.kind === 'NOT_ORDERED' || !dd ? null : new Date(`${dd}T00:00:00Z`),
        },
      });
      if (l.vendorId !== vendorId) await audit(tx, user, 'rm_indent_lines', l.id, 'vendor_id', l.vendorId, vendorId);
      if (ymd(l.deliveryDate) !== (o.kind === 'NOT_ORDERED' ? null : dd || null)) await audit(tx, user, 'rm_indent_lines', l.id, 'delivery_date', ymd(l.deliveryDate), dd || null);
      const after: OrderedTo = { ...o, rate: opts.keepRate ? before.rate : o.rate };
      const changed = (Object.keys(after) as (keyof OrderedTo)[]).filter((k) => String(before[k] ?? '') !== String(after[k] ?? ''));
      for (const k of changed) await audit(tx, user, 'rm_indent_lines', l.id, `ordered_${k}`, before[k], after[k]);
    }
    return { updated: lines.length };
  });
  autoPartDrawingsOnEvent({ kind: 'PO_PLACED_LINES', indentLineIds: ids }); // backlog 1.9: after the commit, in the background
  return out;
}

// ------------------------------------------------------------- cross-order list

const txt = (e: Prisma.Sql): FieldSql => ({ text: e, kind: 'text' });
const SPEC: TableSpec = {
  from: sql`rm_indents r JOIN orders o ON o.id = r.order_id JOIN "docket-party-name" d ON d.id = o.docket_id`,
  fallbackOrder: sql`r.created_at DESC, r.id DESC`,
  fields: {
    id: { text: sql`r.id::text`, raw: sql`r.id`, kind: 'number', searchable: false },
    orderId: { text: sql`r.order_id::text`, raw: sql`r.order_id`, kind: 'number', searchable: false },
    indentNo: txt(sql`r.indent_no`),
    poNumber: txt(sql`o.po_number`),
    client: txt(CLIENT_LABEL_SQL),
    kind: txt(sql`(CASE r.kind WHEN 'SUPPLEMENTARY' THEN 'Supplementary' ELSE 'Primary' END)`),
    strategy: txt(sql`(CASE r.strategy WHEN 'STANDARD' THEN '6 m only' WHEN 'COMMON' THEN 'Common lengths' ELSE 'Mixed' END)`),
    status: txt(sql`initcap(r.status)`),
    // Fix 17: a legacy indent without a known bar count shows "–" (never pieces read as bars).
    totalBars: { text: sql`(CASE WHEN r.status = 'LEGACY' AND r.total_bars = 0 THEN '–' ELSE r.total_bars::text END)`, raw: sql`r.total_bars`, kind: 'number', searchable: false },
    totalMt: { text: sql`round(r.total_wt_kg / 1000, 3)::text`, raw: sql`round(r.total_wt_kg / 1000, 3)::float`, kind: 'number', searchable: false },
    createdAt: { text: sql`to_char(r.created_at, 'YYYY-MM-DD')`, raw: sql`r.created_at`, kind: 'date', searchable: false },
    createdByName: txt(sql`r.created_by_name`),
  },
};

const AGG = sql`count(*)::int AS total,
  coalesce(sum(r.total_wt_kg) FILTER (WHERE r.status IN ('DRAFT', 'ISSUED') AND o.cancel_status IS NULL), 0)::float / 1000 AS "totalMt",
  coalesce(sum(r.total_wt_kg) FILTER (WHERE r.status = 'LEGACY'), 0)::float / 1000 AS "legacyMt",
  coalesce(sum(r.total_wt_kg) FILTER (WHERE r.status = 'ISSUED'), 0)::float / 1000 AS "issuedMt",
  count(*) FILTER (WHERE r.status = 'DRAFT')::int AS drafts`;

/** `noDrafts`: leave Draft (not issued) indents out – the /purchase Indents card (Puja 11-12-2026: drafts only on their order's tab). */
export async function listIndents(query: TableQuery, opts: { noDrafts?: boolean } = {}): Promise<TablePage<IndentRow, IndentsMeta>> {
  const { rows, agg } = await fetchPage<IndentRow, IndentsMeta & { total: number }>(SPEC, query, AGG, opts.noDrafts ? [sql`r.status <> 'DRAFT'`] : []);
  const { total, ...meta } = agg;
  return { rows: plain(rows), total, meta };
}
export const listIndentsFacet = (key: string, query: TableQuery) => fetchFacet(SPEC, key, query);
