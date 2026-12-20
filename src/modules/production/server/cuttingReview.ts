import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { barPatternLines, defaultMachine, type CutTag } from '@/lib/planning/dailyPlan';
import { isOperation } from '@/lib/planning/machines';
import { STAGE_ORDER } from '@/lib/planning/prodStages';
import { mappedMachine } from '@/lib/factory/machineTypeBoard';
import { drawingKey, norm } from '@/lib/drawingmap/mapping';
import { isApprovedForProduction } from '@/lib/drawingmap/approvedRef';
import { matchOpenStock, type Allocation, type UncoveredNeed } from '@/lib/satya/openStock';
import { boolSetting, numSetting, textSetting } from '@/lib/orderExec/settings';
import { recipientList } from '@/lib/scheduler/delivery';
import { waLink } from '@/lib/planning/receiptPlan';
import {
  addedNote,
  applyPatternAdds,
  applyToleranceToPatterns,
  cardScrapStats,
  fillCardRemnants,
  isReviewDay,
  NO_TOLERANCE,
  reviewSummaryText,
  toleranceCheck,
  toleranceFillCard,
  toleranceNote,
  waRecipients,
  type CardPattern,
  type DrawingTolerance,
  type PatternAdd,
  type ReviewNeed,
  type ReviewSettings,
  type ReviewTotals,
  type TolMark,
} from '@/lib/planning/cuttingReview';
import { getPlanSettings } from '@/modules/settings/server';
import { execSettings } from '@/modules/orderExec/server/common';
import { approvedRefs, pieceDrawingNo } from '@/modules/drawingmap/server/approvedRefs';
import { markGates } from '@/modules/drawingValidation/server/service';
import { audit, type Tx } from '@/modules/rm/server/common';
import { orderPriorities } from './priority';
import { appBaseUrl, attachPartDrawings, lineRoute, lockPlans, openDemand, routeContext } from './dailyPlan';
import { sectionMachineMap } from './sectionMachines';

// Daily 6 am cutting-plan review (backlog 3.7, Puja 08-12-2026; pure rules in src/lib/planning/cuttingReview.ts).
//
// Scheduler job 'cutting-review-6am' (06:00 IST Mon–Sat, scheduled_jobs – on / off and time on Admin › Scheduler; company
// holidays in exec_settings CUTTING_REVIEW_HOLIDAYS) and "Review today's cutting plan" on Production plan & machines ›
// 6 am cutting review. Scope: cards of today's plans (draft dated today, released dated today or carried over from the
// last 7 days) with no cutting entered – a card being cut is never changed.
//   (a) remnant fill of planned bars + free store offcuts for open pieces of orders with manufacturing clearance;
//   (b) drawing-tolerance fill (approved drawing only, mark_drawing_tolerances);
//   every proposal = an approval request for Puja (CUTTING_REVIEW per card, offcuts = STOCK_ALLOCATION per order);
//   never applied by the job – except the drawing-tolerance fill, applied at once since rule 290 (Puja 21-12-2026,
//   exec_settings CUTTING_REVIEW_TOL_AUTO). The review is saved in cutting_reviews; the summary goes on WhatsApp only when the job's
//   auto-send is ON (scheduled_jobs.auto_send, default OFF = "would send" logged), never to the sending number itself,
//   and it is on Home › Needs you today.

const sql = Prisma.sql;
type Db = Tx | typeof prisma;
export const CUTTING_REVIEW_JOB = 'cutting-review-6am';
const SCHED = { id: 0, username: 'scheduler', name: 'Scheduler (6 am cutting review)', role: 'User' } as AuthUser;
/** Applies the rule-following drawing-tolerance fill (rule 290) and the remnant fill (rule 291); Admin role only for the Approve path, named in every log. */
const TOL_AUTO = { id: 0, username: 'scheduler', name: 'Auto – 6 am review (within approved drawing tolerance, rule 290)', role: 'Admin' } as AuthUser;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const up = (s: string | null | undefined) => norm(s);
const REVIEW_HREF = '/factory/production-plan?tab=review';

export interface ReviewConfig extends ReviewSettings {
  holidays: string;
  waFrom: string;
  /** Rule 290: drawing-tolerance fill applied at once (no approval wait). */
  tolAuto: boolean;
  /** Rule 291: remnant fill (extra pieces) applied at once too. */
  remnantAuto: boolean;
}

/** Kerf / end allowance / offcut keep limit from Planning Settings; review limits from exec_settings. */
export async function reviewSettings(): Promise<ReviewConfig> {
  const [ps, ex] = await Promise.all([getPlanSettings(), execSettings()]);
  return {
    kerfMm: ps.kerfMm,
    endAllowanceMm: ps.endAllowanceMm,
    minOffcutMm: ps.minOffcutMm,
    maxPiecesPerBar: Math.max(0, Math.floor(numSetting(ex, 'CUTTING_REVIEW_MAX_PCS_PER_BAR'))),
    stepMm: Math.max(1, Math.floor(numSetting(ex, 'CUTTING_REVIEW_STEP_MM')) || 1),
    holidays: textSetting(ex, 'CUTTING_REVIEW_HOLIDAYS'),
    waFrom: textSetting(ex, 'CUTTING_REVIEW_WA_FROM'),
    tolAuto: boolSetting(ex, 'CUTTING_REVIEW_TOL_AUTO'),
    remnantAuto: boolSetting(ex, 'CUTTING_REVIEW_REMNANT_AUTO'),
  };
}

// ================================================================== drawing tolerances (mark_drawing_tolerances)

export interface MarkToleranceRow extends DrawingTolerance {
  id: number;
  orderId: number;
  markNo: string;
  note: string | null;
  enteredByName: string | null;
  updatedAt: string | null;
}

async function toleranceTableReady(db: Db = prisma): Promise<boolean> {
  const r = await db.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('public.mark_drawing_tolerances') IS NOT NULL AS ok`).catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

/** Tolerance on record per order · mark (key `${orderId}|${MARK}`). Before the migration: none. */
export async function markTolerances(pairs: { orderId: number; markNo: string }[], db: Db = prisma): Promise<Map<string, MarkToleranceRow>> {
  const out = new Map<string, MarkToleranceRow>();
  const orderIds = [...new Set(pairs.map((p) => p.orderId))];
  if (!orderIds.length || !(await toleranceTableReady(db))) return out;
  const want = new Set(pairs.map((p) => `${p.orderId}|${up(p.markNo)}`));
  const rows = await db.$queryRaw<
    { id: number; order_id: number; mark_no: string; tol_type: string; plus_value: unknown; minus_value: unknown; drawing_no: string; drawing_rev: string | null; read_from: string; applies_to_length: boolean; status: string; note: string | null; entered_by_name: string | null; updated_at: Date | null }[]
  >(sql`SELECT id, order_id, mark_no, tol_type, plus_value, minus_value, drawing_no, drawing_rev, read_from, applies_to_length, status, note, entered_by_name, updated_at
        FROM mark_drawing_tolerances WHERE order_id IN (${Prisma.join(orderIds)})`);
  for (const r of rows) {
    const k = `${r.order_id}|${up(r.mark_no)}`;
    if (!want.has(k)) continue;
    out.set(k, {
      id: r.id,
      orderId: r.order_id,
      markNo: r.mark_no,
      type: r.tol_type === 'PCT' ? 'PCT' : 'MM',
      plus: Number(r.plus_value ?? 0),
      minus: Number(r.minus_value ?? 0),
      drawingNo: r.drawing_no,
      revision: r.drawing_rev,
      readFrom: r.read_from,
      appliesToLength: r.applies_to_length,
      status: r.status === 'CONFIRMED' ? 'CONFIRMED' : r.status === 'NONE' ? 'NONE' : 'TO_CONFIRM',
      note: r.note,
      enteredByName: r.entered_by_name,
      updatedAt: r.updated_at ? r.updated_at.toISOString() : null,
    });
  }
  return out;
}

const READ_FROM = ['NOTE', 'DIMENSION', 'TITLE_BLOCK'];
const TOL_STATUS = ['CONFIRMED', 'TO_CONFIRM', 'NONE'];

/**
 * Admin enters / corrects the drawing tolerance of an order · mark (Puja 08-12-2026 4b: "so it can be checked and
 * corrected (Admin, logged)"). Source = the mark's approved drawing only: drawing no. + rev and where it was read.
 */
export async function saveMarkTolerance(input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can set a drawing tolerance.');
  if (!(await toleranceTableReady())) throw new UserError('Drawing tolerances are not set up yet – apply migration 20261217170000_cutting_review_6am (set up by the app on its next start).');
  const orderId = Number(input.orderId);
  const markNo = String(input.markNo ?? '').trim();
  if (!Number.isInteger(orderId) || orderId <= 0 || !markNo) throw new UserError('Give the order and the mark.');
  const status = String(input.status ?? 'CONFIRMED').toUpperCase();
  if (!TOL_STATUS.includes(status)) throw new UserError('Status: confirmed, to confirm or no tolerance in the drawing.');
  const type = String(input.type ?? 'MM').toUpperCase() === 'PCT' ? 'PCT' : 'MM';
  const plus = Number(input.plus ?? 0);
  const minus = Number(input.minus ?? 0);
  if (!Number.isFinite(plus) || plus < 0 || !Number.isFinite(minus) || minus < 0) throw new UserError('Plus / minus tolerance: numbers of 0 or more.');
  if (type === 'PCT' && plus > 10) throw new UserError('A plus tolerance above 10 % is not a drawing tolerance – check the drawing.');
  if (type === 'MM' && plus > 100) throw new UserError('A plus tolerance above 100 mm is not a drawing tolerance – check the drawing.');
  const drawingNo = String(input.drawingNo ?? '').trim().slice(0, 120);
  const revision = String(input.revision ?? '').trim().slice(0, 20) || null;
  if (!drawingNo) throw new UserError('Give the approved drawing no. the tolerance was read from (never another drawing).');
  const readFrom = String(input.readFrom ?? 'NOTE').toUpperCase();
  if (!READ_FROM.includes(readFrom)) throw new UserError('Where it was read: note, dimension or title block.');
  const appliesToLength = input.appliesToLength !== false && input.appliesToLength !== 'false';
  const note = String(input.note ?? '').trim().slice(0, 300) || null;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const old = (await markTolerances([{ orderId, markNo }])).get(`${orderId}|${up(markNo)}`) ?? null;
  const rows = await prisma.$queryRaw<{ id: number }[]>(sql`
    INSERT INTO mark_drawing_tolerances (order_id, mark_no, tol_type, plus_value, minus_value, drawing_no, drawing_rev, read_from, applies_to_length, status, source, note, entered_by_name, confirmed_by_name, confirmed_at, updated_at)
    VALUES (${orderId}, ${markNo}, ${type}, ${plus}, ${minus}, ${drawingNo}, ${revision}, ${readFrom}, ${appliesToLength}, ${status}, 'MANUAL', ${note}, ${user.name},
            ${status === 'CONFIRMED' ? user.name : null}, ${status === 'CONFIRMED' ? new Date() : null}, now())
    ON CONFLICT (order_id, upper(btrim(mark_no))) DO UPDATE SET tol_type = EXCLUDED.tol_type, plus_value = EXCLUDED.plus_value, minus_value = EXCLUDED.minus_value,
      drawing_no = EXCLUDED.drawing_no, drawing_rev = EXCLUDED.drawing_rev, read_from = EXCLUDED.read_from, applies_to_length = EXCLUDED.applies_to_length,
      status = EXCLUDED.status, source = 'MANUAL', note = EXCLUDED.note, entered_by_name = EXCLUDED.entered_by_name,
      confirmed_by_name = EXCLUDED.confirmed_by_name, confirmed_at = EXCLUDED.confirmed_at, updated_at = now()
    RETURNING id`);
  const id = rows[0]?.id ?? 0;
  const text = (t: Pick<DrawingTolerance, 'type' | 'plus' | 'minus' | 'drawingNo' | 'revision' | 'readFrom' | 'appliesToLength' | 'status'> | null) =>
    t ? `${t.status} ${t.type === 'PCT' ? `+${t.plus}/-${t.minus} %` : `+${t.plus}/-${t.minus} mm`} ${t.drawingNo}${t.revision ? ` rev ${t.revision}` : ''} (${t.readFrom}${t.appliesToLength ? '' : ', not on overall length'})` : null;
  await prisma.editLog.create({
    data: { tableName: 'mark_drawing_tolerances', recordId: id, fieldName: old ? 'tolerance' : 'ALL_FIELDS', oldValue: old ? text(old) : 'NONE (New Record)', newValue: `${order.poNumber} ${markNo}: ${text({ type, plus, minus, drawingNo, revision, readFrom, appliesToLength, status: status as DrawingTolerance['status'] })}${note ? ` – ${note}` : ''}`, ...auditUser(user) },
  });
  return { id };
}

// ================================================================== the review

interface CardRow {
  card_id: number;
  card_no: string;
  plan_id: number;
  plan_no: string;
  plan_status: string;
  plan_date: string;
  section_key: string;
  section_label: string | null;
  bar_length_mm: number;
  cutting_pattern: unknown;
  pieces: number;
  cut_made: number;
}

export interface ReviewCardRow {
  cardId: number;
  cardNo: string;
  planNo: string;
  planStatus: string;
  section: string;
  barLengthMm: number;
  bars: number;
  /** CHANGED = proposals raised / proposed; NO_CHANGE; BEING_CUT (never changed); WAITING (a proposal pending). */
  status: 'CHANGED' | 'NO_CHANGE' | 'BEING_CUT' | 'WAITING';
  note: string | null;
  before: string[];
  after: string[];
  added: { poNumber: string; markNo: string; lengthMm: number; pcs: number; kg: number }[];
  remnantBeforeMm: number;
  remnantAfterMm: number;
  remnantBeforeKg: number | null;
  remnantAfterKg: number | null;
  scrapPctBefore: number;
  scrapPctAfter: number;
  barsChanged: number;
  kgSaved: number;
  tolerance: { poNumber: string; markNo: string; nominalMm: number; cutMm: number; extraMm: number; pcs: number; kgGained: number; text: string }[];
  tolKg: number;
  marks: { poNumber: string; markNo: string; tolerance: string; plusMm: number; flag: string | null }[];
  requests: { kind: 'REMNANT_FILL' | 'TOLERANCE_FILL'; id: number | null; error?: string | null }[];
}

export interface ReviewOffcutRow {
  orderId: number;
  poNumber: string;
  markNo: string;
  source: string;
  lengthMm: number;
  pcs: number;
  kg: number | null;
  requestId: number | null;
  note: string | null;
}

export interface ReviewResult {
  reviewId: number | null;
  date: string;
  dryRun: boolean;
  runAt: string;
  by: string;
  totals: ReviewTotals;
  cards: ReviewCardRow[];
  offcuts: ReviewOffcutRow[];
  flags: { orderId: number; poNumber: string; markNo: string; flag: string }[];
  text: string;
  wa: { status: string; to: string[]; error: string | null; link: string | null };
}

const parsePatterns = (v: unknown): CardPattern[] =>
  (Array.isArray(v) ? v : [])
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
    .map((p) => ({ cuts: (Array.isArray(p.cuts) ? p.cuts : []).map(Number), tags: Array.isArray(p.tags) ? (p.tags as CutTag[]) : undefined, bars: Number(p.bars) || 0, scrapMm: Number(p.scrapMm) || 0, scrapPct: Number(p.scrapPct) || 0 }));

/** Cards of the day's cutting: draft dated `date`, released dated `date` or the 7 days before; not closed. */
async function reviewCards(date: string): Promise<CardRow[]> {
  return prisma.$queryRaw<CardRow[]>(sql`
    SELECT c.card_id, c.card_no, p.plan_id, p.plan_no, p.status AS plan_status, to_char(p.plan_date, 'YYYY-MM-DD') AS plan_date,
           c.section_key, c.section_label, c.bar_length_mm, c.cutting_pattern, c.pieces,
           coalesce((SELECT sum(e.qty_made) FROM production_entry e
                     WHERE (e.card_id = c.card_id OR e.card_line_id IN (SELECT l.card_line_id FROM production_card_line l WHERE l.card_id = c.card_id))
                       AND e.operation IN ('CROPPING', 'SHEARING')), 0)::int AS cut_made
    FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id
    WHERE c.status <> 'CLOSED' AND p.status IN ('DRAFT', 'RELEASED')
      AND p.plan_date <= ${date}::date AND p.plan_date >= ${date}::date - 7
      AND (p.status = 'RELEASED' OR p.plan_date = ${date}::date)
    ORDER BY p.plan_date, c.card_no`);
}

/** Pending review proposals: cards waiting, pieces already proposed (taken off the open balances). */
async function pendingProposals() {
  const rows = await prisma.approvalRequest.findMany({ where: { type: 'CUTTING_REVIEW', status: { in: ['PENDING', 'APPLYING'] } }, select: { id: true, refId: true, payload: true } });
  const byCard = new Map<number, number[]>();
  const adds = new Map<string, number>();
  for (const r of rows) {
    if (r.refId) byCard.set(r.refId, [...(byCard.get(r.refId) ?? []), r.id]);
    const p = (r.payload ?? {}) as Record<string, unknown>;
    if (p.kind !== 'REMNANT_FILL') continue;
    for (const ch of Array.isArray(p.changes) ? (p.changes as PatternAdd[]) : []) for (const t of ch.add ?? []) adds.set(String(t.key), (adds.get(String(t.key)) ?? 0) + (Number(ch.bars) || 0));
  }
  return { byCard, adds };
}

/** Run the review. `dryRun` = report only (no request, nothing saved, no WhatsApp). */
export async function runCuttingReview(opts: { date?: unknown; dryRun?: boolean; user?: AuthUser | null; trigger?: 'SCHEDULE' | 'MANUAL' } = {}): Promise<ReviewResult> {
  const date = isDate(opts.date) ? opts.date : istToday();
  const dryRun = opts.dryRun === true;
  const user = opts.user ?? SCHED;
  const s = await reviewSettings();
  const cards = await reviewCards(date);
  const cardIds = cards.map((c) => c.card_id);
  const lines = cardIds.length
    ? await prisma.planCardLine.findMany({ where: { cardId: { in: cardIds }, status: 'OPEN' }, select: { id: true, cardId: true, bomLineId: true, orderId: true, poNumber: true, markNo: true, partCode: true, cutLengthMm: true, unitWtKg: true, approvedDrawingNo: true } })
    : [];
  const pending = await pendingProposals();
  const sections = [...new Set(cards.map((c) => c.section_key))];
  const kgm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: sections } }, select: { sectionKey: true, kgPerM: true } })).map((m) => [m.sectionKey, m.kgPerM.toNumber()]));

  // Open pieces (uncovered BOM balance) of the sections, orders with manufacturing clearance, marks not held for drawing.
  const { openStockInputs } = await import('@/modules/satya/server/openStock');
  const inputs: Awaited<ReturnType<typeof openStockInputs>> = sections.length ? await openStockInputs() : { sources: [], needs: [], settings: { allowanceMm: s.kerfMm, sameGrade: true } };
  let pool = inputs.needs.filter((n) => sections.includes(n.sectionKey) && n.openPcs > 0);
  const { orderMcMap } = await import('@/modules/orders/server/mfgClearance');
  const mc = await orderMcMap([...new Set(pool.map((n) => n.orderId))]);
  const noMc = new Set(pool.filter((n) => (mc.get(n.orderId)?.state ?? 'PENDING') === 'PENDING').map((n) => n.poNumber));
  pool = pool.filter((n) => (mc.get(n.orderId)?.state ?? 'PENDING') !== 'PENDING');
  // Read-only gate check (inside a transaction: no auto-approval side effect).
  const gates = pool.length ? await prisma.$transaction((tx) => markGates(pool.map((n) => ({ orderId: n.orderId, markNo: n.markNo })), tx), { timeout: 60_000 }) : new Map();
  pool = pool.filter((n) => gates.get(`${n.orderId}|${up(n.markNo)}`)?.ok !== false);
  const needOf = new Map<string, UncoveredNeed>();
  for (const n of pool) {
    const k = String(n.bomPieceId);
    const open = n.openPcs - (pending.adds.get(k) ?? 0);
    if (open > 0) needOf.set(k, { ...n, openPcs: open });
  }
  const asReview = (n: UncoveredNeed): ReviewNeed => ({ key: String(n.bomPieceId), orderId: n.orderId, poNumber: n.poNumber, markNo: n.markNo, lengthMm: n.cutLengthMm, open: n.openPcs, priorityRank: n.priorityRank, due: n.due, partCode: n.partCode, unitWtKg: n.unitWtKg });

  // ---- pass 1: remnant fill per card (pieces consumed from the pool card by card)
  interface Work {
    c: CardRow;
    row: ReviewCardRow;
    before: CardPattern[];
    fill: ReturnType<typeof fillCardRemnants> | null;
  }
  const work: Work[] = [];
  let beingCut = 0;
  for (const c of cards) {
    const before = parsePatterns(c.cutting_pattern);
    const st = cardScrapStats(before, c.bar_length_mm, s);
    const k = kgm.get(c.section_key) ?? null;
    const row: ReviewCardRow = {
      cardId: c.card_id,
      cardNo: c.card_no,
      planNo: c.plan_no,
      planStatus: c.plan_status,
      section: c.section_label ?? c.section_key,
      barLengthMm: c.bar_length_mm,
      bars: st.bars,
      status: 'NO_CHANGE',
      note: null,
      before: barPatternLines(before, c.bar_length_mm),
      after: [],
      added: [],
      remnantBeforeMm: st.remnantMm,
      remnantAfterMm: st.remnantMm,
      remnantBeforeKg: k !== null ? r3((st.remnantMm * k) / 1000) : null,
      remnantAfterKg: k !== null ? r3((st.remnantMm * k) / 1000) : null,
      scrapPctBefore: st.scrapPct,
      scrapPctAfter: st.scrapPct,
      barsChanged: 0,
      kgSaved: 0,
      tolerance: [],
      tolKg: 0,
      marks: [],
      requests: [],
    };
    if (c.cut_made > 0) {
      beingCut++;
      row.status = 'BEING_CUT';
      row.note = `${c.cut_made} pcs already cut on this card – never changed by the review`;
      work.push({ c, row, before, fill: null });
      continue;
    }
    if (pending.byCard.has(c.card_id)) {
      row.status = 'WAITING';
      row.note = `Proposal ${pending.byCard.get(c.card_id)!.map((id) => `#${id}`).join(', ')} waiting for Puja – not reviewed again`;
      work.push({ c, row, before, fill: null });
      continue;
    }
    const common = new Set(lines.filter((l) => l.cardId === c.card_id && l.partCode).map((l) => up(l.partCode)));
    const cand = [...needOf.values()].filter((n) => n.sectionKey === c.section_key && n.openPcs > 0).map(asReview);
    const fill = fillCardRemnants(before, c.bar_length_mm, cand, s, common);
    for (const [key, n] of fill.alloc) {
      const x = needOf.get(key);
      if (x) x.openPcs -= n;
    }
    work.push({ c, row, before, fill });
  }

  // ---- pass 2: drawing tolerance of every mark on the reviewed cards (after the remnant fill)
  const addedKeys = [...new Set(work.flatMap((w) => [...(w.fill?.alloc.keys() ?? [])]))].map(Number).filter((n) => n > 0);
  const addedPieces = addedKeys.length ? await prisma.bomPiece.findMany({ where: { id: { in: addedKeys } }, select: { id: true, markNo: true, raw: true, lengthMm: true } }) : [];
  const drgOf = new Map<string, string | null>();
  for (const l of lines) if (l.bomLineId) drgOf.set(String(l.bomLineId), l.approvedDrawingNo);
  for (const p of addedPieces) if (!drgOf.has(String(p.id))) drgOf.set(String(p.id), pieceDrawingNo(p.markNo, p.raw, p.lengthMm));
  const markInfo = new Map<string, { orderId: number; poNumber: string; markNo: string }>();
  for (const l of lines) if (l.bomLineId) markInfo.set(String(l.bomLineId), { orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo });
  const addedSet = new Set(addedKeys.map(String));
  for (const n of pool) if (addedSet.has(String(n.bomPieceId)) && !markInfo.has(String(n.bomPieceId))) markInfo.set(String(n.bomPieceId), { orderId: n.orderId, poNumber: n.poNumber, markNo: n.markNo });
  const refsByOrder = new Map<number, Awaited<ReturnType<typeof approvedRefs>>>();
  for (const oid of [...new Set([...markInfo.values()].map((m) => m.orderId))]) {
    const nos = [...markInfo.entries()].filter(([, m]) => m.orderId === oid).map(([k]) => drgOf.get(k) ?? null);
    refsByOrder.set(oid, await approvedRefs(nos, oid).catch(() => new Map()));
  }
  // Rule 291 (Puja 21-12-2026 "update kro sbko"): marks on today's cards without a tolerance row get it read from their
  // own approved sheet first (cached per file hash; a row an Admin entered is never touched).
  const skippedEarly: string[] = [];
  if (!dryRun) {
    const items = [...markInfo.entries()].flatMap(([k, m]) => {
      const drg = drgOf.get(k) ?? null;
      const ref = drg ? (refsByOrder.get(m.orderId)?.get(drawingKey(drg)) ?? null) : null;
      return ref ? [{ orderId: m.orderId, poNumber: m.poNumber, markNo: m.markNo, lengthMm: null, drawingNo: ref.drawingNo, revision: ref.revision, fileId: ref.fileId }] : [];
    });
    const cap = await import('./toleranceCapture').then((x) => x.captureTolerances(items)).catch((e: Error) => ({ notes: [`tolerance read failed: ${e.message}`] }));
    if (cap.notes.length) skippedEarly.push(...cap.notes.slice(0, 5));
  }
  const tolRows = await markTolerances([...markInfo.values()].map((m) => ({ orderId: m.orderId, markNo: m.markNo })));
  const flags = new Map<string, { orderId: number; poNumber: string; markNo: string; flag: string }>();
  const totals: ReviewTotals = { date, cards: cards.length, bars: 0, beingCut, remnant: { cards: 0, bars: 0, pieces: 0, kg: 0 }, tolerance: { cards: 0, marks: 0, kg: 0 }, offcut: { orders: 0, pieces: 0, kg: 0 }, missingTolerance: 0, requests: 0, skipped: [...skippedEarly] };
  const proposals: { w: Work; kind: 'REMNANT_FILL' | 'TOLERANCE_FILL'; payload: Record<string, unknown>; reason: string }[] = [];

  for (const w of work) {
    const { c, row } = w;
    totals.bars += row.bars;
    if (!w.fill) continue;
    const fill = w.fill;
    const k = kgm.get(c.section_key) ?? null;
    // Marks on the card after the fill, with their approved-drawing tolerance.
    const keys = new Map<string, number>();
    for (const p of fill.patterns) for (const t of p.tags ?? []) if (!keys.has(t.key)) keys.set(t.key, t.lengthMm);
    const marks: TolMark[] = [];
    for (const [key, nominal] of keys) {
      const m = markInfo.get(key);
      if (!m) continue;
      const drg = drgOf.get(key) ?? null;
      const ref = drg ? (refsByOrder.get(m.orderId)?.get(drawingKey(drg)) ?? null) : null;
      const approved = ref ? { drawingNo: ref.drawingNo, revision: ref.revision, approved: isApprovedForProduction(ref) } : null;
      const rec = tolRows.get(`${m.orderId}|${up(m.markNo)}`) ?? null;
      const chk = toleranceCheck(rec, approved, nominal, s.stepMm);
      const lineKgm = (() => {
        const l = lines.find((x) => String(x.bomLineId) === key && x.cardId === c.card_id);
        const u = num(l?.unitWtKg);
        return u && l?.cutLengthMm ? (u * 1000) / l.cutLengthMm : k;
      })();
      marks.push({ key, orderId: m.orderId, poNumber: m.poNumber, markNo: m.markNo, nominalMm: nominal, plusMm: chk.plusMm, kgPerM: lineKgm, flag: chk.flag, text: chk.text });
      if (!row.marks.some((x) => x.poNumber === m.poNumber && x.markNo === m.markNo)) row.marks.push({ poNumber: m.poNumber, markNo: m.markNo, tolerance: chk.text, plusMm: chk.plusMm, flag: chk.flag });
      if (chk.flag) flags.set(`${m.orderId}|${up(m.markNo)}`, { orderId: m.orderId, poNumber: m.poNumber, markNo: m.markNo, flag: chk.flag });
    }
    const tol = toleranceFillCard(fill.patterns, c.bar_length_mm, marks, s);
    const after = tol.patterns;
    const st = cardScrapStats(after, c.bar_length_mm, s);
    row.after = barPatternLines(after, c.bar_length_mm);
    row.remnantAfterMm = st.remnantMm;
    row.remnantAfterKg = k !== null ? r3((st.remnantMm * k) / 1000) : null;
    row.scrapPctAfter = st.scrapPct;
    row.barsChanged = fill.bars.length;
    row.kgSaved = fill.kg;
    row.tolKg = tol.kg;
    const addedBy = new Map<string, number>();
    for (const [key, n] of fill.alloc) addedBy.set(key, n);
    row.added = [...addedBy.entries()].map(([key, n]) => {
      const m = markInfo.get(key);
      const need = pool.find((x) => String(x.bomPieceId) === key);
      return { poNumber: m?.poNumber ?? '–', markNo: m?.markNo ?? key, lengthMm: need?.cutLengthMm ?? 0, pcs: n, kg: need?.unitWtKg ? r3(need.unitWtKg * n) : 0 };
    });
    row.tolerance = tol.rows.map((r) => ({ poNumber: r.poNumber, markNo: r.markNo, nominalMm: r.nominalMm, cutMm: r.cutMm, extraMm: r.extraMm, pcs: r.pcs, kgGained: r.kgGained, text: r.text }));
    if (fill.pieces || tol.rows.length) row.status = 'CHANGED';
    const head = { reviewDate: date, planId: c.plan_id, planNo: c.plan_no, planStatus: c.plan_status, cardId: c.card_id, cardNo: c.card_no, section: row.section, sectionKey: c.section_key, barLengthMm: c.bar_length_mm };
    if (fill.pieces) {
      totals.remnant.cards++;
      totals.remnant.bars += fill.bars.length;
      totals.remnant.pieces += fill.pieces;
      totals.remnant.kg = r3(totals.remnant.kg + fill.kg);
      const pos = [...new Set(row.added.map((a) => a.poNumber))];
      proposals.push({
        w,
        kind: 'REMNANT_FILL',
        payload: { ...head, kind: 'REMNANT_FILL', changes: fill.changes, pieces: row.added, bars: fill.bars.length, kg: fill.kg, remnantBeforeMm: fill.remnantBeforeMm, remnantAfterMm: fill.remnantAfterMm, scrapPctBefore: row.scrapPctBefore, pos },
        reason: `6 am cutting review ${date}: ${fill.pieces} open piece(s) fit the remnants of ${fill.bars.length} planned bar(s) on ${c.card_no} – ${fill.kg} kg less new material (order priority / due first, then common part codes, then the longest piece that fits)`,
      });
    }
    if (tol.rows.length) {
      totals.tolerance.cards++;
      totals.tolerance.marks += tol.rows.length;
      totals.tolerance.kg = r3(totals.tolerance.kg + tol.kg);
      proposals.push({
        w,
        kind: 'TOLERANCE_FILL',
        payload: { ...head, kind: 'TOLERANCE_FILL', tolerance: tol.rows, kg: tol.kg, remnantBeforeMm: tol.remnantBeforeMm, remnantAfterMm: tol.remnantAfterMm },
        reason: `6 am cutting review ${date}: scrap remnant of ${c.card_no} spread on ${tol.rows.length} mark(s) within their approved drawing's plus tolerance – ${tol.kg} kg billable gained (we are paid per kg)`,
      });
    }
  }
  totals.missingTolerance = flags.size;

  // ---- free store offcuts for the open pieces left (same sections), least leftover, priority
  const offcutSources = inputs.sources.filter((x) => x.kind === 'OFFCUT' && sections.includes(x.sectionKey));
  const left = [...needOf.values()].filter((n) => n.openPcs > 0);
  const allocs: (Allocation & { sourceLabel: string })[] = offcutSources.length && left.length
    ? matchOpenStock(offcutSources, left, inputs.settings).map((a) => ({ ...a, sourceLabel: offcutSources.find((x) => x.kind === a.sourceKind && x.id === a.sourceId)?.label ?? `Store #${a.sourceId}` }))
    : [];
  const offcuts: ReviewOffcutRow[] = allocs.map((a) => ({ orderId: a.orderId, poNumber: a.poNumber, markNo: a.markNo, source: a.sourceLabel, lengthMm: a.cutLengthMm, pcs: a.pcs, kg: a.kg, requestId: null, note: null }));
  totals.offcut = { orders: new Set(allocs.map((a) => a.orderId)).size, pieces: allocs.reduce((t, a) => t + a.pcs, 0), kg: r3(allocs.reduce((t, a) => t + (a.kg ?? 0), 0)) };
  if (noMc.size) totals.skipped.push(`no manufacturing clearance: ${[...noMc].slice(0, 4).join(', ')}${noMc.size > 4 ? ' …' : ''}`);

  // ---- save, raise the approvals, WhatsApp
  let reviewId: number | null = null;
  if (!dryRun) reviewId = await insertReview(date, opts.trigger ?? 'MANUAL', user);
  for (const p of proposals) {
    if (dryRun) {
      p.w.row.requests.push({ kind: p.kind, id: null });
      continue;
    }
    try {
      const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
      const r = await createApprovalRequest({ type: 'CUTTING_REVIEW', orderId: null, reason: p.reason, payload: { ...p.payload, reviewId } }, user);
      p.w.row.requests.push({ kind: p.kind, id: r.id });
      totals.requests++;
      // Rule 290 (Puja 21-12-2026 "automat kro, cutting plan to daily ja rha hai"): the drawing-tolerance fill is
      // rule-following (within the mark's APPROVED drawing plus tolerance, never shortened, flagged marks untouched) –
      // applied at once through the normal Approve path (same re-checks on the current card), so the 08:00 cutting
      // plan carries the adjusted lengths. Remnant fill (extra pieces) still waits for Puja. Off = exec_settings
      // CUTTING_REVIEW_TOL_AUTO false.
      if ((p.kind === 'TOLERANCE_FILL' && s.tolAuto) || (p.kind === 'REMNANT_FILL' && s.remnantAuto)) {
        try {
          const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
          await decideApprovalRequest(r.id, true, p.kind === 'TOLERANCE_FILL' ? 'Auto – within the approved drawing tolerance (rule 290)' : 'Auto – remnant fill, no approval needed (rule 291)', TOL_AUTO);
          if (p.kind === 'TOLERANCE_FILL') totals.tolerance.applied = (totals.tolerance.applied ?? 0) + 1;
          else totals.remnant.applied = (totals.remnant.applied ?? 0) + 1;
        } catch (e) {
          totals.skipped.push(`${p.w.c.card_no} ${p.kind === 'TOLERANCE_FILL' ? 'tolerance' : 'remnant'} fill #${r.id} not applied automatically – waits for Puja: ${(e as Error).message.slice(0, 160)}`);
        }
      }
    } catch (e) {
      const msg = (e as Error).message.slice(0, 200);
      p.w.row.requests.push({ kind: p.kind, id: null, error: msg });
      totals.skipped.push(`${p.w.c.card_no} ${p.kind === 'REMNANT_FILL' ? 'remnant fill' : 'tolerance fill'}: ${msg}`);
    }
  }
  if (!dryRun && allocs.length) {
    const { raiseAllocationRequest } = await import('@/modules/satya/server/openStock');
    for (const oid of [...new Set(allocs.map((a) => a.orderId))]) {
      const mine = allocs.filter((a) => a.orderId === oid);
      const rows = offcuts.filter((o) => o.orderId === oid);
      const waiting = await prisma.stockAllocation.findFirst({ where: { orderId: oid, status: 'PENDING' }, select: { approvalRequestId: true } });
      if (waiting) {
        for (const o of rows) o.note = `an allocation for this order is already waiting for Puja (#${waiting.approvalRequestId ?? '–'})`;
        totals.skipped.push(`${mine[0].poNumber} offcuts: allocation #${waiting.approvalRequestId ?? '–'} already waiting`);
        continue;
      }
      try {
        const pcs = mine.reduce((t, a) => t + a.pcs, 0);
        const kg = Math.round(mine.reduce((t, a) => t + (a.kg ?? 0), 0));
        const r = await raiseAllocationRequest(oid, mine, `6 am cutting review ${date}: free store offcut(s) take ${pcs} open piece(s) / ${kg} kg (least leftover, order priority) – Puja decides`, user, { source: 'CUTTING_REVIEW', reviewId, reviewDate: date });
        for (const o of rows) o.requestId = r.requestId;
        totals.requests++;
      } catch (e) {
        const msg = (e as Error).message.slice(0, 200);
        for (const o of rows) o.note = msg;
        totals.skipped.push(`${mine[0].poNumber} offcuts: ${msg}`);
      }
    }
  }
  const link = `${appBaseUrl()}${REVIEW_HREF}`;
  const text = reviewSummaryText(totals, link);
  const wa = dryRun ? { status: 'DRY_RUN', to: [] as string[], error: null as string | null } : await sendSummary(text, s.waFrom);
  const { getSatyaSettings } = await import('@/modules/satya/server/settings');
  const pujaMobile = (await getSatyaSettings().catch(() => null))?.pujaMobile ?? '';
  const result: ReviewResult = {
    reviewId,
    date,
    dryRun,
    runAt: new Date().toISOString(),
    by: user.name,
    totals,
    cards: work.map((w) => w.row),
    offcuts,
    flags: [...flags.values()],
    text,
    wa: { ...wa, link: waRecipients([pujaMobile], s.waFrom).length ? waLink(pujaMobile, text) : null },
  };
  if (reviewId) await finishReview(reviewId, result, user);
  return result;
}

async function reviewTableReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('public.cutting_reviews') IS NOT NULL AS ok`).catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

async function insertReview(date: string, trigger: string, user: AuthUser): Promise<number | null> {
  if (!(await reviewTableReady())) return null;
  const r = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO cutting_reviews (review_date, trigger_kind, status, created_by_name) VALUES (${date}::date, ${trigger}, 'RUNNING', ${user.name}) RETURNING id`);
  return r[0]?.id ?? null;
}

async function finishReview(id: number, res: ReviewResult, user: AuthUser) {
  const t = res.totals;
  await prisma.$executeRaw(sql`UPDATE cutting_reviews SET status = 'DONE', cards = ${t.cards}, bars = ${t.bars}, bars_changed = ${t.remnant.bars}, pieces_added = ${t.remnant.pieces},
      kg_saved = ${t.remnant.kg}, kg_tolerance = ${t.tolerance.kg}, kg_offcut = ${t.offcut.kg}, requests = ${t.requests}, missing_tolerance = ${t.missingTolerance},
      report = ${JSON.stringify(res)}::jsonb, summary_text = ${res.text}, wa_status = ${res.wa.status}, wa_to = ${res.wa.to.join(', ') || null}, wa_error = ${res.wa.error}, finished_at = now()
    WHERE id = ${id}`);
  await prisma.editLog.create({ data: { tableName: 'cutting_reviews', recordId: id, fieldName: 'whatsapp', oldValue: null, newValue: `${res.wa.status}${res.wa.to.length ? ` (${res.wa.to.join(', ')})` : ''}${res.wa.error ? `: ${res.wa.error}` : ''} – ${res.text}`.slice(0, 4000), ...auditUser(user) } });
}

/** WhatsApp of the summary: only with the job's auto-send ON; "would send" logged otherwise. Never in tests. */
async function sendSummary(text: string, waFrom: string): Promise<{ status: string; to: string[]; error: string | null }> {
  const job = await prisma.scheduledJob.findUnique({ where: { jobKey: CUTTING_REVIEW_JOB }, select: { autoSend: true, whatsappTo: true } }).catch(() => null);
  const to = waRecipients(recipientList(job?.whatsappTo), waFrom);
  if (!job?.autoSend) return { status: 'WOULD_SEND', to, error: null };
  if (!to.length) return { status: 'NO_RECIPIENT', to, error: 'no WhatsApp number set on the job (Admin › Scheduler)' };
  const { appSenders } = await import('@/modules/scheduler/server/deliver');
  const r = await appSenders.whatsapp(to, text).catch((e: Error) => ({ ok: false, error: e.message }));
  return r.ok ? { status: 'SENT', to, error: null } : { status: 'FAILED', to, error: ('error' in r ? r.error : null) ?? 'not sent' };
}

/** Scheduler job: working days only (Sunday / company holidays skipped). */
export async function runCuttingReviewJob() {
  const date = istToday();
  const s = await reviewSettings();
  const day = isReviewDay(date, s.holidays);
  if (!day.ok) return { date, skipped: day.why };
  const r = await runCuttingReview({ date, dryRun: false, user: SCHED, trigger: 'SCHEDULE' });
  return { reviewId: r.reviewId, ...r.totals, whatsapp: r.wa.status, text: r.text };
}

/** Latest saved review (any date) + the review proposals still pending. */
export async function latestCuttingReview(): Promise<{ review: ReviewResult | null; pending: { id: number; summary: string; kind: string; cardNo: string; requestedAt: string }[]; ready: boolean }> {
  const ready = await reviewTableReady();
  const rows = ready ? await prisma.$queryRaw<{ report: unknown }[]>(sql`SELECT report FROM cutting_reviews WHERE status = 'DONE' AND report IS NOT NULL ORDER BY id DESC LIMIT 1`).catch(() => []) : [];
  const pend = await prisma.approvalRequest.findMany({ where: { type: 'CUTTING_REVIEW', status: 'PENDING' }, orderBy: { id: 'asc' }, select: { id: true, summary: true, payload: true, requestedAt: true } });
  return {
    ready,
    review: (rows[0]?.report as ReviewResult | undefined) ?? null,
    pending: pend.map((p) => {
      const x = (p.payload ?? {}) as Record<string, unknown>;
      return { id: p.id, summary: p.summary ?? '', kind: String(x.kind ?? ''), cardNo: String(x.cardNo ?? ''), requestedAt: p.requestedAt.toISOString() };
    }),
  };
}

/** Home › Needs you today: today's review with its proposals still pending (null = nothing to decide). */
export async function cuttingReviewAction(today: string): Promise<{ pending: number; text: string; reviewDate: string | null } | null> {
  const pending = await prisma.approvalRequest.count({ where: { type: 'CUTTING_REVIEW', status: 'PENDING' } });
  if (!pending) return null;
  const rows = (await reviewTableReady())
    ? await prisma.$queryRaw<{ review_date: string; kg_saved: unknown; kg_tolerance: unknown; kg_offcut: unknown; bars_changed: number; pieces_added: number }[]>(
        sql`SELECT to_char(review_date, 'YYYY-MM-DD') AS review_date, kg_saved, kg_tolerance, kg_offcut, bars_changed, pieces_added FROM cutting_reviews WHERE status = 'DONE' AND review_date <= ${today}::date ORDER BY id DESC LIMIT 1`,
      ).catch(() => [])
    : [];
  const r = rows[0];
  const text = r
    ? `Review ${r.review_date.split('-').reverse().join('-')}: ${r.pieces_added} pcs on ${r.bars_changed} bar(s) from remnants (${Number(r.kg_saved ?? 0)} kg saved), ${Number(r.kg_tolerance ?? 0)} kg billable within drawing tolerance, ${Number(r.kg_offcut ?? 0)} kg from free offcuts`
    : 'Cutting review proposals';
  return { pending, text, reviewDate: r?.review_date ?? null };
}

// ================================================================== apply (Puja approves a CUTTING_REVIEW request)

interface CardForApply {
  id: number;
  cardNo: string;
  planId: number;
  planNo: string;
  planStatus: string;
  sectionKey: string;
  barLengthMm: number;
  pieces: number;
  validatedAt: Date | null;
  validatedBy: string | null;
  cuttingPattern: unknown;
  lines: { id: number; bomLineId: number | null; orderId: number; poNumber: string; markNo: string; cutLengthMm: number; plannedPcs: number; unitWtKg: Prisma.Decimal | null; processRoute: unknown; priorityNote: string | null; status: string; approvedDrawingNo: string | null }[];
  ops: { id: number; operation: string; sequence: number; plannedPcs: number; plannedKg: Prisma.Decimal | null }[];
}

async function cardForApply(tx: Tx, cardId: number): Promise<CardForApply> {
  const c = await tx.planCard.findUnique({ where: { id: cardId }, include: { plan: { select: { status: true, planNo: true } }, lines: true, ops: true } });
  if (!c) throw new UserError('The card of this proposal no longer exists – review again.');
  if (!['DRAFT', 'RELEASED'].includes(c.plan.status)) throw new UserError(`Plan ${c.plan.planNo} is ${c.plan.status.toLowerCase()} – the card cannot change.`);
  if (c.status === 'CLOSED') throw new UserError(`${c.cardNo} is closed.`);
  const cut = await tx.$queryRaw<{ n: number }[]>(sql`SELECT coalesce(sum(qty_made), 0)::int AS n FROM production_entry
    WHERE (card_id = ${cardId} OR card_line_id IN (SELECT card_line_id FROM production_card_line WHERE card_id = ${cardId})) AND operation IN ('CROPPING', 'SHEARING')`);
  if ((cut[0]?.n ?? 0) > 0) throw new UserError(`${c.cardNo} is being cut (${cut[0].n} pcs entered) – a bar being cut is never changed. Reject this proposal.`);
  return {
    id: c.id,
    cardNo: c.cardNo,
    planId: c.planId,
    planNo: c.plan.planNo,
    planStatus: c.plan.status,
    sectionKey: c.sectionKey,
    barLengthMm: c.barLengthMm,
    pieces: c.pieces,
    validatedAt: c.validatedAt,
    validatedBy: c.validatedBy,
    cuttingPattern: c.cuttingPattern,
    lines: c.lines,
    ops: c.ops,
  };
}

const patText = (ps: CardPattern[]) => ps.map((p) => `${p.bars}x[${p.cuts.join(',')}]`).join(' ');
const joinNote = (a: string | null, b: string) => [a, b].filter((x) => x && x.trim()).join(' · ').slice(0, 1000);

/** The card changed after Satya's validation of a DRAFT plan: validated again (released cards stay issued – re-print). */
async function resetValidation(tx: Tx, c: CardForApply, user: AuthUser, why: string) {
  if (c.planStatus !== 'DRAFT' || !c.validatedAt) return false;
  await tx.planCard.update({ where: { id: c.id }, data: { validatedAt: null, validatedBy: null, validatedById: null, validationNote: null } });
  await audit(tx, user, 'production_card', c.id, 'validated_by', c.validatedBy, `NONE (${why} – validate again)`);
  return true;
}

function parseChanges(v: unknown): PatternAdd[] {
  const out: PatternAdd[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const o = (x ?? {}) as Record<string, unknown>;
    const add = (Array.isArray(o.add) ? o.add : []).map((t) => {
      const r = (t ?? {}) as Record<string, unknown>;
      return { key: String(r.key ?? ''), lengthMm: Number(r.lengthMm), orderId: Number(r.orderId), poNumber: String(r.poNumber ?? ''), markNo: String(r.markNo ?? '') } as CutTag;
    });
    if (!add.length || add.some((t) => !t.key || !(t.lengthMm > 0) || !(t.orderId > 0))) throw new UserError('The proposal is incomplete – review again.');
    out.push({ sig: String(o.sig ?? ''), bars: Math.max(1, Math.floor(Number(o.bars) || 0)), add });
  }
  if (!out.length) throw new UserError('No piece in the proposal.');
  return out;
}

/** Approve of a CUTTING_REVIEW request: the change goes on the card (re-checked on the current card). */
export async function applyCuttingReview(p: Record<string, unknown>, remark: string, admin: AuthUser, requestId: number): Promise<string> {
  if (p.kind === 'REMNANT_FILL') return applyRemnantFill(p, admin, requestId);
  if (p.kind === 'TOLERANCE_FILL') return applyToleranceFill(p, admin, requestId);
  throw new UserError('Unknown cutting review proposal.');
}

async function applyRemnantFill(p: Record<string, unknown>, admin: AuthUser, requestId: number): Promise<string> {
  const cardId = Number(p.cardId);
  const changes = parseChanges(p.changes);
  const s = await reviewSettings();
  const orderIds = [...new Set(changes.flatMap((c) => c.add.map((t) => t.orderId)))];
  const prio = await orderPriorities(orderIds);
  const note = addedNote(requestId);
  const res = await prisma.$transaction(
    async (tx) => {
      await lockPlans(tx);
      const c = await cardForApply(tx, cardId);
      const before = parsePatterns(c.cuttingPattern);
      const open = c.lines.filter((l) => l.status === 'OPEN' && l.bomLineId);
      const lineLen = new Map(open.map((l) => [String(l.bomLineId), l.cutLengthMm]));
      let next: CardPattern[];
      try {
        next = applyPatternAdds(before, changes, c.barLengthMm, s, (k, len) => lineLen.get(k) ?? len);
      } catch (e) {
        throw new UserError(`${c.cardNo}: ${(e as Error).message}`);
      }
      const want = new Map<string, number>();
      for (const ch of changes) for (const t of ch.add) want.set(t.key, (want.get(t.key) ?? 0) + ch.bars);
      // Open balance now (not cut, not on an open card): never more than the mark's open balance.
      const { lines: dem } = await openDemand(tx, c.sectionKey, null, null, prio, { orderIds });
      for (const [k, n] of want) {
        const d = dem.find((x) => x.key === k);
        const t = changes.flatMap((x) => x.add).find((x) => x.key === k)!;
        if (!d || d.open < n) throw new UserError(`${t.poNumber} ${t.markNo}: only ${d?.open ?? 0} pc(s) open now, the proposal adds ${n} – review again.`);
      }
      const gates = await markGates(dem.filter((d) => want.has(d.key)).map((d) => ({ orderId: d.orderId, markNo: d.markNo })), tx);
      const held = dem.filter((d) => want.has(d.key) && gates.get(`${d.orderId}|${up(d.markNo)}`)?.ok === false);
      if (held.length) throw new UserError(`Drawing not validated: ${held.map((d) => `${d.poNumber} ${d.markNo}`).join(', ')} – validate first, then approve.`);
      const added = [...want.values()].reduce((a, n) => a + n, 0);
      const st = cardScrapStats(next, c.barLengthMm, s);
      await tx.planCard.update({ where: { id: c.id }, data: { cuttingPattern: next as unknown as Prisma.InputJsonValue, pieces: c.pieces + added, scrapMm: st.scrapMm, scrapPct: st.scrapPct } });
      await audit(tx, admin, 'production_card', c.id, 'cutting_pattern', patText(before), `${patText(next)} – ${note}: +${added} pcs from remnants`);
      const reval = await resetValidation(tx, c, admin, 'pieces added by the 6 am cutting review');
      const rctx = await routeContext(tx);
      const machines = await tx.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
      const secMap = await sectionMachineMap(tx);
      const ops = c.ops.map((o) => ({ id: o.id, operation: o.operation, sequence: o.sequence, plannedPcs: o.plannedPcs, plannedKg: num(o.plannedKg) }));
      let newOp = false;
      const addOp = async (op: string, pcs: number, kg: number | null) => {
        const o = ops.find((x) => x.operation === op);
        if (o) {
          const kgNew = o.plannedKg === null || kg === null ? o.plannedKg : r3(o.plannedKg + kg);
          await tx.cardOperation.update({ where: { id: o.id }, data: { plannedPcs: o.plannedPcs + pcs, plannedKg: kgNew } });
          await audit(tx, admin, 'card_operation', o.id, 'planned_pcs', o.plannedPcs, `${o.plannedPcs + pcs} (${note})`);
          o.plannedPcs += pcs;
          o.plannedKg = kgNew;
          return;
        }
        const mch = mappedMachine(c.sectionKey, op, secMap, machines) ?? (isOperation(op) ? defaultMachine(op, machines) : null);
        const created = await tx.cardOperation.create({ data: { cardId: c.id, cardNo: c.cardNo, operation: op, machineId: mch?.id ?? null, machineCode: mch?.code ?? null, sequence: ops.length + 1, plannedPcs: pcs, plannedKg: kg } });
        await audit(tx, admin, 'card_operation', created.id, 'ALL_FIELDS', 'NONE (New Record)', `${c.cardNo} ${op} ${pcs} pcs on ${mch?.code ?? 'no machine – choose one'} (${note})`);
        ops.push({ id: created.id, operation: op, sequence: created.sequence, plannedPcs: pcs, plannedKg: kg });
        newOp = true;
      };
      const parts: string[] = [];
      const byOrder = new Map<number, string[]>();
      for (const [k, n] of want) {
        const d = dem.find((x) => x.key === k)!;
        const line = open.find((l) => String(l.bomLineId) === k);
        let route: { op: string }[];
        let unit: number | null;
        if (line) {
          await tx.planCardLine.update({ where: { id: line.id }, data: { plannedPcs: line.plannedPcs + n, priorityNote: joinNote(line.priorityNote, `${note}: +${n} pcs`) } });
          await audit(tx, admin, 'production_card_line', line.id, 'planned_pcs', line.plannedPcs, `${line.plannedPcs + n} (${note})`);
          route = Array.isArray(line.processRoute) ? (line.processRoute as { op: string }[]) : [];
          unit = num(line.unitWtKg);
        } else {
          const r = await lineRoute(rctx, d, dem);
          const created = await tx.planCardLine.create({
            data: {
              cardId: c.id,
              cardNo: c.cardNo,
              orderId: d.orderId,
              poNumber: d.poNumber,
              client: d.client,
              markNo: d.markNo,
              bomLineId: d.bomPieceId,
              partCode: d.partCode,
              member: d.member,
              cutLengthMm: d.lengthMm,
              plannedPcs: n,
              unitWtKg: d.unitWtKg,
              approvedDrawingNo: d.drawingNo ?? (r.mi?.drawingId ? r.mi.drawingNo : null),
              processRoute: r.route as unknown as Prisma.InputJsonValue,
              routeSource: r.routeSource,
              routeHold: r.hold,
              outsideProcess: r.outside?.process ?? null,
              priority: prio.get(d.orderId)?.priority ?? null,
              priorityNote: [note, d.deliveryDue ? `due ${d.deliveryDue}` : 'no due date'].join(' · '),
            },
          });
          await audit(tx, admin, 'production_card_line', created.id, 'ALL_FIELDS', 'NONE (New Record)', `${c.cardNo} ${d.poNumber} ${d.markNo} ${d.lengthMm} mm × ${n} (${note})`);
          route = r.route;
          unit = d.unitWtKg;
        }
        for (const r of route) await addOp(r.op, n, unit !== null ? r3(unit * n) : null);
        parts.push(`${d.poNumber} ${d.markNo} +${n}`);
        byOrder.set(d.orderId, [...(byOrder.get(d.orderId) ?? []), `${d.markNo} ${n} pcs`]);
      }
      if (newOp) {
        const order = (op: string) => (STAGE_ORDER as readonly string[]).indexOf(op);
        const sorted = [...ops].sort((a, b) => order(a.operation) - order(b.operation));
        for (const [i, o] of sorted.entries()) if (o.sequence !== i + 1) await tx.cardOperation.update({ where: { id: o.id }, data: { sequence: i + 1 } });
      }
      // The pieces are no longer open for later plans (they are on this card); Draft indent lines of the order + section
      // carrying them are flagged "covered from remnant" (issued indents only in the order's execution plan log).
      for (const [oid, marks] of byOrder) {
        const msg = `Covered from remnant – ${marks.join(', ')} on card ${c.cardNo} (${c.planNo}), 6 am cutting review request #${requestId}`;
        const drafts = await tx.rmIndentLine.findMany({ where: { sectionKey: c.sectionKey, indent: { orderId: oid, status: 'DRAFT' } }, select: { id: true, orderNote: true } });
        for (const l of drafts) {
          await tx.rmIndentLine.update({ where: { id: l.id }, data: { orderNote: joinNote(l.orderNote, `covered from remnant – ${marks.join(', ')} (card ${c.cardNo}) – check the bars`) } });
          await audit(tx, admin, 'rm_indent_lines', l.id, 'order_note', l.orderNote, msg);
        }
        await tx.execPlanLog.create({ data: { orderId: oid, kind: 'PLAN', status: 'COVERED_FROM_REMNANT', recipient: 'Puja / Purchase', refId: requestId, message: `${msg}${drafts.length ? ` – ${drafts.length} Draft indent line(s) flagged` : ''}`.slice(0, 1000), createdByName: admin.name } });
      }
      // Released plan: an outside job-work card for a new line routed outside (threading) – existing ones unchanged.
      let outside = 0;
      if (c.planStatus === 'RELEASED') {
        const { createCardsForPlan } = await import('@/modules/outsideJob/server/service');
        const made = await createCardsForPlan(tx, c.planId, admin);
        outside = Array.isArray(made) ? made.length : 0;
      }
      return {
        text: `${c.cardNo}: +${added} pcs on ${changes.reduce((a, x) => a + x.bars, 0)} bar(s) – ${parts.join(', ')}; scrap ${st.scrapPct} %${reval ? '; Satya validates the card again' : c.planStatus === 'RELEASED' ? '; re-print the card' : ''}${outside ? `; ${outside} outside job-work card(s)` : ''}`,
        orderIds: [...byOrder.keys()],
        cardId: c.id,
      };
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  await attachPartDrawings([res.cardId], res.orderIds, admin, false).catch(() => null);
  return res.text;
}

async function applyToleranceFill(p: Record<string, unknown>, admin: AuthUser, requestId: number): Promise<string> {
  const cardId = Number(p.cardId);
  const rows = (Array.isArray(p.tolerance) ? p.tolerance : []).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return { key: String(o.key ?? ''), orderId: Number(o.orderId), poNumber: String(o.poNumber ?? ''), markNo: String(o.markNo ?? ''), nominalMm: Number(o.nominalMm), cutMm: Number(o.cutMm), extraMm: Number(o.extraMm), text: String(o.text ?? '') };
  });
  if (!rows.length || rows.some((r) => !r.key || !(r.nominalMm > 0) || !(r.extraMm > 0) || r.cutMm !== r.nominalMm + r.extraMm)) throw new UserError('The tolerance proposal is incomplete – review again.');
  const s = await reviewSettings();
  const res = await prisma.$transaction(
    async (tx) => {
      await lockPlans(tx);
      const c = await cardForApply(tx, cardId);
      // The tolerance on record must still allow it (approved drawing, confirmed, applies to the overall length).
      const recs = await markTolerances(rows.map((r) => ({ orderId: r.orderId, markNo: r.markNo })), tx);
      for (const r of rows) {
        const line = c.lines.find((l) => l.status === 'OPEN' && String(l.bomLineId) === r.key);
        if (!line || line.cutLengthMm !== r.nominalMm) throw new UserError(`${r.poNumber} ${r.markNo}: the card line changed (cut length ${line?.cutLengthMm ?? '–'} mm) – review again.`);
        const drg = line.approvedDrawingNo ?? null;
        const refs = drg ? await approvedRefs([drg], r.orderId, tx) : new Map();
        const ref = drg ? (refs.get(drawingKey(drg)) ?? null) : null;
        const chk = toleranceCheck(recs.get(`${r.orderId}|${up(r.markNo)}`) ?? null, ref ? { drawingNo: ref.drawingNo, revision: ref.revision, approved: isApprovedForProduction(ref) } : null, r.nominalMm, s.stepMm);
        if (chk.flag) throw new UserError(`${r.poNumber} ${r.markNo}: ${chk.flag} – not lengthened.`);
        if (chk.plusMm < r.extraMm) throw new UserError(`${r.poNumber} ${r.markNo}: the drawing now allows +${chk.plusMm} mm, the proposal +${r.extraMm} mm – review again.`);
      }
      const before = parsePatterns(c.cuttingPattern);
      let next: CardPattern[];
      try {
        next = applyToleranceToPatterns(before, rows, c.barLengthMm, s, s.minOffcutMm);
      } catch (e) {
        throw new UserError(`${c.cardNo}: ${(e as Error).message}`);
      }
      const st = cardScrapStats(next, c.barLengthMm, s);
      await tx.planCard.update({ where: { id: c.id }, data: { cuttingPattern: next as unknown as Prisma.InputJsonValue, scrapMm: st.scrapMm, scrapPct: st.scrapPct } });
      await audit(tx, admin, 'production_card', c.id, 'cutting_pattern', patText(before), `${patText(next)} – drawing tolerance fill (6 am review #${requestId})`);
      const parts: string[] = [];
      let kg = 0;
      for (const r of rows) {
        const line = c.lines.find((l) => l.status === 'OPEN' && String(l.bomLineId) === r.key)!;
        const unit = num(line.unitWtKg);
        const newUnit = unit !== null ? r3((unit * r.cutMm) / r.nominalMm) : null;
        const n = toleranceNote(r, requestId);
        await tx.planCardLine.update({ where: { id: line.id }, data: { cutLengthMm: r.cutMm, unitWtKg: newUnit, priorityNote: joinNote(line.priorityNote, n) } });
        await audit(tx, admin, 'production_card_line', line.id, 'cut_length_mm', line.cutLengthMm, `${r.cutMm} – ${n}`);
        if (unit !== null && newUnit !== null) {
          const dk = r3((newUnit - unit) * line.plannedPcs);
          kg += dk;
          for (const o of c.ops.filter((x) => (Array.isArray(line.processRoute) ? (line.processRoute as { op: string }[]) : []).some((rr) => rr.op === x.operation))) {
            const old = num(o.plannedKg);
            if (old === null) continue;
            await tx.cardOperation.update({ where: { id: o.id }, data: { plannedKg: r3(old + dk) } });
            o.plannedKg = new Prisma.Decimal(r3(old + dk));
          }
        }
        parts.push(`${r.poNumber} ${r.markNo} ${r.nominalMm}→${r.cutMm}`);
        await tx.execPlanLog.create({ data: { orderId: r.orderId, kind: 'PLAN', status: 'TOLERANCE_FILL', recipient: 'Puja', refId: requestId, message: `${c.cardNo}: ${n}`.slice(0, 1000), createdByName: admin.name } });
      }
      const reval = await resetValidation(tx, c, admin, 'cut lengths changed by the drawing tolerance fill');
      return `${c.cardNo}: ${parts.join(', ')} – ${r2(kg)} kg billable gained within the approved drawing tolerance; scrap ${st.scrapPct} %${reval ? '; Satya validates the card again' : c.planStatus === 'RELEASED' ? '; re-print the card' : ''}`;
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  return res;
}

/** Drawing tolerance per mark of today's cards (for the review screen): what is on record + the flag. */
export async function reviewMarkTolerances(date?: unknown) {
  const d = isDate(date) ? date : istToday();
  const cards = await reviewCards(d);
  if (!cards.length) return [];
  const lines = await prisma.planCardLine.findMany({ where: { cardId: { in: cards.map((c) => c.card_id) }, status: 'OPEN' }, select: { orderId: true, poNumber: true, markNo: true, cutLengthMm: true, approvedDrawingNo: true } });
  const seen = new Map<string, (typeof lines)[number]>();
  for (const l of lines) if (!seen.has(`${l.orderId}|${up(l.markNo)}`)) seen.set(`${l.orderId}|${up(l.markNo)}`, l);
  const recs = await markTolerances([...seen.values()].map((l) => ({ orderId: l.orderId, markNo: l.markNo })));
  const s = await reviewSettings();
  const out = [];
  for (const [k, l] of seen) {
    const refs = l.approvedDrawingNo ? await approvedRefs([l.approvedDrawingNo], l.orderId).catch(() => new Map()) : new Map();
    const ref = l.approvedDrawingNo ? (refs.get(drawingKey(l.approvedDrawingNo)) ?? null) : null;
    const rec = recs.get(k) ?? null;
    const chk = toleranceCheck(rec, ref ? { drawingNo: ref.drawingNo, revision: ref.revision, approved: isApprovedForProduction(ref) } : null, l.cutLengthMm, s.stepMm);
    out.push({ orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, nominalMm: l.cutLengthMm, approvedDrawingNo: ref?.drawingNo ?? l.approvedDrawingNo, approvedRevision: ref?.revision ?? null, record: rec, plusMm: chk.plusMm, flag: chk.flag, text: chk.text });
  }
  return out.sort((a, b) => a.poNumber.localeCompare(b.poNumber) || a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
}

export { NO_TOLERANCE, REVIEW_HREF };
