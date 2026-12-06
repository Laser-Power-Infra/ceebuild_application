// Satya's Summary page (spec 7A): six stock groups, the Total stock tile tree (group -> party -> order),
// the section list with Assigned / Ready / Divertible / Locked, reassignment rules by common part code
// and order-wise progress. Pure functions, tests in tests/satyaApp.test.ts.

export const STOCK_GROUPS = [
  { key: 'UNCUT_FREE', label: 'Uncut free', perOrder: false },
  { key: 'UNCUT_ASSIGNED', label: 'Uncut assigned', perOrder: true },
  { key: 'CUT_ASSIGNED', label: 'Cut assigned', perOrder: true },
  { key: 'READY', label: 'Ready', perOrder: true },
  { key: 'FOR_MODIFICATION', label: 'For modification', perOrder: true },
  { key: 'CUT_NOT_ASSIGNED', label: 'Cut not assigned', perOrder: false },
] as const;
export type StockGroup = (typeof STOCK_GROUPS)[number]['key'];
export const isStockGroup = (v: unknown): v is StockGroup => STOCK_GROUPS.some((g) => g.key === v);

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r0 = (n: number) => Math.round(n);

// ------------------------------------------------------------------ mark buckets

export const CUT_OPS = ['CROPPING', 'SHEARING'];

export interface MarkFacts {
  orderId: number;
  markNo: string;
  partCode: string | null;
  sectionKey: string | null;
  sectionLabel: string | null;
  lengthMm: number | null;
  bomQty: number;
  unitWtKg: number | null;
  /** Operations of the mark's route (cutting first), from its production cards; empty = cutting + marking. */
  route: string[];
  /** Pieces made per operation (production_entries). */
  made: Record<string, number>;
  /** Pieces rejected at stage inspection and not yet re-offered ("for modification"). */
  rejectedOpen: number;
  galvOut: number;
  galvIn: number;
  /** Post-galvanising checks passed (stage cards POST_GALV). */
  postChecked: number;
  /** Pieces offered for client inspection (inspection call lines, not cancelled). */
  offered: number;
}

export interface MarkBuckets {
  cut: number;
  marked: number;
  ready: number;
  forModification: number;
  cutAssigned: number;
}

export const cutDone = (m: Pick<MarkFacts, 'made'>) => CUT_OPS.reduce((a, op) => a + Math.max(0, m.made[op] ?? 0), 0);

/** Pieces of a mark by bucket. Ready follows the interim "ready" setting (galvanised [+ post-galv checks]). */
export function markBuckets(m: MarkFacts, readyDefinition: 'GALV_POST_CHECKED' | 'GALVANISED'): MarkBuckets {
  const cut = cutDone(m);
  const marked = Math.min(cut, Math.max(0, m.made.NUMBERING ?? 0));
  const readyRaw = readyDefinition === 'GALVANISED' ? m.galvIn : Math.min(m.postChecked, m.galvIn || m.postChecked);
  const ready = Math.min(cut, Math.max(0, readyRaw));
  const forModification = Math.min(Math.max(0, cut - ready), Math.max(0, m.rejectedOpen));
  return { cut, marked, ready, forModification, cutAssigned: Math.max(0, cut - ready - forModification) };
}

/** Shop stage the mark's work-in-progress pieces are at (for the section list). */
export function stageOf(m: MarkFacts, b: MarkBuckets): string {
  if (b.cut === 0) return 'Uncut';
  if (b.ready >= b.cut) return 'Ready';
  if (m.galvOut > m.galvIn) return 'At galvaniser';
  if (m.galvIn > 0) return 'Post-galvanising';
  const route = m.route.length ? m.route : ['CUT', 'NUMBERING'];
  for (const op of route) {
    if (CUT_OPS.includes(op) || op === 'CUT') continue;
    if ((m.made[op] ?? 0) < b.cut) return STAGE_OP_LABEL[op] ?? op;
  }
  return 'Stage inspection';
}

export const STAGE_OP_LABEL: Record<string, string> = {
  PUNCHING: 'Holing',
  DRILLING: 'Holing',
  NOTCHING: 'Notching',
  BENDING: 'Bending',
  WELDING: 'Welding',
  ANNEALING: 'Annealing',
  THREADING: 'Threading (outside)',
  NUMBERING: 'Marking / numbering',
};

// ------------------------------------------------------------------ reassignment

export interface ReassignTarget {
  orderId: number;
  poNumber: string;
  /** Mark of the receiving order that uses the same part code. */
  markNo: string;
  /** Pieces the receiving order still needs (uncut / uncovered). */
  openPcs: number;
}

/**
 * Reassignment rule (spec 7A): only to an order using the same common part code; cut pieces only if
 * marking is not done, or the mark no. also exists in the receiving order (else "Locked · marked").
 */
export function canReassign(a: { partCode: string | null; targetPartCode: string | null; marked: boolean; fromMark: string; toMark: string }): { ok: boolean; reason: string } {
  if (!a.partCode || !a.targetPartCode || a.partCode !== a.targetPartCode) return { ok: false, reason: 'Locked · no common part code' };
  if (a.marked && a.fromMark.trim().toUpperCase() !== a.toMark.trim().toUpperCase()) return { ok: false, reason: 'Locked · marked' };
  return { ok: true, reason: 'Divertible' };
}

/** Divertible / locked pieces of one row and the orders it can go to. */
export function classifyRow(row: { pcs: number; markedPcs: number; markNo: string; partCode: string | null }, targets: ReassignTarget[]): { divertible: number; locked: number; status: string; canGoTo: ReassignTarget[] } {
  if (row.pcs <= 0) return { divertible: 0, locked: 0, status: '–', canGoTo: [] };
  if (!row.partCode) return { divertible: 0, locked: row.pcs, status: 'Locked · no common part code', canGoTo: [] };
  const needing = targets.filter((t) => t.openPcs > 0);
  if (!needing.length) return { divertible: 0, locked: row.pcs, status: 'Locked · no order needs this part', canGoTo: [] };
  const unmarked = Math.max(0, row.pcs - row.markedPcs);
  const sameMark = needing.filter((t) => t.markNo.trim().toUpperCase() === row.markNo.trim().toUpperCase());
  const markedOk = sameMark.length ? Math.min(row.pcs - unmarked, sameMark.reduce((a, t) => a + t.openPcs, 0)) : 0;
  const unmarkedOk = Math.min(unmarked, needing.reduce((a, t) => a + t.openPcs, 0));
  const divertible = Math.min(row.pcs, unmarkedOk + markedOk);
  const canGoTo = unmarked > 0 ? needing : sameMark;
  const locked = row.pcs - divertible;
  const status = divertible === 0 ? (unmarked === 0 ? 'Locked · marked' : 'Locked') : locked > 0 ? `Divertible ${divertible} · ${locked} locked (marked)` : 'Divertible';
  return { divertible, locked, status, canGoTo };
}

// ------------------------------------------------------------------ tile tree

export interface StockItem {
  group: StockGroup;
  orderId: number | null;
  poNumber: string | null;
  party: string | null;
  kg: number;
  /** null = no rate known (value not counted). */
  valueRs: number | null;
}

export interface TreeNode {
  kg: number;
  valueRs: number | null;
  avgRsPerKg: number | null;
}
export interface OrderTile extends TreeNode {
  orderId: number;
  poNumber: string;
}
export interface PartyTile extends TreeNode {
  party: string;
  orders: OrderTile[];
}
export interface GroupTile extends TreeNode {
  key: StockGroup;
  label: string;
  perOrder: boolean;
  parties: PartyTile[];
}
export interface StockTree {
  total: TreeNode;
  groups: GroupTile[];
}

function node(items: StockItem[]): TreeNode {
  const kg = items.reduce((a, i) => a + i.kg, 0);
  const valued = items.filter((i) => i.valueRs !== null);
  const valueRs = valued.length ? valued.reduce((a, i) => a + (i.valueRs ?? 0), 0) : null;
  const valuedKg = valued.reduce((a, i) => a + i.kg, 0);
  return { kg: r3(kg), valueRs: valueRs === null ? null : r0(valueRs), avgRsPerKg: valueRs !== null && valuedKg > 0 ? Math.round((valueRs / valuedKg) * 100) / 100 : null };
}

/** Total stock -> six groups -> party -> order (weighted average Rs/kg = value / valued kg). */
export function buildStockTree(items: StockItem[]): StockTree {
  const live = items.filter((i) => i.kg > 0);
  return {
    total: node(live),
    groups: STOCK_GROUPS.map((g) => {
      const gi = live.filter((i) => i.group === g.key);
      const parties = new Map<string, StockItem[]>();
      if (g.perOrder) for (const i of gi) parties.set(i.party || '–', [...(parties.get(i.party || '–') ?? []), i]);
      return {
        key: g.key,
        label: g.label,
        perOrder: g.perOrder,
        ...node(gi),
        parties: [...parties]
          .map(([party, list]) => {
            const orders = new Map<number, StockItem[]>();
            for (const i of list) if (i.orderId !== null) orders.set(i.orderId, [...(orders.get(i.orderId) ?? []), i]);
            return {
              party,
              ...node(list),
              orders: [...orders].map(([orderId, l]) => ({ orderId, poNumber: l[0].poNumber ?? `#${orderId}`, ...node(l) })).sort((a, b) => b.kg - a.kg),
            };
          })
          .sort((a, b) => b.kg - a.kg),
      };
    }),
  };
}

/** Money removed (roles without money.view). */
export function stripTreeMoney(t: StockTree): StockTree {
  const z = <T extends TreeNode>(n: T): T => ({ ...n, valueRs: null, avgRsPerKg: null });
  return { total: z(t.total), groups: t.groups.map((g) => ({ ...z(g), parties: g.parties.map((p) => ({ ...z(p), orders: p.orders.map(z) })) })) };
}

/** Value of `kg` at `rate` (+ processing cost to date when the valuation setting adds it for processed stock). */
export function stockValue(kg: number, rateRsPerKg: number | null, processed: boolean, s: { valuation: 'RM_RATE' | 'RM_PLUS_PROCESSING'; processingRsPerKg: number }): number | null {
  if (rateRsPerKg === null || !Number.isFinite(rateRsPerKg)) return null;
  const add = processed && s.valuation === 'RM_PLUS_PROCESSING' ? s.processingRsPerKg : 0;
  return kg * (rateRsPerKg + add);
}

// ------------------------------------------------------------------ section list cards

export interface SectionRow {
  group: StockGroup;
  orderId: number | null;
  kg: number;
  divertibleKg: number;
  lockedKg: number;
}

/** Assigned / Ready / Divertible / Locked kg cards over the (filtered) section list. */
export function sectionCards(rows: SectionRow[]): { assignedKg: number; readyKg: number; divertibleKg: number; lockedKg: number } {
  const assigned = rows.filter((r) => r.orderId !== null);
  return {
    assignedKg: r3(assigned.reduce((a, r) => a + r.kg, 0)),
    readyKg: r3(rows.filter((r) => r.group === 'READY').reduce((a, r) => a + r.kg, 0)),
    divertibleKg: r3(assigned.reduce((a, r) => a + r.divertibleKg, 0)),
    lockedKg: r3(assigned.reduce((a, r) => a + r.lockedKg, 0)),
  };
}

// ------------------------------------------------------------------ progress

export interface OrderProgressIn {
  totalKg: number;
  fabricatedKg: number;
  galvanisedKg: number;
  dispatchedKg: number;
}

/** Order-wise progress: MT figures and % of the total (headline % = fabricated). */
export function orderProgress(p: OrderProgressIn) {
  const pct = (x: number) => (p.totalKg > 0 ? Math.min(100, Math.round((x / p.totalKg) * 1000) / 10) : 0);
  const mt = (x: number) => Math.round(x) / 1000;
  return {
    totalMt: mt(p.totalKg),
    fabricatedMt: mt(p.fabricatedKg),
    galvanisedMt: mt(p.galvanisedKg),
    dispatchedMt: mt(p.dispatchedKg),
    fabricatedPct: pct(p.fabricatedKg),
    galvanisedPct: pct(p.galvanisedKg),
    dispatchedPct: pct(p.dispatchedKg),
    progressPct: pct(p.fabricatedKg),
  };
}

// ---- Ageing of "Cut – not assigned" stock (stock mail 01-12-2026 19:45): older than CUT_UNASSIGNED_FLAG_DAYS
// (satya_settings, default 30) = flagged to Puja for a decision (reuse or scrap).
/** Whole days from the stock row's entry date (YYYY-MM-DD) to today (YYYY-MM-DD); never negative. */
export function stockAgeDays(entryDate: string, today: string): number {
  const d = Math.floor((Date.parse(`${today.slice(0, 10)}T00:00:00Z`) - Date.parse(`${entryDate.slice(0, 10)}T00:00:00Z`)) / 86400000);
  return Number.isFinite(d) ? Math.max(0, d) : 0;
}
/** Flagged for the reuse / scrap decision once the age is MORE than the setting. */
export const agedForDecision = (ageDays: number | null, flagDays: number) => ageDays !== null && ageDays > flagDays;
