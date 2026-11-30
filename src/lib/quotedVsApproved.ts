/**
 * Quoted vs approved drawing (Puja, consolidated list 30-11-2026, P2): after the PO, the item BOM the
 * offer was priced on (the docket item BOM behind the applied costing) is compared with the order's
 * BOM from the approved drawing (client BOM / drawing-capture BOM). Marks added / missing, section,
 * length and qty-per-set changes, weight per set, and the price impact:
 *   weight difference x quoted rate per kg  +  approved weight x (RM rate of new section - old section)
 * where the RM rates come from the Costing Master (cost_rates) on the quoted date. Nothing is
 * hard-coded: every rate is passed in. Pure (no I/O): server, script and tests (tests/quotedVsApproved.test.ts).
 */

import { drawingKey, norm } from './drawingmap/mapping';
import { splitMark } from './planning/jobSteps';

export interface QuotedLine {
  itemBomId: number;
  /** Structure / group name and its drawing no. (mixed BOM), else the BOM's drawing ref. */
  structure: string | null;
  drawingNo: string | null;
  markNo: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  /** Sets this line was quoted for (group sets, else the costing's sets). */
  sets: number | null;
}

export interface ApprovedPiece {
  id: number;
  markNo: string | null;
  /** Drawing no. from the BOM "Drawing" column (raw), when present. */
  drawingHint: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
}

export interface CompareInput {
  quoted: QuotedLine[];
  approved: ApprovedPiece[];
  /** GTP section master kg/m by section key (same master for both sides). */
  sectionKgm: Record<string, number>;
  /** Quoted selling rate Rs/kg per item BOM (applied costing, else the PO line's quoted rate). */
  quotedRatePerKg: Record<number, number | null>;
  /** RM rate Rs/kg by section key on the quoted date (Costing Master: size rate, else family rate). */
  rmRate: Record<string, number | null>;
}

export type DiffKind = 'ADDED' | 'MISSING' | 'SECTION' | 'LENGTH' | 'QTY' | 'SAME';

export interface CompareRow {
  key: string;
  drawingNo: string | null;
  mark: string;
  kinds: DiffKind[];
  quoted: { section: string | null; lengthMm: number | null; qtyPerSet: number | null; wtPerSetKg: number | null; sets: number | null } | null;
  approved: { section: string | null; lengthMm: number | null; qtyPerSet: number | null; wtPerSetKg: number | null; sets: number | null } | null;
  /** Approved minus quoted, over the sets (kg). */
  deltaKg: number;
  weightImpactRs: number | null;
  sectionRateImpactRs: number | null;
  itemBomId: number | null;
  note: string | null;
}

export interface DrawingTotal {
  drawingNo: string | null;
  quotedWtPerSetKg: number;
  approvedWtPerSetKg: number;
  diffKg: number;
}

export interface CompareResult {
  rows: CompareRow[];
  byDrawing: DrawingTotal[];
  counts: { added: number; missing: number; section: number; length: number; qty: number; same: number };
  quotedWtKg: number;
  approvedWtKg: number;
  deltaKg: number;
  quotedWtPerSetKg: number;
  approvedWtPerSetKg: number;
  weightImpactRs: number;
  sectionRateImpactRs: number;
  priceImpactRs: number;
  scopeDifference: boolean;
  priceDifference: boolean;
  /** Lines whose price impact could not be valued (no quoted rate / no RM rate). */
  unpriced: number;
  summary: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000 + 0;
const same = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-6);

/** Weight of one piece: GTP kg/m x length, else the line's kg/m x length, else its unit weight. */
export function pieceKg(l: { sectionKey: string | null; kgPerM: number | null; lengthMm: number | null; unitWtKg: number | null }, kgm: Record<string, number>): number | null {
  const k = (l.sectionKey ? kgm[l.sectionKey] : undefined) ?? l.kgPerM ?? null;
  if (k !== null && l.lengthMm) return (k * l.lengthMm) / 1000;
  return l.unitWtKg ?? null;
}

/** Mark without its drawing prefix / quotation prefix ("EPC-PD-2023-HT-011/R01" -> R01, "1.2-R01" -> R01). */
export function bareMark(mark: string | null | undefined): string {
  const m = norm(mark);
  const s = m.lastIndexOf('/');
  const x = s >= 0 ? m.slice(s + 1) : m;
  return x.replace(/^\d+(?:\.\d+)*-/, '');
}

interface Side {
  key: string;
  drawing: string;
  mark: string;
  drawingNo: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  unitKg: number | null;
  sets: number | null;
  itemBomId: number | null;
  lengths: Set<number>;
}

function addTo(map: Map<string, Side>, s: Omit<Side, 'key' | 'lengths'>) {
  const key = `${s.drawing}|${s.mark}`;
  const cur = map.get(key);
  if (!cur) {
    map.set(key, { ...s, key, lengths: new Set(s.lengthMm ? [s.lengthMm] : []) });
    return;
  }
  // The same mark on several rows (e.g. per site): quantities add up.
  cur.qtyPerSet = cur.qtyPerSet === null && s.qtyPerSet === null ? null : (cur.qtyPerSet ?? 0) + (s.qtyPerSet ?? 0);
  if (s.lengthMm) cur.lengths.add(s.lengthMm);
}

export function compareQuotedApproved(input: CompareInput): CompareResult {
  const kgm = input.sectionKgm;
  const q = new Map<string, Side>();
  for (const l of input.quoted) {
    // A structure quoted for 0 sets (mixed BOM) is not supplied: not part of the quoted scope.
    if (l.sets === 0) continue;
    const mark = bareMark(l.markNo) || `ROW:${norm(l.sectionKey)}:${l.lengthMm ?? ''}`;
    addTo(q, { drawing: drawingKey(l.drawingNo), mark, drawingNo: l.drawingNo, section: l.section, sectionKey: l.sectionKey, lengthMm: l.lengthMm, qtyPerSet: l.qtyPerSet, unitKg: pieceKg(l, kgm), sets: l.sets, itemBomId: l.itemBomId });
  }
  const a = new Map<string, Side>();
  for (const p of input.approved) {
    const s = p.markNo ? splitMark(p.markNo, p.lengthMm, p.drawingHint) : { drawingNo: p.drawingHint, mark: '' };
    const mark = bareMark(s.mark) || `ROW:${norm(p.sectionKey)}:${p.lengthMm ?? ''}`;
    const sets = p.sets ?? (p.totalQty !== null && p.qtyPerSet ? r3(p.totalQty / p.qtyPerSet) : null);
    const qps = p.qtyPerSet ?? (p.totalQty !== null && p.sets ? p.totalQty / p.sets : null);
    addTo(a, { drawing: drawingKey(s.drawingNo), mark, drawingNo: s.drawingNo, section: p.section, sectionKey: p.sectionKey, lengthMm: p.lengthMm, qtyPerSet: qps, unitKg: pieceKg(p, kgm), sets, itemBomId: null });
  }

  // Match approved -> quoted: same drawing + mark; else the mark alone when it is unique on both sides
  // (quoted BOM without a drawing no., or a drawing no. written differently).
  const byMarkQ = new Map<string, Side[]>();
  for (const s of q.values()) byMarkQ.set(s.mark, [...(byMarkQ.get(s.mark) ?? []), s]);
  const byMarkA = new Map<string, Side[]>();
  for (const s of a.values()) byMarkA.set(s.mark, [...(byMarkA.get(s.mark) ?? []), s]);
  const pairs: [Side | null, Side | null][] = [];
  const usedQ = new Set<string>();
  for (const s of a.values()) {
    let m = q.get(s.key) ?? null;
    if (!m && (byMarkQ.get(s.mark)?.length ?? 0) === 1 && (byMarkA.get(s.mark)?.length ?? 0) === 1) m = byMarkQ.get(s.mark)![0];
    if (m && usedQ.has(m.key)) m = null;
    if (m) usedQ.add(m.key);
    pairs.push([m, s]);
  }
  for (const s of q.values()) if (!usedQ.has(s.key)) pairs.push([s, null]);

  const rows: CompareRow[] = [];
  const counts = { added: 0, missing: 0, section: 0, length: 0, qty: 0, same: 0 };
  const byDrawing = new Map<string, DrawingTotal>();
  let quotedWtKg = 0;
  let approvedWtKg = 0;
  let weightImpactRs = 0;
  let sectionRateImpactRs = 0;
  let unpriced = 0;
  for (const [qs, as] of pairs) {
    const kinds: DiffKind[] = [];
    if (!qs) kinds.push('ADDED');
    else if (!as) kinds.push('MISSING');
    else {
      if (norm(qs.sectionKey ?? qs.section) !== norm(as.sectionKey ?? as.section)) kinds.push('SECTION');
      if (!same(qs.lengthMm, as.lengthMm)) kinds.push('LENGTH');
      if (!same(qs.qtyPerSet, as.qtyPerSet)) kinds.push('QTY');
      if (!kinds.length) kinds.push('SAME');
    }
    const qWt = qs && qs.unitKg !== null && qs.qtyPerSet !== null ? qs.unitKg * qs.qtyPerSet : qs ? null : 0;
    const aWt = as && as.unitKg !== null && as.qtyPerSet !== null ? as.unitKg * as.qtyPerSet : as ? null : 0;
    // Valued on the approved sets (the quantity supplied); a missing mark on the quoted sets.
    const sets = as?.sets ?? qs?.sets ?? 1;
    const deltaKg = qWt !== null && aWt !== null ? (aWt - qWt) * sets : 0;
    const itemBomId = qs?.itemBomId ?? null;
    const rate = itemBomId !== null ? (input.quotedRatePerKg[itemBomId] ?? null) : firstRate(input.quotedRatePerKg);
    let weightImpact: number | null = null;
    if ((qWt === null || aWt === null) && !kinds.includes('SAME')) unpriced++;
    else if (deltaKg !== 0) {
      if (rate !== null) weightImpact = r2(deltaKg * rate);
      else unpriced++;
    }
    let secImpact: number | null = null;
    if (kinds.includes('SECTION') && qs && as && aWt !== null) {
      const rq = qs.sectionKey ? (input.rmRate[qs.sectionKey] ?? null) : null;
      const ra = as.sectionKey ? (input.rmRate[as.sectionKey] ?? null) : null;
      if (rq !== null && ra !== null) secImpact = r2(aWt * sets * (ra - rq));
      else unpriced++;
    }
    for (const k of kinds) {
      if (k === 'ADDED') counts.added++;
      else if (k === 'MISSING') counts.missing++;
      else if (k === 'SECTION') counts.section++;
      else if (k === 'LENGTH') counts.length++;
      else if (k === 'QTY') counts.qty++;
      else counts.same++;
    }
    const drawingNo = as?.drawingNo ?? qs?.drawingNo ?? null;
    const dk = drawingKey(drawingNo);
    const d = byDrawing.get(dk) ?? { drawingNo, quotedWtPerSetKg: 0, approvedWtPerSetKg: 0, diffKg: 0 };
    d.quotedWtPerSetKg += qWt ?? 0;
    d.approvedWtPerSetKg += aWt ?? 0;
    byDrawing.set(dk, d);
    quotedWtKg += (qWt ?? 0) * (qs?.sets ?? sets);
    approvedWtKg += (aWt ?? 0) * sets;
    weightImpactRs += weightImpact ?? 0;
    sectionRateImpactRs += secImpact ?? 0;
    const notes: string[] = [];
    if (qs && qs.lengths.size > 1) notes.push(`quoted on ${qs.lengths.size} lengths`);
    if (as && as.lengths.size > 1) notes.push(`approved on ${as.lengths.size} lengths`);
    if ((qs && qs.unitKg === null) || (as && as.unitKg === null)) notes.push('weight not known (no kg/m)');
    const side = (s: Side | null, wt: number | null) => (s ? { section: s.section, lengthMm: s.lengthMm, qtyPerSet: s.qtyPerSet === null ? null : r3(s.qtyPerSet), wtPerSetKg: wt === null ? null : r3(wt), sets: s.sets } : null);
    rows.push({
      key: (as ?? qs)!.key,
      drawingNo,
      mark: (as ?? qs)!.mark,
      kinds,
      quoted: side(qs, qWt),
      approved: side(as, aWt),
      deltaKg: r3(deltaKg),
      weightImpactRs: weightImpact,
      sectionRateImpactRs: secImpact,
      itemBomId,
      note: notes.join('; ') || null,
    });
  }
  const order: Record<DiffKind, number> = { ADDED: 0, MISSING: 1, SECTION: 2, LENGTH: 3, QTY: 4, SAME: 5 };
  rows.sort((x, y) => order[x.kinds[0]] - order[y.kinds[0]] || String(x.drawingNo).localeCompare(String(y.drawingNo)) || x.mark.localeCompare(y.mark, undefined, { numeric: true }));
  const dts = [...byDrawing.values()].map((d) => ({ ...d, quotedWtPerSetKg: r3(d.quotedWtPerSetKg), approvedWtPerSetKg: r3(d.approvedWtPerSetKg), diffKg: r3(d.approvedWtPerSetKg - d.quotedWtPerSetKg) }));
  const scopeDifference = counts.added + counts.missing + counts.section + counts.length + counts.qty > 0;
  const priceImpactRs = r2(weightImpactRs + sectionRateImpactRs);
  // Any impact of a rupee or more is a price difference (rounded to the rupee; no tolerance assumed).
  const priceDifference = Math.abs(priceImpactRs) >= 1;
  const quotedWtPerSetKg = r3(dts.reduce((s, d) => s + d.quotedWtPerSetKg, 0));
  const approvedWtPerSetKg = r3(dts.reduce((s, d) => s + d.approvedWtPerSetKg, 0));
  const parts = [
    counts.added && `${counts.added} mark(s) added`,
    counts.missing && `${counts.missing} missing`,
    counts.section && `${counts.section} section change(s)`,
    counts.length && `${counts.length} length change(s)`,
    counts.qty && `${counts.qty} qty change(s)`,
  ].filter(Boolean);
  return {
    rows,
    byDrawing: dts,
    counts,
    quotedWtKg: r3(quotedWtKg),
    approvedWtKg: r3(approvedWtKg),
    deltaKg: r3(approvedWtKg - quotedWtKg),
    quotedWtPerSetKg,
    approvedWtPerSetKg,
    weightImpactRs: r2(weightImpactRs),
    sectionRateImpactRs: r2(sectionRateImpactRs),
    priceImpactRs,
    scopeDifference,
    priceDifference,
    unpriced,
    summary: parts.length ? parts.join(', ') : 'Approved drawing BOM matches the quoted BOM',
  };
}

function firstRate(m: Record<number, number | null>): number | null {
  for (const v of Object.values(m)) if (v !== null && v !== undefined) return v;
  return null;
}
