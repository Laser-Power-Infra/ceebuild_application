// Random dimension checks (spec 7B): sample size from the pieces processed per IS 2500 Part 1,
// general inspection level II (normal, single sampling). The table itself is a master
// (`sampling_plan_rows`, seeded by the migration); the QAP quantum, when the QAP states one, overrides it.
// One marker dot per sampled piece; the sample no. is written only in the record.

export interface SamplingRow {
  lotFrom: number;
  lotTo: number | null;
  codeLetter: string;
  sampleSize: number;
}

export interface QapQuantum {
  /** Fixed number of pieces per lot (QAP "n pcs per lot"). */
  sampleQty?: number | null;
  /** One piece per this many pieces (QAP "1 per N"). */
  perPcs?: number | null;
}

export type SampleBasis = 'IS2500' | 'QAP_QTY' | 'QAP_PER' | 'ALL';

export interface SamplePlan {
  sampleSize: number;
  basis: SampleBasis;
  codeLetter: string | null;
  note: string;
}

/** Row of the IS 2500 table for a lot of `pcs` pieces, or null (no table / below the first row). */
export function codeRowFor(pcs: number, table: SamplingRow[]): SamplingRow | null {
  const sorted = [...table].sort((a, b) => a.lotFrom - b.lotFrom);
  for (const r of sorted) if (pcs >= r.lotFrom && (r.lotTo === null || pcs <= r.lotTo)) return r;
  return null;
}

/**
 * Sample size for `pcs` processed pieces. QAP quantum (fixed qty, else 1 per N) overrides IS 2500.
 * The sample never exceeds the lot; a lot smaller than the sample (or below the table) is checked 100 %.
 */
export function samplePlan(pcs: number, table: SamplingRow[], qap: QapQuantum = {}): SamplePlan {
  const n = Math.max(0, Math.floor(pcs));
  if (n === 0) return { sampleSize: 0, basis: 'ALL', codeLetter: null, note: 'No pieces processed.' };
  if (qap.sampleQty && qap.sampleQty > 0) {
    const s = Math.min(n, Math.floor(qap.sampleQty));
    return { sampleSize: s, basis: s >= n ? 'ALL' : 'QAP_QTY', codeLetter: null, note: `QAP quantum: ${qap.sampleQty} pcs per lot${s >= n ? ' (whole lot)' : ''}.` };
  }
  if (qap.perPcs && qap.perPcs > 0) {
    const s = Math.min(n, Math.max(1, Math.ceil(n / qap.perPcs)));
    return { sampleSize: s, basis: s >= n ? 'ALL' : 'QAP_PER', codeLetter: null, note: `QAP quantum: 1 per ${qap.perPcs} pcs.` };
  }
  const row = codeRowFor(n, table);
  if (!row) return { sampleSize: n, basis: 'ALL', codeLetter: null, note: 'Lot below the IS 2500 table – every piece checked.' };
  if (row.sampleSize >= n) return { sampleSize: n, basis: 'ALL', codeLetter: row.codeLetter, note: `IS 2500 code ${row.codeLetter}: sample ${row.sampleSize} ≥ lot – every piece checked.` };
  return { sampleSize: row.sampleSize, basis: 'IS2500', codeLetter: row.codeLetter, note: `IS 2500 Pt 1, level II, code ${row.codeLetter}: ${row.sampleSize} of ${n} pcs.` };
}

/**
 * Suggested piece positions (1-based, in the order the pieces come off the machine) spread over the lot,
 * so the sample is not taken only from the top. Deterministic for a seed.
 */
export function samplePositions(pcs: number, sampleSize: number, seed = 1): number[] {
  const n = Math.floor(pcs);
  const s = Math.min(n, Math.floor(sampleSize));
  if (s <= 0) return [];
  if (s >= n) return Array.from({ length: n }, (_, i) => i + 1);
  const step = n / s;
  let x = seed >>> 0 || 1;
  const rnd = () => {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    return x / 0x7fffffff;
  };
  const out: number[] = [];
  for (let i = 0; i < s; i++) {
    const from = Math.floor(i * step) + 1;
    const to = Math.max(from, Math.floor((i + 1) * step));
    out.push(from + Math.floor(rnd() * (to - from + 1)));
  }
  return out;
}

export interface Reading {
  param: string;
  nominal: number | null;
  plusTol: number | null;
  minusTol: number | null;
  actual: number | null;
}

/** A reading is in limit when nominal − minusTol ≤ actual ≤ nominal + plusTol. Missing data = null (not judged). */
export function readingOk(r: Reading): boolean | null {
  if (r.actual === null || r.nominal === null) return null;
  const lo = r.nominal - Math.abs(r.minusTol ?? 0);
  const hi = r.nominal + Math.abs(r.plusTol ?? 0);
  const eps = 1e-9;
  return r.actual >= lo - eps && r.actual <= hi + eps;
}

/** Sample OK = every judged reading in limit; null when nothing could be judged. */
export function sampleOk(readings: Reading[]): boolean | null {
  const v = readings.map(readingOk).filter((x): x is boolean => x !== null);
  if (!v.length) return null;
  return v.every(Boolean);
}

/** Check result: NOT_OK if any sample failed, PENDING while fewer samples than required are judged, else OK. */
export function checkResult(samples: { ok: boolean | null; dotMarked: boolean }[], sampleSize: number): 'OK' | 'NOT_OK' | 'PENDING' {
  if (samples.some((s) => s.ok === false)) return 'NOT_OK';
  const judged = samples.filter((s) => s.ok === true).length;
  return judged >= sampleSize && sampleSize > 0 ? 'OK' : 'PENDING';
}
