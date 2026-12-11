// Already cut pieces netted off the RM indent (Puja 11-12-2026: "Order OZ26D08-001 … re-run the indent job for this
// order. Generate the primary indent net of stock already cut (2.5 MT cut). Show line-wise: section, length, required,
// from stock, already cut, to buy"). Pure part – tests/alreadyCutIndent.test.ts; the data side is cutPiecesByMark
// (src/modules/production/server/cutSoFar.ts – the same count the daily plan / openDemand uses) + planOrderIndent
// (src/modules/rm/server/indents.ts).
//  - Already cut of a mark = pieces booked at cutting to the order + mark (production_entries CROPPING / SHEARING:
//    production-card lines, bar-card splits, cutting jobs, mapped manual entries, reassigned pieces, and the "From
//    stock" entries of approved cut pieces / finished parts) LESS the pieces of that mark already netted another way
//    (approved stock allocations + pieces nested on received bars given to the order) – counted once, never below 0.
//  - Netted off the BOM pieces left after that netting, per mark in BOM order (as the daily plan books a mark's cut
//    pieces against its BOM lines), never below 0; the rest is planned on store stock / new bars as before.
//  - Line-wise balance per section + cut length: required (BOM) = from stock + already cut + to buy.
//  - Applies when a primary indent is generated / re-generated; an issued indent is never changed.

import type { BarPattern, PlanPiece } from '@/lib/planning/cutting';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const kgOf = (lengthMm: number, kgPerM: number, pcs: number) => r3((lengthMm / 1000) * kgPerM * pcs);

/** Mark key of the cut count: upper(btrim(mark_no)) – the BOM pieces of the indent use the same (trim + upper). */
export const cutMarkKey = (m: string | null | undefined) => String(m ?? '').trim().toUpperCase();

/** Pieces of one mark + cut length already cut for the order and netted off the indent (stored on the plan). */
export interface AlreadyCutLine {
  markNo: string;
  sectionKey: string;
  sectionLabel?: string | null;
  lengthMm: number;
  pcs: number;
  kg: number;
}

/**
 * Net the already-cut pieces off the order's pieces. `cutByMark` = pieces cut per mark (cutMarkKey), `nettedOther` =
 * pieces of each mark already netted as from stock (approved allocations, received bars) – those are counted once.
 */
export function netAlreadyCut<P extends PlanPiece>(
  pieces: P[],
  cutByMark: Map<string, number>,
  nettedOther: { markNo: string; pcs: number }[],
  kgPerM: (sectionKey: string) => number,
  labelOf: (sectionKey: string) => string | null = () => null,
): { pieces: P[]; cut: AlreadyCutLine[] } {
  const other = new Map<string, number>();
  for (const n of nettedOther) other.set(cutMarkKey(n.markNo), (other.get(cutMarkKey(n.markNo)) ?? 0) + Math.max(0, n.pcs));
  const left = new Map<string, number>();
  for (const [k, pcs] of cutByMark) left.set(cutMarkKey(k), (left.get(cutMarkKey(k)) ?? 0) + pcs);
  for (const [k, pcs] of left) left.set(k, Math.max(0, Math.floor(pcs) - (other.get(k) ?? 0)));
  const got = new Map<string, AlreadyCutLine>();
  const out: P[] = [];
  for (const p of pieces) {
    const k = cutMarkKey(p.markNo);
    const avail = left.get(k) ?? 0;
    const n = Math.max(0, Math.min(avail, p.qty));
    if (n > 0) {
      left.set(k, avail - n);
      const gk = `${p.sectionKey}|${k}|${p.lengthMm}`;
      const g = got.get(gk) ?? { markNo: p.markNo, sectionKey: p.sectionKey, sectionLabel: labelOf(p.sectionKey), lengthMm: p.lengthMm, pcs: 0, kg: 0 };
      g.pcs += n;
      g.kg = kgOf(g.lengthMm, kgPerM(g.sectionKey), g.pcs);
      got.set(gk, g);
    }
    if (p.qty - n > 0) out.push(n ? { ...p, qty: p.qty - n } : p);
  }
  return { pieces: out, cut: [...got.values()] };
}

/** "A1 1200 mm × 20, A2 900 mm × 8" */
export function alreadyCutText(lines: Pick<AlreadyCutLine, 'markNo' | 'lengthMm' | 'pcs'>[]): string {
  return lines.map((l) => `${l.markNo} ${l.lengthMm} mm × ${l.pcs}`).join(', ');
}

/** Warning on the indent (next to the "From stock" one). */
export function alreadyCutWarning(lines: AlreadyCutLine[]): string | null {
  const used = lines.filter((l) => l.pcs > 0);
  if (!used.length) return null;
  const pcs = used.reduce((a, l) => a + l.pcs, 0);
  const kg = r3(used.reduce((a, l) => a + l.kg, 0));
  return `Already cut: ${alreadyCutText(used)} – ${pcs} pcs / ${(kg / 1000).toFixed(3)} MT cut for this order (cutting entries booked to the order and mark; pieces already under From stock / received bars counted once) – netted off this indent.`;
}

/** Pieces of the already-cut lines per mark (R96 indent check: the indent need only make the rest). */
export function alreadyCutByMark(lines: Pick<AlreadyCutLine, 'markNo' | 'pcs'>[] | undefined): { markNo: string; pcs: number }[] {
  return (lines ?? []).map((l) => ({ markNo: l.markNo, pcs: l.pcs }));
}

// ---------------------------------------------------------------- line-wise balance

export interface BalanceRow {
  key: string;
  sectionKey: string;
  sectionLabel: string;
  /** Cut (piece) length, mm. */
  lengthMm: number;
  marks: string[];
  requiredPcs: number;
  fromStockPcs: number;
  alreadyCutPcs: number;
  toBuyPcs: number;
  requiredKg: number;
  fromStockKg: number;
  alreadyCutKg: number;
  toBuyKg: number;
}

export interface BalanceInput {
  /** The indent's bar patterns: store stock (lineType STOCK) = from stock, every other bar = to buy. */
  patterns: Pick<BarPattern, 'sectionKey' | 'sectionLabel' | 'lineType' | 'count' | 'cuts'>[];
  /** Approved stock allocations netted off before planning. */
  fromStock?: { markNo: string; lengthMm: number; pcs: number; sectionKey: string | null }[];
  /** Received bars given to the order: the pieces nested on them. */
  received?: { sectionKey: string; sectionLabel?: string | null; pieces: { markNo: string; lengthMm: number; pcs: number }[] }[];
  alreadyCut?: Pick<AlreadyCutLine, 'markNo' | 'sectionKey' | 'lengthMm' | 'pcs'>[];
  kgPerM: Record<string, number>;
  labels?: Record<string, string>;
}

/**
 * Line-wise (section + cut length) piece balance of one indent: required = from stock (approved allocations, received
 * bars, store stock nested by the planner) + already cut + to buy (pieces on new bars). Required is the sum, so the
 * identity always holds; it equals the BOM pieces of the plan.
 */
export function pieceBalance(i: BalanceInput): BalanceRow[] {
  const label = new Map<string, string>(Object.entries(i.labels ?? {}));
  const secOf = new Map<string, string>();
  const rows = new Map<string, BalanceRow>();
  const add = (sectionKey: string, markNo: string, lengthMm: number, pcs: number, what: 'fromStock' | 'alreadyCut' | 'toBuy') => {
    if (!(pcs > 0)) return;
    const k = `${sectionKey}|${lengthMm}`;
    const r = rows.get(k) ?? { key: k, sectionKey, sectionLabel: '', lengthMm, marks: [], requiredPcs: 0, fromStockPcs: 0, alreadyCutPcs: 0, toBuyPcs: 0, requiredKg: 0, fromStockKg: 0, alreadyCutKg: 0, toBuyKg: 0 };
    if (!r.marks.includes(markNo)) r.marks.push(markNo);
    if (what === 'fromStock') r.fromStockPcs += pcs;
    else if (what === 'alreadyCut') r.alreadyCutPcs += pcs;
    else r.toBuyPcs += pcs;
    rows.set(k, r);
  };
  for (const p of i.patterns) {
    if (!label.has(p.sectionKey) && p.sectionLabel) label.set(p.sectionKey, p.sectionLabel);
    for (const c of p.cuts) {
      secOf.set(`${cutMarkKey(c.markNo)}|${c.lengthMm}`, p.sectionKey);
      add(p.sectionKey, c.markNo, c.lengthMm, Math.max(0, p.count), p.lineType === 'STOCK' ? 'fromStock' : 'toBuy');
    }
  }
  for (const u of i.received ?? []) {
    if (!label.has(u.sectionKey) && u.sectionLabel) label.set(u.sectionKey, u.sectionLabel);
    for (const p of u.pieces) {
      secOf.set(`${cutMarkKey(p.markNo)}|${p.lengthMm}`, u.sectionKey);
      add(u.sectionKey, p.markNo, p.lengthMm, p.pcs, 'fromStock');
    }
  }
  for (const c of i.alreadyCut ?? []) {
    secOf.set(`${cutMarkKey(c.markNo)}|${c.lengthMm}`, c.sectionKey);
    add(c.sectionKey, c.markNo, c.lengthMm, c.pcs, 'alreadyCut');
  }
  for (const f of i.fromStock ?? []) add(f.sectionKey ?? secOf.get(`${cutMarkKey(f.markNo)}|${f.lengthMm}`) ?? '', f.markNo, f.lengthMm, f.pcs, 'fromStock');
  return [...rows.values()]
    .map((r) => {
      const kgm = i.kgPerM[r.sectionKey] ?? 0;
      const requiredPcs = r.fromStockPcs + r.alreadyCutPcs + r.toBuyPcs;
      return {
        ...r,
        sectionLabel: label.get(r.sectionKey) ?? (r.sectionKey || '–'),
        marks: [...r.marks].sort(),
        requiredPcs,
        requiredKg: kgOf(r.lengthMm, kgm, requiredPcs),
        fromStockKg: kgOf(r.lengthMm, kgm, r.fromStockPcs),
        alreadyCutKg: kgOf(r.lengthMm, kgm, r.alreadyCutPcs),
        toBuyKg: kgOf(r.lengthMm, kgm, r.toBuyPcs),
      };
    })
    .sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || b.lengthMm - a.lengthMm);
}

/** Totals of balance rows (pcs, kg). */
export function balanceTotals(rows: Pick<BalanceRow, 'requiredPcs' | 'fromStockPcs' | 'alreadyCutPcs' | 'toBuyPcs' | 'requiredKg' | 'fromStockKg' | 'alreadyCutKg' | 'toBuyKg'>[]) {
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
  return {
    requiredPcs: sum((r) => r.requiredPcs),
    fromStockPcs: sum((r) => r.fromStockPcs),
    alreadyCutPcs: sum((r) => r.alreadyCutPcs),
    toBuyPcs: sum((r) => r.toBuyPcs),
    requiredKg: r3(sum((r) => r.requiredKg)),
    fromStockKg: r3(sum((r) => r.fromStockKg)),
    alreadyCutKg: r3(sum((r) => r.alreadyCutKg)),
    toBuyKg: r3(sum((r) => r.toBuyKg)),
  };
}

export const BALANCE_EXCEL_HEAD = ['Section', 'Cut length (mm)', 'Marks', 'Required (pcs)', 'From stock (pcs)', 'Already cut (pcs)', 'To buy (pcs)', 'Required (kg)', 'From stock (kg)', 'Already cut (kg)', 'To buy (kg)'] as const;

export function balanceExcelRow(r: BalanceRow): (string | number)[] {
  return [r.sectionLabel, r.lengthMm, r.marks.join(', '), r.requiredPcs, r.fromStockPcs, r.alreadyCutPcs, r.toBuyPcs, r.requiredKg, r.fromStockKg, r.alreadyCutKg, r.toBuyKg];
}
