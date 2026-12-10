// Drawing validation (spec section 2, 02-12-2026 r2): the drawing data of one part (mark) that Satya
// validates and modifies – section, cut length, holes, bends – and the field-level before / after diff.
// Pure (tested).
import { sectionKey } from '@/lib/bom/parse';

export interface Hole {
  /** Hole diameter (mm). */
  diaMm: number;
  /** Position along the member from end A (mm). */
  positionMm: number;
  /** Gauge / distance from the edge (mm), when shown. */
  gaugeMm?: number | null;
  /** Source of the value (DRAWING | REFERENCE | STANDARD | MANUAL, drawing_features.source); undefined = the drawing read. */
  source?: string | null;
  /** Reference drawing no. / note of the feature row. */
  note?: string | null;
}

export interface Bend {
  /** Position along the member from end A (mm). */
  positionMm: number;
  angleDeg: number;
}

export interface DrawingData {
  section: string | null;
  lengthMm: number | null;
  /** null = not captured on the drawing; [] = none. */
  holes: Hole[] | null;
  bends: Bend[] | null;
}

/** A proposed change: only the fields that change; holes / bends are the complete new lists. */
export interface ChangeSet {
  section?: string | null;
  lengthMm?: number | null;
  holes?: Hole[] | null;
  bends?: Bend[] | null;
}

export type DiffField = 'section' | 'lengthMm' | 'holes' | 'bends';
export const FIELD_LABEL: Record<DiffField, string> = { section: 'Section', lengthMm: 'Length (mm)', holes: 'Holes', bends: 'Bends' };

export interface DiffRow {
  field: DiffField;
  label: string;
  before: string;
  after: string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
// One key for every spelling (Puja 06-12-2026, point 2): "FT 75X40" = "ISMC 75x40", "L75X75X6" = "ISA 75x75x6".
const normSection = (s: string | null | undefined) => sectionKey(s) ?? String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ').replace(/\s*[X×*]\s*/g, 'X');

export function sameSection(a: string | null | undefined, b: string | null | undefined) {
  return normSection(a) === normSection(b);
}

export const holeText = (h: Hole) => `Ø${r1(h.diaMm)} @ ${r1(h.positionMm)}${h.gaugeMm != null ? ` g${r1(h.gaugeMm)}` : ''}`;
export const bendText = (b: Bend) => `${r1(b.angleDeg)}° @ ${r1(b.positionMm)}`;

function holesKey(h: Hole[] | null | undefined) {
  if (!h) return null;
  return [...h].map(holeText).sort().join(', ');
}
function bendsKey(b: Bend[] | null | undefined) {
  if (!b) return null;
  return [...b].map(bendText).sort().join(', ');
}

/** Clean one hole / bend list from an untrusted source (AI answer, form). */
export function cleanHoles(v: unknown): Hole[] | null {
  if (!Array.isArray(v)) return null;
  const out: Hole[] = [];
  for (const x of v) {
    const o = (x ?? {}) as Record<string, unknown>;
    const dia = Number(o.diaMm);
    const pos = Number(o.positionMm);
    if (!(dia > 0 && dia < 200) || !(pos >= 0 && pos < 30000)) continue;
    const g = o.gaugeMm === null || o.gaugeMm === undefined || o.gaugeMm === '' ? null : Number(o.gaugeMm);
    out.push({ diaMm: dia, positionMm: pos, gaugeMm: g !== null && Number.isFinite(g) ? g : null });
  }
  return out;
}
export function cleanBends(v: unknown): Bend[] | null {
  if (!Array.isArray(v)) return null;
  const out: Bend[] = [];
  for (const x of v) {
    const o = (x ?? {}) as Record<string, unknown>;
    const pos = Number(o.positionMm);
    const ang = Number(o.angleDeg);
    if (!(pos >= 0 && pos < 30000) || !(ang > 0 && ang <= 180)) continue;
    out.push({ positionMm: pos, angleDeg: ang });
  }
  return out;
}

/** A change set from an untrusted object (AI answer / form): unknown or invalid fields dropped. */
export function cleanChangeSet(v: unknown): ChangeSet {
  const o = (v ?? {}) as Record<string, unknown>;
  const out: ChangeSet = {};
  if (typeof o.section === 'string' && o.section.trim()) out.section = o.section.trim().slice(0, 80);
  if (o.lengthMm !== undefined && o.lengthMm !== null && o.lengthMm !== '') {
    const n = Number(o.lengthMm);
    if (Number.isFinite(n) && n > 0 && n < 30000) out.lengthMm = Math.round(n);
  }
  if (o.holes !== undefined && o.holes !== null) {
    const h = cleanHoles(o.holes);
    if (h) out.holes = h;
  }
  if (o.bends !== undefined && o.bends !== null) {
    const b = cleanBends(o.bends);
    if (b) out.bends = b;
  }
  return out;
}

export function applyChanges(d: DrawingData, c: ChangeSet): DrawingData {
  return {
    section: c.section !== undefined ? c.section : d.section,
    lengthMm: c.lengthMm !== undefined ? c.lengthMm : d.lengthMm,
    holes: c.holes !== undefined ? c.holes : d.holes,
    bends: c.bends !== undefined ? c.bends : d.bends,
  };
}

const show = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '–' : String(v));

/** Field-level diff of two drawing data (only fields that changed). */
export function fieldDiff(before: DrawingData, after: DrawingData): DiffRow[] {
  const rows: DiffRow[] = [];
  if (!sameSection(before.section, after.section)) rows.push({ field: 'section', label: FIELD_LABEL.section, before: show(before.section), after: show(after.section) });
  if ((before.lengthMm ?? null) !== (after.lengthMm ?? null)) rows.push({ field: 'lengthMm', label: FIELD_LABEL.lengthMm, before: show(before.lengthMm), after: show(after.lengthMm) });
  const hb = holesKey(before.holes);
  const ha = holesKey(after.holes);
  if (hb !== ha) rows.push({ field: 'holes', label: FIELD_LABEL.holes, before: hb === null ? 'not captured' : hb || 'none', after: ha === null ? 'not captured' : ha || 'none' });
  const bb = bendsKey(before.bends);
  const ba = bendsKey(after.bends);
  if (bb !== ba) rows.push({ field: 'bends', label: FIELD_LABEL.bends, before: bb === null ? 'not captured' : bb || 'none', after: ba === null ? 'not captured' : ba || 'none' });
  return rows;
}

/** Operation lines printed on the revised part drawing for the holes / bends. */
export function featureOperations(d: DrawingData): string[] {
  const ops: string[] = [];
  if (d.holes?.length) {
    const byDia = new Map<number, Hole[]>();
    for (const h of d.holes) byDia.set(h.diaMm, [...(byDia.get(h.diaMm) ?? []), h]);
    for (const [dia, hs] of byDia) ops.push(`Drill / punch ${hs.length} hole(s) Ø${r1(dia)} at ${hs.map((h) => `${r1(h.positionMm)}${h.gaugeMm != null ? ` (g ${r1(h.gaugeMm)})` : ''}`).join(', ')} mm from end A`);
  }
  if (d.bends?.length) ops.push(`Bend ${d.bends.map(bendText).join(', ')} mm from end A`);
  return ops;
}

/**
 * Same part geometry (user 04-12-2026: a part drawing once validated for an approved drawing is not sent for
 * validation again – auto-approved): section (spaces / case ignored), length, every hole (dia, position, gauge)
 * and every bend (position, angle) equal. Not captured (null) only equals not captured.
 */
export function sameGeometry(a: DrawingData, b: DrawingData): boolean {
  const sec = (s: string | null) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9.]/g, '');
  if (sec(a.section) !== sec(b.section)) return false;
  if ((a.lengthMm ?? null) !== (b.lengthMm ?? null)) return false;
  const list = <T,>(x: T[] | null, key: (v: T) => string) => (x === null ? null : x.map(key).sort().join(';'));
  const hk = (h: Hole) => `${h.diaMm}@${h.positionMm}/${h.gaugeMm ?? ''}`;
  const bk = (b: Bend) => `${b.positionMm}@${b.angleDeg}`;
  return list(a.holes, hk) === list(b.holes, hk) && list(a.bends, bk) === list(b.bends, bk);
}
