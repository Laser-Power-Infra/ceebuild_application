// Galvanising receive drill (template FAC-01 "level-by-level receive drill", 03-12-2026 r4).
// Pure step computations for /factory/galvanising/receive, unit-tested in tests/galvDrill.test.ts.
//
//  Step 1  pick the open lot (OUT challan, lot no. G-nn) and the galvaniser's IN challan.
//  Step 2  drill section type -> size -> length: sent pcs / kg vs received so far, enter received pcs per length
//          (allocated over the marks of that length, oldest OUT item first).
//  Step 3  weigh: received galv kg vs the black kg of those pieces -> pick-up % (band from tmpl_settings) and
//          zinc picked up vs the norm by thickness (> tmpl_settings.zinc_norm_tol_pct = red).
//  Step 4  Accept / Short / Reject with reason. Posting goes through the existing receive (addChallanItems)
//          and lot link (addLotLink) – no business logic is duplicated here.

import { pickupBand, zincVsNorm } from '../tmpl/rules';
import { zincNormKg, type ChallanItem, type ZincNorm } from './galv';

export interface DrillItem {
  /** OUT item id */
  id: number;
  sectionType: string;
  size: string;
  lengthMm: number | null;
  markNo: string | null;
  pieces: number;
  weightKg: number | null;
  /** pieces already received back (all IN challans) */
  receivedPcs: number;
}

export interface DrillLeaf {
  key: string;
  lengthMm: number | null;
  sentPcs: number;
  sentKg: number | null;
  receivedPcs: number;
  balancePcs: number;
  items: (DrillItem & { balancePcs: number; kgPerPc: number | null })[];
}
export interface DrillSize {
  size: string;
  sentPcs: number;
  receivedPcs: number;
  balancePcs: number;
  sentKg: number | null;
  lengths: DrillLeaf[];
}
export interface DrillType {
  sectionType: string;
  sentPcs: number;
  receivedPcs: number;
  balancePcs: number;
  sentKg: number | null;
  sizes: DrillSize[];
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
export const leafKey = (sectionType: string, size: string, lengthMm: number | null) => `${sectionType}|${size}|${lengthMm ?? ''}`;
const addKg = (a: number | null, b: number | null) => (a === null || b === null ? null : r3(a + b));

/** Level tree type -> size -> length with sent / received / balance pieces and sent kg (null when a weight is missing). */
export function drillTree(items: DrillItem[]): DrillType[] {
  const types = new Map<string, DrillType>();
  const sorted = [...items].sort((a, b) => a.id - b.id);
  for (const it of sorted) {
    const bal = Math.max(0, it.pieces - it.receivedPcs);
    const kgPerPc = it.weightKg !== null && it.pieces > 0 ? it.weightKg / it.pieces : null;
    let t = types.get(it.sectionType);
    if (!t) types.set(it.sectionType, (t = { sectionType: it.sectionType, sentPcs: 0, receivedPcs: 0, balancePcs: 0, sentKg: 0, sizes: [] }));
    let s = t.sizes.find((x) => x.size === it.size);
    if (!s) t.sizes.push((s = { size: it.size, sentPcs: 0, receivedPcs: 0, balancePcs: 0, sentKg: 0, lengths: [] }));
    let l = s.lengths.find((x) => x.lengthMm === it.lengthMm);
    if (!l) s.lengths.push((l = { key: leafKey(it.sectionType, it.size, it.lengthMm), lengthMm: it.lengthMm, sentPcs: 0, sentKg: 0, receivedPcs: 0, balancePcs: 0, items: [] }));
    for (const g of [t, s, l]) {
      g.sentPcs += it.pieces;
      g.receivedPcs += Math.min(it.receivedPcs, it.pieces);
      g.balancePcs += bal;
      g.sentKg = addKg(g.sentKg, it.weightKg);
    }
    l.items.push({ ...it, balancePcs: bal, kgPerPc });
  }
  const out = [...types.values()].sort((a, b) => a.sectionType.localeCompare(b.sectionType));
  for (const t of out) {
    t.sizes.sort((a, b) => a.size.localeCompare(b.size, undefined, { numeric: true }));
    for (const s of t.sizes) s.lengths.sort((a, b) => (a.lengthMm ?? 0) - (b.lengthMm ?? 0));
  }
  return out;
}

export interface Alloc {
  outItemId: number;
  pieces: number;
  /** black kg of these pieces (pro rata of the OUT item's kg); null when the OUT item has no weight */
  blackKg: number | null;
}

/**
 * Pieces typed per length (leaf key -> pcs) spread over that length's OUT items (marks), oldest first,
 * never above a balance. Returns the allocation and the problems (more than the balance, bad numbers).
 */
export function allocateReceipt(tree: DrillType[], typed: Record<string, number>): { alloc: Alloc[]; errors: string[] } {
  const errors: string[] = [];
  const alloc: Alloc[] = [];
  const leaves = new Map<string, DrillLeaf & { label: string }>();
  for (const t of tree) for (const s of t.sizes) for (const l of s.lengths) leaves.set(l.key, { ...l, label: `${t.sectionType} ${s.size}${l.lengthMm ? ` × ${l.lengthMm} mm` : ''}` });
  for (const [key, raw] of Object.entries(typed)) {
    const pcs = Number(raw);
    if (!raw && raw !== 0) continue;
    if (!Number.isInteger(pcs) || pcs < 0) {
      errors.push(`${key}: pieces must be a whole number.`);
      continue;
    }
    if (pcs === 0) continue;
    const leaf = leaves.get(key);
    if (!leaf) {
      errors.push(`${key}: not on this lot – only what was sent can be received.`);
      continue;
    }
    if (pcs > leaf.balancePcs) {
      errors.push(`${leaf.label}: ${pcs} pcs but only ${leaf.balancePcs} pcs are still at the galvaniser.`);
      continue;
    }
    let left = pcs;
    for (const it of leaf.items) {
      if (!left) break;
      const take = Math.min(left, it.balancePcs);
      if (take <= 0) continue;
      alloc.push({ outItemId: it.id, pieces: take, blackKg: it.kgPerPc === null ? null : r3(it.kgPerPc * take) });
      left -= take;
    }
  }
  return { alloc, errors };
}

/** Black kg of the allocated pieces (null when any allocated OUT item has no weight). */
export function blackKgOf(alloc: Alloc[]): number | null {
  if (!alloc.length) return null;
  return alloc.some((a) => a.blackKg === null) ? null : r3(alloc.reduce((t, a) => t + (a.blackKg ?? 0), 0));
}

/** Received galvanised kg spread over the allocated items pro rata of their black kg (rounded, remainder on the last line). */
export function splitGalvKg(alloc: Alloc[], galvKg: number | null): (number | null)[] {
  const black = blackKgOf(alloc);
  if (galvKg === null || black === null || !(black > 0)) return alloc.map(() => null);
  let used = 0;
  return alloc.map((a, i) => {
    if (i === alloc.length - 1) return r3(galvKg - used);
    const v = r3((galvKg * (a.blackKg ?? 0)) / black);
    used = r3(used + v);
    return v;
  });
}

export interface WeighResult {
  blackKg: number | null;
  galvKg: number | null;
  /** zinc picked up = galv − black (kg) */
  zincKg: number | null;
  pickupPct: number | null;
  normPct: number | null;
  /** norm zinc kg for these pieces (by thickness, fallback %) */
  normKg: number | null;
  band: { low: number | null; high: number | null; outside: boolean; bandPct: number };
  zincVsNorm: { diffPct: number | null; red: boolean; tolPct: number };
  /** any red flag (pick-up outside the band, zinc vs norm above the tolerance, galv < black) */
  red: boolean;
  notes: string[];
}

/**
 * Step 3: received galv kg vs black kg of the received pieces. Norm % = the lot's contract zinc % if typed,
 * else the norm by thickness (galv_zinc_norms, fallback %). Band and tolerance from tmpl_settings.
 */
export function weighCheck(input: {
  alloc: Alloc[];
  items: DrillItem[];
  galvKg: number | null;
  contractZincPct: number | null;
  norms: ZincNorm[];
  date: string;
  fallbackPct: number | null;
  bandPct: number;
  tolPct: number;
}): WeighResult {
  const notes: string[] = [];
  const blackKg = blackKgOf(input.alloc);
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const recv: ChallanItem[] = input.alloc.map((a) => {
    const it = byId.get(a.outItemId);
    return { sectionType: it?.sectionType ?? '', size: it?.size ?? '', lengthMm: it?.lengthMm ?? null, markNo: it?.markNo ?? null, pieces: a.pieces, weightKg: a.blackKg };
  });
  const norm = zincNormKg(recv, input.norms, input.date, input.fallbackPct);
  let normKg: number | null = norm.unknownKg > 0 || blackKg === null ? null : norm.kg;
  let normPct: number | null = null;
  if (input.contractZincPct !== null) {
    normPct = input.contractZincPct;
    if (blackKg !== null) normKg = r3((blackKg * input.contractZincPct) / 100);
  } else if (normKg !== null && blackKg) normPct = Math.round((normKg / blackKg) * 10000) / 100;
  if (blackKg === null && input.alloc.length) notes.push('Black kg not on the OUT challan for some pieces – pick-up cannot be worked out.');
  if (normPct === null && blackKg !== null) notes.push('No zinc norm for this thickness (norm master / fallback %) – band not checked.');
  const galvKg = input.galvKg;
  const zincKg = galvKg !== null && blackKg !== null ? r3(galvKg - blackKg) : null;
  const pb = pickupBand(blackKg, galvKg, normPct, input.bandPct);
  const zv = zincVsNorm(zincKg, normKg, input.tolPct);
  const below = zincKg !== null && zincKg < 0;
  if (below) notes.push('Galvanised kg is below the black kg of these pieces.');
  return {
    blackKg,
    galvKg,
    zincKg,
    pickupPct: pb.pickupPct,
    normPct,
    normKg,
    band: { low: pb.low, high: pb.high, outside: pb.outside, bandPct: input.bandPct },
    zincVsNorm: { ...zv, tolPct: input.tolPct },
    red: pb.outside || zv.red || below,
    notes,
  };
}

export type DrillDecision = 'ACCEPT' | 'SHORT' | 'REJECT';

/**
 * Step 4: Accept = every piece still at the galvaniser on this lot came back; Short = fewer (reason needed,
 * the rest stays as balance – piece short / lot shortage); Reject = the pieces are refused (reason needed,
 * nothing is received, they stay at the galvaniser). A red weigh flag needs a reason on Accept / Short too.
 */
export function decisionProblems(d: { decision: DrillDecision; receivedPcs: number; lotBalancePcs: number; red: boolean; reason: string | null; galvKg: number | null }): string[] {
  const p: string[] = [];
  const reason = (d.reason ?? '').trim();
  if (!['ACCEPT', 'SHORT', 'REJECT'].includes(d.decision)) p.push('Choose Accept, Short or Reject.');
  if (d.receivedPcs <= 0) p.push('Enter the pieces received on at least one length.');
  if (d.decision === 'ACCEPT' && d.receivedPcs > 0 && d.receivedPcs < d.lotBalancePcs) p.push(`Only ${d.receivedPcs} of ${d.lotBalancePcs} pcs received – use Short with a reason.`);
  if (d.decision === 'SHORT' && d.receivedPcs >= d.lotBalancePcs && d.lotBalancePcs > 0) p.push('Everything came back – use Accept.');
  if ((d.decision === 'SHORT' || d.decision === 'REJECT') && reason.length < 3) p.push(`${d.decision === 'SHORT' ? 'Short' : 'Reject'} needs a reason.`);
  if (d.decision !== 'REJECT' && d.red && reason.length < 3) p.push('Weight is flagged red – give a reason to accept it.');
  if (d.decision !== 'REJECT' && (d.galvKg === null || !(d.galvKg > 0))) p.push('Weigh the received pieces (galvanised kg) first.');
  return p;
}
