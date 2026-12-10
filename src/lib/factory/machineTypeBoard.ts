// Orders on machines – machine-type tiles (backlog 3.3, Puja 08-12-2026, Production plan & machines Part B). Pure.
//
// - One tile per machine type (machines master `operation`): machines, production orders with open card lines of
//   that type, pcs open, load of the next 5 working days (machine plan – next 5 days).
// - A tile lists the open card lines of its type (one row per card + order) with the section -> machine mapping
//   (section_machine_map), used as the default machine when cards are generated.
// - Badges: "PO awaited – advance processing" (PO no. starts with "PO AWAITED"), "Short supply" (BOM description).
// Tests: tests/machineTypeBoard.test.ts.

import { OPERATIONS, OPERATION_LABELS, isOperation, type Operation } from '@/lib/planning/machines';
import { CUT_STAGES } from '@/lib/planning/prodStages';

export const PO_AWAITED_BADGE = 'PO awaited – advance processing';
export const SHORT_SUPPLY_BADGE = 'Short supply';

/** Order booked before the client's PO (po_number "PO AWAITED – …"). */
export const isPoAwaited = (po: string | null | undefined) => /^\s*PO\s*AWAITED/i.test(po ?? '');
/** BOM line marked short supply ("Added later – short supply (not yet supplied)"). */
export const isShortSupply = (text: string | null | undefined) => /short[\s-]*supply/i.test(text ?? '');

export type BoardFilter = 'all' | 'awaited' | 'short';
export const boardFilter = (v: string | null | undefined): BoardFilter => (v === 'awaited' || v === 'short' ? v : 'all');

export const typeLabel = (t: string) => (isOperation(t) ? OPERATION_LABELS[t] : t.charAt(0) + t.slice(1).toLowerCase());
/** Machine type from the URL (?type=cropping) -> CROPPING, null when not a type. */
export const boardType = (v: string | null | undefined): Operation | null => {
  const t = String(v ?? '').trim().toUpperCase();
  return isOperation(t) && t !== 'OTHER' ? t : null;
};
/** Machine types in shop order (master operation order). */
export const sortTypes = (types: Iterable<string>) => [...new Set(types)].sort((a, b) => OPERATIONS.indexOf(a as Operation) - OPERATIONS.indexOf(b as Operation) || a.localeCompare(b));

export const mapKey = (sectionKey: string, type: string) => `${sectionKey.trim().toUpperCase()}|${type.trim().toUpperCase()}`;

/** Load of one machine type over the next days: mean of its machines' (planned + left after the last day) ÷ capacity. */
export function typeLoadPct(machines: { cells: { load: number; cap: number }[]; after: { load: number } }[]): number | null {
  const pcts: number[] = [];
  for (const m of machines) {
    const cap = m.cells.reduce((t, c) => t + (c.cap > 0 ? c.cap : 0), 0);
    if (cap <= 0) continue;
    const load = m.cells.reduce((t, c) => t + Math.max(0, c.load), 0) + Math.max(0, m.after.load);
    pcts.push((load / cap) * 100);
  }
  return pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;
}

export const loadTone = (pct: number | null) => (pct === null ? 'slate' : pct > 100 ? 'red' : pct >= 85 ? 'amber' : 'green');

/** One open card line for one stage (machine type) of its route. */
export interface TypeLine {
  type: string;
  cardId: number;
  cardNo: string;
  planId: number;
  planNo: string;
  planStatus: string;
  cardDate: string;
  validated: boolean;
  orderId: number;
  po: string;
  client: string | null;
  sectionKey: string;
  sectionLabel: string;
  markNo: string;
  pcsOpen: number;
  machineCode: string | null;
  shortSupply: boolean;
}

/** Row on the type list: one card + order. */
export interface BoardRow extends Omit<TypeLine, 'markNo' | 'shortSupply'> {
  key: string;
  marks: string[];
  poAwaited: boolean;
  shortSupply: boolean;
}

/** Pieces still open at a stage: planned less made (cutting counts both cut operations). */
export function openAtStage(planned: number, op: string, made: Map<string, number>): number {
  const done = CUT_STAGES.includes(op as Operation) ? CUT_STAGES.reduce((t, c) => t + (made.get(c) ?? 0), 0) : (made.get(op) ?? 0);
  return Math.max(0, planned - done);
}

export function groupRows(lines: TypeLine[]): BoardRow[] {
  const by = new Map<string, BoardRow>();
  for (const l of lines) {
    const key = `${l.type}|${l.cardId}|${l.orderId}`;
    const r = by.get(key);
    if (r) {
      if (!r.marks.includes(l.markNo)) r.marks.push(l.markNo);
      r.pcsOpen += l.pcsOpen;
      r.shortSupply ||= l.shortSupply;
      continue;
    }
    const { markNo, ...rest } = l;
    by.set(key, { ...rest, key, marks: [markNo], poAwaited: isPoAwaited(l.po) });
  }
  return [...by.values()].sort((a, b) => a.cardDate.localeCompare(b.cardDate) || a.cardNo.localeCompare(b.cardNo) || a.po.localeCompare(b.po));
}

export const filterRows = (rows: BoardRow[], f: BoardFilter) => (f === 'awaited' ? rows.filter((r) => r.poAwaited) : f === 'short' ? rows.filter((r) => r.shortSupply) : rows);

export interface TypeTile {
  type: string;
  label: string;
  machines: number;
  orders: number;
  pcsOpen: number;
  loadPct: number | null;
}

export function typeTiles(types: string[], machinesOf: Map<string, number>, rows: BoardRow[], loadOf: Map<string, number | null>): TypeTile[] {
  return sortTypes(types).map((type) => {
    const rs = rows.filter((r) => r.type === type);
    return { type, label: typeLabel(type), machines: machinesOf.get(type) ?? 0, orders: new Set(rs.map((r) => r.orderId)).size, pcsOpen: rs.reduce((t, r) => t + r.pcsOpen, 0), loadPct: loadOf.get(type) ?? null };
  });
}

/** Open sections whose stages have no machine chosen yet (only types that have a machine in the master). */
export function unmappedSections(open: { sectionKey: string; ops: string[]; pcs: number }[], mapped: Set<string>, typesWithMachines: Set<string>) {
  const out: { sectionKey: string; missing: string[]; pcs: number }[] = [];
  const by = new Map<string, { sectionKey: string; ops: Set<string>; pcs: number }>();
  for (const s of open) {
    const k = s.sectionKey.trim().toUpperCase();
    if (!k) continue;
    const x = by.get(k) ?? { sectionKey: k, ops: new Set<string>(), pcs: 0 };
    for (const o of s.ops) x.ops.add(o.toUpperCase());
    x.pcs = Math.max(x.pcs, s.pcs);
    by.set(k, x);
  }
  for (const s of by.values()) {
    const missing = sortTypes([...s.ops].filter((t) => typesWithMachines.has(t) && !mapped.has(mapKey(s.sectionKey, t))));
    if (missing.length) out.push({ sectionKey: s.sectionKey, missing, pcs: s.pcs });
  }
  return out.sort((a, b) => b.pcs - a.pcs || a.sectionKey.localeCompare(b.sectionKey));
}

/** Default machine of a card operation: the mapped machine of the section (when it does that stage), else null. */
export function mappedMachine<M extends { id: number; operation: string }>(sectionKey: string, op: string, map: Map<string, number>, machines: M[]): M | null {
  const id = map.get(mapKey(sectionKey, op));
  return id ? (machines.find((m) => m.id === id && m.operation === op) ?? null) : null;
}
