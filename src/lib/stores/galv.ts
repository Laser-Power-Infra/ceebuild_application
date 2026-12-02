// Galvanising challan details (Puja 01-12-2026, spec 7B "Galvanising"). Extends src/lib/registers/galvLots.ts.
// Pure rules, unit-tested in tests/stores.test.ts.
//
//  - Zinc goes out WITH the material on the same OUT challan: zinc norm by thickness band (galv_zinc_norms,
//    editable, effective-dated), zinc sent typed on the challan -> zinc ledger (zinc_issues row, ref the challan).
//  - Outside weighbridge out and in (kg + slip no.); own vehicle flag (capacity from stores_settings, 1.5 MT default).
//  - Receipt (IN) by section type -> size -> length of ONLY what was sent (balance per group), search by mark,
//    mixed entry (one IN challan may return several OUT challans' items).
//  - DFT / adhesion / visual on an automatic sample (IS 2500 Pt 1, general level II, from the pieces received);
//    minimum DFT per thickness band from the same norm master. NABL stripping / Preece not required generally.

export interface ZincNorm {
  thkFromMm: number;
  /** null = no upper bound */
  thkToMm: number | null;
  /** zinc kg per 100 kg black steel (%) */
  zincPct: number;
  /** minimum local mean coating thickness (µm) for this band */
  minDftUm: number | null;
  effectiveFrom: string;
}

/** Norm in force for a thickness on a date (latest effective_from <= date in the band). */
export function zincNormFor(thkMm: number, norms: ZincNorm[], date: string): ZincNorm | null {
  const inBand = norms.filter((n) => n.effectiveFrom <= date && thkMm >= n.thkFromMm && (n.thkToMm === null || thkMm < n.thkToMm));
  return inBand.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.thkFromMm - a.thkFromMm)[0] ?? null;
}

/** Thickness (mm) from a section label: "ISA 50x50x6" -> 6, "Flat 25x3" -> 3, "ISMC 100" -> null, "PL 10" -> 10. */
export function thicknessOf(label: string | null | undefined): number | null {
  const s = String(label ?? '').toUpperCase().replace(/\s+/g, '');
  const tri = s.match(/(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)/);
  if (tri) return Number(tri[3]);
  const two = s.match(/(?:FLAT|FL|F)(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)/);
  if (two) return Number(two[2]);
  const pl = s.match(/^(?:PL|PLATE)(\d+(?:\.\d+)?)/);
  if (pl) return Number(pl[1]);
  return null;
}

export interface ChallanItem {
  id?: number;
  sectionType: string;
  size: string;
  lengthMm: number | null;
  markNo: string | null;
  pieces: number;
  weightKg: number | null;
  /** IN items: OUT item returned. */
  outItemId?: number | null;
}

/** Zinc required by the norm for the black items of an OUT challan, with a line per band. */
export function zincNormKg(items: ChallanItem[], norms: ZincNorm[], date: string, fallbackPct: number | null): { kg: number; unknownKg: number; lines: { size: string; kg: number; pct: number | null }[] } {
  let kg = 0;
  let unknownKg = 0;
  const lines: { size: string; kg: number; pct: number | null }[] = [];
  for (const it of items) {
    const w = it.weightKg ?? 0;
    const thk = thicknessOf(it.size);
    const n = thk === null ? null : zincNormFor(thk, norms, date);
    const pct = n?.zincPct ?? fallbackPct;
    if (pct === null) unknownKg += w;
    else kg += (w * pct) / 100;
    lines.push({ size: it.size, kg: w, pct });
  }
  return { kg: Math.round(kg * 1000) / 1000, unknownKg: Math.round(unknownKg * 1000) / 1000, lines };
}

/** Weighbridge vs challan: difference kg and % of the challan weight. */
export function weighbridgeDiff(challanKg: number | null, bridgeKg: number | null): { diffKg: number | null; diffPct: number | null } {
  if (challanKg === null || bridgeKg === null || !challanKg) return { diffKg: null, diffPct: null };
  const d = bridgeKg - challanKg;
  return { diffKg: Math.round(d * 1000) / 1000, diffPct: Math.round((d / challanKg) * 10000) / 100 };
}

/** Trips of the own vehicle needed for a weight (capacity from settings). */
export const ownVehicleTrips = (kg: number, capacityKg: number) => (capacityKg > 0 ? Math.ceil(Math.max(0, kg) / capacityKg) : null);

export interface SentGroup {
  sectionType: string;
  size: string;
  lengthMm: number | null;
  sentPcs: number;
  receivedPcs: number;
  balancePcs: number;
  marks: string[];
  outItemIds: number[];
}

/** Section type -> size -> length tree of what was sent and what is still to come back. */
export function sentTree(out: ChallanItem[], back: ChallanItem[]): SentGroup[] {
  const recd = new Map<number, number>();
  for (const b of back) if (b.outItemId) recd.set(b.outItemId, (recd.get(b.outItemId) ?? 0) + b.pieces);
  const by = new Map<string, SentGroup>();
  for (const o of out) {
    const k = `${o.sectionType}|${o.size}|${o.lengthMm ?? ''}`;
    if (!by.has(k)) by.set(k, { sectionType: o.sectionType, size: o.size, lengthMm: o.lengthMm, sentPcs: 0, receivedPcs: 0, balancePcs: 0, marks: [], outItemIds: [] });
    const g = by.get(k)!;
    g.sentPcs += o.pieces;
    g.receivedPcs += o.id ? (recd.get(o.id) ?? 0) : 0;
    if (o.markNo && !g.marks.includes(o.markNo)) g.marks.push(o.markNo);
    if (o.id) g.outItemIds.push(o.id);
  }
  return [...by.values()]
    .map((g) => ({ ...g, balancePcs: g.sentPcs - g.receivedPcs }))
    .sort((a, b) => a.sectionType.localeCompare(b.sectionType) || a.size.localeCompare(b.size, undefined, { numeric: true }) || (a.lengthMm ?? 0) - (b.lengthMm ?? 0));
}

/** Search the sent items by mark (case-insensitive, prefix or contains). */
export const searchByMark = (items: ChallanItem[], q: string) => {
  const s = q.trim().toUpperCase();
  return s ? items.filter((i) => String(i.markNo ?? '').toUpperCase().includes(s)) : items;
};

/** IN items must refer to an OUT item and never exceed its balance (only what was sent comes back). */
export function checkReceipt(out: (ChallanItem & { id: number })[], already: ChallanItem[], incoming: ChallanItem[]): string[] {
  const errs: string[] = [];
  const bal = new Map(out.map((o) => [o.id, o.pieces]));
  for (const a of already) if (a.outItemId) bal.set(a.outItemId, (bal.get(a.outItemId) ?? 0) - a.pieces);
  incoming.forEach((i, n) => {
    if (!i.outItemId || !bal.has(i.outItemId)) return void errs.push(`Line ${n + 1}: not on a galvanising OUT challan – only what was sent can be received.`);
    const left = bal.get(i.outItemId)!;
    if (i.pieces > left) errs.push(`Line ${n + 1}: ${i.pieces} pcs but only ${left} pcs are still at the galvaniser.`);
    bal.set(i.outItemId, left - i.pieces);
  });
  return errs;
}

// IS 2500 (Part 1) / ISO 2859-1 general inspection level II: lot size -> sample size code letter -> n.
const IS2500_L2: [maxLot: number, n: number][] = [
  [8, 2], [15, 3], [25, 5], [50, 8], [90, 13], [150, 20], [280, 32], [500, 50], [1200, 80], [3200, 125], [10000, 200], [35000, 315], [150000, 500], [500000, 800], [Infinity, 1250],
];
/** Sample size for a lot (IS 2500 Pt 1, level II); never more than the lot. */
export function sampleSize(lotPcs: number): number {
  if (lotPcs <= 0) return 0;
  const n = IS2500_L2.find(([max]) => lotPcs <= max)![1];
  return Math.min(n, lotPcs);
}

export interface SampleReading {
  pieceNo: number;
  dftUm: number[];
  adhesionOk: boolean | null;
  visualOk: boolean | null;
}
/** Sample result: PASS / FAIL / INCOMPLETE (fewer pieces than the sample size or an unanswered check). */
export function sampleResult(readings: SampleReading[], required: number, minDftUm: number | null): { result: 'PASS' | 'FAIL' | 'INCOMPLETE'; reasons: string[]; meanDft: number | null } {
  const reasons: string[] = [];
  const all = readings.flatMap((r) => r.dftUm).filter((x) => Number.isFinite(x));
  const meanDft = all.length ? Math.round((all.reduce((s, x) => s + x, 0) / all.length) * 10) / 10 : null;
  for (const r of readings) {
    const m = r.dftUm.length ? r.dftUm.reduce((s, x) => s + x, 0) / r.dftUm.length : null;
    if (minDftUm !== null && m !== null && m < minDftUm) reasons.push(`Piece ${r.pieceNo}: DFT ${Math.round(m)} µm < ${minDftUm} µm`);
    if (r.adhesionOk === false) reasons.push(`Piece ${r.pieceNo}: adhesion failed`);
    if (r.visualOk === false) reasons.push(`Piece ${r.pieceNo}: visual failed`);
  }
  if (reasons.length) return { result: 'FAIL', reasons, meanDft };
  const incomplete = readings.length < required || readings.some((r) => !r.dftUm.length || r.adhesionOk === null || r.visualOk === null);
  if (incomplete) return { result: 'INCOMPLETE', reasons: [`${readings.length} of ${required} sample piece(s) recorded`], meanDft };
  return { result: 'PASS', reasons: [], meanDft };
}
