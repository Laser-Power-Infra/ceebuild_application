// Scrap auto from stage entries (backlog 3.5, Puja 08-12-2026). Pure, tests in tests/stageScrap.test.ts.
//
//  - Cutting (cropping / shearing): bar kg in − pieces kg out; offcuts ≥ the minimum usable offcut go back to stock (not
//    scrap); split across the order · marks of the bar card by pcs × length (src/lib/production/barSplit.ts).
//  - Holing (punching / drilling): hole slug kg = holes per piece × π d²/4 × thickness × 7.85 g/cm³ × pcs, from the mark's
//    drawing features. Dia or thickness missing = "size missing" (0 kg, never guessed).
//  - Notching: notches per piece × width × depth × thickness × 7.85 g/cm³ × pcs, from the drawing features (the notch
//    size is written "W x D" mm in the feature note). Size missing = "size missing" (never guessed).
//  - Every stage: rejected pcs × piece kg + reason.
//  - Square bar pieces are never scrap (keyway bin – G.M. Dalui): no scrap row.

import { isSquareBar } from '../outsideJob/rules';

/** Steel density, kg per mm³ (7.85 g/cm³). */
export const STEEL_KG_PER_MM3 = 7.85e-6;

export type ScrapStage = 'CUTTING' | 'HOLING' | 'NOTCHING' | 'OTHER';

export const SCRAP_STAGE_LABEL: Record<string, string> = { CUTTING: 'Cutting', HOLING: 'Holing (punching / drilling)', NOTCHING: 'Notching', OTHER: 'Other stage' };

const CUT = new Set(['CROPPING', 'SHEARING']);
const HOLE = new Set(['PUNCHING', 'DRILLING']);

/** Scrap stage of an operation code. */
export function scrapStageOf(operation: string): ScrapStage {
  const op = String(operation ?? '').toUpperCase();
  if (CUT.has(op)) return 'CUTTING';
  if (HOLE.has(op)) return 'HOLING';
  if (op === 'NOTCHING') return 'NOTCHING';
  return 'OTHER';
}

/** Label for a stored stage value (stage group, or the operation code for other stages). */
export function scrapStageLabel(stage: string | null | undefined): string {
  const s = String(stage ?? '').toUpperCase();
  if (!s) return '–';
  if (SCRAP_STAGE_LABEL[s] && s !== 'OTHER') return SCRAP_STAGE_LABEL[s];
  return s.charAt(0) + s.slice(1).toLowerCase();
}

/** Labels of the scrap entry sources. */
export function scrapSourceLabel(source: string): string {
  switch (source) {
    case 'CUT_AUTO':
      return 'Auto from cuts (card)';
    case 'STAGE_AUTO':
      return 'Auto from stage entry';
    case 'ADMIN_CORRECTION':
      return 'Admin correction';
    case 'MANUAL':
      return 'Manual (old)';
    default:
      return source;
  }
}

/**
 * Thickness (mm) of a section for slug / notch kg: from the key (ISA75X75X6 -> 6, FLAT50X8 -> 8, FL50X8 -> 8) or the
 * label ("ISA 50x50x6", "Flat 25x3", "PL 10"). Channels / beams / rounds = null (web thickness not in the name).
 */
export function thicknessOfSection(key: string | null | undefined, label?: string | null): number | null {
  for (const raw of [key, label]) {
    const s = String(raw ?? '').toUpperCase().replace(/\s+/g, '');
    if (!s) continue;
    const tri = s.match(/^(?:ISA|L|ANGLE)?(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)$/);
    if (tri) return Number(tri[3]);
    // FT = channel (FT 75X40 = ISMC 75x40), never a flat.
    const flat = s.match(/^(?:MS)?(?:FLAT|FL|F)(\d+(?:\.\d+)?)[X*](\d+(?:\.\d+)?)$/);
    if (flat) return Number(flat[2]);
    const pl = s.match(/^(?:PL|PLATE)(\d+(?:\.\d+)?)/);
    if (pl) return Number(pl[1]);
  }
  return null;
}

export interface FeatureRow {
  kind: string;
  count: number | null;
  positions: string | null;
  diaMm: number | null;
  note?: string | null;
}

const npos = (p: string | null) => String(p ?? '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean).length;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface PartScrap {
  /** kg for the pcs of the entry. */
  kg: number;
  /** "size missing – …" when something needed is not stored; kg is then 0 (never guessed). */
  missing: string | null;
  /** How the figure was made, for the scrap row. */
  basis: string;
}

/** Hole slug kg of `pcs` pieces: Σ holes per piece × π d²/4 × thickness × 7.85 g/cm³. */
export function holeSlugKg(features: FeatureRow[], thicknessMm: number | null, pcs: number): PartScrap {
  const holes = features.filter((f) => String(f.kind).toUpperCase() === 'HOLE');
  if (!holes.length) return { kg: 0, missing: 'size missing – no holes on the drawing features of this mark', basis: 'no hole features' };
  const parts: string[] = [];
  let mm3 = 0;
  let n = 0;
  for (const h of holes) {
    const c = npos(h.positions) || h.count || 0;
    if (!c) continue;
    if (!(h.diaMm && h.diaMm > 0)) return { kg: 0, missing: 'size missing – hole dia not on the drawing features', basis: `${c} hole(s), dia missing` };
    n += c;
    mm3 += c * Math.PI * (h.diaMm * h.diaMm) / 4;
    parts.push(`${c} × Ø${h.diaMm}`);
  }
  if (!n) return { kg: 0, missing: 'size missing – hole count not on the drawing features', basis: 'holes without count' };
  if (!(thicknessMm && thicknessMm > 0)) return { kg: 0, missing: 'size missing – section thickness not known', basis: `${parts.join(' + ')} per piece, thickness missing` };
  const perPc = mm3 * thicknessMm * STEEL_KG_PER_MM3;
  return { kg: r3(perPc * Math.max(0, pcs)), missing: null, basis: `${parts.join(' + ')} mm holes × ${thicknessMm} mm thick × 7.85 g/cm³ = ${r3(perPc)} kg per piece × ${pcs} pcs` };
}

/** Notch size "W x D" (mm) from the feature note, e.g. "40 x 25", "notch 40X25 mm". null = not written. */
export function parseNotchSize(note: string | null | undefined): { widthMm: number; depthMm: number } | null {
  const m = String(note ?? '').match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*[xX×*]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const w = Number(m[1]);
  const d = Number(m[2]);
  return w > 0 && d > 0 ? { widthMm: w, depthMm: d } : null;
}

/** Notch kg of `pcs` pieces: Σ notches per piece × width × depth × thickness × 7.85 g/cm³. */
export function notchKg(features: FeatureRow[], thicknessMm: number | null, pcs: number): PartScrap {
  const notches = features.filter((f) => String(f.kind).toUpperCase() === 'NOTCH');
  if (!notches.length) return { kg: 0, missing: 'size missing – no notch on the drawing features of this mark', basis: 'no notch features' };
  let mm2 = 0;
  const parts: string[] = [];
  for (const f of notches) {
    const c = f.count || npos(f.positions) || 1;
    const sz = parseNotchSize(f.note);
    if (!sz) return { kg: 0, missing: 'size missing – notch width × depth not on the drawing features', basis: `${c} notch(es), size missing` };
    mm2 += c * sz.widthMm * sz.depthMm;
    parts.push(`${c} × ${sz.widthMm}×${sz.depthMm}`);
  }
  if (!(thicknessMm && thicknessMm > 0)) return { kg: 0, missing: 'size missing – section thickness not known', basis: `${parts.join(' + ')} per piece, thickness missing` };
  const perPc = mm2 * thicknessMm * STEEL_KG_PER_MM3;
  return { kg: r3(perPc * Math.max(0, pcs)), missing: null, basis: `${parts.join(' + ')} mm notch × ${thicknessMm} mm thick × 7.85 g/cm³ = ${r3(perPc)} kg per piece × ${pcs} pcs` };
}

/** Piece kg = cut length × kg/m. */
export const pieceKg = (lengthMm: number, kgPerM: number | null) => (kgPerM && kgPerM > 0 && lengthMm > 0 ? r3((lengthMm * kgPerM) / 1000) : null);

/** Rejected pcs × piece kg; piece kg unknown = size missing. */
export function rejectedKg(pcs: number, oneKg: number | null): PartScrap {
  if (!(pcs > 0)) return { kg: 0, missing: null, basis: 'no rejected pieces' };
  if (!(oneKg && oneKg > 0)) return { kg: 0, missing: 'size missing – piece weight not known', basis: `${pcs} rejected pcs` };
  return { kg: r3(pcs * oneKg), missing: null, basis: `${pcs} rejected pcs × ${oneKg} kg` };
}

/** Square bar pieces never go to scrap (keyway bin). */
export const scrapAllowed = (sectionKey: string | null | undefined, sectionType?: string | null) => !isSquareBar(sectionKey, sectionType);

/**
 * When the mark's route has both punching and drilling, the holes are booked once – at the first holing stage of the
 * route – so they are never counted twice.
 */
export function holesBookedHere(route: string[], operation: string): boolean {
  const first = route.map((r) => r.toUpperCase()).find((op) => HOLE.has(op));
  return !first || first === operation.toUpperCase();
}

// ---------------------------------------------------------------- Scrap page totals

export interface ScrapRowLite {
  date: string;
  source: string;
  stage: string | null;
  section: string | null;
  order: string | null;
  machine: string | null;
  kg: number;
  inputKg: number | null;
}

export interface ScrapTotalRow {
  key: string;
  kg: number;
  inputKg: number;
  /** Scrap % of input (rows with an input only); null when no input is known. */
  pct: number | null;
  rows: number;
}

/** Totals by one dimension, biggest scrap first; scrap % = scrap of rows with an input ÷ their input kg. */
export function scrapTotalsBy(rows: ScrapRowLite[], dim: 'stage' | 'section' | 'order' | 'machine' | 'date'): ScrapTotalRow[] {
  const m = new Map<string, { kg: number; inKg: number; kgIn: number; rows: number }>();
  for (const r of rows) {
    const raw = dim === 'stage' ? scrapStageLabel(r.stage) : dim === 'date' ? r.date : r[dim];
    const k = raw && raw !== '–' ? String(raw) : dim === 'stage' ? scrapSourceLabel(r.source) : '(not stated)';
    const t = m.get(k) ?? { kg: 0, inKg: 0, kgIn: 0, rows: 0 };
    t.kg += r.kg;
    t.rows++;
    if (r.inputKg && r.inputKg > 0) {
      t.inKg += r.inputKg;
      t.kgIn += r.kg;
    }
    m.set(k, t);
  }
  const out = [...m.entries()].map(([key, t]) => ({ key, kg: r3(t.kg), inputKg: r3(t.inKg), pct: t.inKg > 0 ? Math.round((t.kgIn / t.inKg) * 10000) / 100 : null, rows: t.rows }));
  return dim === 'date' ? out.sort((a, b) => b.key.localeCompare(a.key)) : out.sort((a, b) => b.kg - a.kg || a.key.localeCompare(b.key));
}
