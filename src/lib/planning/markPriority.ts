// Mark-level, stage-wise production priority (backlog 3.9, Puja 09-12-2026): the marks offered to the client in an
// inspection call (e.g. Lanarsy PO 112 – first offer) get priority 1, and a mark can be pushed at one stage only
// ("stage-wise priority marking"). Table mark_stage_priority (order_id, mark_no, stage NULL = all stages, priority 1 =
// highest). Used before the order's own priority (High / Normal / Low) in the daily plan / cutting optimizer, the Stage
// entry lists and the machine plan queue, and (10-12-2026) the galvanising OUT pick list, the inspection call marks,
// packing and dispatch – one resolution for all of them in src/lib/planning/stagePriority.ts (stagePriority /
// sortStageRows). Pure functions, tests in tests/markPriority.test.ts and tests/stagePriority.test.ts.

/** Highest priority level (1 = first); levels 1..MAX_MARK_PRIORITY. */
export const MAX_MARK_PRIORITY = 5;

/**
 * Stages a priority can be set for (NULL / '' = all stages). Cutting covers both cut operations. From galvanising OUT on
 * (backlog 3.9 extension, Puja 08/09-12-2026: "stage wise priority marking") the stages are per mark, not per machine:
 * galvanising OUT pick list, inspection call (marks offered), packing list, dispatch.
 */
export const PRIORITY_STAGES = [
  { key: 'CUTTING', label: 'Cutting' },
  { key: 'PUNCHING', label: 'Punching (holing)' },
  { key: 'DRILLING', label: 'Drilling (holing)' },
  { key: 'NOTCHING', label: 'Notching' },
  { key: 'BENDING', label: 'Bending' },
  { key: 'WELDING', label: 'Welding' },
  { key: 'ANNEALING', label: 'Annealing' },
  { key: 'THREADING', label: 'Threading' },
  { key: 'NUMBERING', label: 'Marking / numbering' },
  { key: 'GALVANISING', label: 'Galvanising OUT' },
  { key: 'INSPECTION', label: 'Inspection call' },
  { key: 'PACKING', label: 'Packing' },
  { key: 'DISPATCH', label: 'Dispatch' },
] as const;

export type PriorityStage = (typeof PRIORITY_STAGES)[number]['key'];

const STAGE_KEYS = new Set<string>(PRIORITY_STAGES.map((s) => s.key));

/** Other names of a stage (operations, screens, spellings) -> its key. */
const STAGE_ALIAS: Record<string, string> = {
  CROPPING: 'CUTTING',
  SHEARING: 'CUTTING',
  CUT: 'CUTTING',
  MARKING: 'NUMBERING',
  STAMPING: 'NUMBERING',
  GALV: 'GALVANISING',
  GALV_OUT: 'GALVANISING',
  GALVANIZING: 'GALVANISING',
  GALVANISING_OUT: 'GALVANISING',
  CALL: 'INSPECTION',
  INSPECTION_CALL: 'INSPECTION',
  DESPATCH: 'DISPATCH',
};

/** Stage key of an operation: CROPPING / SHEARING / CUTTING = CUTTING, GALV = GALVANISING …; '' / null / ALL = all stages (null). */
export function priorityStageKey(op: string | null | undefined): string | null {
  const s = String(op ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!s || s === 'ALL') return null;
  return STAGE_ALIAS[s] ?? s;
}

/** A stage value from a form: null = all stages; throws on an unknown stage. */
export function parsePriorityStage(v: unknown): string | null {
  const k = priorityStageKey(v == null ? null : String(v));
  if (k !== null && !STAGE_KEYS.has(k)) throw new Error(`Unknown stage: ${String(v)}`);
  return k;
}

export const stagePriorityLabel = (stage: string | null) => (stage === null ? 'All stages' : (PRIORITY_STAGES.find((s) => s.key === stage)?.label ?? stage));

/** A priority value from a form: 1..MAX, or null for "clear" ('' / 0 / NONE). Throws on anything else. */
export function parseMarkPriority(v: unknown): number | null {
  const s = String(v ?? '').trim().toUpperCase().replace(/^P/, '');
  if (!s || s === '0' || s === 'NONE' || s === 'CLEAR') return null;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > MAX_MARK_PRIORITY) throw new Error(`Priority must be 1 to ${MAX_MARK_PRIORITY}.`);
  return n;
}

/** Mark key used everywhere: trimmed, upper case. */
export const markKey = (markNo: string) => markNo.trim().toUpperCase();

export interface MarkPriorityRow {
  orderId: number;
  markNo: string;
  /** null = all stages. */
  stage: string | null;
  priority: number;
  reason?: string | null;
  setByName?: string | null;
  setAt?: string | null;
}

/** Lookup of mark priorities: key order|MARK -> stage ('' = all) -> priority. */
export type MarkPriorityMap = Map<string, Map<string, number>>;

const mk = (orderId: number, markNo: string) => `${orderId}|${markKey(markNo)}`;

export function buildMarkPriorityMap(rows: readonly MarkPriorityRow[]): MarkPriorityMap {
  const out: MarkPriorityMap = new Map();
  for (const r of rows) {
    if (!Number.isInteger(r.priority) || r.priority < 1) continue;
    const k = mk(r.orderId, r.markNo);
    const m = out.get(k) ?? new Map<string, number>();
    const s = priorityStageKey(r.stage) ?? '';
    m.set(s, Math.min(m.get(s) ?? Infinity, r.priority));
    out.set(k, m);
  }
  return out;
}

/**
 * Priority of a mark at a stage: the stage's own priority, else the all-stages priority, else null.
 * Without a stage (whole-mark view): the all-stages priority, else null.
 */
export function markPriorityAt(map: MarkPriorityMap | null | undefined, orderId: number, markNo: string, stage?: string | null): number | null {
  return markPriorityEntry(map, orderId, markNo, stage)?.priority ?? null;
}

/** As markPriorityAt, with where it came from: `stageOnly` = set for this stage, else the all-stages priority. */
export function markPriorityEntry(map: MarkPriorityMap | null | undefined, orderId: number, markNo: string, stage?: string | null): { priority: number; stageOnly: boolean } | null {
  const m = map?.get(mk(orderId, markNo));
  if (!m) return null;
  const s = priorityStageKey(stage ?? null);
  if (s !== null && m.has(s)) return { priority: m.get(s)!, stageOnly: true };
  return m.has('') ? { priority: m.get('')!, stageOnly: false } : null;
}

/** Highest (smallest) priority of a mark at any stage, null = none (machine plan / overview). */
export function bestMarkPriority(map: MarkPriorityMap | null | undefined, orderId: number, markNo: string): number | null {
  const m = map?.get(mk(orderId, markNo));
  if (!m || !m.size) return null;
  return Math.min(...m.values());
}

/** Compare two mark priorities: lower number first, no priority last. */
export const compareMarkPriority = (a: number | null | undefined, b: number | null | undefined) => (a ?? Infinity) - (b ?? Infinity) || 0;

/** Badge text: "P1" … ; null = no badge. */
export const markPriorityBadge = (p: number | null | undefined) => (p && p >= 1 ? `P${p}` : null);

/**
 * Stable sort by mark priority (priority 1 first, no priority last), the given order kept as the tie-breaker
 * (callers pass lists already sorted by order priority / due date).
 */
export function sortByMarkPriority<T>(items: readonly T[], prio: (t: T) => number | null | undefined): T[] {
  return items
    .map((t, i) => ({ t, i, p: prio(t) }))
    .sort((a, b) => compareMarkPriority(a.p, b.p) || a.i - b.i)
    .map((x) => x.t);
}

/** Marks of an inspection call / offer, de-duplicated, for the bulk "Priority 1" action. */
export function callMarks(lines: readonly { markNo: string | null }[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    const m = l.markNo?.trim();
    if (!m || seen.has(markKey(m))) continue;
    seen.add(markKey(m));
    out.push(m);
  }
  return out;
}
