import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { repeatMessage, repeatSince } from '@/lib/dedupe';
import { Prisma } from '@prisma/client';
import { pieceWeightKg } from '@/lib/production/pieceWeight';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isBoughtOut, isNotFabricated } from '@/lib/bom/checks';
import { sectionText } from '@/lib/sectionText';
import { clientLabel, orderClientLabel } from '@/lib/orders/clientRef';
import { maskOrderRefs, worksOrderNo } from '@/lib/orders/worksOrder';
import { cutStep } from '@/lib/planning/jobSteps';
import { isOperation, OPERATION_LABELS, type Operation } from '@/lib/planning/machines';
import { refId } from '@/lib/planning/partCodes';
import { barsKg, cardNo, checkEntry, defaultMachine, idleGapMinutes, planBars, routeFromRegister, sortOpen, type CutPlanOut, type OpenLine } from '@/lib/planning/dailyPlan';
import { getPlanSettings } from '@/modules/settings/server';
import { barsOnPlans } from '@/lib/planning/barsOnPlans';
import { parseTypedCut, typedCutPlan, typedCutProblem } from '@/lib/planning/typedCut';
import { activeCodesFor } from '@/modules/partcodes/server/partCodes';
import { generateMissingPartDrawings } from '@/modules/drawingmap/server/autoDrawings';
import { audit, type Tx } from '@/modules/rm/server/common';
import { markInfos } from './jobs';
import { holeKey, markHoleSources } from './cutHoles';
import { cardBarGroups, type BarGroupRow, type CardLineLite, type CardTagLite, type HoleSources } from '@/lib/planning/cutNextStep';
import { cardSplitCheck, dayMoved, istDay, type CardSplitResult } from '@/lib/factory/stageFlow';
import { resolveLabour } from './labour';
import { jobAllocationsFor, noteLabourVsAllocation } from './jobAllocation';
import type { JobAllocation } from '@/lib/planning/jobAllocation';
import { firstPieceState } from '@/modules/qa/server/phase2';
import { firstPieceGate } from '@/lib/qa/limits';
import { cardDrawingGaps, cardLinesApproved, combinedRefLabels, firstOffFor, partDrawingFilesFor, pieceDrawingNo } from '@/modules/drawingmap/server/approvedRefs';
import { NOT_AVAILABLE, approvalRefText, gatedOpen, planCutLength, type ApprovedRef } from '@/lib/drawingmap/approvedRef';
import { checkNextStage } from '@/lib/outsideJob/rules';
import { partFor, type PartIndex } from '@/lib/assembly/partNo';
import { partIndexFor } from '@/modules/assembly/server/partNos';
import { clearedForLine, createCardsForPlan, marksNeedingOutside, outsideInfoForLines, type MarkOutside } from '@/modules/outsideJob/server/service';
import { checkOther, checkSplit, parseEntryHeader, sourceFromBar, cleanListFilters, type EntryHeader } from '@/lib/planning/entryDetails';
import { MANUAL_LABEL } from '@/lib/planning/dailyEntry';
import { CUT_STAGES, entryUrl, finishedPieces, markStages, offCardStageInput, orderRoute, parseRouteEdit, plannedRoute, PRIORITY_LABEL, readyQty, stageLabel, STAGE_ORDER, stockMissing, waitingOffCard } from '@/lib/planning/prodStages';
import { orderPriorities, priorityRows, type OrderPriority } from './priority';
import { sectionMachineMap } from './sectionMachines';
import { mappedMachine } from '@/lib/factory/machineTypeBoard';
import { markPriorityMap } from './markPriority';
import { markPriorityAt } from '@/lib/planning/markPriority';
import { backfillRemarkSql, liftBackfilled } from '@/lib/inspection/inspectionBackfill';
import { rankStageRows, sortStageRows } from '@/lib/planning/stagePriority';
import { stagePriorityCtx } from './stagePriority';
import { markGates } from '@/modules/drawingValidation/server/service';
import { CARD_CHECK_BY } from '../cardCheckBy';
import { entryBelongsOn } from '@/lib/planning/doubleCut';
import { stockMissingRows, type SmLot } from './stockMissing';
import { USABLE_DECISIONS } from '@/modules/rm/columns';
import { parseReceiptMarker, tagsOf } from '@/lib/planning/receiptPlan';
import { readyAfterPendingDeletes } from '@/lib/stores/entryDelete';
import type { StageScrapIn } from './stageScrap';
import { cutPiecesByMark } from './cutSoFar';
import { suppliedBeyondCutByMark } from './suppliedSoFar';
import type { BarStock, BomIssueRow, CardLineView, CardView, DayReport, DraftBomInfo, EntryLine, EntryMachine, ExceptionRow, MarkStageRow, PlanOptions, PlanSection, PlanView } from '../dailyPlanTypes';

// Daily Plan -> production card -> entry per machine (Puja's build guide 01-12-2026).
// Pure rules (priority, first-fit-decreasing pattern, entry checks): src/lib/planning/dailyPlan.ts.
//
// Open BOM balance = pieces of the validated ("✓ Correct") BOMs of open orders, less pieces made (the higher of the
// cutting entries and the pieces supplied – rule 235, madeByOrderMark) and less pieces still to cut on open cards.

const sql = Prisma.sql;
type Db = Tx | typeof prisma;
const CUT: readonly string[] = ['CROPPING', 'SHEARING'];
const day = (d: Date) => d.toISOString().slice(0, 10);
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const opLabel = (op: string) => (isOperation(op) ? OPERATION_LABELS[op] : op);
const upper = (s: string) => s.trim().toUpperCase();
const OPEN_PLANS = ['DRAFT', 'RELEASED'];

export interface Demand extends OpenLine {
  sectionKey: string;
  client: string | null;
  bomPieceId: number;
  member: string | null;
  drawingNo: string | null;
  unitWtKg: number | null;
  uploadId: number;
  /** BOM cut length (lengthMm is the plan cut length: the verified blank length of a forming item). */
  bomLengthMm: number;
  /** Status of the order's latest BOM: CORRECT, else DRAFT (planned only as "Provisional", no cards). */
  bomStatus: string;
  /** DemandOpts.detail: BOM qty of the line (all sets) and pieces still to cut on open cards of the line. */
  bomQty?: number;
  onCards?: number;
  /** DemandOpts.detail: pieces of the line already cut (rule 244 MC cap). */
  cut?: number;
}

export interface DemandOpts {
  /** Only these orders. */
  orderIds?: number[];
  /** Also orders whose latest BOM is still a draft (plan from received material: "Provisional"). */
  includeDraft?: boolean;
  /** Stock assignment (Puja 09-12-2026): the full open quantity – the first-off sample limit of forming items applies to
   *  the cutting plan, not to reserving bars for an order. */
  ungated?: boolean;
  /** Open need (src/modules/production/server/openNeed.ts, Puja 11-12-2026): every BOM line, covered ones too, with its
   *  BOM qty and pieces on open cards – the open-need netting recounts the rest. */
  detail?: boolean;
}

/** Open BOM lines (validated BOMs of open orders), one section or all; reserved rank for a bar length. */
export async function openDemand(db: Db, sectionKey: string | null, barLengthMm: number | null, excludePlanId: number | null = null, prio?: Map<number, OrderPriority>, dopts: DemandOpts = {}): Promise<{ lines: Demand[]; draftBoms: string[] }> {
  if (dopts.orderIds && !dopts.orderIds.length) return { lines: [], draftBoms: [] };
  const orders = await db.order.findMany({
    where: { cancelStatus: null, ...(dopts.orderIds ? { id: { in: dopts.orderIds } } : {}) },
    select: { id: true, poNumber: true, client: true, project: true, endClient: true, scheme: true, poDate: true, state: true, deliveryDue: true, createdAt: true, docket: { select: { partyName: true, state: true, deliveryState: true } } },
  });
  const uploads = await db.$queryRaw<{ orderId: number; id: number; status: string }[]>(sql`SELECT DISTINCT ON (order_id) order_id AS "orderId", id, status FROM bom_uploads ORDER BY order_id, id DESC`);
  const upBy = new Map(uploads.map((u) => [u.orderId, u]));
  const draftBoms: string[] = [];
  const live = orders.filter((o) => {
    const u = upBy.get(o.id);
    if (u && u.status !== 'CORRECT') draftBoms.push(o.poNumber);
    return u?.status === 'CORRECT' || (!!u && !!dopts.includeDraft);
  });
  if (!live.length) return { lines: [], draftBoms };
  const ids = live.map((o) => o.id);
  const pieces = await db.bomPiece.findMany({
    where: { uploadId: { in: live.map((o) => upBy.get(o.id)!.id) }, ...(sectionKey ? { sectionKey } : { sectionKey: { not: null } }), lengthMm: { gt: 0 }, scopeRemoved: false, clientSupply: false },
    select: { id: true, uploadId: true, markNo: true, description: true, section: true, sectionKey: true, lengthMm: true, totalQty: true, qtyPerSet: true, kgPerM: true, unitWtKg: true, raw: true },
    orderBy: { rowNo: 'asc' },
  });
  const [cut, onCards, planDates, codes, jobs, stock, masters] = await Promise.all([
    // Cut so far per order + mark: the one count shared with the open-stock match and the RM indent ("already cut").
    cutPiecesByMark(db, ids),
    // Still to cut on open cards (planned less made at the cutting operation of the line).
    db.$queryRaw<{ bomLineId: number; pending: number }[]>(sql`SELECT l.bom_line_id AS "bomLineId",
        coalesce(sum(greatest(l.planned_pcs - coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = l.card_line_id AND e.operation IN ('CROPPING', 'SHEARING')), 0), 0)), 0)::int AS pending
      FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
      WHERE l.status = 'OPEN' AND l.bom_line_id IS NOT NULL AND p.status IN ('DRAFT', 'RELEASED') ${excludePlanId ? sql`AND p.plan_id <> ${excludePlanId}` : sql``} GROUP BY 1`),
    db.$queryRaw<{ orderId: number; d: string | null }[]>(sql`SELECT order_id AS "orderId", to_char(min(planning_date), 'YYYY-MM-DD') AS d FROM register_planning_lots WHERE order_id IS NOT NULL GROUP BY 1`),
    activeCodesFor(ids),
    db.productionJob.findMany({ where: { sourceType: { in: ['STOCK', 'RECEIPT'] }, orderId: { in: ids }, ...(sectionKey ? { sectionKey } : {}), ...(barLengthMm ? { barLengthMm } : {}) }, select: { orderId: true, sourceType: true, lines: { select: { markNo: true, lengthMm: true } } } }),
    barLengthMm && sectionKey ? db.rmStoreStock.findMany({ where: { active: true, sectionKey, lengthMm: barLengthMm, reservedIndentNo: { not: null } }, select: { reservedIndentNo: true } }) : Promise.resolve([]),
    db.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(pieces.map((p) => p.sectionKey!))] } }, select: { sectionKey: true, kgPerM: true } }),
  ]);
  // Mark priority at cutting (backlog 3.9): P1 marks (e.g. offered in an inspection call) are planned first.
  const markPrio = await markPriorityMap(ids, db);
  const cutLeft = new Map(cut.map((c) => [`${c.orderId}|${c.mark}`, c.pieces]));
  const cutTotal = new Map(cutLeft);
  // Rule 235 extended (Puja 11-12-2026, OZ26826-003): pieces supplied without a cutting entry (order_mark_supply SUPPLIED,
  // dispatch packing lists, supplied_trace; pro rata to the dispatched / Tally kg when no mark-wise record) are made too –
  // made = max(cut, supplied), the same count as Assign to order. SHORT_SUPPLY marks stay open. No supply = as before.
  const upOrder = new Map(live.map((o) => [upBy.get(o.id)!.id, o.id]));
  const withPieces = [...new Set(pieces.map((p) => upOrder.get(p.uploadId)).filter((x): x is number => x !== undefined))];
  for (const [k, n] of await suppliedBeyondCutByMark(db, withPieces, cut)) cutLeft.set(k, (cutLeft.get(k) ?? 0) + n);
  // First-off sample gate (forming items): one sample until the verified blank length is entered.
  const orderOfUpload = new Map(live.map((o) => [upBy.get(o.id)!.id, o.id]));
  const firstOff = await firstOffFor(pieces.filter((p) => p.markNo?.trim()).map((p) => ({ orderId: orderOfUpload.get(p.uploadId)!, markNo: p.markNo!, sectionKey: p.sectionKey, section: p.section, description: p.description })), db);
  const cardedByMark = new Map<string, number>();
  const cardBy = new Map(onCards.map((c) => [c.bomLineId, c.pending]));
  const planBy = new Map(planDates.map((p) => [p.orderId, p.d]));
  const kgm = new Map(masters.map((m) => [m.sectionKey, m.kgPerM.toNumber()]));
  const rank = new Map<string, number>();
  for (const j of jobs)
    for (const l of j.lines) {
      const k = `${j.orderId}|${upper(l.markNo)}|${l.lengthMm}`;
      rank.set(k, Math.min(rank.get(k) ?? 2, j.sourceType === 'STOCK' ? 0 : 1));
    }
  const stockOrders = new Set(stock.map((s) => Number(s.reservedIndentNo!.split('-')[1])).filter(Number.isFinite));
  const orderOf = new Map(live.map((o) => [upBy.get(o.id)!.id, o]));
  const lines: Demand[] = [];
  for (const p of pieces) {
    if (!p.markNo?.trim() || isNotFabricated(p.raw)) continue;
    const o = orderOf.get(p.uploadId)!;
    const qty = Math.floor(num(p.totalQty) ?? 0);
    if (qty <= 0) continue;
    const mark = upper(p.markNo);
    const ck = `${o.id}|${mark}`;
    // Cut pieces of a mark count against its BOM lines in BOM order.
    const done = Math.min(qty, cutLeft.get(ck) ?? 0);
    cutLeft.set(ck, (cutLeft.get(ck) ?? 0) - done);
    const fo = firstOff.get(ck);
    const carded = cardedByMark.get(ck) ?? 0;
    cardedByMark.set(ck, carded + (cardBy.get(p.id) ?? 0));
    const open = dopts.ungated ? qty - done - (cardBy.get(p.id) ?? 0) : gatedOpen(qty - done - (cardBy.get(p.id) ?? 0), fo, (cutTotal.get(ck) ?? 0) + carded + (cardBy.get(p.id) ?? 0));
    if (fo?.needsForming && !fo.verifiedBlankMm) cardedByMark.set(ck, (cardedByMark.get(ck) ?? 0) + Math.max(0, open));
    if (open <= 0 && !dopts.detail) continue;
    const planLen = planCutLength(p.lengthMm!, fo);
    const state = o.state ?? o.docket?.deliveryState ?? o.docket?.state ?? null;
    const raw = (p.raw ?? null) as Record<string, unknown> | null;
    const kpm = kgm.get(p.sectionKey!) ?? num(p.kgPerM);
    lines.push({
      key: String(p.id),
      orderId: o.id,
      poNumber: o.poNumber,
      client: clientLabel({ client: o.client || o.docket?.partyName, state, project: o.project, endClient: o.endClient, scheme: o.scheme, poDate: o.poDate }) || null,
      markNo: p.markNo.trim(),
      lengthMm: planLen,
      bomLengthMm: p.lengthMm!,
      open,
      reservedRank: rank.get(`${o.id}|${mark}|${p.lengthMm}`) ?? (stockOrders.has(o.id) ? 0 : 2),
      // Production priority of the order (Admin, else due date + forecast slip): 1 High, 2 Normal, 3 Low.
      priority: prio?.get(o.id)?.rank ?? null,
      markPriority: markPriorityAt(markPrio, o.id, p.markNo, 'CUTTING'),
      deliveryDue: o.deliveryDue ? day(o.deliveryDue) : null,
      planDate: planBy.get(o.id) ?? day(o.createdAt),
      partCode: codes.get(refId(o.id, p.markNo, p.lengthMm))?.code ?? null,
      sectionKey: p.sectionKey!,
      bomPieceId: p.id,
      member: p.description,
      drawingNo: pieceDrawingNo(p.markNo, raw, p.lengthMm),
      unitWtKg: kpm !== null ? r3((planLen * kpm) / 1000) : num(p.unitWtKg),
      uploadId: p.uploadId,
      bomStatus: upBy.get(o.id)?.status ?? 'DRAFT',
      ...(dopts.detail ? { bomQty: qty, onCards: cardBy.get(p.id) ?? 0, cut: done } : {}),
      // BOM qty per set of the mark: planBars balances the marks of a set (optimizer, 06-12-2026).
      ...({ qtyPerSet: num(p.qtyPerSet) } as unknown as Partial<OpenLine>),
    });
  }
  return { lines, draftBoms };
}

/** Bars in the plant per section + length (store stock, accepted lots) less bars on open daily plans. */
async function heldIds(): Promise<number[]> {
  const { heldStockIds } = await import('@/modules/satya/server/assign');
  return heldStockIds();
}

import { reservedOrderOf } from '@/lib/planning/stockMissing';

export async function barStock(db: Db, keys: string[], excludePlanId: number | null = null): Promise<Map<string, BarStock[]>> {
  // Puja 07-12-2026: RM lots waiting for delete approval are on hold – never planned (store rows: heldIds()).
  const delLots = await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(prisma, 'RM_LOT');
  const [stock, lots, planned, cutClosed] = await Promise.all([
    // Rows held by a pending STOCK_ASSIGN request (user 04-12-2026) are never planned until Puja approves.
    db.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: null, sectionKey: { in: keys }, id: { notIn: await heldIds() } }, select: { sectionKey: true, lengthMm: true, qty: true, kind: true, reservedIndentNo: true } }),
    // Usable decisions (Puja 06-12-2026): accepted, accepted – re-planned and accepted on debit note.
    db.rmReceiptLot.findMany({ where: { sectionKey: { in: keys }, decision: { in: [...USABLE_DECISIONS] }, ...(delLots.length ? { id: { notIn: delLots } } : {}) }, select: { id: true, sectionKey: true, measuredLengthMm: true, nos: true } }),
    db.$queryRaw<{ sectionKey: string; len: number; bars: number }[]>(sql`SELECT l.section_key AS "sectionKey", l.bar_length_mm AS len, sum(l.qty_bars)::int AS bars
      FROM daily_plan_line l JOIN daily_plan p ON p.plan_id = l.plan_id WHERE p.status IN ('DRAFT', 'RELEASED') ${excludePlanId ? sql`AND p.plan_id <> ${excludePlanId}` : sql``} GROUP BY 1, 2`),
    // Bars of received lots already cut on CLOSED plans (pieces cut / pieces per bar of the card) – they are gone.
    keys.length
      ? db.$queryRaw<{ sectionKey: string; len: number; bars: number }[]>(sql`SELECT c.section_key AS "sectionKey", c.bar_length_mm AS len,
          coalesce(sum(CASE WHEN c.pieces > 0 AND c.bars_used > 0 THEN ceil(coalesce((SELECT sum(e.qty_made) FROM production_entry e JOIN production_card_line cl ON cl.card_line_id = e.card_line_id
              WHERE cl.card_id = c.card_id AND e.operation IN ('CROPPING', 'SHEARING')), 0)::numeric / (c.pieces::numeric / c.bars_used)) ELSE 0 END), 0)::int AS bars
          FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id JOIN daily_plan_line l ON l.line_id = c.plan_line_id
          WHERE p.status = 'CLOSED' AND l.source ILIKE '%new bar%' AND c.section_key IN (${Prisma.join(keys)}) GROUP BY 1, 2`).catch(() => [])
      : Promise.resolve([]),
  ]);
  const out = new Map<string, BarStock[]>();
  const add = (k: string, len: number, nos: number, source: string) => {
    const list = out.get(k) ?? [];
    const b = list.find((x) => x.lengthMm === len);
    if (b) {
      b.nos += nos;
      if (!b.source.includes(source)) b.source += ` + ${source}`;
    } else list.push({ lengthMm: len, nos, onPlans: 0, available: 0, source });
    out.set(k, list);
  };
  const { indentLabeller } = await import('@/modules/orders/server/indentLabel');
  const lbl = await indentLabeller();
  for (const s of stock) {
    add(s.sectionKey, s.lengthMm, s.qty, s.kind === 'OFFCUT' ? 'offcut' : s.reservedIndentNo ? `old stock (reserved ${lbl(s.reservedIndentNo)})` : 'old stock');
    // Puja 20-12-2026: bars reserved for one order are never offered to another order's plan.
    const ro = reservedOrderOf(s.reservedIndentNo);
    if (ro !== null && s.kind !== 'OFFCUT') {
      const b = out.get(s.sectionKey)!.find((x) => x.lengthMm === s.lengthMm)!;
      const r = (b.reservedBy ??= []).find((x) => x.orderId === ro);
      if (r) r.nos += s.qty;
      else b.reservedBy.push({ orderId: ro, nos: s.qty });
    }
  }
  // Received bars less those already cut on closed plans (never below 0 per section + length).
  const lotBars = new Map<string, number>();
  // Rule 227: bars used up by an inspection backfill (cut for pieces inspected before) are not stock.
  const { consumedBars, consumedOf } = await import('@/modules/rm/server/lotAllocationRead');
  const usedUp = await consumedBars(lots.map((l) => l.id));
  for (const l of lots) lotBars.set(`${l.sectionKey}|${l.measuredLengthMm}`, (lotBars.get(`${l.sectionKey}|${l.measuredLengthMm}`) ?? 0) + Math.max(0, l.nos - consumedOf(usedUp, l.id)));
  for (const c of cutClosed) {
    const k = `${c.sectionKey}|${c.len}`;
    if (lotBars.has(k)) lotBars.set(k, Math.max(0, lotBars.get(k)! - Number(c.bars)));
  }
  for (const [k, nos] of lotBars) {
    const [sk, len] = k.split('|');
    if (nos > 0) add(sk, Number(len), nos, 'reserved new bar');
  }
  // Two bars of one supply differ by up to the plus tolerance each way.
  const nearMm = 2 * (await getPlanSettings()).tolPlusMm;
  for (const [k, list] of out) {
    // A card names one bar length; the bars may be of the next received length (5940 / 5910) – never counted free twice.
    const on = barsOnPlans(list.map((b) => ({ lengthMm: b.lengthMm, nos: b.nos, received: b.source.includes('reserved new bar') })), planned.filter((p) => p.sectionKey === k).map((p) => ({ lengthMm: p.len, bars: p.bars })), nearMm);
    list.forEach((b, i) => {
      b.onPlans = on[i];
      b.available = Math.max(0, b.nos - on[i]);
    });
    list.sort((a, b) => b.lengthMm - a.lengthMm);
  }
  return out;
}

/** BOM rows with an issue flag per upload (read-only; flagged rows are never fixed here). At most `limit` rows each. */
export async function bomIssueRows(uploadIds: number[], limit = 100): Promise<Map<number, { flagged: number; rows: BomIssueRow[] }>> {
  const out = new Map<number, { flagged: number; rows: BomIssueRow[] }>();
  if (!uploadIds.length) return out;
  const rows = await prisma.bomPiece
    .findMany({
      where: { uploadId: { in: uploadIds }, scopeRemoved: false, OR: [{ flagMarkLength: true }, { flagBlankQty: true }, { flagKgm: true }, { flagFractionalSets: true }, { flagSection: true }] },
      select: { id: true, uploadId: true, rowNo: true, markNo: true, section: true, lengthMm: true, totalQty: true, issues: true, flagMarkLength: true, flagBlankQty: true, flagKgm: true, flagFractionalSets: true, flagSection: true },
      orderBy: [{ uploadId: 'asc' }, { rowNo: 'asc' }],
    })
    .catch(() => []);
  for (const r of rows) {
    const e = out.get(r.uploadId) ?? { flagged: 0, rows: [] };
    e.flagged++;
    const why =
      r.issues?.trim() ||
      [r.flagMarkLength && 'mark / length', r.flagBlankQty && 'qty blank', r.flagKgm && 'kg/m', r.flagFractionalSets && 'fractional sets', r.flagSection && 'section not in master'].filter(Boolean).join(', ');
    if (e.rows.length < limit) e.rows.push({ pieceId: r.id, rowNo: r.rowNo, markNo: r.markNo, section: r.section, lengthMm: r.lengthMm, qty: num(r.totalQty), issues: why });
    out.set(r.uploadId, e);
  }
  return out;
}

/** Sections with open BOM balance (pcs / kg, orders, lengths) and the bars available for each. */
export async function planOptions(): Promise<PlanOptions> {
  const [{ lines, draftBoms }, s] = await Promise.all([openDemand(prisma, null, null), getPlanSettings()]);
  const keys = [...new Set(lines.map((l) => l.sectionKey))];
  const [masters, bars] = await Promise.all([prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true } }), barStock(prisma, keys)]);
  const m = new Map(masters.map((x) => [x.sectionKey, x]));
  const sections: PlanSection[] = keys.map((k) => {
    const ls = lines.filter((l) => l.sectionKey === k);
    const byLen = new Map<number, number>();
    for (const l of ls) byLen.set(l.lengthMm, (byLen.get(l.lengthMm) ?? 0) + l.open);
    return {
      sectionKey: k,
      label: m.get(k)?.label ?? k,
      kgPerM: m.get(k)?.kgPerM.toNumber() ?? null,
      openPieces: ls.reduce((a, l) => a + l.open, 0),
      openKg: ls.every((l) => l.unitWtKg !== null) ? r3(ls.reduce((a, l) => a + l.open * (l.unitWtKg ?? 0), 0)) : null,
      // Factory screens only (Daily plan, Stages): works order nos., never the client PO (rule 241).
      orders: [...new Set(ls.map((l) => worksOrderNo(l.orderId)))],
      lengths: [...byLen.entries()].sort((a, b) => b[0] - a[0]).map(([lengthMm, open]) => ({ lengthMm, open })),
      bars: bars.get(k) ?? [],
    };
  });
  // Priority per order with open balance; sections with nothing to plan from (raise an indent).
  const byOrder = new Map<number, { orderId: number; poNumber: string; client: string | null; deliveryDue: string | null; openPieces: number; openKg: number | null }>();
  for (const l of lines) {
    // Factory screens only (rule 241): no client is sent – the order shows as its works order no.
    const o = byOrder.get(l.orderId) ?? { orderId: l.orderId, poNumber: l.poNumber, client: null, deliveryDue: l.deliveryDue, openPieces: 0, openKg: 0 };
    o.openPieces += l.open;
    o.openKg = o.openKg === null || l.unitWtKg === null ? null : r3(o.openKg + l.open * l.unitWtKg);
    byOrder.set(l.orderId, o);
  }
  const priorities = await priorityRows([...byOrder.values()]);
  const missing = stockMissing(sections).map((m) => ({
    ...m,
    orders: [...new Map(lines.filter((l) => l.sectionKey === m.sectionKey).map((l) => [l.orderId, { orderId: l.orderId, poNumber: l.poNumber }])).values()],
  }));
  // One row per section + order lot (user 04-12-2026): Plan now (bars available) / Ordered – awaiting / Missing,
  // with indent / PO status and ordered-to or proposed vendor.
  const missKey = new Map(missing.map((m) => [m.sectionKey, m.reason]));
  const lots: SmLot[] = [];
  for (const sec of sections) {
    const by = new Map<number, SmLot>();
    const bars = sec.bars.filter((b) => b.available > 0).map((b) => ({ lengthMm: b.lengthMm, available: b.available, source: b.source, reservedBy: b.reservedBy }));
    for (const l of lines.filter((x) => x.sectionKey === sec.sectionKey)) {
      const e = by.get(l.orderId) ?? { sectionKey: sec.sectionKey, section: sec.label, orderId: l.orderId, poNumber: l.poNumber, client: null, deliveryDue: l.deliveryDue, openPieces: 0, openKg: 0, reason: missKey.get(sec.sectionKey) ?? 'HAS_BARS', bars, pieces: [] as { lengthMm: number; open: number }[] };
      e.openPieces += l.open;
      const pc = e.pieces.find((x) => x.lengthMm === l.lengthMm);
      if (pc) pc.open += l.open;
      else e.pieces.push({ lengthMm: l.lengthMm, open: l.open });
      e.openKg = e.openKg === null || l.unitWtKg === null ? null : r3(e.openKg + l.open * l.unitWtKg);
      by.set(l.orderId, e);
    }
    lots.push(...[...by.values()].filter((e) => e.openPieces > 0));
  }
  // "BOM not validated": orders whose latest BOM upload is still a draft (not planned).
  const drafts = await prisma.$queryRaw<{ orderId: number; poNumber: string; client: string | null; partyName: string | null; deliveryDue: string | null; kg: number | null; uploadId: number; status: string }[]>(sql`
    SELECT o.id AS "orderId", o.po_number AS "poNumber", o.client, d.party_name AS "partyName", to_char(o.delivery_due, 'YYYY-MM-DD') AS "deliveryDue", u.id AS "uploadId", u.status,
      (SELECT sum(coalesce(nullif(p.unit_wt_kg, 0), m.kg_per_m * p.length_mm / 1000.0, 0) * coalesce(p.total_qty, 0))::float FROM bom_pieces p LEFT JOIN section_master m ON m.section_key = p.section_key WHERE p.upload_id = u.id AND NOT p.scope_removed AND NOT p.client_supply) AS kg
    FROM (SELECT DISTINCT ON (order_id) order_id, id, status FROM bom_uploads ORDER BY order_id, id DESC) u
    JOIN orders o ON o.id = u.order_id LEFT JOIN "docket-party-name" d ON d.id = o.docket_id
    WHERE u.status <> 'CORRECT' AND o.cancel_status IS NULL`).catch(() => []);
  // Puja 06-12-2026: each draft shows its reason (Draft / N rows with issues), the issue rows and "Validate BOM".
  const issues = await bomIssueRows(drafts.map((d) => d.uploadId));
  const draftBomRows: DraftBomInfo[] = drafts.map((d) => ({
    orderId: d.orderId,
    poNumber: d.poNumber,
    client: null, // factory screen (rule 241): no client sent
    deliveryDue: d.deliveryDue,
    kg: d.kg ? Math.round(d.kg) : null,
    uploadId: d.uploadId,
    status: d.status,
    flaggedRows: issues.get(d.uploadId)?.flagged ?? 0,
    issues: issues.get(d.uploadId)?.rows ?? [],
  }));
  const sm = await stockMissingRows(lots).catch(() => ({ rows: [], vendorChoices: [] }));
  return { date: istToday(), kerfMm: s.kerfMm, minOffcutMm: s.minOffcutMm, endAllowanceMm: s.endAllowanceMm, sections: sections.sort((a, b) => a.label.localeCompare(b.label)), draftBoms, priorities, stockMissing: missing, lots: sm.rows, vendorChoices: sm.vendorChoices, draftBomRows };
}

interface LineIn {
  item: string;
  sectionKey: string;
  barLengthMm: number;
  qtyBars: number;
  remarks: string;
}

function parseLines(input: unknown): LineIn[] {
  if (!Array.isArray(input) || !input.length) throw new UserError('Add at least one plan line.');
  if (input.length > 50) throw new UserError('At most 50 lines in one plan.');
  return input.map((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const sectionKey = String(o.sectionKey ?? '').trim();
    if (!sectionKey) throw new UserError(`Line ${i + 1}: choose the section.`);
    const barLengthMm = Number(o.barLengthMm);
    if (!Number.isInteger(barLengthMm) || barLengthMm < 100 || barLengthMm > 20000) throw new UserError(`Line ${i + 1}: choose the bar length.`);
    const qtyBars = Number(o.qtyBars);
    if (!Number.isInteger(qtyBars) || qtyBars <= 0 || qtyBars > 100000) throw new UserError(`Line ${i + 1}: bars must be a whole number above 0.`);
    return { item: String(o.item ?? '').trim().slice(0, 200), sectionKey, barLengthMm, qtyBars, remarks: String(o.remarks ?? '').trim().slice(0, 500) };
  });
}

const planDate = (v: unknown) => {
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : istToday();
  if (Number.isNaN(Date.parse(d))) throw new UserError('Invalid date.');
  return d;
};

export async function lockPlans(tx: Tx) {
  // One plan change at a time: cards take open work and bars, two at once would double-plan them.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261201)`;
}

/** Save a draft plan (new, or replace the lines of a draft: its cards are removed until generated again). */
export async function savePlan(i: Record<string, unknown>, user: AuthUser) {
  const date = planDate(i.date);
  const lines = parseLines(i.lines);
  const note = String(i.note ?? '').trim().slice(0, 500) || null;
  const planId = Number(i.planId) > 0 ? Number(i.planId) : null;
  const saved = await prisma.$transaction(async (tx) => {
    await lockPlans(tx);
    const keys = [...new Set(lines.map((l) => l.sectionKey))];
    const [masters, bars] = await Promise.all([tx.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true } }), barStock(tx, keys, planId)]);
    const m = new Map(masters.map((x) => [x.sectionKey, x]));
    // Validation: never more bars than in stock / reserved for the section + length (all lines together).
    const want = new Map<string, number>();
    for (const l of lines) want.set(`${l.sectionKey}|${l.barLengthMm}`, (want.get(`${l.sectionKey}|${l.barLengthMm}`) ?? 0) + l.qtyBars);
    for (const [k, n] of want) {
      const [sk, len] = k.split('|');
      const b = bars.get(sk)?.find((x) => x.lengthMm === Number(len));
      if (!b) throw new UserError(`${m.get(sk)?.label ?? sk} ${len} mm: no bars in stock / reserved for this length.`);
      if (n > b.available) throw new UserError(`${m.get(sk)?.label ?? sk} ${len} mm: ${n} bars planned but only ${b.available} available (${b.nos} in plant, ${b.onPlans} on other open plans).`);
    }
    let plan;
    if (planId) {
      plan = await tx.dailyPlan.findUnique({ where: { id: planId } });
      if (!plan) throw new UserError('Plan not found.');
      if (plan.status !== 'DRAFT') throw new UserError(`Plan ${plan.planNo} is ${plan.status.toLowerCase()}: it cannot be changed.`);
      await tx.dailyPlanLine.deleteMany({ where: { planId } });
      plan = await tx.dailyPlan.update({ where: { id: planId }, data: { planDate: new Date(`${date}T00:00:00Z`), note } });
      await audit(tx, user, 'daily_plan', plan.id, 'lines (draft replaced, cards removed)', null, lines);
    } else {
      const n = await tx.dailyPlan.count({ where: { planDate: new Date(`${date}T00:00:00Z`) } });
      plan = await tx.dailyPlan.create({ data: { planNo: `DP-${date.replace(/-/g, '').slice(2)}-${n + 1}`, planDate: new Date(`${date}T00:00:00Z`), note, createdBy: user.name, createdById: user.id } });
      await audit(tx, user, 'daily_plan', plan.id, 'ALL_FIELDS', 'NONE (New Record)', { planNo: plan.planNo, date, lines });
    }
    for (const [k, l] of lines.entries()) {
      const kpm = m.get(l.sectionKey)?.kgPerM.toNumber() ?? null;
      const b = bars.get(l.sectionKey)?.find((x) => x.lengthMm === l.barLengthMm);
      await tx.dailyPlanLine.create({ data: { planId: plan.id, lineNo: k + 1, item: l.item || null, sectionKey: l.sectionKey, sectionLabel: m.get(l.sectionKey)?.label ?? l.sectionKey, barLengthMm: l.barLengthMm, qtyBars: l.qtyBars, qtyKg: barsKg(l.qtyBars, l.barLengthMm, kpm), kgPerM: kpm, source: b?.source ?? null, remarks: l.remarks || null } });
    }
    return { planId: plan.id, planNo: plan.planNo };
  });
  // User 04-12-2026: the other sections of the items on this plan are added for their machines (stock permitting).
  const companions = await addCompanionLines(saved.planId, user).catch((e) => {
    console.error('[daily plan] companion sections', e);
    return { added: 0, waiting: [] as CompanionWait[] };
  });
  return { ...saved, autoAdded: companions.added, waiting: companions.waiting };
}

type RouteStep = { op: Operation; label: string };

/** Generate (or regenerate) the cards of a draft plan: pattern, allocation, route, machines; then part drawings. */
/** Shared state while the cards of one plan are written (normal plan and plan from received material). */
export interface CardCtx {
  tx: Tx;
  plan: { id: number; planNo: string; planDate: Date };
  user: AuthUser;
  prio: Map<number, OrderPriority>;
  overrides: Map<string, string[]>;
  machines: { id: number; code: string; operation: string }[];
  date: string;
  n: number;
  machineLoad: Map<number, number>;
  infoCache: Map<number, Awaited<ReturnType<typeof markInfos>>>;
  regRoutes: Map<string, string[]>;
  outsideCache: Map<number, Map<string, MarkOutside>>;
  taken: Map<string, number>;
  warnings: string[];
  cardIds: number[];
  orderIds: Set<number>;
  /** Section -> machine per machine type (Orders on machines); the default machine of a card operation when set. */
  sectionMachines?: Map<string, number>;
}

/** Card writer of a draft plan: removes its cards, then cards are numbered PC-YYMMDD-NNN. */
export async function cardContext(tx: Tx, plan: { id: number; planNo: string; planDate: Date }, user: AuthUser, prio: Map<number, OrderPriority>): Promise<CardCtx> {
  // A draft card can now take entries (Puja 07-12-2026): never regenerate (delete) cards that have production on them.
  const planCardIds = (await tx.planCard.findMany({ where: { planId: plan.id }, select: { id: true } })).map((c) => c.id);
  const booked = planCardIds.length ? await tx.cardEntry.findFirst({ where: { cardId: { in: planCardIds } }, select: { cardNo: true } }) : null;
  if (booked) throw new UserError(`Plan ${plan.planNo}: production is already entered on card ${booked.cardNo} – the cards cannot be regenerated. Make a new plan for the rest.`);
  await tx.planCard.deleteMany({ where: { planId: plan.id } });
  const overrides = new Map((await tx.markRouteOverride.findMany()).map((r) => [`${r.orderId}|${upper(r.markNo)}`, r.route]));
  const machines = await tx.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
  const date = day(plan.planDate);
  const prefix = `PC-${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}-`;
  const n = await tx.planCard.count({ where: { cardNo: { startsWith: prefix } } });
  const sectionMachines = await sectionMachineMap(tx);
  return { tx, plan, user, prio, overrides, machines, sectionMachines, date, n, machineLoad: new Map(), infoCache: new Map(), regRoutes: new Map(), outsideCache: new Map(), taken: new Map(), warnings: [], cardIds: [], orderIds: new Set() };
}

/** What the route of a card line needs (a slice of CardCtx; also built alone by routeContext for lines added later). */
export type RouteCtx = Pick<CardCtx, 'tx' | 'overrides' | 'infoCache' | 'regRoutes' | 'outsideCache'>;

/** Route context for card lines added to an existing card (6 am cutting review, backlog 3.7) – removes nothing. */
export async function routeContext(tx: Tx): Promise<RouteCtx> {
  const overrides = new Map((await tx.markRouteOverride.findMany()).map((r) => [`${r.orderId}|${upper(r.markNo)}`, r.route]));
  return { tx, overrides, infoCache: new Map(), regRoutes: new Map(), outsideCache: new Map() };
}

/**
 * Route of one card line: edited route > approved drawing steps > register "INVOLVE PROCESS" > cutting only (flagged),
 * in shop stage order; threading at G.M. Dalui leaves the in-house route (outside job work after cutting).
 */
export async function lineRoute(ctx: RouteCtx, d: Demand, dem: Demand[]) {
  const tx = ctx.tx;
  if (!ctx.infoCache.has(d.orderId)) ctx.infoCache.set(d.orderId, await markInfos(tx, d.orderId, d.uploadId));
  const mi = ctx.infoCache.get(d.orderId)!.get(`${upper(d.markNo)}|${d.bomLengthMm}`);
  // Route: approved drawing steps; else the register "INVOLVE PROCESS"; else cutting only (flagged).
  let route: RouteStep[];
  let routeSource: string;
  let hold: string | null = null;
  const edited = ctx.overrides.get(`${d.orderId}|${upper(d.markNo)}`);
  if (edited?.length) {
    // Route edited by hand for this mark (Daily Plan / order): wins over drawing and register.
    // The drawing's steps (holes, bends …) are kept with it (PD_FEATURES_1312, Puja 13-12-2026): an edited route that
    // only added welding must not drop the punching / bending the part drawing shows.
    const cutOp = (edited.find((o) => CUT_STAGES.includes(o)) ?? cutStep(d.sectionKey).op) as Operation;
    const drawn = mi && !mi.hold ? mi.steps.map((s) => s.op) : [];
    route = orderRoute([...edited, ...drawn], cutOp).map((op) => ({ op, label: stageLabel(op) }));
    routeSource = 'EDITED';
  } else if (mi && !mi.hold && mi.steps.length) {
    route = [];
    for (const st of mi.steps) if (!route.some((r) => r.op === st.op)) route.push({ op: st.op, label: st.label });
    routeSource = 'DRAWING';
  } else {
    const rk = `${d.orderId}|${upper(d.markNo)}`;
    if (!ctx.regRoutes.has(rk)) {
      const rr = await tx.registerLine.findMany({ where: { orderId: d.orderId, duplicateOfId: null }, select: { markNo: true, route: true } });
      for (const r of rr) if (r.markNo && r.route.length) ctx.regRoutes.set(`${d.orderId}|${upper(r.markNo)}`, r.route);
      if (!ctx.regRoutes.has(rk)) ctx.regRoutes.set(rk, []);
    }
    const reg = routeFromRegister(ctx.regRoutes.get(rk)!);
    const c0 = cutStep(d.sectionKey);
    route = [{ op: c0.op, label: c0.label }, ...reg.map((op) => ({ op, label: OPERATION_LABELS[op] }))];
    routeSource = reg.length ? 'REGISTER' : 'CUT_ONLY';
    hold = mi?.hold ?? 'Drawing missing – link the approved drawing for this mark';
    if (!reg.length) hold = `${hold}; no process route in the planning register – cutting only`;
  }
  // Threading is not done at Ceebuild (Puja 01-12-2026): threaded marks go to the outside job-work
  // card (G.M. Dalui) after cutting; THREADING leaves the in-house route, later stages wait for the fit check.
  if (!ctx.outsideCache.has(d.orderId)) {
    const ms = dem.filter((x) => x.orderId === d.orderId).map((x) => ({ markNo: x.markNo, description: x.member }));
    ctx.outsideCache.set(d.orderId, await marksNeedingOutside(tx, d.orderId, ms));
  }
  const outside = ctx.outsideCache.get(d.orderId)!.get(upper(d.markNo)) ?? null;
  // Shop stage order: cutting -> punching / drilling -> notching -> bending -> welding -> threading -> marking.
  {
    const cutOp = (route.find((r) => CUT_STAGES.includes(r.op))?.op ?? cutStep(d.sectionKey).op) as Operation;
    const labels = new Map(route.map((r) => [r.op, r.label]));
    route = orderRoute(route.map((r) => r.op), cutOp).map((op) => ({ op, label: labels.get(op) ?? stageLabel(op) }));
  }
  if (outside) route = route.filter((r, k) => k === 0 || r.op !== 'THREADING');
  return { route, routeSource, hold, outside, mi };
}

/**
 * Material column of a card (Puja 21-12-2026): store rows (old stock / offcut with location) and usable received lots
 * (supplier, receipt, heat) of the card's section + bar length, as the plan line's source says.
 */
export async function cardMaterial(db: Db, sectionKey: string, barLengthMm: number, source: string | null) {
  const { materialInfo } = await import('@/lib/planning/materialSource');
  const nearMm = 2 * (await getPlanSettings()).tolPlusMm;
  const [store, lots] = await Promise.all([
    db.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: null, sectionKey }, select: { kind: true, lengthMm: true, qty: true, location: true, reservedIndentNo: true } }),
    db.rmReceiptLot.findMany({ where: { sectionKey, decision: { in: [...USABLE_DECISIONS] } }, select: { measuredLengthMm: true, nos: true, heatNo: true, location: true, receipt: { select: { supplier: true, receiptNo: true, receiptDate: true } } } }),
  ]);
  return materialInfo(
    barLengthMm,
    source,
    store,
    lots.map((l) => ({ supplier: l.receipt.supplier, receiptNo: l.receipt.receiptNo, receiptDate: day(l.receipt.receiptDate), heatNo: l.heatNo, nos: l.nos, lengthMm: l.measuredLengthMm, location: l.location })),
    nearMm,
  );
}

/**
 * One production card for a plan line: pattern, card lines (route, drawing, priority) and machine operations.
 * `avail` = the demand lines planned (pieces in cut.alloc), `dem` = the section's demand (outside-job marks),
 * `tagOf` = a note per line key shown first on the card line (e.g. "Offcut use – <PO> <mark> (no indent yet)").
 */
export async function writeCard(ctx: CardCtx, pl: { id: number; sectionKey: string; sectionLabel: string | null; barLengthMm: number; source?: string | null }, avail: Demand[], dem: Demand[], cut: CutPlanOut, tagOf: Map<string, string> = new Map()) {
  const tx = ctx.tx;
  const label = pl.sectionLabel ?? pl.sectionKey;
  const scrapMm = cut.barsUsed ? Math.round(cut.patterns.reduce((a, p) => a + p.scrapMm * p.bars, 0) / cut.barsUsed) : 0;
  const card = await tx.planCard.create({
    data: { cardNo: cardNo(ctx.date, ++ctx.n), planId: ctx.plan.id, planLineId: pl.id, cardDate: ctx.plan.planDate, sectionKey: pl.sectionKey, sectionLabel: label, barLengthMm: pl.barLengthMm, cuttingPattern: cut.patterns as unknown as Prisma.InputJsonValue, barsUsed: cut.barsUsed, scrapMm, scrapPct: cut.scrapPct, pieces: cut.pieces, ...(await cardMaterial(tx, pl.sectionKey, pl.barLengthMm, pl.source ?? null).then((m) => ({ materialSource: m.material, materialLocation: m.location, materialFrom: m.receivedFrom })).catch(() => ({}))) },
  });
  ctx.cardIds.push(card.id);
  const opTotals = new Map<Operation, { pcs: number; kg: number | null }>();
  for (const d of sortOpen(avail)) {
    const pcs = cut.alloc.get(d.key) ?? 0;
    if (pcs <= 0) continue;
    ctx.taken.set(d.key, (ctx.taken.get(d.key) ?? 0) + pcs);
    ctx.orderIds.add(d.orderId);
    const { route, routeSource, hold, outside, mi } = await lineRoute(ctx, d, dem);
    const kg = d.unitWtKg !== null ? r3(d.unitWtKg * pcs) : null;
    if (d.lengthMm !== d.bomLengthMm) ctx.warnings.push(`${card.cardNo} ${d.markNo}: cut at the verified blank length ${d.lengthMm} mm (BOM ${d.bomLengthMm} mm).`);
    for (const r of route) {
      const t = opTotals.get(r.op) ?? { pcs: 0, kg: 0 };
      t.pcs += pcs;
      t.kg = t.kg === null || kg === null ? null : r3(t.kg + kg);
      opTotals.set(r.op, t);
    }
    const line = await tx.planCardLine.create({
      data: {
        cardId: card.id,
        cardNo: card.cardNo,
        orderId: d.orderId,
        poNumber: d.poNumber,
        client: d.client,
        markNo: d.markNo,
        bomLineId: d.bomPieceId,
        partCode: d.partCode,
        member: d.member,
        cutLengthMm: d.lengthMm,
        plannedPcs: pcs,
        unitWtKg: d.unitWtKg,
        // Link key = Drawing No. of the BOM line (message 7, 01-12-2026).
        approvedDrawingNo: d.drawingNo ?? (mi?.drawingId ? mi.drawingNo : null),
        processRoute: route as unknown as Prisma.InputJsonValue,
        routeSource,
        routeHold: hold,
        outsideProcess: outside?.process ?? null,
        priority: ctx.prio.get(d.orderId)?.priority ?? null,
        priorityNote: [tagOf.get(d.key) ?? null, d.reservedRank === 0 ? 'old stock / reserved bar' : d.reservedRank === 1 ? 'reserved new bar' : null, ctx.prio.get(d.orderId) ? `${PRIORITY_LABEL[ctx.prio.get(d.orderId)!.priority]} priority${ctx.prio.get(d.orderId)!.source === 'MANUAL' ? ' (set)' : ''}` : null, d.deliveryDue ? `due ${d.deliveryDue}` : 'no due date', d.planDate ? `planned ${d.planDate}` : null].filter(Boolean).join(' · '),
      },
    });
    void line;
  }
  // Card operations: cutting first, then shop order; default machine of the operation.
  const ops = [...opTotals.keys()].sort((a, b) => (CUT.includes(a) ? -1 : CUT.includes(b) ? 1 : STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b)));
  for (const [k, op] of ops.entries()) {
    // User 05-12-2026: every card operation gets a machine – the machine of that stage with the fewest pieces
    // already planned on it in this plan (first in the master when equal).
    // Backlog 3.3: the machine mapped to the section for this stage (Orders on machines) comes first.
    const cands = ctx.machines.filter((m) => m.operation === op);
    const mapped = ctx.sectionMachines ? mappedMachine(pl.sectionKey, op, ctx.sectionMachines, ctx.machines) : null;
    const mch = mapped ? mapped : cands.length ? cands.reduce((best, m) => ((ctx.machineLoad.get(m.id) ?? 0) < (ctx.machineLoad.get(best.id) ?? 0) ? m : best), cands[0]) : defaultMachine(op, ctx.machines);
    if (mch) ctx.machineLoad.set(mch.id, (ctx.machineLoad.get(mch.id) ?? 0) + opTotals.get(op)!.pcs);
    if (!mch) ctx.warnings.push(`${card.cardNo}: no working machine for ${OPERATION_LABELS[op]} – choose one before release.`);
    await tx.cardOperation.create({ data: { cardId: card.id, cardNo: card.cardNo, operation: op, machineId: mch?.id ?? null, machineCode: mch?.code ?? null, sequence: k + 1, plannedPcs: opTotals.get(op)!.pcs, plannedKg: opTotals.get(op)!.kg } });
  }
  await audit(tx, ctx.user, 'production_card', card.id, 'ALL_FIELDS', 'NONE (New Record)', { cardNo: card.cardNo, plan: ctx.plan.planNo, section: pl.sectionKey, bar: pl.barLengthMm, barsUsed: cut.barsUsed, pieces: cut.pieces, scrapPct: cut.scrapPct, patterns: cut.patterns.map((p) => `${p.bars}x[${p.cuts.join(',')}]`), ops: ops.join(',') });
  return card;
}

export async function generateCards(planId: number, user: AuthUser, opts: { generateDrawings?: boolean } = {}) {
  // A plan made from received material is regenerated with its own rules (common section-wise cards, lot shares).
  const head = await prisma.dailyPlan.findUnique({ where: { id: planId }, select: { note: true } });
  const marker = parseReceiptMarker(head?.note);
  if (marker) {
    const { generateReceiptPlan } = await import('./receiptPlan');
    const r = await generateReceiptPlan({ ...marker, planId }, user, opts);
    return { planNo: r.planNo, cards: r.cards, warnings: r.warnings, notes: r.notes };
  }
  // Order priority (forecast) is computed outside the transaction: the plan fills bars in this order.
  const liveOrders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true } });
  const prio = await orderPriorities(liveOrders.map((o) => o.id));
  const res = await prisma.$transaction(
    async (tx) => {
      await lockPlans(tx);
      const plan = await tx.dailyPlan.findUnique({ where: { id: planId }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
      if (!plan) throw new UserError('Plan not found.');
      if (plan.status !== 'DRAFT') throw new UserError(`Plan ${plan.planNo} is ${plan.status.toLowerCase()}: cards are fixed.`);
      const s = await getPlanSettings();
      const ctx = await cardContext(tx, plan, user, prio);
      const { taken, warnings } = ctx;
      // Puja 06-12-2026: marks held for drawing validation are one count (with the list link), not a line per mark.
      const heldMarks = new Set<string>();
      for (const pl of plan.lines) {
        const { lines: dem } = await openDemand(tx, pl.sectionKey, pl.barLengthMm, planId, prio);
        let avail = dem.map((d) => ({ ...d, open: d.open - (taken.get(d.key) ?? 0) })).filter((d) => d.open > 0);
        // Drawing validation gate (spec section 2): no card for a mark until Satya has validated its drawing
        // (and no client query is open on it); an Admin override per mark lets it through (logged there).
        const gates = await markGates(avail.map((d) => ({ orderId: d.orderId, markNo: d.markNo })), tx);
        const held = avail.filter((d) => gates.get(`${d.orderId}|${upper(d.markNo)}`)?.ok === false);
        if (held.length) {
          for (const d of held) heldMarks.add(`${d.poNumber} ${upper(d.markNo)}`);
          avail = avail.filter((d) => !held.includes(d));
        }
        // Puja 16-12-2026: "CUT 3x1476 + 17x75" in the line's Remarks = every bar is cut that way, else the automatic nesting.
        const typed = parseTypedCut(pl.remarks);
        const bad = typed ? typedCutProblem(pl.barLengthMm, typed, s) : null;
        if (bad) throw new UserError(`Line ${pl.lineNo}: ${bad}.`);
        const cut = typed ? typedCutPlan(pl.barLengthMm, pl.qtyBars, avail, typed, s) : planBars(pl.barLengthMm, pl.qtyBars, avail, s);
        const label = pl.sectionLabel ?? pl.sectionKey;
        if (!avail.length) warnings.push(`Line ${pl.lineNo} ${label}: no open BOM balance.`);
        else if (!cut.pieces) warnings.push(`Line ${pl.lineNo} ${label}: no open cut length fits a ${pl.barLengthMm} mm bar.`);
        if (cut.barsIdle && cut.pieces) warnings.push(`Line ${pl.lineNo} ${label}: ${cut.barsIdle} bar(s) more than the open BOM balance – not used.`);
        if (!cut.pieces) continue;
        await writeCard(ctx, pl, avail, dem, cut, tagsOf(cut));
      }
      if (heldMarks.size) warnings.push(`Drawings to validate: ${heldMarks.size} mark(s) left out of the cards until validated (${[...heldMarks].slice(0, 6).join(", ")}${heldMarks.size > 6 ? " …" : ""}) – validate them sheet-wise on /factory/drawing-validation.`);
      return { cardIds: ctx.cardIds, orderIds: [...ctx.orderIds], warnings, planNo: plan.planNo };
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  const notes = await attachPartDrawings(res.cardIds, res.orderIds, user, opts.generateDrawings !== false);
  return { planNo: res.planNo, cards: res.cardIds.length, warnings: res.warnings, notes };
}

/**
 * Current production (part) drawing file per order + mark: the latest CURRENT file that is the mark's own sheet; a
 * combined / multi-mark drawing only while the mark has none (rule 216 – its link opens the per-mark sheet once made).
 */
async function partDrawingFiles(orderIds: number[]) {
  const files = await partDrawingFilesFor(orderIds);
  return new Map([...files].map(([k, f]) => [k, f.id]));
}

/** Attach the current part drawing to each card line; generate the missing ones first (never fails the plan). */
export async function attachPartDrawings(cardIds: number[], orderIds: number[], user: AuthUser | null, generate: boolean) {
  const notes: string[] = [];
  const lines = await prisma.planCardLine.findMany({ where: { cardId: { in: cardIds } }, select: { id: true, orderId: true, markNo: true } });
  let files = await partDrawingFiles(orderIds);
  const missing = generate ? [...new Set(lines.filter((l) => !files.has(`${l.orderId}|${upper(l.markNo)}`)).map((l) => l.orderId))] : [];
  for (const oid of missing) {
    try {
      notes.push((await generateMissingPartDrawings(oid, user)).note);
    } catch (e) {
      notes.push(`Part drawings of order #${oid} not generated: ${(e as Error).message}`);
    }
  }
  if (missing.length) files = await partDrawingFiles(orderIds);
  for (const l of lines) {
    const f = files.get(`${l.orderId}|${upper(l.markNo)}`);
    if (f) await prisma.planCardLine.update({ where: { id: l.id }, data: { partDrawingFileId: f } });
  }
  const left = lines.filter((l) => !files.has(`${l.orderId}|${upper(l.markNo)}`)).length;
  if (left) notes.push(`${left} card line(s) without a part drawing.`);
  return notes;
}

/** Change the machine of a card operation (draft plans only, before release). */
export async function setOperationMachine(opId: number, machineId: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const op = await tx.cardOperation.findUnique({ where: { id: opId }, include: { card: { include: { plan: { select: { status: true, planNo: true } } } } } });
    if (!op) throw new UserError('Card operation not found.');
    // A released plan keeps its machines; only an operation without a machine may get one (user 05-12-2026).
    if (op.card.plan.status !== 'DRAFT' && op.machineId) throw new UserError(`Plan ${op.card.plan.planNo} is released: the machine plan is fixed.`);
    const m = await tx.machine.findUnique({ where: { id: machineId } });
    if (!m || !m.active) throw new UserError('Machine not found or not working.');
    if (m.operation !== op.operation) throw new UserError(`${m.code} is a ${opLabel(m.operation)} machine, not ${opLabel(op.operation)}.`);
    await tx.cardOperation.update({ where: { id: opId }, data: { machineId: m.id, machineCode: m.code } });
    await audit(tx, user, 'card_operation', opId, 'machine_code', op.machineCode, m.code);
    // The card changed after Satya's validation: it is validated again.
    if (op.card.validatedAt) {
      await tx.planCard.update({ where: { id: op.cardId }, data: { validatedAt: null, validatedBy: null, validatedById: null, validationNote: null } });
      await audit(tx, user, 'production_card', op.cardId, 'validated_by', op.card.validatedBy, 'NONE (machine changed – validate again)');
    }
    return { opId, machineCode: m.code };
  });
}

/**
 * System check mark on a card of a draft plan (one-time card checks). Not a release gate and no screen step since
 * 25-12-2026 (Puja: "satya ka validation hatao"). `undo` takes the validation back. Logged.
 * Regenerating the cards removes them (new cards = not validated); a machine change resets it.
 */
export async function validateCard(cardId: number, user: AuthUser, opts: { undo?: boolean; note?: string } = {}) {
  return prisma.$transaction(async (tx) => {
    const c = await tx.planCard.findUnique({ where: { id: cardId }, include: { plan: { select: { status: true, planNo: true } } } });
    if (!c) throw new UserError('Card not found.');
    if (c.plan.status !== 'DRAFT') throw new UserError(`Plan ${c.plan.planNo} is ${c.plan.status.toLowerCase()}: the cards are already issued.`);
    if (opts.undo) {
      if (!c.validatedAt) throw new UserError(`${c.cardNo} is not validated.`);
      await tx.planCard.update({ where: { id: cardId }, data: { validatedAt: null, validatedBy: null, validatedById: null, validationNote: null } });
      await audit(tx, user, 'production_card', cardId, 'validated_by', `${c.validatedBy} ${c.validatedAt.toISOString()}`, 'NONE (validation taken back)');
      return { cardNo: c.cardNo, validatedBy: null, validatedAt: null };
    }
    if (c.validatedAt) throw new UserError(`${c.cardNo} is already validated by ${c.validatedBy}.`);
    const now = new Date();
    const note = String(opts.note ?? '').trim().slice(0, 300) || null;
    await tx.planCard.update({ where: { id: cardId }, data: { validatedAt: now, validatedBy: user.name, validatedById: user.id, validationNote: note } });
    await audit(tx, user, 'production_card', cardId, 'validated_by', null, `${user.name}${note ? ` (${note})` : ''}`);
    return { cardNo: c.cardNo, validatedBy: user.name, validatedAt: now.toISOString() };
  });
}

/**
 * Production cards are released by the app (Puja 25-12-2026): no Satya / Admin step. Every card first passes the double
 * check (rule 380, cardAgents.ts: fixed rules incl. double cutting + two AI readers); then releasePlan's machine and
 * drawing gates. For a plan just made the check runs in the background, so the screen does not wait for the AI readers;
 * a plan held is tried again by the jobs card-double-check (15 min) and card-auto-release (hourly).
 */
export async function autoReleasePlans(opts: { planId?: number | null } = {}): Promise<{ released: string[]; held: { planNo: string; why: string }[] }> {
  const { runCardAgents } = await import('./cardAgents');
  if (opts.planId) {
    const p = await prisma.dailyPlan.findUnique({ where: { id: opts.planId }, select: { planNo: true } });
    void runCardAgents({ planId: opts.planId }).catch((e) => console.error('[card double check]', p?.planNo, e));
    return { released: [], held: [{ planNo: p?.planNo ?? String(opts.planId), why: 'double check running – released by itself when every card passes' }] };
  }
  const r = await runCardAgents();
  return { released: r.released ?? [], held: (r.held ?? []).map((h) => ({ planNo: h.split(':')[0], why: h })) };
}

/**
 * Release: cards go to the factory; the day's machine plan is logged (who, when, machine / card / op / pcs / kg).
 * Called by the app only (Puja 25-12-2026): every open card must carry the double check (cardAgents.ts); machine,
 * approved drawing and drawing validation stay as gates.
 */
export async function releasePlan(planId: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    await lockPlans(tx);
    const plan = await tx.dailyPlan.findUnique({ where: { id: planId }, include: { cards: { include: { ops: true } } } });
    if (!plan) throw new UserError('Plan not found.');
    if (plan.status !== 'DRAFT') throw new UserError(`Plan ${plan.planNo} is already ${plan.status.toLowerCase()}.`);
    if (!plan.cards.length) throw new UserError('Generate the cards first.');
    const noMachine = plan.cards.flatMap((c) => c.ops.filter((o) => !o.machineId).map((o) => `${c.cardNo} ${opLabel(o.operation)}`));
    if (noMachine.length) throw new UserError(`Choose a machine for: ${noMachine.slice(0, 6).join(', ')}.`);
    const unchecked = plan.cards.filter((c) => c.status !== 'CLOSED' && (!c.validatedAt || c.validatedBy !== CARD_CHECK_BY)).map((c) => c.cardNo);
    if (unchecked.length) throw new UserError(`Waiting for the double check: ${unchecked.slice(0, 6).join(', ')}${unchecked.length > 6 ? ' …' : ''} (runs by itself every 15 min).`);
    // Every item needs its approved drawing; a card without one is released only with Puja's override.
    const gaps = await cardDrawingGaps(plan.cards.map((c) => c.id), tx);
    const blocked = plan.cards.filter((c) => gaps.has(c.id) && !c.drawingOverrideAt);
    if (blocked.length) throw new UserError(`${NOT_AVAILABLE} – ${blocked.map((c) => `${c.cardNo}: ${gaps.get(c.id)!.slice(0, 3).join(', ')}${gaps.get(c.id)!.length > 3 ? ' …' : ''}`).join('; ')}. Upload the approved sheet, or an Admin overrides the card with a reason.`);
    // Drawing validation gate per mark (spec section 2): a mark whose drawing lost its validation (new
    // revision, client query opened) after the cards were made blocks the release; Admin overrides per mark.
    const cardLines = await tx.planCardLine.findMany({ where: { cardId: { in: plan.cards.map((c) => c.id) } }, select: { cardNo: true, orderId: true, markNo: true } });
    const dGates = await markGates(cardLines.map((l) => ({ orderId: l.orderId, markNo: l.markNo })), tx);
    const dBlocked = [...new Set(cardLines.filter((l) => dGates.get(`${l.orderId}|${upper(l.markNo)}`)?.ok === false).map((l) => `${l.cardNo}: ${dGates.get(`${l.orderId}|${upper(l.markNo)}`)!.reason}`))];
    if (dBlocked.length) throw new UserError(`Drawing not validated – ${dBlocked.slice(0, 4).join(' ')}${dBlocked.length > 4 ? ` (+${dBlocked.length - 4} more)` : ''}`);
    const now = new Date();
    await tx.dailyPlan.update({
      where: { id: planId },
      data: { status: 'RELEASED', releasedBy: user.name, releasedAt: now },
    });
    const mp = plan.cards.flatMap((c) => c.ops.map((o) => `${o.machineCode}|${c.cardNo}|${o.operation}|#${o.sequence}|${o.plannedPcs} pcs|${num(o.plannedKg) ?? '?'} kg`));
    await audit(tx, user, 'daily_plan', planId, 'status', 'DRAFT', 'RELEASED');
    await audit(tx, user, 'daily_plan', planId, 'MACHINE PLAN (released)', null, mp);
    // Outside job-work cards (threading at G.M. Dalui) for the card lines routed outside after cutting.
    const outsideCards = await createCardsForPlan(tx, planId, user);
    return { planNo: plan.planNo, releasedAt: now.toISOString(), operations: mp.length, outsideCards };
  });
}

/** Close a released plan (no more entries expected); open card lines keep their balance as open BOM work. */
export async function closePlan(planId: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const plan = await tx.dailyPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new UserError('Plan not found.');
    if (plan.status === 'CLOSED') throw new UserError('Already closed.');
    if (plan.status === 'DRAFT') {
      await tx.dailyPlan.delete({ where: { id: planId } });
      await audit(tx, user, 'daily_plan', planId, 'DELETED (draft discarded)', plan.planNo, null);
      return { deleted: true };
    }
    await tx.dailyPlan.update({ where: { id: planId }, data: { status: 'CLOSED', closedAt: new Date() } });
    await tx.planCardLine.updateMany({ where: { card: { planId }, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
    await audit(tx, user, 'daily_plan', planId, 'status', plan.status, 'CLOSED');
    return { deleted: false };
  });
}

/** made per card line + operation (sum of entries). */
async function madeBy(db: Db, lineIds: number[]) {
  const rows = lineIds.length ? await db.cardEntry.groupBy({ by: ['cardLineId', 'operation'], where: { cardLineId: { in: lineIds } }, _sum: { qtyMade: true }, _max: { enteredAt: true } }) : [];
  return new Map(rows.map((r) => [`${r.cardLineId}|${r.operation}`, { made: r._sum.qtyMade ?? 0, lastAt: r._max.enteredAt }]));
}

type CardRow = Prisma.PlanCardGetPayload<{ include: { lines: true; ops: true; plan: { select: { planNo: true; status: true; releasedAt: true } } } }>;

type Refs = Awaited<ReturnType<typeof cardLinesApproved>>;

/**
 * Approved drawing of every card line – the same lookup as the release gate (cardDrawingGaps): the line's drawing no.,
 * else the client file the mark was validated against, else (card released before rule 210) the file named on it.
 */
async function cardRefs(cards: CardRow[]): Promise<Refs> {
  return cardLinesApproved(cards.flatMap((c) => c.lines.map((l) => ({ orderId: l.orderId, markNo: l.markNo, approvedDrawingNo: l.approvedDrawingNo, cardNo: c.cardNo, plan: c.plan }))));
}

/** Card / entry line view of an approved drawing ref (null ref = not available). */
const lineApprovedView = (r: ApprovedRef | null, no: string | null): CardLineView['approved'] =>
  r ? { drawingNo: r.drawingNo, revision: r.revision, ref: approvalRefText(r), href: r.href, state: r.state, ...(r.confirmed ? { confirmed: r.confirmed } : {}) } : { drawingNo: no, revision: null, ref: null, href: null, state: 'MISSING' };

/** Job allocation per card stage (null = migration not applied yet). */
type Jobs = Map<number, JobAllocation> | null;

/** Hole data of every card line's mark (next step against each cut on the card, Puja 10-12-2026). */
const cardHoles = (cards: CardRow[]) => markHoleSources(cards.flatMap((c) => c.lines.map((l) => ({ orderId: l.orderId, markNo: l.markNo, drawingNo: l.approvedDrawingNo, lengthMm: l.cutLengthMm }))));

/** Rule 216: "Reference: combined drawing <no.>" of a card line whose part drawing file is a combined drawing. */
type CombinedRef = (fileId: number | null | undefined, mark: string) => string | null;
const cardCombinedRefs = (cards: CardRow[]) => combinedRefLabels(cards.flatMap((c) => c.lines.map((l) => l.partDrawingFileId))).catch((): CombinedRef => () => null);

function cardView(c: CardRow, made: Awaited<ReturnType<typeof madeBy>>, refs: Refs, parts: PartIndex, jobs: Jobs, holes: Map<string, HoleSources> = new Map(), combinedRef: CombinedRef = () => null): CardView {
  const lineApproved = (l: CardRow['lines'][number]): CardLineView['approved'] =>
    lineApprovedView(refs({ orderId: l.orderId, markNo: l.markNo, approvedDrawingNo: l.approvedDrawingNo, cardNo: c.cardNo, plan: c.plan }), l.approvedDrawingNo);
  return {
    id: c.id,
    cardNo: c.cardNo,
    cardDate: day(c.cardDate),
    planNo: c.plan.planNo,
    planStatus: c.plan.status,
    sectionLabel: c.sectionLabel ?? c.sectionKey,
    barLengthMm: c.barLengthMm,
    pattern: (c.cuttingPattern as CardView['pattern']) ?? [],
    barsUsed: c.barsUsed,
    scrapMm: c.scrapMm,
    scrapPct: c.scrapPct.toNumber(),
    material: c.materialSource || c.materialLocation || c.materialFrom ? { material: c.materialSource ?? '–', location: c.materialLocation ?? '–', receivedFrom: c.materialFrom ?? '–' } : null,
    pieces: c.pieces,
    status: c.status,
    drawingOverride: c.drawingOverrideAt ? { by: c.drawingOverrideBy, at: c.drawingOverrideAt.toISOString(), reason: c.drawingOverrideReason } : null,
    validated: c.validatedAt ? { by: c.validatedBy, at: c.validatedAt.toISOString(), note: c.validationNote } : null,
    lines: [...c.lines]
      .sort((a, b) => a.id - b.id)
      .map((l): CardLineView => {
        const route = (l.processRoute as { op: string; label: string }[]) ?? [];
        const pi = partFor(parts, l.orderId, l.markNo, l.bomLineId);
        return {
          id: l.id,
          orderId: l.orderId,
          poNumber: l.poNumber,
          // Factory screens / prints only (Daily plan, production card PDF – rule 241): no client sent.
          client: null,
          markNo: l.markNo,
          partNo: pi?.partNo ?? null,
          supplyHold: pi?.anyHold ?? false,
          bomLineId: l.bomLineId,
          partCode: l.partCode,
          member: l.member,
          cutLengthMm: l.cutLengthMm,
          plannedPcs: l.plannedPcs,
          kg: l.unitWtKg ? r3(l.unitWtKg.toNumber() * l.plannedPcs) : null,
          partDrawingFileId: l.partDrawingFileId,
          partDrawingRef: combinedRef(l.partDrawingFileId, l.markNo),
          approvedDrawingNo: l.approvedDrawingNo,
          approved: lineApproved(l),
          route,
          routeSource: l.routeSource,
          routeHold: l.routeHold,
          outsideProcess: l.outsideProcess,
          holeSources: holes.get(holeKey(l.orderId, l.markNo)) ?? null,
          priorityNote: l.priorityNote,
          priority: l.priority,
          status: l.status,
          made: Object.fromEntries(route.map((r) => [r.op, made.get(`${l.id}|${r.op}`)?.made ?? 0])),
        };
      }),
    ops: [...c.ops]
      .sort((a, b) => a.sequence - b.sequence)
      .map((o) => ({
        id: o.id,
        operation: o.operation,
        opLabel: opLabel(o.operation),
        machineId: o.machineId,
        machineCode: o.machineCode,
        sequence: o.sequence,
        plannedPcs: o.plannedPcs,
        plannedKg: num(o.plannedKg),
        made: c.lines.reduce((a, l) => a + (made.get(`${l.id}|${o.operation}`)?.made ?? 0), 0),
        job: jobs?.get(o.id) ?? null,
      })),
    jobSetUp: jobs !== null,
  };
}

async function plansView(where: Prisma.DailyPlanWhereInput): Promise<PlanView[]> {
  const plans = await prisma.dailyPlan.findMany({
    where,
    orderBy: { id: 'desc' },
    include: { lines: { orderBy: { lineNo: 'asc' } }, cards: { orderBy: { id: 'asc' }, include: { lines: true, ops: true, plan: { select: { planNo: true, status: true, releasedAt: true } } } } },
  });
  const made = await madeBy(prisma, plans.flatMap((p) => p.cards.flatMap((c) => c.lines.map((l) => l.id))));
  const refs = await cardRefs(plans.flatMap((p) => p.cards));
  const parts = await partIndexFor(plans.flatMap((p) => p.cards.flatMap((c) => c.lines.map((l) => l.orderId))));
  const jobs = await jobAllocationsFor(plans.flatMap((p) => p.cards.flatMap((c) => c.ops.map((o) => o.id)))).catch(() => null);
  const holes = await cardHoles(plans.flatMap((p) => p.cards));
  const combinedRef = await cardCombinedRefs(plans.flatMap((p) => p.cards));
  // Release gate shown before Release (same markGates check as releasePlan), only for plans still in DRAFT.
  const draftLines = plans.filter((p) => p.status === 'DRAFT').flatMap((p) => p.cards.flatMap((c) => c.lines));
  const dGates = draftLines.length ? await markGates(draftLines.map((l) => ({ orderId: l.orderId, markNo: l.markNo }))).catch(() => null) : null;
  // Rule 241 (Puja 11-12-2026): a plan line item saved before 11-12-2026 carries the client PO ("<PO> · item A") – shown
  // with the works order no. of the plan's card lines (factory screen).
  const poOrder = [...new Map(plans.flatMap((p) => p.cards.flatMap((c) => c.lines.map((l) => [l.poNumber, l.orderId] as const)))).entries()];
  const itemText = (s: string | null) => (s ? poOrder.reduce((t, [po, id]) => maskOrderRefs(t, { poNumber: po }, id), s) : s);
  const checks = await (await import('./cardAgents')).cardCheckTexts(plans.filter((p) => p.status === 'DRAFT').flatMap((p) => p.cards.map((c) => c.id)));
  return plans.map((p) => {
    const cards = p.cards.map((c) => {
      const v = { ...cardView(c, made, refs, parts, jobs, holes, combinedRef), doubleCheck: checks.get(c.id) ?? null };
      if (p.status !== 'DRAFT' || !dGates) return v;
      return { ...v, lines: v.lines.map((l) => { const g = dGates.get(`${l.orderId}|${upper(l.markNo)}`); return { ...l, drawingGate: g?.ok === false ? g.reason : null }; }) };
    });
    return {
      id: p.id,
      planNo: p.planNo,
      planDate: day(p.planDate),
      status: p.status,
      createdBy: p.createdBy,
      releasedBy: p.releasedBy,
      releasedAt: p.releasedAt?.toISOString() ?? null,
      validationOverride: p.validationOverrideAt ? { by: p.validationOverrideBy, at: p.validationOverrideAt.toISOString(), reason: p.validationOverrideReason } : null,
      lines: p.lines.map((l) => ({ id: l.id, lineNo: l.lineNo, item: itemText(l.item), sectionKey: l.sectionKey, sectionLabel: l.sectionLabel ?? l.sectionKey, barLengthMm: l.barLengthMm, qtyBars: l.qtyBars, qtyKg: num(l.qtyKg), source: l.source, remarks: l.remarks })),
      cards,
      machinePlan: cards
        .flatMap((c) => c.ops.map((o) => ({ machineCode: o.machineCode ?? '(no machine)', operation: o.operation, opLabel: o.opLabel, cardNo: c.cardNo, sequence: o.sequence, plannedPcs: o.plannedPcs, plannedKg: o.plannedKg })))
        .sort((a, b) => a.machineCode.localeCompare(b.machineCode) || a.cardNo.localeCompare(b.cardNo)),
    };
  });
}

export async function listPlans(dateIn: unknown): Promise<PlanView[]> {
  return plansView({ planDate: new Date(`${planDate(dateIn)}T00:00:00Z`) });
}

/** Cards for printing: one card, or every card of a plan. */
export async function printCards(q: { cardId?: number | null; planId?: number | null }): Promise<CardView[]> {
  if (!q.cardId && !q.planId) throw new UserError('Choose a card or a plan.');
  const rows = await prisma.planCard.findMany({ where: q.cardId ? { id: q.cardId } : { planId: q.planId! }, orderBy: { id: 'asc' }, include: { lines: true, ops: true, plan: { select: { planNo: true, status: true, releasedAt: true } } } });
  const made = await madeBy(prisma, rows.flatMap((c) => c.lines.map((l) => l.id)));
  const refs = await cardRefs(rows);
  const parts = await partIndexFor(rows.flatMap((c) => c.lines.map((l) => l.orderId)));
  const jobs = await jobAllocationsFor(rows.flatMap((c) => c.ops.map((o) => o.id))).catch(() => null);
  const holes = await cardHoles(rows);
  const combinedRef = await cardCombinedRefs(rows);
  return rows.map((c) => cardView(c, made, refs, parts, jobs, holes, combinedRef));
}

// ---------------------------------------------------------------- STEP 6: entry per machine

export async function entryMachines(): Promise<EntryMachine[]> {
  const [ms, open] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true } }),
    prisma.$queryRaw<{ machineId: number; n: number }[]>(sql`SELECT o.machine_id AS "machineId", count(*)::int AS n FROM card_operation o JOIN production_card c ON c.card_id = o.card_id
      JOIN daily_plan p ON p.plan_id = c.plan_id WHERE p.status = 'RELEASED' AND c.status <> 'CLOSED' GROUP BY 1`),
  ]);
  const o = new Map(open.map((x) => [x.machineId, x.n]));
  return ms.map((m) => ({ id: m.id, code: m.code, name: m.name, operation: m.operation, opLabel: opLabel(m.operation), openLines: o.get(m.id) ?? 0 }));
}

/** Released card lines a machine works on (its operations): planned, made so far, balance, previous operation. */
export async function machineLines(machineId: number, cardNoQ?: string | null): Promise<EntryLine[]> {
  return entryLines({ machineId, cardNo: cardNoQ ?? null });
}

/**
 * Production Entry lines: per released card line x operation (stage). By machine (its stages), by
 * card no. (every stage of the card, any machine) or by card line (QR on the card: every stage of
 * the line). `ready` = pieces done at the previous stage (or back from outside job work) not yet
 * made here; lines with work ready come first, in order priority.
 */
export async function entryLines(q: { machineId?: number | null; cardNo?: string | null; cardLineId?: number | null; operations?: string[] | null; completedDays?: number }): Promise<EntryLine[]> {
  if (!q.machineId && !q.cardNo && !q.cardLineId && !q.operations?.length) return [];
  const cardNo = q.cardNo?.trim().toUpperCase() || null;
  const ops = await prisma.cardOperation.findMany({
    where: {
      ...(q.machineId ? { machineId: q.machineId } : {}),
      // Factory entry stage tabs (user 04-12-2026): every released line of these stages, any machine.
      ...(q.operations?.length ? { operation: { in: q.operations } } : {}),
      // Puja 25-12-2026: production entries only on RELEASED cards (cards are released when they are made).
      card: { plan: { status: 'RELEASED' }, ...(cardNo ? { cardNo } : {}), ...(q.cardLineId ? { lines: { some: { id: q.cardLineId } } } : {}) },
    },
    include: { card: { include: { lines: true, plan: { select: { status: true, releasedAt: true } } } } },
    orderBy: [{ card: { cardDate: 'asc' } }, { cardId: 'asc' }, { sequence: 'asc' }],
  });
  const lines = ops.flatMap((o) => o.card.lines.filter((l) => !q.cardLineId || l.id === q.cardLineId).map((l) => ({ o, l })));
  // Approved drawing of every line, per order (Puja 07-12-2026: the link on each factory line at every stage) – the same
  // lookup as the release gate (validated against a client file / released before rule 210 = approved, fix 10-12-2026).
  const entryIn = ({ o, l }: (typeof lines)[number]) => ({ orderId: l.orderId, markNo: l.markNo, approvedDrawingNo: l.approvedDrawingNo, cardNo: o.card.cardNo, plan: o.card.plan });
  // Speed (23-12-2026, DB on Neon ≈ 85 ms a round trip): the lookups below are independent – run together, not one by one.
  const [made, outside, parts, jobs, refOf, combinedRef, markPrio] = await Promise.all([
    madeBy(prisma, lines.map((x) => x.l.id)),
    outsideInfoForLines(lines.filter((x) => x.l.outsideProcess).map((x) => x.l.id)),
    partIndexFor(lines.map((x) => x.l.orderId)),
    jobAllocationsFor(ops.map((o) => o.id)).catch(() => null),
    cardLinesApproved(lines.map(entryIn)).catch(() => null),
    combinedRefLabels(lines.map((x) => x.l.partDrawingFileId)).catch((): CombinedRef => () => null),
    // Mark priority at this stage (backlog 3.9): P1 lines first, with a "P1" badge.
    markPriorityMap([...new Set(lines.map((x) => x.l.orderId))]),
  ]);
  const approvedOf = (x: (typeof lines)[number]): EntryLine['approved'] => {
    const r = refOf ? refOf(entryIn(x)) : null;
    if (!r && !x.l.approvedDrawingNo) return null;
    return lineApprovedView(r, x.l.approvedDrawingNo);
  };
  const today = istToday();
  const out: EntryLine[] = [];
  for (const { o, l } of lines) {
    const route = (l.processRoute as { op: string; label: string }[]) ?? [];
    const idx = route.findIndex((r) => r.op === o.operation);
    if (idx < 0) continue;
    const m = made.get(`${l.id}|${o.operation}`);
    const mine = m?.made ?? 0;
    // Closed lines stay listed on the day they closed only (a QR scan always shows its line); Stage entry keeps them
    // for its Completed section (last q.completedDays days, backlog 3.4).
    if (!q.cardLineId && l.status === 'CLOSED') {
      const closedDay = l.closedAt ? day(new Date(l.closedAt.getTime() + 5.5 * 3600_000)) : null;
      const keep = closedDay === today || (!!q.completedDays && !!l.closedAt && Date.now() - l.closedAt.getTime() <= (q.completedDays + 1) * 86_400_000);
      if (!keep) continue;
    }
    const prev = idx > 0 ? route[idx - 1].op : null;
    const prevMade = prev ? (made.get(`${l.id}|${prev}`)?.made ?? 0) : null;
    const oi = l.outsideProcess ? outside.get(l.id) : undefined;
    out.push({
      cardLineId: l.id,
      cardNo: o.card.cardNo,
      cardDate: day(o.card.cardDate),
      orderId: l.orderId,
      poNumber: l.poNumber,
      markNo: l.markNo,
      partNo: partFor(parts, l.orderId, l.markNo, l.bomLineId)?.partNo ?? null,
      partCode: l.partCode,
      sectionLabel: o.card.sectionLabel ?? o.card.sectionKey,
      cutLengthMm: l.cutLengthMm,
      operation: o.operation,
      opLabel: route[idx]?.label ?? opLabel(o.operation),
      route: route.map((r) => ({ op: r.op, label: r.label ?? opLabel(r.op) })),
      routeSource: l.routeSource,
      plannedPcs: l.plannedPcs,
      made: mine,
      balance: Math.max(0, l.plannedPcs - mine),
      prevOp: prev ? (route[idx - 1]?.label ?? opLabel(prev)) : null,
      prevMade,
      lastAt: m?.lastAt?.toISOString() ?? null,
      status: l.status,
      partDrawingFileId: l.partDrawingFileId,
      partDrawingRef: combinedRef(l.partDrawingFileId, l.markNo),
      approved: approvedOf({ o, l }),
      isCut: idx === 0,
      outside: l.outsideProcess ? { process: l.outsideProcess, label: oi?.processLabel ?? l.outsideProcess, checkLabel: oi?.checkLabel ?? '', cards: oi?.cards ?? [], cleared: oi?.cleared ?? 0 } : null,
      machineId: o.machineId,
      machineCode: o.machineCode,
      ready: readyQty({ planned: l.plannedPcs, made: mine, isFirst: idx === 0, prevMade, outsideCleared: l.outsideProcess && idx > 0 ? (oi?.cleared ?? 0) : null }),
      priority: l.priority,
      markPriority: markPriorityAt(markPrio, l.orderId, l.markNo, o.operation),
      cardOpId: o.id,
      job: jobs?.get(o.id) ?? null,
    });
  }
  // Ready work first, each part in stage priority (sortStageRows: mark priority at this stage P1 first, then the card
  // line's order priority High / Normal / Low); a card / QR view keeps the stage order.
  if (!cardNo && !q.cardLineId) return sortStageRows(out, { key: (l) => ({ markPriority: l.markPriority, orderPriority: l.priority }) }).sort((a, b) => Number(b.ready > 0) - Number(a.ready > 0));
  return out;
}

/** QR / card link base (absolute): APP_URL, else NEXTAUTH_URL. */
export function appBaseUrl() {
  return (process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://ceebuild.gmdalui.co.in').replace(/\/+$/, '');
}

/** Production Entry link of a card line (QR on the card). */
export const cardLineEntryUrl = (cardNo: string, lineId: number) => entryUrl(appBaseUrl(), { card: cardNo, line: lineId });

// ---------------------------------------------------------------- per-mark route edit

/**
 * Edit the process route of a mark (order + mark): stage codes, cutting kept first, stage order
 * applied. Empty / "AUTO" = back to the drawing / register route. Logged. With a DRAFT plan the
 * plan's cards are regenerated so the cards show the new route at once.
 */
export async function setMarkRoute(i: Record<string, unknown>, user: AuthUser) {
  const orderId = Number(i.orderId);
  const markNo = String(i.markNo ?? '').trim();
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || !markNo) throw new UserError('Order and mark are required.');
  const raw = (Array.isArray(i.route) ? (i.route as unknown[]) : String(i.route ?? '').split(/[,>\s]+/)).map((x) => String(x).trim().toUpperCase()).filter(Boolean);
  const reason = String(i.reason ?? '').trim().slice(0, 300) || null;
  const auto = !raw.length || raw.includes('AUTO');
  const key = upper(markNo);
  const res = await prisma.$transaction(async (tx) => {
    const before = await tx.markRouteOverride.findUnique({ where: { orderId_markNo: { orderId, markNo: key } } });
    let route: string[] = [];
    if (auto) {
      if (before) await tx.markRouteOverride.delete({ where: { id: before.id } });
    } else {
      const piece = await tx.planCardLine.findFirst({ where: { orderId, markNo: { equals: markNo, mode: 'insensitive' } }, select: { card: { select: { sectionKey: true } } } });
      const cut = (raw.find((o) => CUT_STAGES.includes(o)) ?? (piece ? cutStep(piece.card.sectionKey).op : 'CROPPING')) as Operation;
      try {
        route = parseRouteEdit(raw, cut);
      } catch (e) {
        throw new UserError((e as Error).message);
      }
      await tx.markRouteOverride.upsert({ where: { orderId_markNo: { orderId, markNo: key } }, create: { orderId, markNo: key, route, reason, setBy: user.name, setById: user.id }, update: { route, reason, setBy: user.name, setById: user.id, setAt: new Date() } });
    }
    await audit(tx, user, 'mark_route_override', before?.id ?? orderId, `route ${key}`, before ? before.route.join(' > ') : 'AUTO (drawing / register)', auto ? 'AUTO (drawing / register)' : `${route.join(' > ')}${reason ? ` (${reason})` : ''}`);
    return { markNo: key, route: auto ? null : route };
  });
  const planId = Number(i.planId) > 0 ? Number(i.planId) : null;
  let regenerated: string | null = null;
  if (planId) {
    const plan = await prisma.dailyPlan.findUnique({ where: { id: planId }, select: { status: true } });
    if (plan?.status === 'DRAFT') regenerated = (await generateCards(planId, user, { generateDrawings: false })).planNo;
  }
  return { ...res, regenerated };
}

// ---------------------------------------------------------------- stage-wise per mark (order)

/**
 * Per mark of an order: stage-wise done / balance (nos, kg) over all its released production cards.
 * `forGalv` (galvanising OUT pick list, Puja 09-12-2026 "M1/M2 galvanising OUT is not showing"): pieces made count
 * wherever they were booked – card lines of a DRAFT plan too (a draft card takes entries since 07-12-2026), and
 * "Other / Manual" entries mapped straight to a BOM mark (no card line, e.g. Satya's entry #10) are added to the mark's
 * stages (a cut entry counts at the route's cutting stage). Marks without any card line stay out (no route known).
 */
export async function orderMarkStages(orderId: number, opts: { forGalv?: boolean } = {}): Promise<MarkStageRow[]> {
  const statuses = opts.forGalv ? ['DRAFT', 'RELEASED', 'CLOSED'] : ['RELEASED', 'CLOSED'];
  const lines = await prisma.planCardLine.findMany({ where: { orderId, card: { plan: { status: { in: statuses } } } }, include: { card: { select: { cardNo: true, sectionLabel: true, sectionKey: true } } }, orderBy: { id: 'asc' } });
  if (!lines.length) return [];
  const made = await madeBy(prisma, lines.map((l) => l.id));
  const offCard = new Map<string, Record<string, number>>();
  if (opts.forGalv) {
    type OffRow = { mark: string; op: string; qty: number };
    const rows = await prisma
      .$queryRaw<OffRow[]>(sql`SELECT upper(btrim(p.mark_no)) AS mark, e.operation AS op, coalesce(sum(e.qty_made), 0)::int AS qty
        FROM production_entry e JOIN bom_pieces p ON p.id = e.mapped_bom_line_id
        WHERE e.order_id = ${orderId} AND e.card_line_id IS NULL AND e.map_status = 'MAPPED' AND btrim(coalesce(p.mark_no, '')) <> '' GROUP BY 1, 2`)
      .catch(() => [] as OffRow[]);
    for (const r of rows) offCard.set(r.mark, { ...(offCard.get(r.mark) ?? {}), [r.op]: (offCard.get(r.mark)?.[r.op] ?? 0) + Number(r.qty) });
  }
  const outside = await outsideInfoForLines(lines.filter((l) => l.outsideProcess).map((l) => l.id));
  const bom = await prisma.$queryRaw<{ mark: string; qty: number; wt: number | null }[]>(sql`SELECT upper(btrim(p.mark_no)) AS mark, coalesce(sum(p.total_qty), 0)::float AS qty, max(p.unit_wt_kg)::float AS wt
    FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = ${orderId}) AND btrim(coalesce(p.mark_no, '')) <> '' AND NOT p.scope_removed AND NOT p.client_supply GROUP BY 1`);
  const bomBy = new Map(bom.map((b) => [b.mark, b]));
  const edited = new Map((await prisma.markRouteOverride.findMany({ where: { orderId }, select: { markNo: true, route: true } }).catch(() => [])).map((r) => [upper(r.markNo), r.route]));
  const byMark = new Map<string, typeof lines>();
  for (const l of lines) byMark.set(upper(l.markNo), [...(byMark.get(upper(l.markNo)) ?? []), l]);
  // Marks made from old stock only (no card at all, WO-29 L1 KIT-2, 16-12-2026): planned route of the mark, off-card pieces.
  const loose = new Set([...offCard.keys()].filter((m) => !byMark.has(m)));
  const extra: MarkStageRow[] = [];
  if (loose.size) {
    const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
    const ps = up ? (await prisma.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false, clientSupply: false }, select: { markNo: true, totalQty: true, unitWtKg: true, sectionKey: true, lengthMm: true } })).filter((p) => p.markNo && loose.has(upper(p.markNo))) : [];
    const reg = await prisma.registerLine.findMany({ where: { orderId, duplicateOfId: null }, select: { markNo: true, route: true } }).catch(() => []);
    const keyed = (m: string) => `${orderId}|${m}`;
    const rows = up && ps.length ? await uncardedMarks(orderId, up.id, ps, new Set(byMark.keys()), new Map([...edited].map(([m, r]) => [keyed(m), r])), new Map(reg.filter((r) => r.markNo && r.route.length).map((r) => [keyed(upper(r.markNo!)), r.route]))) : [];
    for (const r of rows) {
      const line = offCardStageInput(r.stages.map((x) => x.op), offCard.get(upper(r.markNo)) ?? {});
      extra.push({ ...r, stages: markStages(r.required, r.unitWtKg, [line]), finishedNos: finishedPieces([line]) });
    }
  }
  const carded = [...byMark.entries()]
    .map(([mark, ls]): MarkStageRow => {
      const b = bomBy.get(mark);
      const unit = ls.find((l) => l.unitWtKg)?.unitWtKg?.toNumber() ?? b?.wt ?? null;
      const required = b ? Math.floor(b.qty) : ls.reduce((a, l) => a + l.plannedPcs, 0);
      const input = ls.map((l) => {
        const route = ((l.processRoute as { op: string }[]) ?? []).map((r) => r.op);
        return { route, made: Object.fromEntries(route.map((op) => [op, made.get(`${l.id}|${op}`)?.made ?? 0])), outsideCleared: l.outsideProcess ? (outside.get(l.id)?.cleared ?? 0) : null };
      });
      const off = offCard.get(mark);
      if (off) input.push({ ...offCardStageInput(((ls[ls.length - 1].processRoute as { op: string }[]) ?? []).map((r) => r.op), off), outsideCleared: null });
      const lastLine = ls[ls.length - 1];
      return {
        markNo: ls[0].markNo,
        section: ls[0].card.sectionLabel ?? ls[0].card.sectionKey,
        required,
        unitWtKg: unit,
        routeSource: lastLine.routeSource,
        route: ((lastLine.processRoute as { label: string }[]) ?? []).map((r) => r.label),
        stages: markStages(required, unit, input),
        cards: [...new Set(ls.map((l) => l.card.cardNo))],
        finishedNos: finishedPieces(input, edited.get(mark) ?? null),
      };
    });
  return [...carded, ...extra].sort((a, b) => a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
}

/**
 * One entry (new row, server time) of qty made on a card line + operation at a machine. Pieces
 * within the plan are booked to the order / mark (production_entries: order stage status). Above
 * planned -> flagged to Puja (no mail). The line closes when its last operation is made.
 * Date (default today, back-entry allowed) + shift, operator, material source (default from the bar
 * of the card) and an optional photo are stored on the entry (Puja build guide 01-12-2026 msg 3).
 */
export async function saveEntry(i: Record<string, unknown>, user: AuthUser, photo: EntryPhoto | null = null, scrap: StageScrapExtra | null = null, lateApproved = false) {
  const cardLineId = Number(i.cardLineId);
  if (!Number.isSafeInteger(cardLineId) || cardLineId <= 0) throw new UserError('Card line missing.');
  // `lateApproved` comes only from an approved LATE_ENTRY request (never from the form): the 60-day limit is lifted.
  const head = await resolveLabour(header(i, lateApproved));
  const out = await prisma.$transaction(
    async (tx) => {
      // No duplicate entry (05-12-2026): the same card line + operation + machine + qty just saved = double tap.
      if (i.confirmRepeat !== true) {
        const rep = await tx.cardEntry.findFirst({ where: { cardLineId, operation: String(i.operation ?? '').toUpperCase(), machineId: Number(i.machineId), qtyMade: Number(String(i.qty ?? '').trim()), enteredById: user.id, enteredAt: { gte: repeatSince() } }, select: { id: true } });
        if (rep) throw new UserError(repeatMessage('entry', rep.id));
      }
      return bookOnLine(tx, user, {
        cardLineId,
        machineId: Number(i.machineId),
        operation: String(i.operation ?? '').toUpperCase(),
        qty: Number(String(i.qty ?? '').trim()),
        remark: String(i.remark ?? '').trim().slice(0, 500),
        device: String(i.device ?? '').slice(0, 200) || null,
        head,
        photo,
      });
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  await fillEntryKg().catch(() => 0);
  // Scrap auto from the stage entry (backlog 3.5): one scrap row right after the entry is booked.
  const scrapNote = await bookEntryScrap(out.entryId, { cardLineId, machineId: Number(i.machineId), operation: String(i.operation ?? '').toUpperCase(), qty: Number(String(i.qty ?? '').trim()), head }, user, scrap);
  return { ...out, scrapNote };
}

/** Server-side scrap details of an entry (never from the browser): rejected pcs + reason, bars used / the mark's share of a save. */
export type StageScrapExtra = Partial<Pick<StageScrapIn, 'rejectedPcs' | 'rejectReason' | 'barsUsed' | 'share' | 'group' | 'groupBars' | 'groupBasis'>>;

async function bookEntryScrap(entryId: number, e: { cardLineId: number; machineId: number; operation: string; qty: number; head: EntryHeader }, user: AuthUser, extra: StageScrapExtra | null): Promise<string> {
  if (!(e.qty > 0)) return '';
  try {
    const { bookStageScrap } = await import('./stageScrap');
    return await bookStageScrap({ entryId, cardLineId: e.cardLineId, operation: e.operation, qty: e.qty, machineId: e.machineId, date: e.head.date, labourBy: e.head.labourBy, operatorName: e.head.operatorName, contractorPartyId: e.head.contractorPartyId, ...(extra ?? {}) }, user);
  } catch (err) {
    return `Scrap not booked: ${(err as Error).message}`;
  }
}

/** Actual average kg/m of an order's received section (weighed at incoming), else the standard; null when unknown. */
export async function sectionKgPerM(orderId: number, sectionKey: string): Promise<{ kgPerM: number | null; basis: 'ACTUAL' | 'STANDARD' | null }> {
  const r = await prisma.$queryRaw<{ kg: number | null; m: number | null }[]>(sql`SELECT sum(rl.wt_kg)::float AS kg, sum(rl.nos * rl.measured_length_mm / 1000.0)::float AS m
    FROM rm_receipt_lots rl JOIN rm_receipts r ON r.id = rl.receipt_id
    WHERE r.order_id = ${orderId} AND upper(rl.section_key) = upper(${sectionKey}) AND rl.wt_kg IS NOT NULL AND rl.decision <> 'REJECTED'`);
  if (r[0]?.kg && r[0]?.m) return { kgPerM: Math.round((r[0].kg / r[0].m) * 1000) / 1000, basis: 'ACTUAL' };
  const s = await prisma.sectionMaster.findUnique({ where: { sectionKey }, select: { kgPerM: true } });
  return s ? { kgPerM: Number(s.kgPerM), basis: 'STANDARD' } : { kgPerM: null, basis: null };
}

/**
 * Weight on production entries (user 05-12-2026): kg = pcs × cut length × the order's actual average kg/m of the
 * section (weighed at incoming), else the card line's standard piece weight. Fills entries without kg
 * (column from migration 20261205090000_production_entry_kg; a no-op until it is applied).
 */
export async function fillEntryKg(): Promise<number> {
  return prisma.$executeRaw(sql`UPDATE production_entry e
     SET kg = round(e.qty_made * coalesce(
       l.cut_length_mm / 1000.0 * (SELECT sum(rl.wt_kg) / nullif(sum(rl.nos * rl.measured_length_mm / 1000.0), 0)
          FROM rm_receipt_lots rl JOIN rm_receipts r ON r.id = rl.receipt_id
         WHERE r.order_id = l.order_id AND upper(rl.section_key) = upper(c.section_key) AND rl.wt_kg IS NOT NULL AND rl.decision <> 'REJECTED'),
       l.unit_wt_kg), 3)
    FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id
   WHERE l.card_line_id = e.card_line_id AND e.kg IS NULL`);
}

export type EntryPhoto = { key: string | null; name: string };

function header(i: Record<string, unknown>, lateApproved = false): EntryHeader {
  try {
    return parseEntryHeader(i, istToday(), lateApproved ? Number.POSITIVE_INFINITY : undefined);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
}

interface BookIn {
  cardLineId: number;
  machineId: number;
  operation: string;
  qty: number;
  remark: string;
  device: string | null;
  head: EntryHeader;
  photo?: EntryPhoto | null;
  splitGroup?: string | null;
  /** Map an existing "Other / Manual – to be mapped" entry onto the line instead of a new row. */
  mapEntryId?: number | null;
}

/** Book qty on a card line + operation (new entry row, or an existing manual entry being mapped). */
async function bookOnLine(tx: Tx, user: AuthUser, a: BookIn) {
  const { cardLineId, machineId, operation, qty, remark, head } = a;
  await tx.$queryRaw(sql`SELECT card_line_id FROM production_card_line WHERE card_line_id = ${cardLineId} FOR UPDATE`);
  const l = await tx.planCardLine.findUnique({ where: { id: cardLineId }, include: { card: { include: { plan: { select: { status: true } }, ops: true, planLine: { select: { source: true } } } } } });
  if (!l) throw new UserError('Card line not found.');
  // Puja 25-12-2026: entries only on a RELEASED card (cards are released when they are made; an old draft card takes none).
  if (l.card.plan.status === 'DRAFT') throw new UserError(`Card ${l.cardNo} is not released – entries go on released cards only.`);
  if (l.card.plan.status !== 'RELEASED') throw new UserError(`Card ${l.cardNo} is ${l.card.plan.status.toLowerCase()}.`);
  const beforeRelease = '';
  const op = l.card.ops.find((o) => o.operation === operation);
  if (!op) throw new UserError(`${opLabel(operation)} is not on card ${l.cardNo}.`);
  const m = await tx.machine.findUnique({ where: { id: machineId } });
  if (!m) throw new UserError('Machine not found.');
  const route = (l.processRoute as { op: string }[]) ?? [];
  const idx = route.findIndex((r) => r.op === operation);
  if (idx < 0) throw new UserError(`Mark ${l.markNo} does not need ${opLabel(operation)}.`);
  const made = await madeBy(tx, [l.id]);
  const before = made.get(`${l.id}|${operation}`)?.made ?? 0;
  // Puja 25-12-2026 (double cutting): a cutting entry on an old card whose balance moved left the pieces "to cut" on the new one.
  if (idx === 0 && qty > 0 && ['CROPPING', 'SHEARING'].includes(operation)) {
    const other = await tx.$queryRaw<{ cardNo: string; balance: number }[]>(sql`SELECT x.card_no AS "cardNo", (x.planned_pcs - coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = x.card_line_id AND e.operation = ${operation}), 0))::int AS balance
      FROM production_card_line x JOIN production_card c ON c.card_id = x.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
      WHERE x.order_id = ${l.orderId} AND upper(btrim(x.mark_no)) = ${upper(l.markNo)} AND x.card_line_id <> ${l.id} AND x.status = 'OPEN' AND c.status <> 'CLOSED' AND p.status IN ('DRAFT', 'RELEASED') ORDER BY x.card_line_id DESC`);
    const to = entryBelongsOn({ status: l.status, planned: l.plannedPcs, made: before }, qty, other);
    if (to) throw new UserError(`${l.markNo}: card ${l.cardNo} has no balance for ${qty} pcs – the balance is on card ${to}. Enter it there.`);
  }
  const prev = idx > 0 ? route[idx - 1].op : null;
  const lastOp = route[route.length - 1].op;
  // Outside job work after cutting: stages after cutting take only pieces back and checked (thread fit).
  if (idx > 0 && l.outsideProcess) {
    const g = await clearedForLine(tx, l.id);
    if (g) {
      const err = checkNextStage({ madeAfter: before + qty, qty, cleared: g.cleared, processLabel: `${g.processLabel} ${g.cards.join(', ')}`, checkLabel: g.checkLabel });
      if (err) throw new UserError(err);
    } else if (qty > 0) throw new UserError(`Blocked: mark ${l.markNo} goes to outside job work (${l.outsideProcess}) after cutting – no outside job-work card yet.`);
  }
  // QA phase 2 first-piece rule (orders with a QAP): setup = this card line on this machine. The
  // first piece must pass the stage inspection (or, cutting of forming items, the verified first-off
  // sample) before more pieces are entered. Admin: the remark is the override reason (logged).
  let firstPieceNote: string | null = null;
  if (qty > 0) {
    const fp = await firstPieceState(tx, l.orderId, upper(l.markNo), operation, m);
    if (fp.applies && !firstPieceGate({ operation, alreadyDone: before, pieces: qty, passed: fp.passed }).ok) {
      const msg = `FIRST PIECE INSPECTION TO BE ARRANGED: ${l.markNo} – enter 1 piece, get it passed (order → QA records, stage inspection with this mark), then the rest.`;
      // Puja 10-12-2026: never a block – the entry saves, the first-piece inspection stays "to be arranged" (logged).
      firstPieceNote = `${msg} Not blocking (Puja 10-12-2026)${remark ? ` – remark: ${remark}` : ''}`.slice(0, 1000);
    }
  }
  let ch;
  try {
    // Puja 07-12-2026: pieces of previous-stage entries waiting for delete approval are on hold – the next stage cannot take them.
    const prevHeld = prev && qty > 0 ? await (await import('@/modules/stores/server/entryDelete')).pendingDeleteQty(tx, l.id, prev) : 0;
    ch = checkEntry({ planned: l.plannedPcs, madeBefore: before, qty, remark, prevOpMade: prev ? readyAfterPendingDeletes(made.get(`${l.id}|${prev}`)?.made ?? 0, prevHeld) : null, prevOpLabel: prev ? opLabel(prev) : undefined, isLastOp: operation === lastOp, lastOpMadeAfter: made.get(`${l.id}|${lastOp}`)?.made ?? 0 });
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const entryDate = new Date(`${head.date}T00:00:00Z`);
  const source = head.materialSource ?? (idx === 0 ? sourceFromBar(l.card.planLine.source) : null);
  let peId: number | null = null;
  if (ch.booked !== 0) {
    const pe = await tx.productionEntry.create({
      data: {
        orderId: l.orderId,
        entryDate,
        shift: head.shift,
        machineId: m.id,
        operation,
        markNo: upper(l.markNo),
        pieces: ch.booked,
        operatorName: head.operatorName, labourBy: head.labourBy, contractorPartyId: head.contractorPartyId,
        remarks: `Card ${l.cardNo}${beforeRelease}${a.mapEntryId ? ` (mapped from manual entry #${a.mapEntryId})` : ''}${ch.booked < 0 ? ` (correction: ${remark})` : ''}`,
        createdById: user.id,
        createdByName: user.name,
        sectionKey: l.card.sectionKey,
        lengthMm: l.cutLengthMm,
        autoMapped: true,
      },
    });
    peId = pe.id;
    await audit(tx, user, 'production_entries', pe.id, 'CREATED (production card)', null, { card: l.cardNo, op: operation, mark: l.markNo, pieces: ch.booked, date: head.date, shift: head.shift });
  }
  let e;
  if (a.mapEntryId) {
    e = await tx.cardEntry.update({
      where: { id: a.mapEntryId },
      data: { cardId: l.cardId, cardNo: l.cardNo, cardLineId: l.id, orderId: l.orderId, productionEntriesId: peId, mapStatus: 'MAPPED', mappedBy: user.name, mappedAt: new Date(), mapNote: `→ ${l.cardNo} ${l.markNo} (${l.cutLengthMm} mm)`, sectionKey: l.card.sectionKey, lengthMm: l.cutLengthMm },
    });
    await audit(tx, user, 'production_entry', e.id, 'map_status', 'MANUAL', `MAPPED → card ${l.cardNo} line ${l.id} ${l.markNo} ×${qty}`);
  } else {
    e = await tx.cardEntry.create({
      data: {
        cardId: l.cardId,
        cardNo: l.cardNo,
        cardLineId: l.id,
        orderId: l.orderId,
        operation,
        machineId: m.id,
        machineCode: m.code,
        qtyMade: qty,
        remark: remark || null,
        productionEntriesId: peId,
        enteredBy: user.name,
        enteredById: user.id,
        device: a.device,
        entryDate,
        shift: head.shift,
        operatorName: head.operatorName, labourBy: head.labourBy, contractorPartyId: head.contractorPartyId,
        materialSource: source,
        photoKey: a.photo?.key ?? null,
        photoName: a.photo?.name ?? null,
        splitGroup: a.splitGroup ?? null,
      },
    });
    // User 04-12-2026: a cutting entry takes its bars off stock, booked against the order (old stock / offcut cards).
    if (operation === 'CROPPING' || operation === 'SHEARING') {
      const { consumeBarsForCard } = await import('@/modules/satya/server/physicalStock');
      await consumeBarsForCard(tx, l.cardId, user.name);
    }
    await audit(tx, user, 'production_entry', e.id, 'ALL_FIELDS', 'NONE (New Record)', { card: l.cardNo, line: l.id, mark: l.markNo, op: operation, machine: m.code, qty, madeAfter: ch.madeAfter, remark: remark || null, date: head.date, shift: head.shift, operator: head.operatorName, labour: head.labourBy, contractor: head.contractorPartyId, source, photo: a.photo?.key ?? null, split: a.splitGroup ?? null });
  }
  if (firstPieceNote) await audit(tx, user, 'production_entry', e.id, 'FIRST_PIECE_OVERRIDE', null, firstPieceNote);
  // Job allocation of the stage (Puja 07-12-2026): an entry done by someone else than allocated is noted, never blocked.
  const labourNote = await noteLabourVsAllocation(tx, user, { opId: op.id, entryId: e.id, labourBy: head.labourBy, contractorPartyId: head.contractorPartyId });
  if (ch.excess > 0) {
    const ex = await tx.dailyException.findFirst({ where: { kind: 'OVERRUN', cardLineId: l.id, operation, status: 'OPEN' } });
    const text = `Made ${ch.madeAfter} against ${l.plannedPcs} planned – more than planned (${worksOrderNo(l.orderId)} / ${l.markNo})`;
    if (ex) await tx.dailyException.update({ where: { id: ex.id }, data: { pieces: ch.excess, entryId: e.id, remark: text } });
    else {
      const x = await tx.dailyException.create({ data: { kind: 'OVERRUN', cardNo: l.cardNo, cardLineId: l.id, entryId: e.id, machineCode: m.code, operation, sectionKey: l.card.sectionKey, lengthMm: l.cutLengthMm, pieces: ch.excess, remark: text } });
      await audit(tx, user, 'daily_exceptions', x.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: 'OVERRUN', card: l.cardNo, excess: ch.excess });
    }
  } else {
    await tx.dailyException.updateMany({ where: { kind: 'OVERRUN', cardLineId: l.id, operation, status: 'OPEN' }, data: { status: 'CLEARED', pieces: 0, clearedByName: 'auto (corrected)', clearedAt: new Date(), clearNote: `Made corrected to ${ch.madeAfter}` } });
  }
  const lineStatus = ch.lineClosed ? 'CLOSED' : 'OPEN';
  if (lineStatus !== l.status) {
    await tx.planCardLine.update({ where: { id: l.id }, data: { status: lineStatus, closedAt: ch.lineClosed ? new Date() : null } });
    await audit(tx, user, 'production_card_line', l.id, 'status', l.status, lineStatus);
  }
  const openLines = await tx.planCardLine.count({ where: { cardId: l.cardId, status: 'OPEN' } });
  const cardStatus = openLines === 0 ? 'CLOSED' : 'IN_PROGRESS';
  if (cardStatus !== l.card.status) {
    await tx.planCard.update({ where: { id: l.cardId }, data: { status: cardStatus, closedAt: cardStatus === 'CLOSED' ? new Date() : null } });
    await audit(tx, user, 'production_card', l.cardId, 'status', l.card.status, cardStatus);
  }
  return { entryId: e.id, savedAt: e.enteredAt.toISOString(), made: ch.madeAfter, balance: Math.max(0, l.plannedPcs - ch.madeAfter), warnings: labourNote ? [...ch.warnings, labourNote] : ch.warnings, lineStatus, markNo: l.markNo, cardLineId: l.id, materialSource: source };
}

/**
 * One cut length over several marks (card lines of the same card + operation + cut length): Satya
 * confirms the pieces per mark; all lines are saved together (one split group) or none.
 */
export async function saveSplit(i: Record<string, unknown>, user: AuthUser, photo: EntryPhoto | null = null) {
  const total = Number(i.total);
  const operation = String(i.operation ?? '').toUpperCase();
  const machineId = Number(i.machineId);
  const alloc = (Array.isArray(i.split) ? i.split : []).map((x) => ({ key: String((x as { cardLineId?: unknown }).cardLineId ?? ''), pieces: Number((x as { pieces?: unknown }).pieces) }));
  const head = await resolveLabour(header(i));
  const ids = alloc.map((a) => Number(a.key)).filter((n) => Number.isSafeInteger(n) && n > 0);
  const lines = await prisma.planCardLine.findMany({ where: { id: { in: ids } }, select: { id: true, cardId: true, markNo: true, cutLengthMm: true, plannedPcs: true } });
  if (!lines.length || lines.length !== ids.length || new Set(lines.map((l) => `${l.cardId}|${l.cutLengthMm}`)).size !== 1) throw new UserError('The split must be lines of one card and one cut length.');
  const err = checkSplit(total, alloc, lines.map((l) => ({ key: String(l.id), markNo: l.markNo, balance: l.plannedPcs, ready: null })));
  if (err) throw new UserError(err);
  const group = `S${Date.now().toString(36)}-${user.id}`;
  const saved = await prisma.$transaction(
    async (tx) => {
      const out: Awaited<ReturnType<typeof bookOnLine>>[] = [];
      for (const a of alloc.filter((x) => x.pieces > 0))
        out.push(await bookOnLine(tx, user, { cardLineId: Number(a.key), machineId, operation, qty: a.pieces, remark: `Split of ${total} pcs over ${alloc.length} marks (confirmed)`, device: String(i.device ?? '').slice(0, 200) || null, head, photo, splitGroup: group }));
      await audit(tx, user, 'production_entry', out[0]?.entryId ?? 0, 'SPLIT CONFIRMED', null, { total, operation, split: alloc.map((x) => `${lines.find((l) => String(l.id) === x.key)?.markNo}:${x.pieces}`), group });
      return { group, lines: out };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  // Scrap auto (backlog 3.5): a cutting split is one save on the bar card – split by pcs × length over its marks.
  const booked = alloc.filter((x) => x.pieces > 0);
  const { cuttingSplitForCard } = await import('./stageScrap');
  const cut = operation === 'CROPPING' || operation === 'SHEARING' ? await cuttingSplitForCard(lines[0].cardId, booked.map((a) => ({ cardLineId: Number(a.key), pcs: a.pieces })), null).catch(() => null) : null;
  const notes: string[] = [];
  for (let k = 0; k < saved.lines.length; k++) {
    const a = booked[k];
    const n = await bookEntryScrap(saved.lines[k].entryId, { cardLineId: Number(a.key), machineId, operation, qty: a.pieces, head }, user, cut ? { share: cut.shares.get(Number(a.key)) ?? null, group, groupBars: cut.totals.bars, groupBasis: cut.basis } : null);
    if (n) notes.push(n);
  }
  return { ...saved, scrapNote: [...new Set(notes)].join(' ') };
}

/** Attach a photo to an entry already saved (Production Entry saves on leaving the field). */
export async function attachEntryPhoto(entryId: number, photo: EntryPhoto, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const e = await tx.cardEntry.findUnique({ where: { id: entryId }, select: { id: true, photoKey: true } });
    if (!e) throw new UserError('Entry not found.');
    await tx.cardEntry.update({ where: { id: entryId }, data: { photoKey: photo.key, photoName: photo.name } });
    await audit(tx, user, 'production_entry', entryId, 'photo_key', e.photoKey, photo.key);
    return { entryId, photoKey: photo.key };
  });
}

/**
 * Work without a card: "Other / Manual – to be mapped". With an order the typed mark no. + cut length
 * are kept and the entry is mapped later to a card line / BOM mark (mapping screen); without an order a
 * remark is mandatory. Saved unallocated (map_status MANUAL) and flagged to Puja.
 */
export async function saveOther(i: Record<string, unknown>, user: AuthUser, photo: EntryPhoto | null = null) {
  const machineId = Number(i.machineId);
  const m = Number.isSafeInteger(machineId) && machineId > 0 ? await prisma.machine.findUnique({ where: { id: machineId } }) : null;
  if (!m || !m.active) throw new UserError('Choose the machine.');
  const operation = String(i.operation || m.operation).toUpperCase();
  if (!isOperation(operation)) throw new UserError(`Unknown operation ${operation}.`);
  const pieces = Number(String(i.pieces ?? '').trim());
  const remark = String(i.remark ?? '').trim().slice(0, 1000);
  const orderId = Number(i.orderId) > 0 ? Number(i.orderId) : null;
  const manualMarkNo = String(i.manualMarkNo ?? '').trim().toUpperCase().slice(0, 60) || null;
  const lengthMm = Number(i.lengthMm) > 0 ? Math.round(Number(i.lengthMm)) : null;
  const err = checkOther({ orderId, manualMarkNo, lengthMm, pieces, remark });
  if (err) throw new UserError(err);
  const head = await resolveLabour(header(i));
  const sectionKey = String(i.sectionKey ?? '').trim().slice(0, 60) || null;
  return prisma.$transaction(async (tx) => {
    if (i.confirmRepeat !== true) {
      const rep = await tx.cardEntry.findFirst({ where: { unplanned: true, machineId: m.id, operation, qtyMade: pieces, lengthMm, orderId, enteredById: user.id, enteredAt: { gte: repeatSince() } }, select: { id: true } });
      if (rep) throw new UserError(repeatMessage('"Other" entry', rep.id));
    }
    const o = orderId ? await tx.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } }) : null;
    if (orderId && !o) throw new UserError('Order not found.');
    const label = o ? `${MANUAL_LABEL}: ${worksOrderNo(o.id)} mark ${manualMarkNo} ${lengthMm} mm` : 'Other (not planned)';
    const e = await tx.cardEntry.create({
      data: {
        operation,
        machineId: m.id,
        machineCode: m.code,
        qtyMade: pieces,
        unplanned: true,
        sectionKey,
        lengthMm,
        orderId,
        manualMarkNo,
        mapStatus: 'MANUAL',
        remark: `${label}${remark ? `: ${remark}` : ''}`.slice(0, 1000),
        enteredBy: user.name,
        enteredById: user.id,
        device: String(i.device ?? '').slice(0, 200) || null,
        entryDate: new Date(`${head.date}T00:00:00Z`),
        shift: head.shift,
        operatorName: head.operatorName, labourBy: head.labourBy, contractorPartyId: head.contractorPartyId,
        materialSource: head.materialSource,
        photoKey: photo?.key ?? null,
        photoName: photo?.name ?? null,
      },
    });
    // "Against order: ___" (Puja 05-12-2026): within Puja's rules the pieces are booked on the order at once – no flag.
    const auto = orderId && pieces > 0 ? await (await import('./flagMapping')).autoMapOtherEntry(tx, user, { id: e.id, orderId, manualMarkNo, sectionKey, lengthMm, pieces, operation, machineId: m.id }).catch(() => null) : null;
    const x = auto ? null : await tx.dailyException.create({ data: { kind: 'UNPLANNED', entryId: e.id, machineCode: m.code, operation, sectionKey, lengthMm, pieces, remark: `${label}${remark ? ` – ${remark}` : ''}`.slice(0, 1000) } });
    await audit(tx, user, 'production_entry', e.id, 'ALL_FIELDS', 'NONE (New Record)', { autoMapped: auto, other: true, machine: m.code, operation, order: o?.poNumber ?? null, manualMarkNo, sectionKey, lengthMm, pieces, remark, flag: x?.id ?? null, date: head.date, shift: head.shift, operator: head.operatorName, labour: head.labourBy, contractor: head.contractorPartyId, photo: photo?.key ?? null });
    return { entryId: e.id, savedAt: e.enteredAt.toISOString(), autoMapped: auto };
  });
}

/**
 * Map a "Other / Manual – to be mapped" entry: to a released card line (booked on the line like an
 * entry: made / balance, order stage status, overrun flag) or to a BOM mark of the order (booked to
 * the order / mark only). The UNPLANNED flag of the entry is cleared with the mapping. Logged.
 */
export async function mapManualEntry(i: Record<string, unknown>, user: AuthUser) {
  const entryId = Number(i.entryId);
  const cardLineId = Number(i.cardLineId) > 0 ? Number(i.cardLineId) : null;
  const bomLineId = Number(i.bomLineId) > 0 ? Number(i.bomLineId) : null;
  if (!Number.isSafeInteger(entryId) || entryId <= 0) throw new UserError('Entry missing.');
  if (!cardLineId && !bomLineId) throw new UserError('Choose the card line or the BOM mark.');
  const scrapFor: { v: { cardLineId: number; machineId: number; operation: string; qty: number; head: EntryHeader } | null } = { v: null };
  const mapped = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw(sql`SELECT entry_id FROM production_entry WHERE entry_id = ${entryId} FOR UPDATE`);
      const e = await tx.cardEntry.findUnique({ where: { id: entryId } });
      if (!e) throw new UserError('Entry not found.');
      if (e.mapStatus !== 'MANUAL') throw new UserError(`Entry #${entryId} is already mapped.`);
      const head: EntryHeader = { date: e.entryDate ? day(e.entryDate) : day(new Date(e.enteredAt.getTime() + 5.5 * 3600_000)), shift: e.shift ?? 'A', operatorName: e.operatorName, materialSource: (e.materialSource as EntryHeader['materialSource']) ?? null, labourBy: (e.labourBy as EntryHeader['labourBy']) ?? null, contractorPartyId: e.contractorPartyId };
      let note: string;
      if (cardLineId) {
        const r = await bookOnLine(tx, user, { cardLineId, machineId: e.machineId, operation: e.operation, qty: e.qtyMade, remark: `mapped from manual entry #${e.id}`, device: null, head, mapEntryId: e.id });
        note = `mapped to card line ${r.markNo} (#${cardLineId})`;
        scrapFor.v = { cardLineId, machineId: e.machineId, operation: e.operation, qty: e.qtyMade, head };
      } else {
        const p = await tx.bomPiece.findUnique({ where: { id: bomLineId! }, select: { id: true, markNo: true, sectionKey: true, lengthMm: true, upload: { select: { orderId: true } } } });
        if (!p || !p.markNo?.trim()) throw new UserError('BOM line not found.');
        const orderId = p.upload.orderId;
        if (e.orderId && e.orderId !== orderId) throw new UserError('The BOM line is of another order than the entry.');
        const pe = await tx.productionEntry.create({
          data: { orderId, entryDate: new Date(`${head.date}T00:00:00Z`), shift: head.shift, machineId: e.machineId, operation: e.operation, markNo: upper(p.markNo), pieces: e.qtyMade, operatorName: head.operatorName, labourBy: head.labourBy, contractorPartyId: head.contractorPartyId, remarks: `Mapped from manual entry #${e.id} (typed ${e.manualMarkNo ?? '–'} ${e.lengthMm ?? '–'} mm)`, createdById: user.id, createdByName: user.name, sectionKey: p.sectionKey, lengthMm: p.lengthMm ?? e.lengthMm, autoMapped: true },
        });
        await audit(tx, user, 'production_entries', pe.id, 'CREATED (manual entry mapped to BOM)', null, { entry: e.id, mark: p.markNo, pieces: e.qtyMade });
        await tx.cardEntry.update({ where: { id: e.id }, data: { orderId, productionEntriesId: pe.id, mappedBomLineId: p.id, mapStatus: 'MAPPED', mappedBy: user.name, mappedAt: new Date(), mapNote: `→ BOM ${p.markNo} (${p.lengthMm ?? '–'} mm)`, sectionKey: e.sectionKey ?? p.sectionKey, lengthMm: e.lengthMm ?? p.lengthMm } });
        await audit(tx, user, 'production_entry', e.id, 'map_status', 'MANUAL', `MAPPED → BOM line #${p.id} ${p.markNo} ×${e.qtyMade}`);
        note = `mapped to BOM mark ${p.markNo}`;
      }
      await tx.dailyException.updateMany({ where: { kind: 'UNPLANNED', entryId: e.id, status: 'OPEN' }, data: { status: 'CLEARED', clearedByName: user.name, clearedAt: new Date(), clearNote: note } });
      return { entryId: e.id, note };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  // Scrap auto (backlog 3.5): a manual entry mapped onto a card line gets its scrap row now (once per entry).
  if (scrapFor.v) {
    const { scrapBookedFor } = await import('./stageScrap');
    const done = await scrapBookedFor([mapped.entryId]).catch(() => new Set<number>());
    if (!done.has(mapped.entryId)) {
      const n = await bookEntryScrap(mapped.entryId, scrapFor.v, user, null);
      if (n) return { ...mapped, note: `${mapped.note}. ${n}` };
    }
  }
  return mapped;
}

export async function listExceptions(all = false): Promise<ExceptionRow[]> {
  const rows = await prisma.dailyException.findMany({ where: all ? {} : { status: 'OPEN' }, orderBy: { id: 'desc' }, take: 300 });
  return rows.map((r) => ({ id: r.id, kind: r.kind, createdAt: r.createdAt.toISOString(), machineCode: r.machineCode, operation: r.operation, cardNo: r.cardNo, sectionKey: r.sectionKey, lengthMm: r.lengthMm, pieces: r.pieces, remark: r.remark, status: r.status }));
}

export async function clearException(id: number, note: string, user: AuthUser) {
  if (!note.trim()) throw new UserError('Give a note (what was decided).');
  return prisma.$transaction(async (tx) => {
    const x = await tx.dailyException.findUnique({ where: { id } });
    if (!x) throw new UserError('Flag not found.');
    if (x.status !== 'OPEN') throw new UserError('Already cleared.');
    await tx.dailyException.update({ where: { id }, data: { status: 'CLEARED', clearedByName: user.name, clearedAt: new Date(), clearNote: note.trim().slice(0, 500) } });
    await audit(tx, user, 'daily_exceptions', id, 'status', 'OPEN', `CLEARED: ${note.trim()}`);
    return { id };
  });
}

/**
 * Machine-wise report over a date range (planned vs made, first / last entry, idle gap), card status,
 * roll-up per mark, bars; optional order filter (only that order's card lines and entries). Entries
 * count on their production date (entry_date, back-entries included), cards on their card date.
 */
export async function dayReport(q: unknown): Promise<DayReport> {
  const f = cleanListFilters(typeof q === 'string' ? { from: q } : ((q ?? {}) as Record<string, unknown>), istToday());
  const { from, to, orderId } = f;
  const [cards, entries] = await Promise.all([
    prisma.planCard.findMany({
      where: { cardDate: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) }, plan: { status: { in: ['RELEASED', 'CLOSED'] } }, ...(orderId ? { lines: { some: { orderId } } } : {}) },
      include: { lines: true, ops: true },
    }),
    prisma.cardEntry.findMany({
      where: { entryDate: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) }, ...(orderId ? { orderId } : {}), ...(f.machineId ? { machineId: f.machineId } : {}) },
      orderBy: { enteredAt: 'asc' },
    }),
  ]);
  for (const c of cards) if (orderId) c.lines = c.lines.filter((l) => l.orderId === orderId);
  const lineIds = [...new Set([...cards.flatMap((c) => c.lines.map((l) => l.id)), ...entries.map((e) => e.cardLineId).filter((x): x is number => !!x)])];
  const lineRows = await prisma.planCardLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, markNo: true, unitWtKg: true, poNumber: true, cutLengthMm: true, card: { select: { sectionKey: true } } } });
  const lineBy = new Map(lineRows.map((l) => [l.id, l]));
  const made = await madeBy(prisma, lineIds);
  // Puja 16-12-2026 (Home showed 0.0 MT): one line without a piece weight blanked its whole machine. Weight = the line's,
  // else standard kg/m × length; pieces with neither are left out and counted (noWtPcs), never shown as 0 MT silently.
  const kgm = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey.toUpperCase(), s.kgPerM.toNumber()]));
  const wtOf = (unit: number | null, section: string | null | undefined, lengthMm: number | null | undefined) => pieceWeightKg(unit, kgm.get(String(section ?? '').toUpperCase()) ?? null, lengthMm ?? null);
  const rows = new Map<string, DayReport['machines'][number] & { times: string[] }>();
  const row = (code: string, op: string) => {
    const k = `${code}|${op}`;
    const r = rows.get(k) ?? { machineCode: code, operation: op, plannedPcs: 0, plannedKg: 0, madePcs: 0, madeKg: 0, noWtPcs: 0, firstAt: null, lastAt: null, idleGapMin: 0, entries: 0, times: [] };
    rows.set(k, r);
    return r;
  };
  // Planned per machine + operation from the card lines (so an order filter counts only its lines).
  for (const c of cards)
    for (const o of c.ops) {
      if (f.machineId && o.machineId !== f.machineId) continue;
      const r = row(o.machineCode ?? '(no machine)', o.operation);
      for (const l of c.lines) {
        if (!((l.processRoute as { op: string }[]) ?? []).some((x) => x.op === o.operation)) continue;
        r.plannedPcs += l.plannedPcs;
        r.plannedKg = r3((r.plannedKg ?? 0) + (wtOf(l.unitWtKg?.toNumber() ?? null, c.sectionKey, l.cutLengthMm) ?? 0) * l.plannedPcs);
      }
    }
  for (const e of entries) {
    const r = row(e.machineCode, e.operation);
    r.madePcs += e.qtyMade;
    const ln = e.cardLineId ? lineBy.get(e.cardLineId) : undefined;
    const uw = wtOf(ln?.unitWtKg?.toNumber() ?? null, ln?.card.sectionKey ?? e.sectionKey, ln?.cutLengthMm ?? e.lengthMm);
    if (uw === null) r.noWtPcs += e.qtyMade;
    else r.madeKg = r3((r.madeKg ?? 0) + uw * e.qtyMade);
    r.entries++;
    r.times.push(e.enteredAt.toISOString());
  }
  // Idle gap is a within-day figure: only for a single-day report.
  const machines = [...rows.values()].map(({ times, ...r }) => ({ ...r, firstAt: times[0] ?? null, lastAt: times[times.length - 1] ?? null, idleGapMin: from === to ? idleGapMinutes(times) : 0 })).sort((a, b) => a.machineCode.localeCompare(b.machineCode));
  const cardRows = cards.map((c) => {
    const cutOp = c.ops.find((o) => CUT.includes(o.operation));
    const cutMade = cutOp ? c.lines.reduce((a, l) => a + (made.get(`${l.id}|${cutOp.operation}`)?.made ?? 0), 0) : 0;
    // Bars consumed ~ pieces cut / pieces per bar of the card.
    const perBar = c.barsUsed ? c.pieces / c.barsUsed : 0;
    return {
      cardNo: c.cardNo,
      status: c.status,
      ops: [...c.ops]
        .sort((a, b) => a.sequence - b.sequence)
        .map((o) => {
          const planned = orderId ? c.lines.filter((l) => ((l.processRoute as { op: string }[]) ?? []).some((x) => x.op === o.operation)).reduce((a, l) => a + l.plannedPcs, 0) : o.plannedPcs;
          const mm = c.lines.reduce((a, l) => a + (made.get(`${l.id}|${o.operation}`)?.made ?? 0), 0);
          return { operation: o.operation, planned, made: mm, balance: Math.max(0, planned - mm) };
        }),
      barsUsed: c.barsUsed,
      barsConsumed: perBar ? Math.ceil(cutMade / perBar) : 0,
      scrapPct: c.scrapPct.toNumber(),
    };
  });
  const orders = cards.flatMap((c) =>
    c.lines.map((l) => {
      const route = (l.processRoute as { op: string }[]) ?? [];
      return { orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, bomLineId: l.bomLineId, planned: l.plannedPcs, cut: made.get(`${l.id}|${route[0]?.op}`)?.made ?? 0, lastOp: made.get(`${l.id}|${route[route.length - 1]?.op}`)?.made ?? 0, status: l.status };
    }),
  );
  return {
    date: from,
    from,
    to,
    orderId,
    machines,
    entries: entries.map((e) => ({
      id: e.id,
      at: e.enteredAt.toISOString(),
      date: e.entryDate ? day(e.entryDate) : null,
      shift: e.shift,
      machineCode: e.machineCode,
      cardNo: e.cardNo,
      markNo: e.cardLineId ? (lineBy.get(e.cardLineId)?.markNo ?? null) : e.manualMarkNo,
      operation: e.operation,
      qty: e.qtyMade,
      unplanned: e.unplanned,
      mapStatus: e.mapStatus,
      remark: e.remark,
      by: e.enteredBy,
      operator: e.operatorName,
      source: e.materialSource,
      photoKey: e.photoKey,
      device: e.device,
    })),
    cards: cardRows,
    orders,
  };
}

// ---------------------------------------------------------------- companion sections of an item (user 04-12-2026)

export interface CompanionWait {
  planNo: string;
  item: string;
  sectionKey: string;
  sectionLabel: string;
  pieces: number;
  maxLengthMm: number;
}

/**
 * An item (order + assembly prefix; the whole order when the BOM has no prefix) usually has several sections. When a
 * draft plan has a line for one of its sections, the item's OTHER open sections are added to the same plan as
 * "Auto:" lines – each goes to its own machine when the cards are made – using bars in stock long enough for the
 * longest open piece; a section with no such bar is returned as "waiting for stock" and is added by the next run
 * after material is received (saveInward calls this). Idempotent: a section already on the plan is never added twice.
 */
export async function addCompanionLines(planId: number | null, user: AuthUser, opts: { dryRun?: boolean } = {}): Promise<{ added: number; waiting: CompanionWait[] }> {
  const plans = await prisma.dailyPlan.findMany({ where: { status: 'DRAFT', ...(planId ? { id: planId } : {}) }, include: { lines: true }, orderBy: { id: 'asc' } });
  if (!plans.length) return { added: 0, waiting: [] };
  const s = await getPlanSettings();
  const { lines: demand } = await openDemand(prisma, null, null);
  if (!demand.length) return { added: 0, waiting: [] };
  const prefixes = new Map((await prisma.bomPiece.findMany({ where: { id: { in: demand.map((d) => d.bomPieceId) } }, select: { id: true, assemblyPrefix: true } })).map((p) => [p.id, p.assemblyPrefix?.trim().toUpperCase() || null]));
  const itemOf = (d: Demand) => `${d.orderId}|${prefixes.get(d.bomPieceId) ?? '*'}`;
  const itemLabel = (d: Demand) => `${worksOrderNo(d.orderId)}${prefixes.get(d.bomPieceId) ? ` · item ${prefixes.get(d.bomPieceId)}` : ''}`;
  let added = 0;
  const waiting: CompanionWait[] = [];
  for (const plan of plans) {
    const planned = new Set(plan.lines.map((l) => l.sectionKey));
    // Items this plan serves: open pieces of a planned section that fit a planned bar.
    const served = new Set<string>();
    for (const l of plan.lines) for (const d of demand) if (d.sectionKey === l.sectionKey && d.lengthMm <= l.barLengthMm) served.add(itemOf(d));
    if (!served.size) continue;
    // Other open sections of those items, per section: pieces and lengths still to cut.
    const need = new Map<string, { pieces: number; mm: number; maxLen: number; item: string }>();
    for (const d of demand) {
      if (!served.has(itemOf(d)) || planned.has(d.sectionKey)) continue;
      const n = need.get(d.sectionKey) ?? { pieces: 0, mm: 0, maxLen: 0, item: itemLabel(d) };
      n.pieces += d.open;
      n.mm += d.open * (d.lengthMm + s.kerfMm);
      n.maxLen = Math.max(n.maxLen, d.lengthMm);
      need.set(d.sectionKey, n);
    }
    if (!need.size) continue;
    const keys = [...need.keys()];
    const [bars, masters] = await Promise.all([barStock(prisma, keys, plan.id), prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true } })]);
    const m = new Map(masters.map((x) => [x.sectionKey, x]));
    let lineNo = plan.lines.reduce((a, l) => Math.max(a, l.lineNo), 0);
    for (const [sk, n] of need) {
      const bar = (bars.get(sk) ?? []).filter((b) => b.available > 0 && b.lengthMm >= n.maxLen + s.endAllowanceMm).sort((a, b) => b.lengthMm - a.lengthMm)[0];
      const label = m.get(sk)?.label ?? sk;
      if (!bar) {
        waiting.push({ planNo: plan.planNo, item: n.item, sectionKey: sk, sectionLabel: label, pieces: n.pieces, maxLengthMm: n.maxLen });
        continue;
      }
      const qtyBars = Math.min(bar.available, Math.max(1, Math.ceil(n.mm / Math.max(1, bar.lengthMm - s.endAllowanceMm))));
      if (opts.dryRun) continue;
      const kpm = m.get(sk)?.kgPerM.toNumber() ?? null;
      lineNo += 1;
      await prisma.dailyPlanLine.create({ data: { planId: plan.id, lineNo, item: n.item.slice(0, 200), sectionKey: sk, sectionLabel: label, barLengthMm: bar.lengthMm, qtyBars, qtyKg: barsKg(qtyBars, bar.lengthMm, kpm), kgPerM: kpm, source: bar.source, remarks: `Auto: other section of ${n.item} – planned with the item's section on this plan (${n.pieces} pcs open)`.slice(0, 500) } });
      await prisma.editLog.create({ data: { tableName: 'daily_plan', recordId: plan.id, fieldName: 'auto companion line', oldValue: null, newValue: `${label} ${bar.lengthMm} mm × ${qtyBars} bars for ${n.item}`, userName: user.name } });
      planned.add(sk);
      added++;
    }
  }
  return { added, waiting };
}

// ---------------------------------------------------------------- factory entry: entries + auto-mapping, summary (user 04-12-2026)

export interface StageEntryRow {
  at: string;
  by: string | null;
  operation: string;
  qty: number;
  cardNo: string | null;
  poNumber: string | null;
  orderId: number | null;
  markNo: string | null;
  partCode: string | null;
  remark: string | null;
  mapping: string;
}

/** Last stage entries (any machine) with what the app booked them to (order / mark / part code). */
export async function recentStageEntries(operations: string[] | null, limit = 50): Promise<StageEntryRow[]> {
  const es = await prisma.cardEntry.findMany({ where: operations?.length ? { operation: { in: operations } } : {}, orderBy: { enteredAt: 'desc' }, take: limit });
  const lines = await prisma.planCardLine.findMany({ where: { id: { in: es.map((e) => e.cardLineId).filter((x): x is number => !!x) } }, select: { id: true, cardNo: true, poNumber: true, orderId: true, markNo: true, partCode: true } });
  const lm = new Map(lines.map((l) => [l.id, l]));
  return es.map((e) => {
    const l = e.cardLineId ? lm.get(e.cardLineId) : undefined;
    const mapping = l
      ? `Booked to ${worksOrderNo(l.orderId)} · mark ${l.markNo}${l.partCode ? ` (part ${l.partCode})` : ''}${e.productionEntriesId ? ' · order stage updated' : ''}`
      : e.mapStatus === 'MAPPED'
        ? `Mapped by ${e.mappedBy ?? '–'}${e.mapNote ? ` – ${e.mapNote}` : ''}`
        : 'Other / manual – to be mapped';
    return { at: e.enteredAt.toISOString(), by: e.enteredBy, operation: opLabel(e.operation), qty: e.qtyMade, cardNo: l?.cardNo ?? null, poNumber: l?.poNumber ?? null, orderId: l?.orderId ?? null, markNo: l?.markNo ?? e.manualMarkNo, partCode: l?.partCode ?? null, remark: e.remark, mapping };
  });
}

/** Operations in progress per stage group: open lines, planned / made / ready pieces, made today. */
export async function stageSummary(groups: { key: string; label: string; ops: string[] }[]) {
  const today = istToday();
  const out: { key: string; label: string; openLines: number; planned: number; made: number; ready: number; /** Weight of the ready pieces. */ readyKg: number; /** Ready pieces with no known weight (not in readyKg). */ noWtPcs: number; today: number; /** Production date = today: bar cards / line items with an entry, pieces (dayMoved). */ moved: { cards: number; lines: number; pcs: number } }[] = [];
  const kgm = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey.toUpperCase(), s.kgPerM.toNumber()]));
  for (const g of groups) {
    if (!g.ops.length) continue;
    const ls = await entryLines({ operations: g.ops }).catch(() => [] as EntryLine[]);
    const waiting = ls.filter((l) => l.ready > 0);
    const wl = new Map((await prisma.planCardLine.findMany({ where: { id: { in: waiting.map((l) => l.cardLineId) } }, select: { id: true, unitWtKg: true, cutLengthMm: true, card: { select: { sectionKey: true } } } })).map((l) => [l.id, pieceWeightKg(l.unitWtKg?.toNumber() ?? null, kgm.get(l.card.sectionKey.toUpperCase()) ?? null, l.cutLengthMm)]));
    const t = await prisma.cardEntry.aggregate({ where: { operation: { in: g.ops }, enteredAt: { gte: new Date(`${today}T00:00:00+05:30`) } }, _sum: { qtyMade: true } });
    // Production date of the entry (back-entries count on their own day); older rows without it = the day they were typed.
    const day = await prisma.cardEntry.findMany({ where: { operation: { in: g.ops }, OR: [{ entryDate: new Date(`${today}T00:00:00Z`) }, { entryDate: null, enteredAt: { gte: new Date(`${today}T00:00:00+05:30`) } }] }, select: { cardId: true, cardLineId: true, qtyMade: true, remark: true } });
    out.push({
      key: g.key,
      label: g.label,
      openLines: ls.filter((l) => l.balance > 0).length,
      planned: ls.reduce((a, l) => a + l.plannedPcs, 0),
      made: ls.reduce((a, l) => a + l.made, 0),
      ready: ls.reduce((a, l) => a + l.ready, 0),
      readyKg: waiting.reduce((a, l) => a + l.ready * (wl.get(l.cardLineId) ?? 0), 0),
      noWtPcs: waiting.reduce((a, l) => a + (wl.get(l.cardLineId) == null ? l.ready : 0), 0),
      today: t._sum.qtyMade ?? 0,
      moved: dayMoved(day.map((e) => ({ cardId: e.cardId, cardLineId: e.cardLineId, qty: e.qtyMade, remark: e.remark }))),
    });
  }
  return out;
}

/** Orders in hand with % done per production stage (pieces made ÷ BOM pieces, over marks routed through the stage). */
export interface StageCell { label: string; pct: number; text?: string; doneKg: number; needed: boolean; stockKg?: number;
  /** Base of this stage (user 05-12-2026): unexecuted kg of the parts whose routing needs the stage. */
  baseKg?: number }
export interface OrderProgressRow { orderId: number; poNumber: string; client: string | null; deliveryDue: string | null; bomKg: number; fabKg: number; boughtOut: { lines: number; ready: number | null }; stages: StageCell[];
  /** Unexecuted balance (user 05-12-2026): fabricated − dispatched, and per stage the UNDISPATCHED kg reached (no Dispatch row; Ready to dispatch = packing list prepared). */
  dispatchedKg: number; unexecKg: number; ux: StageCell[];
  /** Unexecuted kg of parts with no routing yet (drawing not validated / no card) – shown apart, never pending in every stage. */
  routingUndefinedKg: number;
  /** Key dates (user 05-12-2026: date sorting + MC received, indent, production start), YYYY-MM-DD or null. */
  dates: { po: string | null; mc: string | null; mcFrom: string | null; indent: string | null; indentDraft: boolean; prodStart: string | null } }

/**
 * Orders in hand – progress per stage in flow order (user 05-12-2026): BOM → Indent → Material inward → Cutting →
 * Holing → Bending → Welding → Marking → Galvanising → Testing → Inspection → DI → Dispatch.
 *  - By WEIGHT of FABRICATED items (bought-outs apart). Denominator = the order's fabricated BOM kg (else the planned
 *    kg of the PO progress when no BOM is loaded).
 *  - Same source as the order page for produced / galvanised / dispatched kg: the PO progress (getPoProgressMany),
 *    which also carries the opening balance of orders started before go-live (dispatch / DI / invoice, galv lots).
 *  - "Reached at least this stage": a stage's kg = MAX(its own kg, kg of any later stage) – dispatched or galvanised
 *    material counts as cut, holed, welded and marked; a stage a part does not need counts as done for that part.
 *  - Testing = lots passed ÷ lots ("Limits pending approval" until limits are approved), outside the chain.
 *  - Indent / Material inward also against the fabricated kg; stock-covered kg (reserved store bars) shown apart.
 */
export async function orderStageProgress(orderId?: number): Promise<OrderProgressRow[]> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null, ...(orderId ? { id: orderId } : {}) }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, deliveryDue: true, mailStatus: true, docket: { select: { partyName: true } } }, orderBy: [{ deliveryDue: 'asc' }, { id: 'asc' }] });
  if (!orders.length) return [];
  const ids = orders.map((o) => o.id);
  const q = <T,>(x: Prisma.Sql) => prisma.$queryRaw<T[]>(x).catch(() => [] as T[]);
  const [ups, ind, recd, galv, insp, di, stock, pack, mcDoc, mcLg, indDt, prodDt] = await Promise.all([
    q<{ o: number; id: number; status: string }>(sql`SELECT DISTINCT ON (order_id) order_id AS o, id, status FROM bom_uploads WHERE order_id IN (${Prisma.join(ids)}) ORDER BY order_id, id DESC`),
    // Indented = issued indents + lines whose order is already placed (PO no. / marked ordered), user 05-12-2026.
    q<{ o: number; issued: number; total: number }>(sql`SELECT i.order_id AS o, coalesce(sum(l.wt_kg) FILTER (WHERE i.status = 'ISSUED' OR l.order_ref IS NOT NULL OR l.ordered_by_name IS NOT NULL), 0)::float AS issued, coalesce(sum(l.wt_kg), 0)::float AS total
      FROM rm_indents i JOIN rm_indent_lines l ON l.indent_id = i.id WHERE i.status <> 'CANCELLED' AND i.order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    q<{ o: number; kg: number }>(sql`SELECT r.order_id AS o, coalesce(sum(l.wt_kg), 0)::float AS kg FROM rm_receipts r JOIN rm_receipt_lots l ON l.receipt_id = r.id WHERE l.decision <> 'REJECTED' AND r.order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    q<{ o: number; mark: string; pcs: number }>(sql`SELECT c.order_id AS o, upper(btrim(l.mark_no)) AS mark, coalesce(sum(l.pieces), 0)::float AS pcs FROM galv_challans c JOIN galv_challan_lines l ON l.challan_id = c.id WHERE c.direction = 'IN' AND c.order_id IN (${Prisma.join(ids)}) GROUP BY 1, 2`),
    q<{ o: number; kg: number }>(sql`SELECT order_id AS o, coalesce(sum(wt_cleared_kg), 0)::float AS kg FROM inspections WHERE order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    q<{ o: number; kg: number }>(sql`SELECT order_id AS o, coalesce(sum(wt_kg), 0)::float AS kg FROM dispatch_instructions WHERE order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    // Stock-covered: store bars reserved against the order's indent (IND-<order>-…).
    q<{ o: number; kg: number }>(sql`SELECT split_part(s.reserved_indent_no, '-', 2)::int AS o, coalesce(sum(s.qty * s.length_mm / 1000.0 * m.kg_per_m), 0)::float AS kg
      FROM rm_store_stock s JOIN section_master m ON m.section_key = s.section_key WHERE s.active AND s.qty > 0 AND s.reserved_indent_no ~ '^IND-[0-9]+-' GROUP BY 1`),
    // Ready to dispatch = packing list prepared (galvanised kg, else black kg) – dispatched is taken off below.
    q<{ o: number; kg: number }>(sql`SELECT p.order_id AS o, coalesce(sum(coalesce(l.galv_kg, l.black_kg)), 0)::float AS kg FROM packing_lists p JOIN packing_list_lines l ON l.packing_list_id = p.id
      WHERE p.status <> 'CANCELLED' AND p.order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    // Key dates (user 05-12-2026): MC document on the order, legacy MC register, first indent, first production entry.
    q<{ o: number; d: string }>(sql`SELECT order_id AS o, min(created_at)::date::text AS d FROM order_documents WHERE kind = 'MC' AND order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    q<{ o: number; d: string }>(sql`SELECT lo.order_id AS o, min(m.mc_date)::text AS d FROM lg_order_mc m JOIN lg_order lo ON lo.id = m.lg_order_id WHERE m.mc_date IS NOT NULL AND lo.order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    q<{ o: number; issued: string | null; drafted: string | null }>(sql`SELECT order_id AS o, min(issued_at)::date::text AS issued, min(created_at)::date::text AS drafted FROM rm_indents WHERE status <> 'CANCELLED' AND order_id IN (${Prisma.join(ids)}) GROUP BY 1`),
    q<{ o: number; d: string }>(sql`SELECT o, min(d)::text AS d FROM (
        SELECT order_id AS o, min(coalesce(entry_date, (entered_at AT TIME ZONE 'Asia/Kolkata')::date)) AS d FROM production_entry WHERE order_id IN (${Prisma.join(ids)}) GROUP BY 1
        UNION ALL SELECT order_id AS o, min(entry_date) AS d FROM production_entries WHERE order_id IN (${Prisma.join(ids)}) GROUP BY 1) x GROUP BY 1`),
  ]);
  const MD = new Map(mcDoc.map((x) => [x.o, x.d])), ML = new Map(mcLg.map((x) => [x.o, x.d])), ID = new Map(indDt.map((x) => [x.o, x])), PD = new Map(prodDt.map((x) => [x.o, x.d]));
  const mailMc = (ms: unknown) => {
    const t = (ms as { topics?: { mc?: { status?: string; date?: string | null } } } | null)?.topics?.mc;
    return t?.status === 'DONE' && t.date && /^\d{4}-\d{2}-\d{2}/.test(t.date) ? t.date.slice(0, 10) : null;
  };
  const { getPoProgressMany } = await import('@/modules/poIntake/server/poProgress');
  const pp = await getPoProgressMany(ids).catch((e) => (console.error('[summary] PO progress', e), new Map()));
  const rawPieces = ups.length ? await prisma.bomPiece.findMany({ where: { uploadId: { in: ups.map((u) => u.id) }, scopeRemoved: false, clientSupply: false }, select: { uploadId: true, markNo: true, totalQty: true, unitWtKg: true, raw: true, sectionKey: true, lengthMm: true } }) : [];
  // A BOM piece without its own weight weighs standard kg/m × length (Puja 16-12-2026: WO-2 stood at 0.6 MT of ~100 MT, so
  // Material inward and Cutting of all orders were far too low).
  const kgm = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } })).map((m) => [m.sectionKey.toUpperCase(), m.kgPerM.toNumber()]));
  const pieces = rawPieces.map((p) => {
    const w = pieceWeightKg(p.unitWtKg?.toNumber() ?? null, kgm.get(String(p.sectionKey ?? '').toUpperCase()) ?? null, p.lengthMm);
    return { ...p, unitWtKg: w === null ? null : new Prisma.Decimal(w) };
  });
  // Marks not on a card yet get their planned route (user 05-12-2026: the unexecuted chart showed no tonnage per stage).
  const overrides = new Map((await prisma.markRouteOverride.findMany({ where: { orderId: { in: ids } } }).catch(() => [])).map((r) => [`${r.orderId}|${upper(r.markNo)}`, r.route]));
  const regRoutes = new Map((await prisma.registerLine.findMany({ where: { orderId: { in: ids }, duplicateOfId: null }, select: { orderId: true, markNo: true, route: true } }).catch(() => [])).filter((r) => r.markNo && r.orderId && r.route.length).map((r) => [`${r.orderId}|${upper(r.markNo!)}`, r.route]));
  const by = <T extends { o: number }>(xs: T[]) => new Map(xs.map((x) => [x.o, x]));
  const U = by(ups), I = by(ind), R = by(recd), N = by(insp), D = by(di), S = by(stock), P = by(pack);
  const mt = (kg: number) => (kg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 });
  const groups: [string, string[]][] = [
    ['Cutting', ['CROPPING', 'SHEARING']],
    ['Holing', ['PUNCHING', 'DRILLING', 'NOTCHING']],
    ['Bending', ['BENDING']],
    ['Welding', ['WELDING']],
    ['Marking / numbering', ['NUMBERING']],
  ];
  const { labLots, paramMaster } = await import('@/modules/qa/server/labLots');
  const pm = await paramMaster().catch(() => ({ rows: [], setUp: false }));
  const limitsApproved = pm.rows.some((r) => r.kind === 'CHEM' && r.status === 'APPROVED') && pm.rows.some((r) => r.kind === 'MECH' && r.status === 'APPROVED');
  const out: OrderProgressRow[] = [];
  for (const o of orders) {
    const u = U.get(o.id);
    const prog = pp.get(o.id)?.progress;
    const mine = u ? pieces.filter((p) => p.uploadId === u.id) : [];
    const fab = mine.filter((p) => !isNotFabricated(p.raw));
    const bo = mine.filter((p) => isBoughtOut(p.raw));
    const wt = (p: { totalQty: Prisma.Decimal | null; unitWtKg: Prisma.Decimal | null }) => Number(p.totalQty ?? 0) * Number(p.unitWtKg ?? 0);
    const bomFab = fab.reduce((t, p) => t + wt(p), 0);
    const fabKg = bomFab > 0 ? bomFab : (prog?.plannedBlackKg ?? 0);
    const boKg = bo.reduce((t, p) => t + wt(p), 0);
    const unitOf = new Map(fab.filter((p) => p.markNo).map((p) => [upper(p.markNo!), Number(p.unitWtKg ?? 0)]));
    const qtyOf = new Map(fab.filter((p) => p.markNo).map((p) => [upper(p.markNo!), Number(p.totalQty ?? 0)]));
    // Weight of one piece of a mark = its BOM kg ÷ its BOM pieces (16-12-2026: a mark with two cut lengths took the long
    // piece's weight for all its pieces – Marking showed 445 MT of 413). A carded mark not on the BOM (removed / bought-out)
    // is not in the order's fabricated kg, so it weighs nothing here.
    const markWt = new Map<string, { kg: number; pcs: number }>();
    for (const p of fab) if (p.markNo) {
      const k = upper(p.markNo);
      const x = markWt.get(k) ?? { kg: 0, pcs: 0 };
      markWt.set(k, { kg: x.kg + wt(p), pcs: x.pcs + Number(p.totalQty ?? 0) });
    }
    const wOf = (m: MarkStageRow) => {
      const x = markWt.get(upper(m.markNo));
      if (x && x.pcs > 0 && x.kg > 0) return x.kg / x.pcs;
      return bomFab > 0 ? 0 : (m.unitWtKg ?? 0);
    };
    const carded = await orderMarkStages(o.id).catch(() => [] as MarkStageRow[]);
    const marks = [...carded, ...(u ? await uncardedMarks(o.id, u.id, fab, new Set(carded.map((m) => upper(m.markNo))), overrides, regRoutes) : [])];
    // Part level: kg reached at each production stage; a stage the part does not need = done for that part.
    const partKg = groups.map(([, ops]) => {
      let done = 0;
      for (const m of marks) {
        const w = wOf(m);
        const cells = m.stages.filter((s) => ops.includes(s.op));
        const laterMax = Math.max(0, ...m.stages.filter((s) => STAGE_ORDER.indexOf(s.op as never) > Math.max(...ops.map((x) => STAGE_ORDER.indexOf(x as never)))).map((s) => s.doneNos));
        const own = cells.length ? Math.max(...cells.map((s) => s.doneNos)) : m.stages.length ? Math.max(...m.stages.map((s) => s.doneNos)) : 0; // not needed → as far as the part got
        done += Math.min(m.required, Math.max(own, laterMax)) * w;
      }
      return done;
    });
    const galvMarks = galv.filter((g) => g.o === o.id).reduce((t, g) => t + Math.min(g.pcs, qtyOf.get(g.mark) ?? g.pcs) * (unitOf.get(g.mark) ?? 0), 0);
    // Chain Cutting … Dispatch, "reached at least this stage" (later stages lift earlier ones), capped at the fabricated kg.
    const chainLabels = [...groups.map((g) => g[0]), 'Galvanising', 'Inspection', 'DI', 'Dispatch'];
    const own = [
      ...partKg.map((k, n) => (n === 0 ? Math.max(k, prog?.producedKg ?? 0) : k)),
      Math.max(galvMarks, prog?.galvanisedKg ?? 0),
      N.get(o.id)?.kg ?? 0,
      D.get(o.id)?.kg ?? 0,
      prog?.dispatchedKg ?? 0,
    ].map((k) => Math.min(fabKg || k, k));
    const chain = own.map((k, n) => Math.max(k, ...own.slice(n + 1)));
    let lotsAll = 0;
    let lotsPass = 0;
    for (const k of ['CHEM', 'MECH'] as const) {
      const l = await labLots(k, o.id).catch(() => null);
      lotsAll += l?.lots.length ?? 0;
      lotsPass += l?.lots.filter((x) => x.status === 'PASS').length ?? 0;
    }
    const cap = (k: number) => Math.min(fabKg || k, k);
    const cell = (label: string, doneKg: number, extra: Partial<StageCell> = {}): StageCell => ({ label, doneKg: Math.round(doneKg), needed: fabKg > 0, pct: fabKg > 0 ? Math.min(100, Math.round((100 * doneKg) / fabKg)) : -1, ...extra });
    const stockKg = S.get(o.id)?.kg ?? 0;
    const recKg = R.get(o.id)?.kg ?? 0;
    const testPct = lotsAll ? Math.round((100 * lotsPass) / lotsAll) : -1;
    const stages: StageCell[] = [
      cell('BOM', !u ? 0 : u.status === 'CORRECT' ? fabKg : fabKg / 2),
      cell('Indent', cap(I.get(o.id)?.issued ?? 0), { stockKg: Math.round(stockKg) }),
      cell('Material inward', cap(recKg), { stockKg: Math.round(stockKg), text: `${mt(recKg)} of ${mt(fabKg)} MT received${stockKg ? ` + ${mt(stockKg)} MT from stock` : ''}` }),
      ...chainLabels.slice(0, 6).map((l, n) => cell(l, chain[n])),
      limitsApproved ? cell('Testing', testPct >= 0 ? (fabKg * testPct) / 100 : 0, { needed: lotsAll > 0, pct: testPct }) : { label: 'Testing', doneKg: 0, needed: false, pct: -2, text: 'Limits pending approval' },
      ...chainLabels.slice(6).map((l, n) => cell(l, chain[6 + n])),
    ];
    const disp = stages[stages.length - 1];
    if (bo.length) disp.text = `fabricated ${disp.pct >= 0 ? disp.pct : 0}% · bought-outs: ready not recorded (${bo.length} line(s))`;
    // Check: the dispatch reached here must equal the order page's dispatched kg (same source) unless capped.
    if (prog && Math.abs(Math.min(prog.dispatchedKg, fabKg || prog.dispatchedKg) - disp.doneKg) > 1) console.warn(`[summary] dispatch mismatch ${o.poNumber}: chart ${disp.doneKg} kg vs order page ${prog.dispatchedKg} kg`);
    // Unexecuted balance: dispatched material is out of every row; each stage = undispatched kg that reached it.
    const dispKg = Math.min(fabKg, chain[chain.length - 1]);
    const unexec = Math.max(0, fabKg - dispKg);
    const und = (k: number) => Math.max(0, Math.min(fabKg, k) - dispKg);
    const ucell = (label: string, doneKg: number, extra: Partial<StageCell> = {}): StageCell => ({ label, doneKg: Math.round(Math.min(unexec, doneKg)), needed: unexec > 0, pct: unexec > 0 ? Math.min(100, Math.round((100 * Math.min(unexec, doneKg)) / unexec)) : -1, ...extra });
    const indU = und(I.get(o.id)?.issued ?? 0);
    const recU = und(recKg);
    // Production stages: base = unexecuted kg of the parts whose routing needs the stage (parts on cards carry their
    // routing); parts without a routing are reported apart. Dispatched share is taken off pro rata.
    const ratio = fabKg > 0 ? unexec / fabKg : 0;
    const routedKg = marks.reduce((t, m) => t + m.required * wOf(m), 0);
    const routingUndefinedKg = Math.max(0, fabKg - routedKg) * ratio;
    const prodCells = groups.map(([label, ops], n) => {
      let base = 0;
      let reached = 0;
      for (const m of marks) {
        if (!m.stages.some((s) => ops.includes(s.op))) continue;
        const w = wOf(m);
        const laterMax = Math.max(0, ...m.stages.filter((s) => STAGE_ORDER.indexOf(s.op as never) > Math.max(...ops.map((x) => STAGE_ORDER.indexOf(x as never)))).map((s) => s.doneNos));
        const own = Math.max(...m.stages.filter((s) => ops.includes(s.op)).map((s) => s.doneNos));
        base += m.required * w;
        reached += Math.min(m.required, Math.max(own, laterMax)) * w;
      }
      // Later order-level stages (galvanised / dispatched) lift the routed parts too.
      const lifted = Math.max(reached, Math.min(base, chain[Math.min(chain.length - 1, n + 1)] * (routedKg > 0 ? base / routedKg : 0)));
      const disp = routedKg > 0 ? dispKg * (base / Math.max(fabKg, 1)) : 0;
      const baseU = Math.max(0, base - disp);
      const doneU = Math.min(baseU, Math.max(0, lifted - disp));
      return { label, doneKg: Math.round(doneU), baseKg: Math.round(baseU), needed: baseU > 0, pct: baseU > 0 ? Math.min(100, Math.round((100 * doneU) / baseU)) : -1 } as StageCell;
    });
    const ux: StageCell[] = [
      ucell('BOM validated', u?.status === 'CORRECT' ? unexec : 0),
      ucell('Indent', indU, { stockKg: Math.round(Math.min(stockKg, Math.max(0, unexec - indU))) }),
      ucell('Material inward', recU, { stockKg: Math.round(Math.min(stockKg, Math.max(0, unexec - recU))) }),
      ...prodCells,
      ucell('Galvanising', und(chain[5])),
      limitsApproved ? ucell('Testing', testPct >= 0 ? (unexec * testPct) / 100 : 0, { needed: lotsAll > 0 && unexec > 0 }) : { label: 'Testing', doneKg: 0, needed: false, pct: -2, text: 'Limits pending approval' },
      ucell('Inspection', und(chain[6])),
      ucell('DI', und(chain[7])),
      ucell('Ready to dispatch', und(Math.max(P.get(o.id)?.kg ?? 0, chain[8]))),
    ];
    for (const c of ux) if (c.baseKg === undefined) c.baseKg = Math.round(unexec);
    out.push({ orderId: o.id, poNumber: o.poNumber, client: orderClientLabel(o), deliveryDue: o.deliveryDue ? o.deliveryDue.toISOString().slice(0, 10) : null, bomKg: Math.round(fabKg + boKg), fabKg: Math.round(fabKg), boughtOut: { lines: bo.length, ready: null }, stages, dispatchedKg: Math.round(dispKg), unexecKg: Math.round(unexec), ux, routingUndefinedKg: Math.round(routingUndefinedKg), dates: (() => {
      const mcs = [[mailMc(o.mailStatus), 'client mail'], [MD.get(o.id) ?? null, 'MC document'], [ML.get(o.id) ?? null, 'past register']].filter((x): x is [string, string] => !!x[0]).sort((a, b) => a[0].localeCompare(b[0]));
      const ix = ID.get(o.id);
      return { po: o.poDate ? o.poDate.toISOString().slice(0, 10) : null, mc: mcs[0]?.[0] ?? null, mcFrom: mcs[0]?.[1] ?? null, indent: ix?.issued ?? ix?.drafted ?? null, indentDraft: !ix?.issued && !!ix?.drafted, prodStart: PD.get(o.id) ?? null };
    })() });
  }
  return out;
}

/**
 * BOM marks of an order not on any released card yet, as stage rows with nothing done and their planned route
 * (plannedRoute: edited > drawing steps > register process route > cutting only), so the unexecuted stage tonnage
 * counts them (user 05-12-2026).
 */
async function uncardedMarks(
  orderId: number,
  uploadId: number,
  fab: { markNo: string | null; totalQty: Prisma.Decimal | null; unitWtKg: Prisma.Decimal | null; sectionKey: string | null; lengthMm: number | null }[],
  carded: Set<string>,
  overrides: Map<string, string[]>,
  regRoutes: Map<string, string[]>,
): Promise<MarkStageRow[]> {
  const left = new Map<string, typeof fab>();
  for (const p of fab) {
    if (!p.markNo?.trim() || carded.has(upper(p.markNo))) continue;
    left.set(upper(p.markNo), [...(left.get(upper(p.markNo)) ?? []), p]);
  }
  if (!left.size) return [];
  const info = await markInfos(prisma, orderId, uploadId).catch(() => new Map<string, Awaited<ReturnType<typeof markInfos>> extends Map<string, infer V> ? V : never>());
  return [...left.entries()].map(([mark, ps]) => {
    const qty = ps.reduce((t, p) => t + Number(p.totalQty ?? 0), 0);
    const kg = ps.reduce((t, p) => t + Number(p.totalQty ?? 0) * Number(p.unitWtKg ?? 0), 0);
    const unit = qty > 0 ? kg / qty : null;
    const mi = ps.map((p) => info.get(`${mark}|${p.lengthMm}`)).find((x) => x && !x.hold && x.steps.length);
    const r = plannedRoute({ cutOp: cutStep(ps.find((p) => p.sectionKey)?.sectionKey ?? '').op, edited: overrides.get(`${orderId}|${mark}`), drawingOps: mi?.steps.map((st) => st.op), registerOps: routeFromRegister(regRoutes.get(`${orderId}|${mark}`) ?? []) });
    const required = Math.floor(qty);
    return {
      markNo: ps[0].markNo!.trim(),
      section: ps[0].sectionKey,
      required,
      unitWtKg: unit,
      routeSource: r.source,
      route: r.ops.map(stageLabel),
      stages: r.ops.map((op) => ({ op, label: stageLabel(op), doneNos: 0, doneKg: 0, balanceNos: required, balanceKg: unit === null ? null : required * unit })),
      cards: [],
    };
  });
}

/** Unmapped ("to be mapped") production entries: count and pieces (red note on the summary). */
export async function unmappedCount(): Promise<{ entries: number; pcs: number }> {
  // Entries sent to Puja ("Which order / mark?", R95) are off the factory screens.
  const { entriesWithPuja } = await import('./addlSupply');
  const withPuja = [...(await entriesWithPuja())];
  const r = await prisma.cardEntry.aggregate({ where: { mapStatus: 'MANUAL', ...(withPuja.length ? { id: { notIn: withPuja } } : {}) }, _count: { _all: true }, _sum: { qtyMade: true } }).catch(() => null);
  return { entries: r?._count._all ?? 0, pcs: r?._sum.qtyMade ?? 0 };
}

/** Section-wise share of the BOM weight of all open orders (Summary pie, user 05-12-2026). */
export async function sectionShare(): Promise<{ section: string; kg: number }[]> {
  const rows = await prisma.$queryRaw<{ section: string; kg: number }[]>(sql`SELECT coalesce(m.label, p.section_key, p.section, '–') AS section, sum(coalesce(nullif(p.unit_wt_kg, 0), m.kg_per_m * p.length_mm / 1000.0, 0) * coalesce(p.total_qty, 0))::float AS kg
    FROM (SELECT DISTINCT ON (order_id) order_id, id FROM bom_uploads ORDER BY order_id, id DESC) u
    JOIN orders o ON o.id = u.order_id AND o.cancel_status IS NULL
    JOIN bom_pieces p ON p.upload_id = u.id AND NOT p.scope_removed AND NOT p.client_supply
    LEFT JOIN section_master m ON m.section_key = p.section_key
    GROUP BY 1 HAVING sum(coalesce(nullif(p.unit_wt_kg, 0), m.kg_per_m * p.length_mm / 1000.0, 0) * coalesce(p.total_qty, 0)) > 0 ORDER BY 2 DESC`).catch(() => []);
  return rows.map((r) => ({ section: sectionText(r.section), kg: Math.round(r.kg) }));
}

export interface StageCardLineItem {
  id: number;
  orderId: number;
  poNumber: string;
  markNo: string;
  cutLengthMm: number;
  planned: number;
  made: number;
  balance: number;
  markPriority: number | null;
  /** Last entry at this operation (ISO), null = none. */
  lastAt: string | null;
}

export interface StageCardRow {
  cardId: number;
  cardNo: string;
  cardDate: string;
  planNo: string;
  planStatus: string;
  validated: boolean;
  section: string;
  barLengthMm: number;
  bars: number;
  opId: number;
  operation: string;
  machineId: number | null;
  machineCode: string | null;
  plannedPcs: number;
  madePcs: number;
  lines: string;
  /** Order · mark lines of the card with planned / made / balance at this operation (inline "+ Entry", Puja 09-12-2026). */
  lineItems: StageCardLineItem[];
  /** Highest mark priority of the card's open lines at this stage (null = none): cards with P1 marks first. */
  markPriority: number | null;
  /** Every mark of the card done at this operation; `doneDay` = IST day of its last entry (Completed section, backlog 3.4). */
  completed: boolean;
  doneDay: string | null;
  /** Cutting: the bar card bar by bar – cut length × pcs per bar, PO + mark, next step (src/lib/planning/cutNextStep.ts). */
  barRows: BarGroupRow[];
  /** Cutting: pieces booked per order vs the card plan ("Bar card → orders split" check). */
  split: CardSplitResult | null;
  /** Cutting: the card's planned pieces per bar (order-wise booking by bars cut). */
  perBar: number | null;
}

/**
 * Cards that carry an operation of this stage (user 05-12-2026: cards shown on every stage, with their machine). Cards
 * closed in the last 7 days come too (Completed section, backlog 3.4); cutting cards carry the bar-by-bar card and the
 * "Bar card → orders split" check.
 */
export async function stageCards(operations: string[]): Promise<{ cards: StageCardRow[]; machines: { id: number; code: string; operation: string }[] }> {
  if (!operations.length) return { cards: [], machines: [] };
  const since = new Date(Date.now() - 8 * 86_400_000);
  const [ops, machines] = await Promise.all([
    prisma.cardOperation.findMany({
      where: {
        operation: { in: operations },
        OR: [{ card: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } } }, { card: { status: 'CLOSED', closedAt: { gte: since } } }],
      },
      include: {
        card: {
          include: {
            plan: { select: { planNo: true, status: true } },
            lines: { select: { id: true, orderId: true, poNumber: true, markNo: true, plannedPcs: true, cutLengthMm: true, processRoute: true, routeSource: true, outsideProcess: true, bomLineId: true, approvedDrawingNo: true } },
          },
        },
      },
      orderBy: [{ card: { cardDate: 'desc' } }, { cardNo: 'asc' }],
      take: 250,
    }),
    prisma.machine.findMany({ where: { active: true, operation: { in: operations } }, select: { id: true, code: true, operation: true }, orderBy: { code: 'asc' } }),
  ]);
  // Bar card bar by bar with the next step against every cut (cutting only; hole data read once for all cards).
  const cutOps = ops.filter((o) => CUT_STAGES.includes(o.operation));
  const allLines = cutOps.flatMap((o) => o.card.lines);
  // Speed (23-12-2026, Neon ≈ 85 ms a round trip): made / priority / hole / part reads run together.
  const [made, markPrio, [holes, parts]] = await Promise.all([
    madeBy(prisma, ops.flatMap((o) => o.card.lines.map((l) => l.id))),
    // Mark priority at this stage (backlog 3.9): P1 marks first on the card and cards with P1 marks first.
    markPriorityMap([...new Set(ops.flatMap((o) => o.card.lines.map((l) => l.orderId)))]),
    cutOps.length
      ? Promise.all([
          markHoleSources(allLines.map((l) => ({ orderId: l.orderId, markNo: l.markNo, drawingNo: l.approvedDrawingNo, lengthMm: l.cutLengthMm }))).catch(() => new Map<string, HoleSources>()),
          partIndexFor([...new Set(allLines.map((l) => l.orderId))]).catch(() => null),
        ])
      : Promise.resolve([new Map<string, HoleSources>(), null] as const),
  ]);
  const made2 = (lineId: number, op: string) => made.get(`${lineId}|${op}`)?.made ?? 0;
  const cards: StageCardRow[] = ops.map((o) => {
    const lineItems = sortStageRows(
      o.card.lines.map((l): StageCardLineItem => {
        const m = made.get(`${l.id}|${o.operation}`);
        const mine = m?.made ?? 0;
        return { id: l.id, orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, cutLengthMm: l.cutLengthMm, planned: l.plannedPcs, made: mine, balance: Math.max(0, l.plannedPcs - mine), markPriority: markPriorityAt(markPrio, l.orderId, l.markNo, o.operation), lastAt: m?.lastAt?.toISOString() ?? null };
      }),
    );
    const best = lineItems.filter((l) => l.balance > 0 && l.markPriority !== null).map((l) => l.markPriority!);
    const completed = lineItems.length > 0 && lineItems.every((l) => l.balance <= 0);
    const last = lineItems.map((l) => l.lastAt).filter((x): x is string => !!x).sort().pop() ?? null;
    const cut = CUT_STAGES.includes(o.operation);
    const lite: CardLineLite[] = cut
      ? o.card.lines.map((l) => ({
          orderId: l.orderId,
          poNumber: l.poNumber,
          markNo: l.markNo,
          partNo: parts ? (partFor(parts, l.orderId, l.markNo, l.bomLineId)?.partNo ?? null) : null,
          bomLineId: l.bomLineId,
          cutLengthMm: l.cutLengthMm,
          route: (l.processRoute as { op: string; label?: string }[]) ?? [],
          routeSource: l.routeSource,
          outsideProcess: l.outsideProcess,
          holeSources: holes.get(holeKey(l.orderId, l.markNo)) ?? null,
        }))
      : [];
    const plannedPcs = o.card.lines.reduce((t, l) => t + l.plannedPcs, 0);
    return {
      cardId: o.cardId,
      cardNo: o.cardNo,
      cardDate: o.card.cardDate.toISOString().slice(0, 10),
      planNo: o.card.plan.planNo,
      planStatus: o.card.plan.status,
      validated: !!o.card.validatedAt,
      section: o.card.sectionLabel ?? o.card.sectionKey,
      barLengthMm: o.card.barLengthMm,
      bars: o.card.barsUsed,
      opId: o.id,
      operation: o.operation,
      machineId: o.machineId,
      machineCode: o.machineCode,
      plannedPcs: o.plannedPcs,
      madePcs: o.card.lines.reduce((t, l) => t + made2(l.id, o.operation), 0),
      lines: lineItems.map((l) => `${l.markPriority ? `[P${l.markPriority}] ` : ''}${worksOrderNo(l.orderId)} ${l.markNo} ×${l.planned}`).join(' · '),
      lineItems,
      markPriority: best.length ? Math.min(...best) : null,
      completed,
      doneDay: completed && last ? istDay(last) : null,
      barRows: cut ? cardBarGroups({ barLengthMm: o.card.barLengthMm, pattern: (o.card.cuttingPattern as { cuts: number[]; tags?: CardTagLite[] | null; bars: number; scrapMm?: number | null; scrapPct?: number | null }[]) ?? [], lines: lite }) : [],
      split: cut
        ? cardSplitCheck(lineItems.map((l) => ({ key: String(l.id), orderId: l.orderId, poNumber: worksOrderNo(l.orderId), markNo: l.markNo, lengthMm: l.cutLengthMm, planned: l.planned, booked: l.made })))
        : null,
      perBar: cut && o.card.barsUsed > 0 ? Math.round((plannedPcs / o.card.barsUsed) * 1000) / 1000 : null,
    };
  });
  return { machines, cards: sortStageRows(cards) };
}

export interface CutWaitingRow { orderId: number; poNumber: string; markNo: string; sectionKey: string | null; section: string; lengthMm: number | null; cutPcs: number; doneHere: number; waiting: number; /** Weight of the waiting pieces (section kg/m × length), null = not known. */ waitingKg: number | null; routeKnown: boolean; markPriority?: number | null; priorityWhy?: string }

/**
 * Cut pieces (assigned to an order) waiting for this stage that are NOT on a production card line (old stock / catch-up /
 * manual cutting – user 05-12-2026: "only cut assigned lots in stock, remaining stages pending"). Source: order-level
 * production entries by order + mark + operation, less what the card lines already carry. A mark whose card route
 * leaves this stage out is not listed.
 */
export async function cutWaiting(operations: string[]): Promise<CutWaitingRow[]> {
  if (!operations.length || operations.some((o) => CUT_STAGES.includes(o as never))) return [];
  const [pe, onCards, routes, orders, machines, unmapped] = await Promise.all([
    // bf = pieces of an inspection backfill (rule 227): inspected already, so done at every later stage too.
    prisma.$queryRaw<{ orderId: number; mark: string; op: string; pcs: number; bf: number; sectionKey: string | null; lengthMm: number | null }[]>(sql`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, operation AS op, sum(pieces)::int AS pcs,
        coalesce(sum(pieces) FILTER (WHERE ${Prisma.raw(backfillRemarkSql('remarks'))}), 0)::int AS bf, max(section_key) AS "sectionKey", max(length_mm) AS "lengthMm"
      FROM production_entries GROUP BY 1, 2, 3`),
    // Pieces cut on card lines (those reach the later stages through their own card).
    // (16-12-2026: at every stage, not cutting only – see waitingOffCard).
    prisma.$queryRaw<{ orderId: number; mark: string; op: string; pcs: number }[]>(sql`SELECT l.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, e.operation AS op, coalesce(sum(e.qty_made), 0)::int AS pcs
      FROM production_entry e JOIN production_card_line l ON l.card_line_id = e.card_line_id GROUP BY 1, 2, 3`),
    prisma.planCardLine.findMany({ select: { orderId: true, markNo: true, processRoute: true } }),
    prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true } }),
    prisma.machine.findMany({ where: { active: true }, select: { operation: true } }),
    // Entries saved here but not yet mapped to the BOM ("to be mapped") reach production_entries only when mapped:
    // counted as done already, else the same pieces stay "waiting" and are entered twice.
    prisma.$queryRaw<{ orderId: number; mark: string; op: string; pcs: number }[]>(sql`SELECT order_id AS "orderId", upper(btrim(manual_mark_no)) AS mark, operation AS op, sum(qty_made)::int AS pcs
      FROM production_entry WHERE map_status = 'MANUAL' AND order_id IS NOT NULL AND manual_mark_no IS NOT NULL GROUP BY 1, 2, 3`),
  ]);
  // Stage groups in shop order (user 05-12-2026: pieces move on their own to the NEXT stage they need).
  const GROUPS: string[][] = [['CROPPING', 'SHEARING'], ['PUNCHING', 'DRILLING'], ['NOTCHING'], ['NUMBERING'], ['BENDING'], ['WELDING']]; // marking before bending (15-12-2026); notching apart (16-12-2026: the same pieces stood at Holing and at Notching)
  const withMachine = new Set(machines.map((m) => m.operation));
  const here = GROUPS.findIndex((g) => g.some((o) => operations.includes(o)));
  if (here <= 0) return [];
  const O = new Map(orders.map((o) => [o.id, o.poNumber]));
  const C = new Map<string, number[]>();
  for (const c of onCards) {
    const g = GROUPS.findIndex((x) => x.includes(c.op));
    if (g < 0) continue;
    const k = `${c.orderId}|${c.mark}`;
    const n = C.get(k) ?? GROUPS.map(() => 0);
    n[g] += c.pcs;
    C.set(k, n);
  }
  const R = new Map<string, Set<string>>();
  for (const r of routes) {
    const k = `${r.orderId}|${upper(r.markNo)}`;
    const set = R.get(k) ?? new Set<string>();
    for (const x of (r.processRoute as { op: string }[]) ?? []) set.add(x.op);
    R.set(k, set);
  }
  const by = new Map<string, { done: number[]; bfAt: number[]; bf: number; sectionKey: string | null; lengthMm: number | null }>();
  for (const p of pe) {
    if (!O.has(p.orderId)) continue;
    const k = `${p.orderId}|${p.mark}`;
    const e = by.get(k) ?? { done: GROUPS.map(() => 0), bfAt: GROUPS.map(() => 0), bf: 0, sectionKey: null, lengthMm: null };
    const g = GROUPS.findIndex((x) => x.includes(p.op));
    if (g >= 0) {
      e.done[g] += p.pcs;
      e.bfAt[g] += p.bf;
    }
    e.bf = Math.max(e.bf, p.bf);
    if (g === 0) {
      e.sectionKey = e.sectionKey ?? p.sectionKey;
      e.lengthMm = e.lengthMm ?? p.lengthMm;
    }
    by.set(k, e);
  }
  for (const u of unmapped) {
    const e = by.get(`${u.orderId}|${u.mark}`);
    const g = GROUPS.findIndex((x) => x.includes(u.op));
    if (e && g > 0) e.done[g] += u.pcs;
  }
  // Rule 227: backfilled (already inspected) pieces count as done at every later stage – never "waiting".
  for (const e of by.values()) e.done = liftBackfilled(e.done, e.bfAt, e.bf);
  const keys = [...new Set([...by.values()].map((v) => v.sectionKey).filter((x): x is string => !!x))];
  const sm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true } })).map((x) => [x.sectionKey, x]));
  const out: CutWaitingRow[] = [];
  for (const [k, v] of by) {
    const [oid, mark] = k.split('|');
    const route = R.get(k);
    const known = !!route?.size;
    // The stages this mark goes through: its card route, else every stage that has a working machine (notching only when the route says so).
    const needs = (g: number) => g === 0 || (known ? GROUPS[g].some((o) => route!.has(o)) : !GROUPS[g].includes('NOTCHING') && GROUPS[g].some((o) => withMachine.has(o)));
    if (!needs(here)) continue;
    // Previous stage it needs = where its pieces come from.
    let prev = here - 1;
    while (prev > 0 && !needs(prev)) prev--;
    const { waiting, doneHere, cut } = waitingOffCard(v.done, C.get(k) ?? [], prev, here);
    if (waiting <= 0) continue;
    const wt = pieceWeightKg(null, (v.sectionKey ? sm.get(v.sectionKey)?.kgPerM.toNumber() : null) ?? null, v.lengthMm);
    out.push({ orderId: Number(oid), poNumber: O.get(Number(oid)) ?? '', markNo: mark, sectionKey: v.sectionKey, section: v.sectionKey ? (sm.get(v.sectionKey)?.label ?? v.sectionKey) : '–', lengthMm: v.lengthMm, cutPcs: cut, doneHere, waiting, waitingKg: wt === null ? null : wt * waiting, routeKnown: known });
  }
  out.sort((a, b) => a.poNumber.localeCompare(b.poNumber) || a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
  // Stage priority (backlog 3.9): P1 marks first, then the order priority (Admin's, else the forecast), with a "P1" badge.
  const ctx = await stagePriorityCtx<CutWaitingRow>(out.map((r) => r.orderId), operations[0]);
  return rankStageRows(out, ctx).map(({ row, priority }) => ({ ...row, markPriority: priority.markPriority, priorityWhy: priority.why }));
}

export interface MachineJobRow { cardNo: string; planNo: string; planStatus: string; cardDate: string; seq: number; operation: string; section: string; barLengthMm: number; bars: number; lines: { orderId: number; poNumber: string; markNo: string; partCode: string | null; cutLengthMm: number; planned: number; made: number; lineId: number }[] }

/**
 * Machine job card (user 05-12-2026): every open card operation assigned to the machine (draft + released plans),
 * with the order / mark / part code, section × length, planned and made pcs – printable, one per machine.
 */
export async function machineJobCard(machineId: number): Promise<{ machine: { id: number; code: string; name: string | null; operation: string } | null; jobs: MachineJobRow[] }> {
  const m = await prisma.machine.findUnique({ where: { id: machineId }, select: { id: true, code: true, name: true, operation: true } });
  if (!m) return { machine: null, jobs: [] };
  const ops = await prisma.cardOperation.findMany({
    where: { machineId, card: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } } },
    include: { card: { include: { plan: { select: { planNo: true, status: true } }, lines: { select: { id: true, orderId: true, poNumber: true, markNo: true, partCode: true, cutLengthMm: true, plannedPcs: true }, orderBy: { id: 'asc' } } } } },
    orderBy: [{ card: { cardDate: 'asc' } }, { cardNo: 'asc' }],
  });
  const made = await madeBy(prisma, ops.flatMap((o) => o.card.lines.map((l) => l.id)));
  return {
    machine: { id: m.id, code: m.code, name: m.name, operation: m.operation },
    jobs: ops
      .map((o) => ({
        cardNo: o.cardNo,
        planNo: o.card.plan.planNo,
        planStatus: o.card.plan.status,
        cardDate: o.card.cardDate.toISOString().slice(0, 10),
        seq: o.sequence,
        operation: o.operation,
        section: o.card.sectionLabel ?? o.card.sectionKey,
        barLengthMm: o.card.barLengthMm,
        bars: o.card.barsUsed,
        lines: o.card.lines.map((l) => ({ orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, partCode: l.partCode, cutLengthMm: l.cutLengthMm, planned: l.plannedPcs, made: made.get(`${l.id}|${o.operation}`)?.made ?? 0, lineId: l.id })),
      }))
      .filter((j) => j.lines.some((l) => l.made < l.planned)),
  };
}
