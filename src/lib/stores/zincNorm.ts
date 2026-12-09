// Zinc norm by thickness PER GALVANISER with approval (user 04-12-2026). Pure and client-safe.
//  - Each galvaniser has effective-dated slabs: thickness from–to (mm), zinc % of steel weight, min coating (µm).
//  - New / changed slabs are PENDING and never apply; Admin approves (who / when) – the previous approved slab of
//    the same galvaniser and thickness range then ends the day before the new effective date.
//  - Galvanising OUT uses the latest APPROVED slab of that galvaniser on the dispatch date; the version used is
//    kept on the lot (snapshot) so later changes never alter old lots.
import { thicknessOf } from './galv';

export type SlabStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export interface ZincSlab {
  id: number;
  partyId: number | null;
  party: string | null;
  thkFromMm: number;
  thkToMm: number | null;
  zincPct: number;
  minCoatingUm: number | null;
  /** Zinc sent vs required tolerance ± % for this galvaniser (default 2). */
  tolPct?: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  note: string | null;
  status: SlabStatus;
  approvedBy: string | null;
  approvedAt: string | null;
}

/** yyyy-mm-dd of the day before. */
export function dayBefore(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const sameRange = (a: { thkFromMm: number; thkToMm: number | null }, b: { thkFromMm: number; thkToMm: number | null }) => a.thkFromMm === b.thkFromMm && (a.thkToMm ?? null) === (b.thkToMm ?? null);

/** Approved slabs of one galvaniser in force on a date (effective from ≤ date ≤ effective to). */
export function approvedSlabs(slabs: ZincSlab[], partyId: number | null, date: string): ZincSlab[] {
  if (partyId === null) return [];
  return slabs.filter((s) => s.status === 'APPROVED' && s.partyId === partyId && s.effectiveFrom <= date && (!s.effectiveTo || s.effectiveTo >= date));
}

/** The slab for a thickness (latest effective first). */
export function slabFor(thkMm: number, slabs: ZincSlab[]): ZincSlab | null {
  const hit = slabs.filter((s) => thkMm >= s.thkFromMm && (s.thkToMm === null || thkMm < s.thkToMm));
  return hit.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.thkFromMm - a.thkFromMm)[0] ?? null;
}

/** On approval: the previous approved slabs of the same galvaniser + range that need an end date. */
export function slabsToEnd(slabs: ZincSlab[], approved: ZincSlab): { id: number; effectiveTo: string }[] {
  const end = dayBefore(approved.effectiveFrom);
  return slabs
    .filter((s) => s.id !== approved.id && s.status === 'APPROVED' && s.partyId === approved.partyId && sameRange(s, approved) && s.effectiveFrom < approved.effectiveFrom && (!s.effectiveTo || s.effectiveTo > end))
    .map((s) => ({ id: s.id, effectiveTo: end }));
}

export interface ZincLine { part: string; thicknessMm: number | null; pcs: number; steelKg: number; zincPct: number | null; zincKg: number | null; slabId: number | null }
export interface ZincCalc { lines: ZincLine[]; steelKg: number; zincKg: number; unknownKg: number; slabs: ZincSlab[]; warning: string | null }

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Line by line: part / section → thickness → slab → zinc % → zinc kg = steel kg × zinc %. */
export function zincCalc(items: { size: string; markNo?: string | null; pieces: number; weightKg: number | null }[], slabs: ZincSlab[], galvaniser: string | null): ZincCalc {
  const lines: ZincLine[] = items.map((it) => {
    const thk = thicknessOf(it.size);
    const s = thk === null ? null : slabFor(thk, slabs);
    const steel = it.weightKg ?? 0;
    return { part: `${it.markNo ? `${it.markNo} · ` : ''}${it.size}`, thicknessMm: thk, pcs: it.pieces, steelKg: r3(steel), zincPct: s?.zincPct ?? null, zincKg: s ? r3((steel * s.zincPct) / 100) : null, slabId: s?.id ?? null };
  });
  const zincKg = r3(lines.reduce((t, l) => t + (l.zincKg ?? 0), 0));
  const unknownKg = r3(lines.filter((l) => l.zincKg === null).reduce((t, l) => t + l.steelKg, 0));
  const warning = !slabs.length ? `Zinc norm not approved for ${galvaniser ?? 'this galvaniser'}` : unknownKg > 0 ? `${unknownKg} kg without an approved slab (thickness not found or outside the bands)` : null;
  return { lines, steelKg: r3(lines.reduce((t, l) => t + l.steelKg, 0)), zincKg, unknownKg, slabs, warning };
}

/** Zinc sent vs required: short / excess, flagged beyond ± tolerance %. */
export function zincSentCheck(sentKg: number | null, requiredKg: number | null, tolPct: number): { diffKg: number | null; diffPct: number | null; kind: 'SHORT' | 'EXCESS' | 'OK' | null; flag: boolean } {
  if (sentKg === null || requiredKg === null || !(requiredKg > 0)) return { diffKg: null, diffPct: null, kind: null, flag: false };
  const diffKg = r3(sentKg - requiredKg);
  const diffPct = Math.round((diffKg / requiredKg) * 10000) / 100;
  const flag = Math.abs(diffPct) > tolPct;
  return { diffKg, diffPct, kind: diffKg < 0 ? 'SHORT' : diffKg > 0 ? 'EXCESS' : 'OK', flag };
}

/**
 * Zinc lying with the galvaniser. With the lot mapping (09-12-2026, zincAdvanceKg given): lying = issued not on any lot
 * yet, due = short on the lots. Without it: issued so far − required on its lots (never below 0 shown as due).
 */
export function zincWithGalvaniser(b: { zincIssuedKg: number; zincRequiredKg: number; zincAdvanceKg?: number | null; zincDueKg?: number } | null): { lyingKg: number; dueKg: number } {
  if (!b) return { lyingKg: 0, dueKg: 0 };
  if (b.zincAdvanceKg !== null && b.zincAdvanceKg !== undefined) return { lyingKg: r3(Math.max(0, b.zincAdvanceKg)), dueKg: r3(Math.max(0, b.zincDueKg ?? 0)) };
  const d = r3(b.zincIssuedKg - b.zincRequiredKg);
  return { lyingKg: Math.max(0, d), dueKg: Math.max(0, -d) };
}

/** Actual pick-up on an IN against the lot: (galv − black) / black %. */
export function pickupPct(blackKg: number | null, galvKg: number | null): number | null {
  if (!blackKg || galvKg === null) return null;
  return Math.round(((galvKg - blackKg) / blackKg) * 10000) / 100;
}
