import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { markKey } from '@/lib/factory/readyParts';
import { ABS_GROUPS, ABS_JOB_TAG } from '@/lib/factory/absPartsReuse';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import {
  bomLessSupplied,
  COVER_DONE,
  COVER_FAILED,
  COVER_FIELDS,
  COVER_UNDONE,
  COVERED_TEXT,
  coverKindOf,
  coverLabel,
  coverLogText,
  coverNote,
  coverRef,
  excessText,
  jobCandidates,
  planCardReduction,
  planIndentReduction,
  reducePlanned,
  takenFromNote,
  type CardOpIn,
  type CoverKind,
  type IndentLineIn,
  type MarkCoverView,
  type OrderCoverView,
} from '@/lib/production/stockPlanReduce';

// Stock first (Puja 10-12-2026): "Mapping of order to stock and uncut production plan also to be removed if stock
// available". When a stock allocation to an order's mark is APPROVED – Start from stock / any STOCK_ALLOCATION request
// (Puja's Approve, line-wise approve, the galvanised parts job) or a stock-assign request (Puja or the auto rule) – the
// uncut plan of that order + mark comes down by the pieces, after the approval has committed:
//   cutting job lines, daily-plan card lines (+ card operations, card pieces) and Draft RM indent lines; never below what
//   is already cut / entered; a line at 0 is closed "covered from stock" (never deleted); issued indent / PO lines are
//   never changed – "indent already issued – excess N pcs / kg" for Puja / Purchase (exec plan log + edit_logs).
// Every change is in edit_logs ("covered from stock – allocation #…", old → new); one marker per allocation / stock-assign
// request (edit_logs field plan_reduced) makes it run once; a failure never undoes the approval – it is logged
// (plan_reduce_failed) and retried by the daily job stock-first-plan. Pure arithmetic: src/lib/production/stockPlanReduce.ts.

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;
type Row = Record<string, unknown>;
export interface Actor {
  id: number | null;
  name: string;
}
export type CoverTable = 'stock_allocations' | 'approval_requests';

export interface StockCover {
  table: CoverTable;
  /** stock_allocations.id / approval_requests.id (stock assign). */
  id: number;
  orderId: number;
  po: string;
  kind: CoverKind;
  marks: { mark: string; lengthMm: number | null; pcs: number }[];
  /** "cut piece #45 Flat 50x6 1200 mm" / "store bars #12 ISMC 100x50 6000 mm × 2". */
  source: string;
  /** Approval time: plan lines made later were planned without these pieces. */
  before: Date;
  approvedBy: string | null;
  requestId: number | null;
  /** Cutting jobs named in Puja's brief (galvanised parts job) – reduced first. */
  preferredJobs: string[];
  /** Request of the galvanised parts job (ABS_PARTS_REUSE_0912 notes count as done). */
  absReq: number | null;
  /** Why it cannot be reduced now (no marker – retried). */
  wait?: string | null;
  /** Nothing will ever be reduced (marker written with this text). */
  nothing?: string | null;
  /** The indent was already handled on approval (stock assign that splits an indent line, backlog 3.10) – not reduced again. */
  skipIndent?: string | null;
}

export interface CoverResult {
  cover: StockCover;
  status: 'REDUCED' | 'NOTHING' | 'WAIT' | 'FAILED' | 'PREVIEW';
  note: string;
  jobs: Row[];
  cards: Row[];
  indent: Row[];
  excess: Row[];
}

const q = <T = Row>(db: Db, s: string, ...p: unknown[]) => db.$queryRawUnsafe<T[]>(s, ...p);
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const ymd = (d: Date | null | undefined) => (d ? new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : null);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const CUT_OPS = ['CROPPING', 'SHEARING'];
export const SCHEDULER_ACTOR: Actor = { id: null, name: 'Scheduler (automatic)' };

function log(tx: Db, actor: Actor, table: string, id: number, field: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v).slice(0, 4000));
  return tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field.slice(0, 100), oldValue: s(oldValue), newValue: s(newValue), userId: actor.id, userName: actor.name } });
}

// ================================================================== markers

/** Latest marker per cover: plan_reduced = done; plan_reduce_failed / undone / none = to do. */
export async function coverStates(table: CoverTable, ids: number[], db: Db = prisma): Promise<Map<number, { field: string; text: string | null; at: Date; by: string | null }>> {
  if (!ids.length) return new Map();
  const rows = await q<{ record_id: number; field_name: string; new_value: string | null; created_at: Date; user_name: string | null }>(
    db,
    `SELECT DISTINCT ON (record_id) record_id, field_name, new_value, created_at, user_name FROM "edit-logs"
      WHERE table_name = $1 AND record_id = ANY($2::int[]) AND field_name = ANY($3::text[]) ORDER BY record_id, id DESC`,
    table,
    ids,
    [...COVER_FIELDS],
  );
  return new Map(rows.map((r) => [Number(r.record_id), { field: r.field_name, text: r.new_value, at: r.created_at, by: r.user_name }]));
}

// ================================================================== covers

interface AllocRow {
  id: number;
  status: string;
  order_id: number;
  po_number: string;
  source_kind: string;
  source_id: number;
  section_key: string;
  source_length_mm: number;
  bars: number;
  mark_no: string;
  cut_length_mm: number;
  pcs: number;
  decided_at: Date | null;
  created_at: Date;
  req_id: number | null;
  req_decided_at: Date | null;
  req_by: string | null;
  req_job: string | null;
  /** Rule 237: the indent named here already netted these pieces (allocated on issue of that draft). */
  req_netted: string | null;
  req_indent: string | null;
  src_label: string | null;
}

const ALLOC_SELECT = `
  SELECT a.id, a.status, a.order_id, o.po_number, a.source_kind, a.source_id, a.section_key, a.source_length_mm, a.bars, a.mark_no, a.cut_length_mm, a.pcs,
         a.decided_at, a.created_at, r.id AS req_id, r.decided_at AS req_decided_at, r.decided_by_name AS req_by, r.payload->>'job' AS req_job,
         r.payload->>'indentNetted' AS req_netted, r.payload->>'indentNo' AS req_indent,
         CASE WHEN a.source_kind = 'CUT_PIECE' THEN (SELECT concat_ws(' ', coalesce(c.section_label, c.section_key), c.length_mm || ' mm', c.mark_no) FROM cut_piece_stock c WHERE c.id = a.source_id)
              ELSE (SELECT concat_ws(' ', s.section, s.length_mm || ' mm', CASE WHEN s.kind = 'OFFCUT' THEN '(offcut)' END) FROM rm_store_stock s WHERE s.id = a.source_id) END AS src_label
    FROM stock_allocations a JOIN orders o ON o.id = a.order_id LEFT JOIN approval_requests r ON r.id = a.approval_request_id`;

function allocCover(a: AllocRow): StockCover {
  const kind = coverKindOf(a.source_kind);
  const absReq = a.req_job === ABS_JOB_TAG && a.req_id ? Number(a.req_id) : null;
  const g = absReq ? ABS_GROUPS.find((x) => markKey(x.newMark) === markKey(a.mark_no)) : undefined;
  const srcName = a.source_kind === 'CUT_PIECE' ? 'cut piece' : a.source_kind === 'OFFCUT' ? 'offcut' : 'store bar';
  return {
    table: 'stock_allocations',
    id: Number(a.id),
    orderId: Number(a.order_id),
    po: a.po_number,
    kind,
    marks: [{ mark: a.mark_no, lengthMm: numOrNull(a.cut_length_mm), pcs: Number(a.pcs) }],
    source: `${srcName} #${a.source_id}${a.src_label ? ` ${a.src_label}` : ''}${kind === 'BAR' ? ` × ${a.bars}` : ''}`,
    before: a.req_decided_at ?? a.decided_at ?? a.created_at,
    approvedBy: a.req_by,
    requestId: a.req_id ? Number(a.req_id) : null,
    preferredJobs: g?.jobs ?? [],
    absReq,
    // Rule 237: allocated on issue of a draft that already netted these pieces – its lines are not reduced again.
    skipIndent: a.req_netted === 'true' ? `indent ${a.req_indent ?? ''} already counted these pieces from stock (allocated on its issue) – not reduced again` : null,
  };
}

/** Stock-assign request (bars reserved to the order): the marks = the cutting job lines planned on the reserved bars. */
async function assignCover(r: { id: number; order_id: number; po_number: string; decided_at: Date | null; decided_by_name: string | null; payload: unknown; ref_id: number | null }): Promise<StockCover> {
  const p = (r.payload && typeof r.payload === 'object' ? r.payload : {}) as Row;
  const stockId = Number(p.stockId ?? r.ref_id) || 0;
  const ind = `IND-${r.order_id}-STOCK`;
  const since = new Date((r.decided_at ?? new Date()).getTime() - 120_000);
  const rows = await q<{ id: number; section: string; length_mm: number; qty: number }>(
    prisma,
    `SELECT id, section, length_mm, qty FROM rm_store_stock WHERE reserved_indent_no = $2 AND (id = $1 OR (note = $3 AND created_at BETWEEN $4 AND $5)) ORDER BY id`,
    stockId,
    ind,
    `Assigned from stock row #${stockId}`,
    since,
    new Date(since.getTime() + 720_000),
  );
  const ids = rows.map((x) => Number(x.id));
  const lines = ids.length
    ? await q<{ mark_no: string; length_mm: number | null; pcs: number }>(
        prisma,
        `SELECT l.mark_no, l.length_mm, coalesce(sum(l.pieces_planned), 0)::int AS pcs FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id
          WHERE j.order_id = $1 AND j.source_type = 'STOCK' AND j.source_id = ANY($2::int[]) GROUP BY 1, 2 ORDER BY 1, 2`,
        r.order_id,
        ids,
      )
    : [];
  const marks = lines.filter((l) => Number(l.pcs) > 0).map((l) => ({ mark: l.mark_no, lengthMm: numOrNull(l.length_mm), pcs: Number(l.pcs) }));
  const s0 = rows[0];
  return {
    table: 'approval_requests',
    id: Number(r.id),
    orderId: Number(r.order_id),
    po: r.po_number,
    kind: 'BAR',
    marks,
    source: s0 ? `store bars #${ids.join(', #')} ${s0.section} ${s0.length_mm} mm × ${rows.reduce((a, x) => a + Number(x.qty), 0)} (stock assign #${r.id})` : `stock assign #${r.id} (row #${stockId})`,
    before: r.decided_at ?? new Date(),
    approvedBy: r.decided_by_name,
    requestId: Number(r.id),
    preferredJobs: [],
    absReq: null,
    nothing: !rows.length ? `the bars of stock assign #${r.id} are no longer reserved to ${r.po_number} (used / moved) – nothing to map` : null,
    // Backlog 3.10: a request that splits an indent line set those bars From stock on approval – the indent is done.
    skipIndent: Number(p.indentLineId) > 0 ? `indent line #${Number(p.indentLineId)} split on approval (bars From stock) – not reduced again` : null,
    wait: rows.length && !marks.length ? `no cutting job on the assigned bars yet (BOM not validated / not planned) – Re-plan ${r.po_number}; retried daily` : null,
  };
}

/** Covers of one approved request (STOCK_ALLOCATION: its approved allocation lines; STOCK_ASSIGN: the reserved bars). */
export async function coversForRequest(requestId: number): Promise<StockCover[]> {
  const r = (await q<{ id: number; type: string; status: string; order_id: number | null; po_number: string | null; decided_at: Date | null; decided_by_name: string | null; payload: unknown; ref_id: number | null }>(
    prisma,
    `SELECT r.id, r.type, r.status, r.order_id, o.po_number, r.decided_at, r.decided_by_name, r.payload, r.ref_id FROM approval_requests r LEFT JOIN orders o ON o.id = r.order_id WHERE r.id = $1`,
    requestId,
  ))[0];
  if (!r || r.status !== 'APPROVED' || !r.order_id) return [];
  if (r.type === 'STOCK_ALLOCATION') return (await q<AllocRow>(prisma, `${ALLOC_SELECT} WHERE a.approval_request_id = $1 AND a.status = 'APPROVED' ORDER BY a.id`, requestId)).map(allocCover);
  if (r.type === 'STOCK_ASSIGN') return [await assignCover({ ...r, order_id: r.order_id, po_number: r.po_number ?? `order ${r.order_id}` })];
  return [];
}

/** Covers of approved allocations by id (abs-parts job, line-wise approve). */
export async function coversOfAllocations(ids: number[]): Promise<StockCover[]> {
  if (!ids.length) return [];
  return (await q<AllocRow>(prisma, `${ALLOC_SELECT} WHERE a.id = ANY($1::int[]) AND a.status = 'APPROVED' ORDER BY a.id`, ids)).map(allocCover);
}

/**
 * Approved covers whose plan was not reduced yet (no plan_reduced marker, or a failed / undone one), approved on or after
 * `from` (null = all – Maintenance STOCK_FIRST_1012 after its dry run), live orders only.
 */
export async function pendingCovers(from: Date | null): Promise<StockCover[]> {
  const marker = (table: string, col: string) =>
    `(SELECT e.field_name FROM "edit-logs" e WHERE e.table_name = '${table}' AND e.record_id = ${col} AND e.field_name = ANY($2::text[]) ORDER BY e.id DESC LIMIT 1)`;
  const allocs = await q<AllocRow>(
    prisma,
    `${ALLOC_SELECT} WHERE a.status = 'APPROVED' AND o.cancel_status IS NULL AND ($1::timestamptz IS NULL OR coalesce(r.decided_at, a.decided_at, a.created_at) >= $1)
       AND coalesce(${marker('stock_allocations', 'a.id')}, '') <> '${COVER_DONE}' ORDER BY a.id`,
    from,
    [...COVER_FIELDS],
  );
  const assigns = await q<{ id: number; order_id: number; po_number: string; decided_at: Date | null; decided_by_name: string | null; payload: unknown; ref_id: number | null }>(
    prisma,
    `SELECT r.id, r.order_id, o.po_number, r.decided_at, r.decided_by_name, r.payload, r.ref_id FROM approval_requests r JOIN orders o ON o.id = r.order_id
      WHERE r.type = 'STOCK_ASSIGN' AND r.status = 'APPROVED' AND o.cancel_status IS NULL AND ($1::timestamptz IS NULL OR r.decided_at >= $1)
        AND coalesce(${marker('approval_requests', 'r.id')}, '') <> '${COVER_DONE}' ORDER BY r.id`,
    from,
    [...COVER_FIELDS],
  );
  const out = allocs.map(allocCover);
  for (const r of assigns) out.push(await assignCover(r));
  return out;
}

// ================================================================== plan of one order

interface JobLineRow {
  id: number;
  mark_no: string;
  planned: number;
  job_no: string;
  source_type: string;
  created_at: Date;
  hold_reason: string | null;
  cut: number;
}
interface CardLineRow {
  id: number;
  card_id: number;
  card_no: string;
  mark_no: string;
  planned: number;
  process_route: unknown;
  unit_wt_kg: unknown;
  status: string;
  priority_note: string | null;
  plan_no: string;
  plan_status: string;
  created_at: Date;
  made: number;
  made_cut: number;
}
interface OrderPlan {
  jobs: JobLineRow[];
  cards: CardLineRow[];
  ops: CardOpIn[];
  cut: Map<string, number>;
  /** BOM qty per mark (null = a line without a quantity – no cap). */
  bom: Map<string, number | null>;
  /** Approved cut-piece pieces per mark (all covers). */
  pieceStock: Map<string, number>;
  indent: (IndentLineIn & { createdAt: Date; note: string | null })[];
  cutSet: { kerfMm: number; endAllowanceMm: number; nestPlusMm: number };
}

async function loadOrderPlan(orderId: number): Promise<OrderPlan> {
  const [jobs, cards, cut, bom, stock] = await Promise.all([
    q<JobLineRow>(
      prisma,
      `SELECT l.id, l.mark_no, l.pieces_planned AS planned, j.job_no, j.source_type, j.created_at, l.hold_reason,
              coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0)::int AS cut
         FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id WHERE j.order_id = $1 ORDER BY j.created_at DESC, l.id DESC`,
      orderId,
    ),
    q<CardLineRow>(
      prisma,
      `SELECT l.card_line_id AS id, l.card_id, l.card_no, l.mark_no, l.planned_pcs AS planned, l.process_route, l.unit_wt_kg, l.status, l.priority_note, p.plan_no, p.status AS plan_status, c.created_at,
              coalesce((SELECT max(x.made) FROM (SELECT sum(e.qty_made) AS made FROM production_entry e WHERE e.card_line_id = l.card_line_id GROUP BY e.operation) x), 0)::int AS made,
              coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = l.card_line_id AND e.operation = ANY($2::text[])), 0)::int AS made_cut
         FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
        WHERE l.order_id = $1 ORDER BY c.created_at DESC, l.card_line_id DESC`,
      orderId,
      CUT_OPS,
    ),
    q<{ mark: string; pcs: number }>(prisma, `SELECT mark_no AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation = ANY($2::text[]) GROUP BY 1`, orderId, CUT_OPS),
    q<{ mark: string | null; total_qty: unknown; qty_per_set: unknown; sets: unknown; supply_hold: boolean | null }>(
      prisma,
      `SELECT p.mark_no AS mark, p.total_qty, p.qty_per_set, p.sets, p.supply_hold FROM bom_pieces p WHERE p.upload_id = (SELECT max(id) FROM bom_uploads WHERE order_id = $1) AND NOT p.scope_removed AND NOT p.client_supply`,
      orderId,
    ),
    q<{ mark: string; pcs: number }>(prisma, `SELECT mark_no AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status = 'APPROVED' AND source_kind = 'CUT_PIECE' GROUP BY 1`, orderId),
  ]);
  const ops = await loadCardOps([...new Set(cards.filter((c) => c.status === 'OPEN').map((c) => Number(c.card_id)))]);
  const by = (rows: { mark: string | null; pcs: number }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(markKey(r.mark), (m.get(markKey(r.mark)) ?? 0) + Number(r.pcs));
    return m;
  };
  const bomBy = new Map<string, number | null>();
  for (const b of bom) {
    if (b.supply_hold) continue;
    const k = markKey(b.mark);
    const tq = numOrNull(b.total_qty);
    const qs = numOrNull(b.qty_per_set);
    const st = numOrNull(b.sets);
    const qty = tq !== null && tq > 0 ? tq : qs !== null && st !== null && qs > 0 && st > 0 ? qs * st : null;
    const cur = bomBy.has(k) ? bomBy.get(k)! : 0;
    bomBy.set(k, qty === null || cur === null ? null : cur + qty);
  }
  // Indent lines of the order (non-legacy), with their indent's date and the pieces already taken off for stock.
  const { load } = await import('@/modules/maintenance/server/jobStockToIndents');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const [ic, st, inds] = await Promise.all([
    load({ orderIds: [orderId] }),
    getPlanSettings(),
    q<{ id: number; created_at: Date }>(prisma, `SELECT id, created_at FROM rm_indents WHERE order_id = $1`, orderId),
  ]);
  const indAt = new Map(inds.map((i) => [Number(i.id), i.created_at]));
  const indent = ic.lines
    .filter((l) => l.orderId === orderId && (l.indentStatus === 'DRAFT' || l.indentStatus === 'ISSUED'))
    .map((l) => ({
      id: l.id,
      indentNo: l.indentNo,
      status: l.indentStatus,
      orderedToKind: l.orderedToKind,
      onPo: l.coverage.fraction > 0 ? l.coverage.basis : null,
      bars: l.bars,
      bufferBars: l.bufferBars,
      barLengthMm: l.barLengthMm,
      kgPerM: l.kgPerM,
      wtKg: l.wtKg,
      pieces: l.pieces.map((p) => ({ markNo: p.markNo, lengthMm: p.lengthMm, pcs: p.pcs })),
      taken: takenFromNote(l.orderNote),
      createdAt: indAt.get(l.indentId) ?? new Date(0),
      note: l.orderNote,
    }));
  // Rule 235 extended (Puja 11-12-2026): the BOM a cover is checked against is net of the pieces supplied without a cutting
  // entry (order_mark_supply SUPPLIED, dispatch packing lists, supplied_trace; pro rata when no mark-wise record).
  const { suppliedBeyondCutByMark } = await import('./suppliedSoFar');
  const bomOpen = bomLessSupplied(bomBy, await suppliedBeyondCutByMark(prisma, [orderId]));
  return { jobs, cards, ops, cut: by(cut), bom: bomOpen, pieceStock: by(stock), indent, cutSet: { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm, nestPlusMm: st.nestPlusMm ?? 0 } };
}

/** Operations of cards with what was entered at each (all lines / orders of the card). Shared with the galvanised parts job. */
export async function loadCardOps(cardIds: number[], db: Db = prisma): Promise<CardOpIn[]> {
  if (!cardIds.length) return [];
  const rows = await q<{ id: number; card_id: number; operation: string; sequence: number; planned_pcs: number; planned_kg: unknown; done: number }>(
    db,
    `SELECT o.id, o.card_id, o.operation, o.sequence, o.planned_pcs, o.planned_kg,
            coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_id = o.card_id AND e.operation = o.operation), 0)::int AS done
       FROM card_operation o WHERE o.card_id = ANY($1::int[])`,
    cardIds,
  );
  return rows.map((o) => ({ id: Number(o.id), cardId: Number(o.card_id), operation: o.operation, sequence: Number(o.sequence), planned: Number(o.planned_pcs), plannedKg: numOrNull(o.planned_kg), done: Number(o.done) }));
}

/**
 * One cutting job line down (only if nobody changed it meanwhile). Never puts the line on hold (Puja 10-12-2026): the
 * "covered from stock" note goes to edit_logs and the order's execution plan log only – the rest stays bookable.
 */
export async function applyJobLineCut(tx: Tx, c: { id: number; oldPlanned: number; newPlanned: number }, actor: Actor, logText: string) {
  const u = await tx.$executeRawUnsafe(`UPDATE production_job_lines SET pieces_planned = $2 WHERE id = $1 AND pieces_planned = $3`, c.id, c.newPlanned, c.oldPlanned);
  if (!u) throw new Error(`cutting job line #${c.id} changed meanwhile – retried`);
  await log(tx, actor, 'production_job_lines', c.id, 'pieces_planned', c.oldPlanned, logText);
}

/** The order's execution plan log: one non-blocking "covered from stock" line per reduction (Satya / Puja see it there). */
export function planReducedLog(tx: Db, orderId: number, refId: number | null, message: string, actor: Actor) {
  return tx.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'PLAN_REDUCED', recipient: FACTORY_OWNER_NAME, refId, message: message.slice(0, 1000), createdByName: actor.name } });
}

const routeOps = (v: unknown) => (Array.isArray(v) ? (v as { op?: string }[]) : []).map((r) => String(r?.op ?? '')).filter(Boolean);

// ================================================================== one cover

interface CoverPlan {
  jobs: { id: number; mark: string; ref: string; oldPlanned: number; newPlanned: number }[];
  cards: { mark: string; red: ReturnType<typeof planCardReduction>; unit: Map<number, number | null> }[];
  indent: { mark: string; red: ReturnType<typeof planIndentReduction> }[];
  rows: { jobs: Row[]; cards: Row[]; indent: Row[]; excess: Row[] };
}

function planCover(c: StockCover, p: OrderPlan): CoverPlan {
  const label = coverLabel(c.table, c.id);
  const out: CoverPlan = { jobs: [], cards: [], indent: [], rows: { jobs: [], cards: [], indent: [], excess: [] } };
  const indent = p.indent.map((l) => ({ ...l, taken: new Map(l.taken) }));
  for (const m of c.marks) {
    const mk = markKey(m.mark);
    const lead = { 'PO no.': c.po, Mark: m.mark, 'From stock': `${m.pcs} pcs – ${label} (${c.source})` };
    const bomQty = p.bom.has(mk) ? p.bom.get(mk)! : null;

    // (a) cutting job lines
    const jl = p.jobs.filter((l) => markKey(l.mark_no) === mk);
    const cand = jobCandidates(
      jl.map((l) => ({ id: Number(l.id), jobNo: l.job_no, sourceType: l.source_type, planned: Number(l.planned), cut: Number(l.cut), createdAt: new Date(l.created_at) })),
      c.kind,
      c.before,
      c.preferredJobs,
    );
    // Never more than the jobs carry above the BOM less the pieces from stock (cut pieces need no cutting).
    const total = jl.reduce((a, l) => a + Number(l.planned), 0);
    const excess = c.kind === 'PIECE' && bomQty !== null ? Math.max(0, total - Math.max(0, bomQty - (p.pieceStock.get(mk) ?? 0))) : m.pcs;
    const jr = reducePlanned(cand, Math.min(m.pcs, excess));
    for (const l of jl) {
      const ch = jr.changes.find((x) => x.id === Number(l.id));
      const inCand = cand.some((x) => x.id === Number(l.id));
      const why = ch
        ? `−${ch.oldPlanned - ch.newPlanned}${ch.newPlanned === 0 ? ` – line ${COVERED_TEXT}` : ''}`
        : !inCand
          ? new Date(l.created_at) >= c.before
            ? 'made after the approval – planned without these pieces'
            : `${l.source_type === 'STOCK' ? 'store bars' : 'received lot'} – the reserved bar is still cut`
          : Number(l.planned) <= Number(l.cut)
            ? 'all planned pieces cut – not changed'
            : 'not needed';
      out.rows.jobs.push({ ...lead, Line: `cutting job ${l.job_no} (${l.source_type === 'NEW_RM' ? 'material to come' : l.source_type === 'STOCK' ? 'store stock' : 'received lot'})`, 'Old planned': Number(l.planned), 'Cut on it': Number(l.cut), 'New planned': ch ? ch.newPlanned : Number(l.planned), Note: why });
      if (ch) out.jobs.push({ id: ch.id, mark: m.mark, ref: l.job_no, oldPlanned: ch.oldPlanned, newPlanned: ch.newPlanned });
    }
    if (!jl.length) out.rows.jobs.push({ ...lead, Line: 'cutting jobs', Note: `no cutting job line for ${m.mark} – nothing to change` });
    else if (c.kind === 'PIECE' && excess < m.pcs) out.rows.jobs.push({ ...lead, Line: 'cutting jobs', Note: `jobs carry ${total} pcs for BOM ${bomQty} less ${p.pieceStock.get(mk) ?? 0} from stock – only ${excess} pcs over, taken off` });
    else if (jr.left > 0) out.rows.jobs.push({ ...lead, Line: 'cutting jobs', Note: `${jr.left} pcs not taken off – no uncut pieces left on jobs made before the approval${c.kind === 'BAR' ? ' (material to come)' : ''}` });

    // (b) daily-plan cards – cut pieces / finished / galvanised parts only (a reserved bar is still cut)
    if (c.kind === 'PIECE') {
      const cl = p.cards.filter((l) => markKey(l.mark_no) === mk && l.status === 'OPEN' && ['DRAFT', 'RELEASED'].includes(l.plan_status));
      const cc = cl.filter((l) => new Date(l.created_at) < c.before);
      // Never more than the open cards carry above the BOM less what is cut (the stock pieces count as cut).
      const pending = cl.reduce((a, l) => a + Math.max(0, Number(l.planned) - Number(l.made_cut)), 0);
      const cardExcess = bomQty !== null ? Math.max(0, pending + (p.cut.get(mk) ?? 0) - bomQty) : m.pcs;
      const red = planCardReduction(
        cc.map((l) => ({ id: Number(l.id), cardId: Number(l.card_id), cardNo: l.card_no, planned: Number(l.planned), made: Number(l.made), ops: routeOps(l.process_route), unitKg: numOrNull(l.unit_wt_kg) })),
        p.ops.filter((o) => cc.some((l) => Number(l.card_id) === o.cardId)),
        Math.min(m.pcs, cardExcess),
      );
      for (const l of cl) {
        const ch = red.lines.find((x) => x.id === Number(l.id));
        out.rows.cards.push({
          ...lead,
          Line: `card ${l.card_no} (plan ${l.plan_no}, ${l.plan_status.toLowerCase()})`,
          'Old planned': Number(l.planned),
          'Cut / entered on it': Number(l.made),
          'New planned': ch ? ch.newPlanned : Number(l.planned),
          Note: ch ? `−${ch.oldPlanned - ch.newPlanned}${ch.closed ? ` – line closed (${COVERED_TEXT})` : ''}; bars on the card not re-nested` : new Date(l.created_at) >= c.before ? 'made after the approval – planned without these pieces' : Number(l.planned) <= Number(l.made) ? 'all planned pieces entered – not changed' : 'not needed',
        });
      }
      for (const o of red.ops) out.rows.cards.push({ ...lead, Line: `card op ${o.operation} (card #${o.cardId})`, 'Old planned': o.oldPlanned, 'New planned': o.newPlanned, Note: 'card operation – never below what is entered' });
      if (!cl.length) out.rows.cards.push({ ...lead, Line: 'cards', Note: `no open card line for ${m.mark} – nothing to change` });
      else if (cardExcess < m.pcs) out.rows.cards.push({ ...lead, Line: 'cards', Note: `open cards carry ${pending} uncut pcs, cut ${p.cut.get(mk) ?? 0}, BOM ${bomQty} – only ${cardExcess} pcs over, taken off` });
      if (red.lines.length) out.cards.push({ mark: m.mark, red, unit: new Map(cc.map((l) => [Number(l.id), numOrNull(l.unit_wt_kg)])) });
    }

    // (c) RM indent lines of indents made before the approval (later ones were netted of the stock)
    if (c.skipIndent) {
      out.rows.indent.push({ ...lead, Indent: '–', Note: c.skipIndent });
      continue;
    }
    const il = indent.filter((l) => l.createdAt.getTime() < c.before.getTime() && l.pieces.some((x) => markKey(x.markNo) === mk));
    const ir = planIndentReduction(il, m.mark, m.pcs, p.cutSet);
    for (const ch of ir.changes) {
      out.rows.indent.push({ ...lead, Indent: ch.indentNo, Line: ch.id, 'Pcs taken off': ch.take, 'Old bars': ch.oldBars, 'New bars': ch.newBars, 'Old kg': ch.oldKg, 'New kg': ch.newKg, Note: ch.toStock ? `line From stock (${COVERED_TEXT})` : ch.newBars === ch.oldBars ? 'the same bars are still needed (pieces noted on the line)' : 'Draft line reduced' });
      const l = indent.find((x) => x.id === ch.id)!;
      l.taken.set(mk, (l.taken.get(mk) ?? 0) + ch.take);
      l.bars = ch.newBars;
      l.wtKg = ch.newKg;
      if (ch.toStock) l.orderedToKind = 'STOCK';
    }
    for (const e of ir.excess) out.rows.excess.push({ 'PO no.': c.po, Mark: m.mark, Indent: e.indentNo, Line: e.id, Excess: excessText(e), Pcs: e.take, Kg: e.kg ?? '–', For: 'Puja / Purchase – amend with the supplier if still to buy', Source: `${label} (${c.source})` });
    for (const s of ir.same) out.rows.indent.push({ ...lead, Indent: s.indentNo, Line: s.id, 'Pcs taken off': s.take, Note: s.why });
    if (!il.length) out.rows.indent.push({ ...lead, Indent: '–', Note: indent.some((l) => l.pieces.some((x) => markKey(x.markNo) === mk)) ? 'indent made after the approval – already netted of the stock' : `no Draft / issued indent line carries ${m.mark}` });
    out.indent.push({ mark: m.mark, red: ir });
  }
  return out;
}

class AlreadyDone extends Error {
  constructor() {
    super('plan already reduced');
  }
}

async function applyCover(c: StockCover, cp: CoverPlan, p: OrderPlan, actor: Actor): Promise<string> {
  const ref = coverRef(c.table, c.id);
  const label = coverLabel(c.table, c.id);
  const parts: string[] = [];
  await prisma.$transaction(
    async (tx) => {
      // One cover at a time (approval hook and daily job): locked, then the marker read again.
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, `stock-cover:${ref}`);
      if ((await coverStates(c.table, [c.id], tx)).get(c.id)?.field === COVER_DONE) throw new AlreadyDone();
      for (const j of cp.jobs) {
        await applyJobLineCut(tx, j, actor, coverLogText(j.newPlanned, label, j.mark, j.oldPlanned - j.newPlanned));
        parts.push(`job ${j.ref} ${j.mark} ${j.oldPlanned}→${j.newPlanned}`);
      }
      for (const cr of cp.cards) await applyCardReduction(tx, cr.red, label, cr.mark, actor, parts, (n) => coverNote(ref, cr.mark, n));
      for (const ir of cp.indent) {
        for (const ch of ir.red.changes) {
          const l = p.indent.find((x) => x.id === ch.id)!;
          await applyIndentTake(tx, { id: l.id, indentNo: l.indentNo, bars: ch.oldBars, wtKg: ch.oldKg, orderedToKind: l.orderedToKind, note: l.note }, ch, coverNote(ref, ir.mark, ch.take), coverLogText(ch.toStock ? 'STOCK' : ch.newBars, label, ir.mark, ch.take), actor);
          l.note = `${l.note ? `${l.note} · ` : ''}${coverNote(ref, ir.mark, ch.take)}`;
          l.bars = ch.newBars;
          l.wtKg = ch.newKg;
          if (ch.toStock) l.orderedToKind = 'STOCK';
          parts.push(`${ch.indentNo} line ${ch.id} ${ch.oldBars}→${ch.newBars} bars`);
        }
        for (const e of ir.red.excess) {
          const t = `${excessText(e)} (${ir.mark}, ${label})`;
          await log(tx, actor, 'rm_indent_lines', e.id, 'stock_excess', null, t);
          await tx.execPlanLog.create({ data: { orderId: c.orderId, kind: 'ALLOCATION', status: 'INDENT_EXCESS', recipient: 'Puja / Purchase', refId: c.id, message: `${e.indentNo}: ${t} – amend with the supplier if still to buy`.slice(0, 1000), createdByName: actor.name } });
          parts.push(`${e.indentNo}: ${excessText(e)}`);
        }
      }
      if (parts.length) await planReducedLog(tx, c.orderId, c.id, `${COVERED_TEXT} – ${label} (${c.source}): ${parts.join('; ')}`, actor);
      await log(tx, actor, c.table, c.id, COVER_DONE, null, (parts.length ? `${COVERED_TEXT}: ${parts.join('; ')}` : `nothing to reduce (${COVERED_TEXT})`).slice(0, 4000));
    },
    { timeout: 60_000 },
  );
  return parts.join('; ');
}

/**
 * Card lines / operations / card pieces of one reduction (shared with the galvanised parts job and the rule 236 Step 3
 * release of ORDER9_SPLIT_1112). `why` = the text a closed line / the logs carry (default "covered from stock").
 */
export async function applyCardReduction(tx: Tx, red: ReturnType<typeof planCardReduction>, label: string, mark: string, actor: Actor, parts: string[], noteOf: (n: number) => string, why: string = COVERED_TEXT) {
  // Same text as coverLogText when `why` is the default.
  const logText = (v: number | string, n: number) => `${v} – ${why} – ${label} (${mark} −${n})`;
  for (const l of red.lines) {
    const n = l.oldPlanned - l.newPlanned;
    const u = await tx.$executeRawUnsafe(
      `UPDATE production_card_line SET planned_pcs = $2, priority_note = concat_ws(' · ', nullif(priority_note, ''), $3::text), status = CASE WHEN $2 = 0 THEN 'CLOSED' ELSE status END, closed_at = CASE WHEN $2 = 0 THEN now() ELSE closed_at END WHERE card_line_id = $1 AND planned_pcs = $4`,
      l.id,
      l.newPlanned,
      `${noteOf(n)}${l.newPlanned === 0 ? ` ${why}` : ''}`,
      l.oldPlanned,
    );
    if (!u) throw new Error(`card ${l.cardNo} ${mark} changed meanwhile – retried`);
    await log(tx, actor, 'production_card_line', l.id, 'planned_pcs', l.oldPlanned, logText(l.newPlanned, n));
    parts.push(`card ${l.cardNo} ${mark} ${l.oldPlanned}→${l.newPlanned}${l.newPlanned === 0 ? ' (closed)' : ''}`);
  }
  for (const o of red.ops) {
    await tx.$executeRawUnsafe(`UPDATE card_operation SET planned_pcs = $2, planned_kg = $3 WHERE id = $1`, o.id, o.newPlanned, o.newKg);
    await log(tx, actor, 'card_operation', o.id, 'planned_pcs', o.oldPlanned, logText(o.newPlanned, o.oldPlanned - o.newPlanned));
    if (o.oldKg !== o.newKg) await log(tx, actor, 'card_operation', o.id, 'planned_kg', o.oldKg, logText(o.newKg ?? 0, o.oldPlanned - o.newPlanned));
  }
  for (const c of red.cards) {
    const old = (await tx.$queryRawUnsafe<{ pieces: number }[]>(`SELECT pieces FROM production_card WHERE card_id = $1`, c.cardId))[0]?.pieces ?? 0;
    const nw = Math.max(0, Number(old) - c.minus);
    await tx.$executeRawUnsafe(`UPDATE production_card SET pieces = $2 WHERE card_id = $1`, c.cardId, nw);
    await log(tx, actor, 'production_card', c.cardId, 'pieces', old, logText(nw, Number(old) - nw));
  }
}

/** One Draft indent line after a take (bars / kg / From stock + the note that records the pieces). Shared with the galvanised parts job. */
export async function applyIndentTake(
  tx: Tx,
  l: { id: number; indentNo: string; bars: number; wtKg: number; orderedToKind: string; note: string | null },
  ch: { newBars: number; newKg: number; toStock: boolean },
  note: string,
  logText: string,
  actor: Actor,
) {
  const orderNote = `${l.note ? `${l.note} · ` : ''}${note}`.slice(0, 1000);
  if (ch.toStock) {
    await tx.rmIndentLine.update({ where: { id: l.id }, data: { orderedToKind: 'STOCK', orderNote } });
    await log(tx, actor, 'rm_indent_lines', l.id, 'ordered_to_kind', l.orderedToKind, logText);
  } else if (ch.newBars !== l.bars) {
    await tx.rmIndentLine.update({ where: { id: l.id }, data: { bars: ch.newBars, wtKg: ch.newKg, orderNote } });
    await log(tx, actor, 'rm_indent_lines', l.id, 'bars', l.bars, logText);
    if (ch.newKg !== l.wtKg) await log(tx, actor, 'rm_indent_lines', l.id, 'wt_kg', l.wtKg, `${ch.newKg} (bars ${l.bars}→${ch.newBars})`);
  } else {
    await tx.rmIndentLine.update({ where: { id: l.id }, data: { orderNote } });
    await log(tx, actor, 'rm_indent_lines', l.id, 'order_note', l.note, `${logText} – pieces noted, the same bars still needed`);
  }
}

/** Galvanised parts job: notes "[ABS_PARTS_REUSE_0912 #req …]" on the order's lines = that request was reduced by the job. */
const absDone = (p: OrderPlan, req: number) => {
  const tag = `[${ABS_JOB_TAG} #${req} `;
  return p.jobs.some((l) => (l.hold_reason ?? '').includes(tag)) || p.cards.some((l) => (l.priority_note ?? '').includes(tag)) || p.indent.some((l) => (l.note ?? '').includes(tag));
};

/**
 * Reduce (apply) or preview the uncut plan for covers, one transaction per cover (its marker inside). Errors are caught
 * per cover: logged as plan_reduce_failed (retried by the daily job), never thrown.
 */
export async function reduceCovers(covers: StockCover[], opts: { apply: boolean; actor: Actor }): Promise<CoverResult[]> {
  const out: CoverResult[] = [];
  const states = new Map<string, Map<number, { field: string }>>();
  for (const t of ['stock_allocations', 'approval_requests'] as const) states.set(t, await coverStates(t, covers.filter((c) => c.table === t).map((c) => c.id)));
  for (const c of covers) {
    const empty = { jobs: [] as Row[], cards: [] as Row[], indent: [] as Row[], excess: [] as Row[] };
    if (states.get(c.table)!.get(c.id)?.field === COVER_DONE) {
      out.push({ cover: c, status: 'NOTHING', note: 'plan already reduced', ...empty });
      continue;
    }
    if (c.nothing) {
      if (opts.apply) await log(prisma, opts.actor, c.table, c.id, COVER_DONE, null, c.nothing).catch(() => null);
      out.push({ cover: c, status: 'NOTHING', note: c.nothing, ...empty });
      continue;
    }
    if (c.wait) {
      out.push({ cover: c, status: 'WAIT', note: c.wait, ...empty });
      continue;
    }
    try {
      const p = await loadOrderPlan(c.orderId);
      if (c.absReq && absDone(p, c.absReq)) {
        if (opts.apply) await log(prisma, opts.actor, c.table, c.id, COVER_DONE, null, `reduced by the galvanised parts job ${ABS_JOB_TAG} (request #${c.absReq})`);
        out.push({ cover: c, status: 'NOTHING', note: `reduced by ${ABS_JOB_TAG} (request #${c.absReq})`, ...empty });
        continue;
      }
      const cp = planCover(c, p);
      const changes = cp.jobs.length + cp.cards.reduce((a, x) => a + x.red.lines.length, 0) + cp.indent.reduce((a, x) => a + x.red.changes.length + x.red.excess.length, 0);
      if (!opts.apply) {
        out.push({ cover: c, status: 'PREVIEW', note: changes ? `${changes} change(s) on apply` : 'nothing to reduce', ...cp.rows });
        continue;
      }
      const text = await applyCover(c, cp, p, opts.actor);
      out.push({ cover: c, status: changes ? 'REDUCED' : 'NOTHING', note: text || 'nothing to reduce', ...cp.rows });
    } catch (e) {
      if (e instanceof AlreadyDone) {
        out.push({ cover: c, status: 'NOTHING', note: 'plan already reduced', ...empty });
        continue;
      }
      const msg = (e as Error).message.slice(0, 500);
      if (opts.apply) await log(prisma, opts.actor, c.table, c.id, COVER_FAILED, null, `${msg} – retried by the daily job stock-first-plan`).catch(() => null);
      out.push({ cover: c, status: 'FAILED', note: msg, ...empty });
    }
  }
  return out;
}

/** One line for the request result / logs. */
export function coverSummary(res: CoverResult[]): string {
  const red = res.filter((r) => r.status === 'REDUCED');
  const wait = res.filter((r) => r.status === 'WAIT' || r.status === 'FAILED');
  const exc = res.flatMap((r) => r.excess.map((e) => `${e.Indent} ${e.Mark}: ${e.Excess}`));
  return [
    red.length ? `Uncut plan reduced (${COVERED_TEXT}): ${red.map((r) => r.note).join('; ')}` : res.length ? 'Uncut plan: nothing to reduce' : '',
    exc.length ? `Issued indent excess: ${exc.join('; ')}` : '',
    wait.length ? `Plan not reduced yet: ${wait.map((r) => `${coverLabel(r.cover.table, r.cover.id)} – ${r.note}`).join('; ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Called after a stock approval has committed (decideApprovalRequest, line-wise approve). Never throws: a failure is
 * logged (plan_reduce_failed) and the daily job stock-first-plan retries it. The request result gets one line.
 */
export async function afterStockApproval(requestId: number, actor: Actor): Promise<string | null> {
  try {
    const covers = await coversForRequest(requestId);
    if (!covers.length) return null;
    const res = await reduceCovers(covers, { apply: true, actor });
    const text = coverSummary(res);
    if (text) await prisma.$executeRawUnsafe(`UPDATE approval_requests SET result = left(concat_ws(' · ', nullif(result, ''), $2::text), 1000) WHERE id = $1`, requestId, text).catch(() => null);
    return text;
  } catch (e) {
    await log(prisma, actor, 'approval_requests', requestId, COVER_FAILED, null, `${(e as Error).message.slice(0, 500)} – retried by the daily job stock-first-plan`).catch(() => null);
    return null;
  }
}

/** Daily job stock-first-plan: approvals since exec_settings STOCK_FIRST_FROM whose plan was not reduced (never raises a request). */
export async function runStockFirstPlan(actor: Actor = SCHEDULER_ACTOR) {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const s = await execSettings().catch(() => ({}) as Record<string, string>);
  const fromText = String((s as Record<string, string>).STOCK_FIRST_FROM ?? '').trim() || '2026-12-10';
  const from = new Date(`${fromText}T00:00:00+05:30`);
  const covers = await pendingCovers(Number.isFinite(from.getTime()) ? from : null);
  const res = await reduceCovers(covers, { apply: true, actor });
  const count = (st: CoverResult['status']) => res.filter((r) => r.status === st).length;
  return { from: fromText, covers: covers.length, reduced: count('REDUCED'), nothing: count('NOTHING'), waiting: count('WAIT'), failed: count('FAILED'), notes: res.filter((r) => r.status !== 'NOTHING').map((r) => `${r.cover.po} ${coverLabel(r.cover.table, r.cover.id)}: ${r.note}`).slice(0, 50) };
}

// ================================================================== undo (Puja's "not OK" on an auto-assign, Maintenance Undo)

const COVER_LOG_RE = (label: string) => `%– ${COVERED_TEXT} – ${label} (%`;

/** Undo of one cover's plan reduction from its edit_logs (deltas added back, closed lines reopened, notes removed). */
export async function reverseCover(table: CoverTable, id: number, actor: Actor, opts: { onlyBy?: string } = {}): Promise<string> {
  const label = coverLabel(table, id);
  const ref = coverRef(table, id);
  const st = (await coverStates(table, [id])).get(id);
  if (st?.field !== COVER_DONE) return `${label}: plan was not reduced – nothing to undo`;
  const logs = await q<{ table_name: string; record_id: number; field_name: string; old_value: string | null; new_value: string | null }>(
    prisma,
    `SELECT table_name, record_id, field_name, old_value, new_value FROM "edit-logs" WHERE new_value LIKE $1 AND table_name = ANY($2::text[]) AND ($3::text IS NULL OR user_name = $3) ORDER BY id DESC`,
    COVER_LOG_RE(label),
    ['production_job_lines', 'production_card_line', 'card_operation', 'production_card', 'rm_indent_lines'],
    opts.onlyBy ?? null,
  );
  const lead = (v: string | null) => numOrNull(String(v ?? '').split(' ')[0]);
  let n = 0;
  await prisma.$transaction(
    async (tx) => {
      for (const l of logs) {
        const oldN = numOrNull(l.old_value);
        const newN = lead(l.new_value);
        const id2 = Number(l.record_id);
        const undo = `undone – ${label} (${actor.name})`;
        if (l.table_name === 'production_job_lines' && l.field_name === 'pieces_planned' && oldN !== null && newN !== null) {
          await tx.$executeRawUnsafe(`UPDATE production_job_lines SET pieces_planned = pieces_planned + $2 WHERE id = $1`, id2, oldN - newN);
          await log(tx, actor, l.table_name, id2, l.field_name, newN, `+${oldN - newN} ${undo}`);
        } else if (l.table_name === 'production_card_line' && l.field_name === 'planned_pcs' && oldN !== null && newN !== null) {
          await tx.$executeRawUnsafe(
            `UPDATE production_card_line SET planned_pcs = planned_pcs + $2, status = CASE WHEN $3 AND status = 'CLOSED' THEN 'OPEN' ELSE status END, closed_at = CASE WHEN $3 AND status = 'CLOSED' THEN NULL ELSE closed_at END,
                    priority_note = nullif(btrim(regexp_replace(coalesce(priority_note, ''), $4, '', 'g'), ' ·'), '') WHERE card_line_id = $1`,
            id2,
            oldN - newN,
            newN === 0,
            `( · )?\\[FROM STOCK #${ref} [^]]*\\]( ${COVERED_TEXT})?`,
          );
          await log(tx, actor, l.table_name, id2, l.field_name, newN, `+${oldN - newN} ${undo}`);
        } else if (l.table_name === 'card_operation' && (l.field_name === 'planned_pcs' || l.field_name === 'planned_kg') && oldN !== null && newN !== null) {
          await tx.$executeRawUnsafe(`UPDATE card_operation SET ${l.field_name} = coalesce(${l.field_name}, 0) + $2 WHERE id = $1`, id2, r3(oldN - newN));
          await log(tx, actor, l.table_name, id2, l.field_name, newN, `+${r3(oldN - newN)} ${undo}`);
        } else if (l.table_name === 'production_card' && l.field_name === 'pieces' && oldN !== null && newN !== null) {
          await tx.$executeRawUnsafe(`UPDATE production_card SET pieces = pieces + $2 WHERE card_id = $1`, id2, oldN - newN);
          await log(tx, actor, l.table_name, id2, l.field_name, newN, `+${oldN - newN} ${undo}`);
        } else if (l.table_name === 'rm_indent_lines') {
          if (l.field_name === 'bars' && oldN !== null && newN !== null) await tx.$executeRawUnsafe(`UPDATE rm_indent_lines SET bars = bars + $2 WHERE id = $1`, id2, oldN - newN);
          else if (l.field_name === 'ordered_to_kind' && l.old_value) await tx.$executeRawUnsafe(`UPDATE rm_indent_lines SET ordered_to_kind = $2 WHERE id = $1 AND ordered_to_kind = 'STOCK'`, id2, l.old_value);
          else if (l.field_name !== 'order_note') continue;
          await tx.$executeRawUnsafe(`UPDATE rm_indent_lines SET order_note = nullif(btrim(regexp_replace(coalesce(order_note, ''), $2, '', 'g'), ' ·'), '') WHERE id = $1`, id2, `( · )?\\[FROM STOCK #${ref} [^]]*\\]`);
          await log(tx, actor, l.table_name, id2, l.field_name, l.new_value, `${l.old_value} ${undo}`);
        } else continue;
        n++;
      }
      // Weights of reduced indent lines come back from their own logs (bars × length × kg/m was written next to the bars).
      const kg = await tx.$queryRawUnsafe<{ record_id: number; old_value: string | null; new_value: string | null }[]>(
        `SELECT e.record_id, e.old_value, e.new_value FROM "edit-logs" e WHERE e.table_name = 'rm_indent_lines' AND e.field_name = 'wt_kg' AND e.record_id = ANY($1::int[]) AND ($2::text IS NULL OR e.user_name = $2)
           AND EXISTS (SELECT 1 FROM "edit-logs" b WHERE b.table_name = 'rm_indent_lines' AND b.field_name = 'bars' AND b.record_id = e.record_id AND b.new_value LIKE $3 AND abs(extract(epoch FROM b.created_at - e.created_at)) < 5)`,
        logs.filter((l) => l.table_name === 'rm_indent_lines').map((l) => Number(l.record_id)),
        opts.onlyBy ?? null,
        COVER_LOG_RE(label),
      );
      for (const k of kg) {
        const o = numOrNull(k.old_value);
        const nw = numOrNull(String(k.new_value ?? '').split(' ')[0]);
        if (o === null || nw === null) continue;
        await tx.$executeRawUnsafe(`UPDATE rm_indent_lines SET wt_kg = coalesce(wt_kg, 0) + $2 WHERE id = $1`, Number(k.record_id), r3(o - nw));
        await log(tx, actor, 'rm_indent_lines', Number(k.record_id), 'wt_kg', nw, `+${r3(o - nw)} undone – ${label} (${actor.name})`);
      }
      // The plan log lines of this reduction (covered from stock / issued indent excess) are marked undone.
      await tx.$executeRawUnsafe(`UPDATE exec_plan_log SET status = status || '_UNDONE', updated_at = now() WHERE ref_id = $1 AND status IN ('PLAN_REDUCED', 'INDENT_EXCESS') AND strpos(coalesce(message, ''), $2) > 0`, id, label);
      await log(tx, actor, table, id, COVER_UNDONE, COVER_DONE, `plan reduction undone by ${actor.name} (${n} change(s) reversed)`);
    },
    { timeout: 60_000 },
  );
  return `${label}: ${n} plan change(s) reversed`;
}

// ================================================================== visibility (order page, stock pages, production plan)

export type { MarkCoverView, OrderCoverView };

/** Per order + mark: pieces from stock (allocation, source row, approved by / on, plan reduced?) and the plan left to cut – one batch. */
export async function orderStockCover(orderIds: number[]): Promise<Map<number, OrderCoverView>> {
  const out = new Map<number, OrderCoverView>();
  if (!orderIds.length) return out;
  const [allocs, assigns, jobs, cards, excess] = await Promise.all([
    q<AllocRow>(prisma, `${ALLOC_SELECT} WHERE a.order_id = ANY($1::int[]) AND a.status IN ('PENDING', 'APPROVED') ORDER BY a.id`, orderIds),
    q<{ id: number; order_id: number; decided_at: Date | null; decided_by_name: string | null; mark_no: string; pcs: number; rows: string }>(
      prisma,
      `SELECT r.id, r.order_id, r.decided_at, r.decided_by_name, l.mark_no, coalesce(sum(l.pieces_planned), 0)::int AS pcs, string_agg(DISTINCT s.id::text, ', #') AS rows
         FROM approval_requests r JOIN rm_store_stock s ON s.reserved_indent_no = 'IND-' || r.order_id || '-STOCK' AND (s.id = r.ref_id OR s.note = 'Assigned from stock row #' || r.ref_id)
         JOIN production_jobs j ON j.order_id = r.order_id AND j.source_type = 'STOCK' AND j.source_id = s.id JOIN production_job_lines l ON l.job_id = j.id
        WHERE r.type = 'STOCK_ASSIGN' AND r.status = 'APPROVED' AND r.order_id = ANY($1::int[]) GROUP BY 1, 2, 3, 4, 5`,
      orderIds,
    ),
    q<{ order_id: number; mark: string; left: number }>(
      prisma,
      `SELECT j.order_id, l.mark_no AS mark, coalesce(sum(greatest(l.pieces_planned - coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0), 0)), 0)::int AS left
         FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id WHERE j.order_id = ANY($1::int[]) GROUP BY 1, 2`,
      orderIds,
    ),
    q<{ order_id: number; mark: string; left: number }>(
      prisma,
      `SELECT l.order_id, l.mark_no AS mark, coalesce(sum(greatest(l.planned_pcs - coalesce((SELECT max(x.made) FROM (SELECT sum(e.qty_made) AS made FROM production_entry e WHERE e.card_line_id = l.card_line_id GROUP BY e.operation) x), 0), 0)), 0)::int AS left
         FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
        WHERE l.order_id = ANY($1::int[]) AND l.status = 'OPEN' AND p.status IN ('DRAFT', 'RELEASED') GROUP BY 1, 2`,
      orderIds,
    ),
    q<{ order_id: number; indent_no: string; new_value: string | null; created_at: Date }>(
      prisma,
      `SELECT i.order_id, i.indent_no, e.new_value, e.created_at FROM "edit-logs" e JOIN rm_indent_lines l ON l.id = e.record_id JOIN rm_indents i ON i.id = l.indent_id
        WHERE e.table_name = 'rm_indent_lines' AND e.field_name = 'stock_excess' AND i.order_id = ANY($1::int[]) ORDER BY e.id DESC LIMIT 500`,
      orderIds,
    ),
  ]);
  const [aState, rState] = await Promise.all([coverStates('stock_allocations', allocs.map((a) => Number(a.id))), coverStates('approval_requests', [...new Set(assigns.map((a) => Number(a.id)))])]);
  const planText = (s: { field: string; text: string | null } | undefined, approved: boolean) =>
    !approved ? 'waiting for Puja' : s?.field === COVER_DONE ? 'plan reduced' : s?.field === COVER_FAILED ? `not reduced yet – ${String(s.text ?? '').slice(0, 120)}` : s?.field === COVER_UNDONE ? 'reduction undone' : 'not reduced yet (daily job)';
  const view = (orderId: number) => out.get(orderId) ?? (out.set(orderId, { orderId, marks: [], excess: [] }).get(orderId) as OrderCoverView);
  const markOf = (v: OrderCoverView, mark: string) => {
    let m = v.marks.find((x) => markKey(x.mark) === markKey(mark));
    if (!m) v.marks.push((m = { mark, fromStockPcs: 0, items: [], jobsLeft: 0, cardsLeft: 0 }));
    return m;
  };
  for (const a of allocs) {
    const c = allocCover(a);
    const m = markOf(view(c.orderId), a.mark_no);
    const approved = a.status === 'APPROVED';
    if (approved) m.fromStockPcs += Number(a.pcs);
    m.items.push({ ref: `allocation #${a.id}${a.req_id ? ` (request #${a.req_id})` : ''}`, source: c.source, pcs: Number(a.pcs), status: approved ? 'approved' : 'pending Puja', approvedBy: approved ? a.req_by : null, approvedOn: approved ? ymd(a.req_decided_at ?? a.decided_at) : null, plan: planText(aState.get(Number(a.id)), approved) });
  }
  for (const r of assigns) {
    const m = markOf(view(Number(r.order_id)), r.mark_no);
    m.items.push({ ref: `stock assign #${r.id}`, source: `store bars #${r.rows} reserved (cut from them)`, pcs: Number(r.pcs), status: 'approved – bars reserved', approvedBy: r.decided_by_name, approvedOn: ymd(r.decided_at), plan: planText(rState.get(Number(r.id)), true) });
  }
  for (const j of jobs) {
    const v = out.get(Number(j.order_id));
    if (v) markOf(v, j.mark).jobsLeft += Number(j.left);
  }
  for (const c of cards) {
    const v = out.get(Number(c.order_id));
    if (v) markOf(v, c.mark).cardsLeft += Number(c.left);
  }
  // Excess of a reduction that was undone is not shown (its cover is no longer "plan reduced").
  const refOf = (t: string | null) => /\((?:[^,()]*), (allocation|stock assign) #(\d+)\)$/.exec(String(t ?? ''));
  const exA = excess.map((e) => refOf(e.new_value)).filter((m): m is RegExpExecArray => !!m);
  const [eA, eR] = await Promise.all([
    coverStates('stock_allocations', exA.filter((m) => m[1] === 'allocation').map((m) => Number(m[2]))),
    coverStates('approval_requests', exA.filter((m) => m[1] === 'stock assign').map((m) => Number(m[2]))),
  ]);
  for (const e of excess) {
    const m = refOf(e.new_value);
    if (m && (m[1] === 'allocation' ? eA : eR).get(Number(m[2]))?.field !== COVER_DONE) continue;
    view(Number(e.order_id)).excess.push({ indent: e.indent_no, text: String(e.new_value ?? ''), at: ymd(e.created_at) });
  }
  for (const v of out.values()) v.marks = v.marks.filter((m) => m.items.length).sort((a, b) => a.mark.localeCompare(b.mark, 'en', { numeric: true }));
  return out;
}

/**
 * Stock rows reserved / allocated to orders: "WO-29 · mark × pcs (allocation #, status)" per row key (STORE|id,
 * CUTPIECE|id) – one batch. Factory › Stock only: the order is named by its works order no. (rule 241, Puja 11-12-2026).
 */
export async function stockRowRefs(storeIds: number[], cutIds: number[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const add = (k: string, t: string) => out.set(k, [...(out.get(k) ?? []), t]);
  if (cutIds.length || storeIds.length) {
    const rows = await q<{ id: number; source_kind: string; source_id: number; reserved_stock_id: number | null; status: string; mark_no: string; pcs: number; order_id: number; req: number | null }>(
      prisma,
      `SELECT a.id, a.source_kind, a.source_id, a.reserved_stock_id, a.status, a.mark_no, a.pcs, a.order_id, a.approval_request_id AS req FROM stock_allocations a
        WHERE a.status IN ('PENDING', 'APPROVED') AND ((a.source_kind = 'CUT_PIECE' AND a.source_id = ANY($1::int[])) OR (a.source_kind <> 'CUT_PIECE' AND (a.source_id = ANY($2::int[]) OR a.reserved_stock_id = ANY($2::int[]))))`,
      cutIds,
      storeIds,
    );
    for (const r of rows) {
      const t = `${worksOrderNo(r.order_id)} · ${r.mark_no} × ${r.pcs} (allocation #${r.id}${r.status === 'PENDING' ? ', pending Puja' : ', approved'})`;
      if (r.source_kind === 'CUT_PIECE') {
        // Approved cut pieces have left the row (pcs taken off) – only the pieces still held are shown on it.
        if (r.status === 'PENDING') add(`CUTPIECE|${r.source_id}`, t);
      } else if (r.status === 'PENDING') add(`STORE|${r.source_id}`, t);
      else if (r.reserved_stock_id) add(`STORE|${r.reserved_stock_id}`, t);
    }
  }
  if (storeIds.length) {
    const jl = await q<{ source_id: number; order_id: number; mark_no: string; pcs: number }>(
      prisma,
      `SELECT j.source_id, j.order_id, l.mark_no, coalesce(sum(l.pieces_planned), 0)::int AS pcs FROM production_jobs j JOIN production_job_lines l ON l.job_id = j.id
        WHERE j.source_type = 'STOCK' AND j.source_id = ANY($1::int[]) GROUP BY 1, 2, 3 ORDER BY 1, 3`,
      storeIds,
    );
    for (const j of jl) {
      const wo = worksOrderNo(j.order_id);
      if (!(out.get(`STORE|${j.source_id}`) ?? []).some((t) => t.startsWith(`${wo} · ${j.mark_no} `))) add(`STORE|${j.source_id}`, `${wo} · ${j.mark_no} × ${j.pcs} (cutting job)`);
    }
  }
  return out;
}

