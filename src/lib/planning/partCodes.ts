// Common part codes (Puja 30-11, item 24). Pure functions, no DB.
//
// Rules:
//  - A part is identical only if ALL match exactly: section, steel grade, cut length, end cuts /
//    notches, every hole (dia, position, pitch, edge distance / gauge, face), bends and weld prep.
//    Pitch follows from the positions; the end distance is the first / last position.
//  - A part turned end for end is the same part: positions are compared from whichever end gives
//    the smaller description, so "holes at 50 / 1600 of 1650" = "holes at 50 / 1600 from end B".
//  - Marks whose features are not captured (or captured with gaps) are matched only on what is known
//    and flagged "geometry incomplete – features not captured"; they are never suggested as identical.
//  - Finish, client mark and special stamping are not geometry: MARKING features are left out.
//  - The app only suggests; production (Satya) confirms before marks are merged.

export const INCOMPLETE = 'Geometry incomplete – features not captured';

/** One drawing_features row as read from the DB (numbers already converted). */
export interface GeomFeatureRow {
  kind: string;
  positions: string | null;
  diaMm: number | null;
  offsetMm: number | null;
  face: string | null;
  count: number | null;
  bendAngle: number | null;
  bendRadius: number | null;
  weldType: string | null;
  weldSize: number | null;
  weldLength: number | null;
  weldPitch: number | null;
  note: string | null;
  toConfirm?: boolean;
}

export interface PartGeometryInput {
  sectionKey: string | null;
  grade: string | null;
  lengthMm: number | null;
  /** null = no features captured for the mark at all. */
  features: GeomFeatureRow[] | null;
}

export interface CanonFeature {
  kind: string;
  /** Canonical text of the feature (what the key compares). */
  text: string;
}

export interface PartGeometry {
  /** Exact key: equal keys = identical parts (only meaningful when `complete`). */
  key: string;
  /** Section + grade + cut length: the part of the geometry always known. */
  baseKey: string;
  complete: boolean;
  /** Why the geometry is incomplete (empty when complete). */
  gaps: string[];
  features: CanonFeature[];
}

const num = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);
const fmt = (n: number) => String(num(n));
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

/** Positions from end A, "50, 475, 1600" -> [50, 475, 1600]; null when any entry is not a number. */
export function parsePositions(s: string | null | undefined): number[] | null {
  const parts = String(s ?? '')
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!parts.length) return [];
  const out = parts.map(Number);
  return out.every((n) => Number.isFinite(n) && n >= 0) ? out.map((n) => num(n)!) : null;
}

/** Distances between neighbouring positions (the pitch). */
export const pitches = (pos: number[]) => pos.slice(1).map((p, i) => num(p - pos[i])!);

/** Normalised grade, e.g. "is 2062  e250a" -> "IS 2062 E250A". */
export const normGrade = (g: string | null | undefined) => up(g).replace(/\.$/, '') || null;

/** The grade named in a material standard text ("Material IS 2062 E250A." -> "IS 2062 E250A"). */
export function gradeFromText(text: string | null | undefined): string | null {
  const t = String(text ?? '');
  const is = t.match(/IS\s*:?\s*(\d+)[^A-Za-z0-9]*(E\s*\d{3}\s*[A-Z]{0,2})\b/i);
  if (is) return normGrade(`IS ${is[1]} ${is[2].replace(/\s+/g, '')}`);
  const e = t.match(/\bE\s*\d{3}\s*[A-Z]{0,2}\b/i);
  return e ? normGrade(e[0].replace(/\s+/g, '')) : null;
}

interface Oriented {
  /** Description with positions from end A and from end B (mirrored). */
  a: string;
  b: string;
}

/**
 * Geometry of one part: canonical features, the exact key and whether it is complete enough to be
 * compared. Never throws.
 */
export function partGeometry(p: PartGeometryInput): PartGeometry {
  const gaps: string[] = [];
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  const grade = normGrade(p.grade);
  const section = up(p.sectionKey).replace(/\s+/g, '');
  if (!section) gaps.push('section missing');
  if (!grade) gaps.push('steel grade unknown');
  if (!L) gaps.push('cut length missing');
  const baseKey = `${section || '?'}|${grade ?? '?'}|${L ?? '?'}`;

  const rows = p.features;
  if (rows === null || rows.length === 0) {
    gaps.push(INCOMPLETE);
    return { key: `${baseKey}|?`, baseKey, complete: false, gaps, features: [] };
  }
  const oriented: (Oriented & { kind: string })[] = [];
  const geom = rows.filter((r) => up(r.kind) !== 'MARKING');
  const cutOnly = geom.length > 0 && geom.every((r) => up(r.kind) === 'NONE');
  if (geom.some((r) => up(r.kind) === 'NONE') && !cutOnly) gaps.push('"no other operation" mixed with operations');
  if (geom.length === 0) gaps.push(`${INCOMPLETE} (only marking captured)`);
  for (const r of geom) {
    const kind = up(r.kind);
    if (kind === 'NONE') continue;
    if (r.toConfirm) gaps.push(`${kind.toLowerCase()} still "to confirm"`);
    const pos = parsePositions(r.positions);
    const mirror = (xs: number[]) => (L ? xs.map((x) => num(L - x)!).sort((a, b) => a - b) : xs);
    const sorted = pos ? [...pos].sort((a, b) => a - b) : null;
    const face = up(r.face) || '-';
    const both = (body: (xs: number[]) => string): Oriented => (sorted ? { a: body(sorted), b: body(mirror(sorted)) } : { a: body([]), b: body([]) });
    switch (kind) {
      case 'HOLE':
      case 'SLOT': {
        const dia = num(r.diaMm);
        if (kind === 'HOLE' && !dia) gaps.push('hole diameter missing');
        if (!sorted || sorted.length === 0) gaps.push(`${kind.toLowerCase()} positions missing`);
        else if (r.count && r.count !== sorted.length) gaps.push(`${kind.toLowerCase()} count ${r.count} ≠ ${sorted.length} positions`);
        if (num(r.offsetMm) === null) gaps.push(`${kind.toLowerCase()} edge distance / gauge missing`);
        const body = (xs: number[]) => `d=${dia ?? '?'};g=${num(r.offsetMm) ?? '?'};f=${face};x=${xs.map(fmt).join('/')};p=${pitches(xs).map(fmt).join('/')}${kind === 'SLOT' ? `;n=${up(r.note)}` : ''}`;
        oriented.push({ kind, ...both(body) });
        break;
      }
      case 'NOTCH':
      case 'FISHTAIL':
      case 'CHAMFER': {
        if ((!sorted || sorted.length === 0) && !up(r.note)) gaps.push(`${kind === 'NOTCH' ? 'notch / end cut' : 'chamfer'} position / size missing`);
        const body = (xs: number[]) => `x=${xs.map(fmt).join('/')};n=${r.count ?? 1};f=${face};o=${num(r.offsetMm) ?? '-'};t=${up(r.note)}`;
        oriented.push({ kind, ...both(body) });
        break;
      }
      case 'BEND': {
        if (num(r.bendAngle) === null) gaps.push('bend angle missing');
        if (!sorted || sorted.length === 0) gaps.push('bend position missing');
        const body = (xs: number[]) => `a=${num(r.bendAngle) ?? '?'};r=${num(r.bendRadius) ?? '-'};f=${face};x=${xs.map(fmt).join('/')}`;
        oriented.push({ kind, ...both(body) });
        break;
      }
      case 'WELD': {
        if (!up(r.weldType)) gaps.push('weld type missing');
        const body = (xs: number[]) => `t=${up(r.weldType)};s=${num(r.weldSize) ?? '-'};l=${num(r.weldLength) ?? '-'};p=${num(r.weldPitch) ?? '-'};f=${face};x=${xs.map(fmt).join('/')};n=${r.count ?? 1}`;
        oriented.push({ kind, ...both(body) });
        break;
      }
      default:
        gaps.push(`unknown feature ${kind}`);
        oriented.push({ kind, a: up(r.note), b: up(r.note) });
    }
  }
  // Orientation: the whole part is read from end A or from end B, whichever describes it "first".
  const fromA = oriented.map((o) => `${o.kind}:${o.a}`).sort();
  const fromB = oriented.map((o) => `${o.kind}:${o.b}`).sort();
  const pick = fromB.join('|') < fromA.join('|') ? fromB : fromA;
  const features: CanonFeature[] = pick.map((t) => ({ kind: t.slice(0, t.indexOf(':')), text: t.slice(t.indexOf(':') + 1) }));
  const key = `${baseKey}|${cutOnly ? 'CUT_ONLY' : pick.join('|')}`;
  return { key, baseKey, complete: gaps.length === 0, gaps, features };
}

/** A mark of an order with its geometry (one per order + mark + length). */
export interface PartRef {
  /** `${orderId}|${markNo}|${lengthMm}` */
  id: string;
  orderId: number;
  markNo: string;
  lengthMm: number | null;
  geometry: PartGeometry;
}

export interface Suggestion {
  key: string;
  refs: PartRef[];
  /** Number of different orders in the group. */
  orders: number;
}

export interface HeldBack {
  baseKey: string;
  refs: PartRef[];
  /** Marks of the group without complete geometry. */
  incomplete: number;
  reason: string;
}

/** Identity of a mark: order + mark + cut length. */
export const refId = (orderId: number, markNo: string, lengthMm: number | null) => `${orderId}|${String(markNo).trim().toUpperCase()}|${lengthMm ?? ''}`;

/**
 * Suggest part-code groups: complete parts with the same exact key (2+ marks). Parts that only
 * match on section + grade + length while some lack features are held back (not suggested).
 * `excluded(key, refId)` = the mark was rejected / split from a code of that key before.
 */
export function suggestGroups(parts: PartRef[], excluded: (key: string, id: string) => boolean = () => false): { suggested: Suggestion[]; heldBack: HeldBack[] } {
  const uniq = new Map<string, PartRef>();
  for (const p of parts) if (!uniq.has(p.id)) uniq.set(p.id, p);
  const list = [...uniq.values()];
  const byKey = new Map<string, PartRef[]>();
  for (const p of list) if (p.geometry.complete && !excluded(p.geometry.key, p.id)) byKey.set(p.geometry.key, [...(byKey.get(p.geometry.key) ?? []), p]);
  const suggested: Suggestion[] = [...byKey.entries()]
    .filter(([, refs]) => refs.length >= 2)
    .map(([key, refs]) => ({ key, refs, orders: new Set(refs.map((r) => r.orderId)).size }))
    .sort((a, b) => b.refs.length - a.refs.length || a.key.localeCompare(b.key));
  const byBase = new Map<string, PartRef[]>();
  for (const p of list) if (!p.geometry.baseKey.includes('?')) byBase.set(p.geometry.baseKey, [...(byBase.get(p.geometry.baseKey) ?? []), p]);
  const heldBack: HeldBack[] = [];
  for (const [baseKey, refs] of byBase) {
    const incomplete = refs.filter((r) => !r.geometry.complete).length;
    if (refs.length < 2 || incomplete === 0) continue;
    heldBack.push({ baseKey, refs, incomplete, reason: `${INCOMPLETE}: same section, grade and cut length on ${refs.length} marks, ${incomplete} without complete holes / notches / bends` });
  }
  heldBack.sort((a, b) => b.refs.length - a.refs.length || a.baseKey.localeCompare(b.baseKey));
  return { suggested, heldBack };
}

/** Next code after the existing ones: P-0001, P-0002, ... */
export function nextPartCode(existing: string[], prefix = 'P-', width = 4): string {
  const n = existing.reduce((m, c) => (c.startsWith(prefix) ? Math.max(m, Number(c.slice(prefix.length)) || 0) : m), 0);
  return `${prefix}${String(n + 1).padStart(width, '0')}`;
}

/**
 * Should an assigned mark leave its code? Yes when its drawing was revised (other revision, other
 * drawing, or the mapping's REVISED flag) or its geometry no longer matches the code.
 */
export function detachReason(
  assigned: { drawingNo: string | null; drawingRev: string | null; geometryKey: string },
  now: { drawingNo: string | null; drawingRev: string | null; revisedFlag: boolean; geometryKey: string | null },
): string | null {
  const n = (s: string | null) => String(s ?? '').trim().toUpperCase();
  if (assigned.drawingNo && now.drawingNo && n(assigned.drawingNo) !== n(now.drawingNo)) return `Drawing changed ${assigned.drawingNo} → ${now.drawingNo}`;
  if (assigned.drawingRev !== null && now.drawingRev !== null && n(assigned.drawingRev) !== n(now.drawingRev)) return `Drawing ${now.drawingNo ?? ''} revised r${assigned.drawingRev} → r${now.drawingRev}`.replace(/\s+/g, ' ');
  if (now.revisedFlag) return `Drawing ${now.drawingNo ?? ''} revised (mapping flag)`.replace(/\s+/g, ' ');
  if (now.geometryKey && now.geometryKey !== assigned.geometryKey) return 'Geometry changed (features re-captured)';
  return null;
}

// ---------------------------------------------------------------- planning by part code, marking by mark

export interface CodeLineStep {
  key: string;
  perPiece: number;
}
/** One production job line of a mark under the code. */
export interface CodeLine {
  refId: string;
  piecesPlanned: number;
  piecesCut: number;
  steps: CodeLineStep[];
  /** step key -> units done */
  done: Record<string, number>;
}

/** Steps planned by part code (cutting, punching, drilling, notching, bending, welding); marking is per mark. */
export const isShopStep = (key: string) => key !== 'MARKING';

/**
 * Part-code (shop-floor) progress: pieces planned / cut, step units planned / done, and the pieces
 * through every shop step (ready for marking / stamping). Steps are summed over all marks / orders.
 */
export function codeProgress(lines: CodeLine[]) {
  const planned = lines.reduce((a, l) => a + l.piecesPlanned, 0);
  const cut = lines.reduce((a, l) => a + Math.min(l.piecesCut, l.piecesPlanned), 0);
  const steps = new Map<string, { key: string; perPiece: number; planned: number; done: number }>();
  for (const l of lines)
    for (const s of l.steps) {
      if (s.key === 'CUT' || !isShopStep(s.key) || s.perPiece <= 0) continue;
      const cur = steps.get(s.key) ?? { key: s.key, perPiece: s.perPiece, planned: 0, done: 0 };
      cur.planned += s.perPiece * l.piecesPlanned;
      cur.done += Math.min(l.done[s.key] ?? 0, s.perPiece * l.piecesPlanned);
      steps.set(s.key, cur);
    }
  let ready = cut;
  for (const s of steps.values()) ready = Math.min(ready, Math.floor(s.done / s.perPiece));
  return { planned, cut, ready, pending: planned - ready, steps: [...steps.values()] };
}

export interface MarkDemand {
  refId: string;
  /** Pieces the mark needs (its BOM / planned qty). */
  need: number;
  /** Contractual delivery date (YYYY-MM-DD), null = none (last). */
  deliveryDue: string | null;
  poDate: string | null;
}

/**
 * Marking / stamping allocation: the pieces through the shop steps of a part code go to the marks /
 * POs in delivery-date priority (earliest delivery first, no date last, then the older PO).
 */
export function allocateByDelivery(pool: number, demands: MarkDemand[]): Map<string, number> {
  const order = [...demands].sort(
    (a, b) =>
      (a.deliveryDue ?? '9999-12-31').localeCompare(b.deliveryDue ?? '9999-12-31') || (a.poDate ?? '9999-12-31').localeCompare(b.poDate ?? '9999-12-31') || a.refId.localeCompare(b.refId),
  );
  const out = new Map<string, number>();
  let left = Math.max(0, pool);
  for (const d of order) {
    const take = Math.min(left, Math.max(0, d.need));
    out.set(d.refId, take);
    left -= take;
  }
  return out;
}

/**
 * Holes and bends of a part code from its canonical features ("d=18;g=28;f=LEG A;x=50/475;p=425"), for the part
 * drawing view. null = not captured (no features, or only "cut only" / marking); unknown values ("?") are skipped.
 */
export function codeGeometry(features: CanonFeature[] | null | undefined): {
  holes: { diaMm: number; positionMm: number; gaugeMm: number | null; face: string | null }[] | null;
  bends: { positionMm: number; angleDeg: number }[] | null;
} {
  const fs = features ?? [];
  if (!fs.length) return { holes: null, bends: null };
  const kv = (t: string) => Object.fromEntries(t.split(';').map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]));
  const xs = (v: string | undefined) => String(v ?? '').split('/').map(Number).filter((n) => Number.isFinite(n) && String(v ?? '') !== '');
  const val = (v: string | undefined) => (v === undefined || v === '' || v === '?' || v === '-' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const holes = fs
    .filter((f) => f.kind === 'HOLE' || f.kind === 'SLOT')
    .flatMap((f) => {
      const k = kv(f.text);
      const d = val(k.d);
      return d ? xs(k.x).map((x) => ({ diaMm: d, positionMm: x, gaugeMm: val(k.g), face: k.f && k.f !== '-' ? k.f : null })) : [];
    });
  const bends = fs
    .filter((f) => f.kind === 'BEND')
    .flatMap((f) => {
      const k = kv(f.text);
      return xs(k.x).map((x) => ({ positionMm: x, angleDeg: val(k.a) ?? 90 }));
    });
  const cutOnly = fs.every((f) => f.kind === 'CUT_ONLY');
  return { holes: cutOnly ? [] : holes, bends: cutOnly ? [] : bends };
}
