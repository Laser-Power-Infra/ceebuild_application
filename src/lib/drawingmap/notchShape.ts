// True shape of a notch / end cut and of a slot (Puja 23-12-2026: "part drawings not showing notching properly, and
// overlapping the holes"). Pure (tests/notchShape.test.ts). Used by the part drawing, the pack page, the final view and
// the notch-to-hole check, so all of them show the same cut.
//  - `alongMm` = size along the member, `deepMm` = size across the face from the edge. The two stored numbers never
//    said which was which; the direction counts as known only when the note states it ("30 along x 20 deep", or the
//    Lanarsy Detail A text). Otherwise it is drawn in the stored order and printed TO CONFIRM.
//  - shape: slanting corner cut, V or square, read from the note; not written = SHAPE TO CONFIRM (dashed box only).
//  - a missing size is never replaced by a default.
import type { PartFeature } from './partLayout';

export type NotchShape = 'CORNER_CUT' | 'VEE' | 'SQUARE';
export type NotchFeature = Pick<PartFeature, 'positionMm' | 'sizeMm' | 'lengthMm' | 'note'>;
export type Pt = [number, number];

export interface Notch {
  shape: NotchShape | null;
  alongMm: number | null;
  deepMm: number | null;
  /** The note says which size is along the member and which is across the face. */
  dirKnown: boolean;
  at: 'A' | 'B' | 'MID' | null;
  /** Extent along the member from end A, mm; null = size or position not known. */
  fromMm: number | null;
  toMm: number | null;
  /** Cut from the heel / bottom edge instead of the toe / top edge. */
  heel: boolean;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const N = '(\\d+(?:\\.\\d+)?)';
const STATED = new RegExp(`${N}\\s*along\\s*x\\s*${N}\\s*deep`, 'i');
const LANARSY = new RegExp(`${N}\\s*along the length,\\s*${N}\\s*toe`, 'i');
const BC = new RegExp(`\\bBC\\s*${N}\\s*x\\s*${N}`, 'i');
const PAIR = new RegExp(`${N}\\s*(?:mm)?\\s*[x×*]\\s*${N}`, 'i');
const pair = (re: RegExp, t: string): Pt | null => {
  const m = t.match(re);
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? [Number(m[1]), Number(m[2])] : null;
};
const pos = (v: number | null | undefined) => (v != null && v > 0 ? v : null);

export function notchShapeOf(note: string | null | undefined): NotchShape | null {
  const t = String(note ?? '');
  if (/\bV[\s-]*(notch|cut|shape\w*)\b|\bvee\b/i.test(t)) return 'VEE';
  if (/\bsquare (notch|cut)\b|\brectang\w*|\bcorner notch\b|\bcope\b/i.test(t)) return 'SQUARE';
  if (/\bcorner cut\b|\bchamfer\w*|\bbevel\w*|\bBC\s*\d/i.test(t)) return 'CORNER_CUT';
  return null;
}

/** Text that states both directions; kept in the note so the sizes can never be read the wrong way round. */
export const notchSizeText = (alongMm: number, deepMm: number) => `notch ${r1(alongMm)}x${r1(deepMm)} · ${r1(alongMm)} along x ${r1(deepMm)} deep`;

/** The note with its stated size replaced by the given one. */
export function withNotchSize(note: string | null | undefined, alongMm: number, deepMm: number): string {
  const rest = String(note ?? '')
    .replace(new RegExp(`(notch\\s*${N}\\s*x\\s*${N}\\s*·\\s*)?${N}\\s*along\\s*x\\s*${N}\\s*deep`, 'gi'), '')
    .replace(/^[\s·]+|[\s·]+$/g, '');
  return [notchSizeText(alongMm, deepMm), rest].filter(Boolean).join(' · ').slice(0, 300);
}

export function notchOf(f: NotchFeature, lengthMm: number | null): Notch {
  const t = String(f.note ?? '');
  const bc = pair(BC, t);
  const stated = pair(STATED, t) ?? pair(LANARSY, t) ?? (bc && /detail\s*'?A\b/i.test(t) ? bc : null);
  const stored: [number | null, number | null] = [pos(f.lengthMm), pos(f.sizeMm)];
  const noted = stored[0] == null && stored[1] == null ? pair(PAIR, t) : null;
  const [alongMm, deepMm] = stated ?? bc ?? (noted ? [noted[1], noted[0]] : stored);
  const p = f.positionMm;
  const L = lengthMm && lengthMm > 0 ? lengthMm : null;
  let at: Notch['at'] = null;
  let fromMm: number | null = null;
  let toMm: number | null = null;
  if (p != null) {
    // The position is the centre of the notch; at (or reaching over) an end it is an end cut starting at that end.
    const half = (alongMm ?? 0) / 2;
    at = p - half <= 0 ? 'A' : L && p + half >= L ? 'B' : 'MID';
    if (alongMm) [fromMm, toMm] = at === 'A' ? [0, alongMm] : at === 'B' ? [L! - alongMm, L!] : [p - half, p + half];
  }
  return { shape: notchShapeOf(t), alongMm, deepMm, dirKnown: !!stated, at, fromMm, toMm, heel: /\bheel\b/i.test(t) && !/\btoe\b/i.test(t) };
}

/** Callout without the note, e.g. "CORNER CUT 16 along x 28 deep". Unknown things are said, never filled in. */
export function notchText(n: Notch): string {
  const name = n.shape === 'CORNER_CUT' ? 'CORNER CUT' : n.shape === 'VEE' ? 'V NOTCH' : n.shape === 'SQUARE' ? 'SQUARE NOTCH' : 'NOTCH';
  if (n.alongMm == null && n.deepMm == null) return `${name} – SIZE TO CONFIRM${n.shape ? '' : ', SHAPE TO CONFIRM'}`;
  const v = (x: number | null) => (x == null ? '?' : String(r1(x)));
  const tbc = [n.alongMm == null || n.deepMm == null ? 'SIZE' : n.dirKnown ? '' : 'DIRECTION', n.shape ? '' : 'SHAPE'].filter(Boolean);
  return `${name} ${v(n.alongMm)} along x ${v(n.deepMm)} deep${tbc.length ? ` (${tbc.join(' + ')} TO CONFIRM)` : ''}`;
}

/** Something about the cut is not stated on the record. */
export const notchOpen = (n: Notch) => !n.shape || !n.dirKnown || n.alongMm == null || n.deepMm == null || n.at == null;

/** Slot length: stored, else the note ("18x60 slot"); null = not known (never 2 x the width). */
export function slotLengthMm(f: Pick<PartFeature, 'sizeMm' | 'lengthMm' | 'note'>): number | null {
  if (pos(f.lengthMm)) return f.lengthMm!;
  const m = pair(PAIR, String(f.note ?? ''));
  return m && f.sizeMm && Math.min(...m) === f.sizeMm ? Math.max(...m) : null;
}

/** Cut boundary inside the face, from its end nearest A to its end nearest B (x from A, y from the heel / bottom). */
function cutPath(n: Notch, depthMm: number): Pt[] | null {
  if (!n.shape || n.fromMm == null || n.toMm == null || n.deepMm == null) return null;
  const edge = n.heel ? 0 : depthMm;
  const y = n.heel ? Math.min(n.deepMm, depthMm) : Math.max(depthMm - n.deepMm, 0);
  const [a, b] = [n.fromMm, n.toMm];
  if (n.shape === 'SQUARE') return n.at === 'A' ? [[a, y], [b, y], [b, edge]] : n.at === 'B' ? [[a, edge], [a, y], [b, y]] : [[a, edge], [a, y], [b, y], [b, edge]];
  if (n.at === 'A' && n.shape === 'CORNER_CUT') return [[a, y], [b, edge]];
  if (n.at === 'B' && n.shape === 'CORNER_CUT') return [[a, edge], [b, y]];
  return [[a, edge], [(a + b) / 2, y], [b, edge]];
}

/** Outline of a face with its cuts taken out (closed, mm). */
export function faceOutline(lengthMm: number, depthMm: number, notches: Notch[]): Pt[] {
  const side = (heel: boolean) => {
    const edge = heel ? 0 : depthMm;
    const cuts = notches.filter((n) => n.heel === heel).map((n) => ({ n, path: cutPath(n, depthMm) })).filter((c): c is { n: Notch; path: Pt[] } => !!c.path).sort((x, y) => x.n.fromMm! - y.n.fromMm!);
    const pts: Pt[] = [];
    if (cuts[0]?.n.at !== 'A') pts.push([0, edge]);
    for (const c of cuts) pts.push(...c.path);
    if (cuts[cuts.length - 1]?.n.at !== 'B') pts.push([lengthMm, edge]);
    return pts;
  };
  return [...side(true), ...side(false).reverse()];
}

/** Metal removed by the cut (closed, mm). Shape not known = its full box (the worst case). */
export function notchRegion(n: Notch, depthMm: number): Pt[] | null {
  const path = cutPath(n.shape ? n : { ...n, shape: 'SQUARE' }, depthMm);
  if (!path) return null;
  const edge = n.heel ? 0 : depthMm;
  return n.at === 'A' ? [[0, edge], ...path] : n.at === 'B' ? [...path, [n.toMm!, edge]] : path;
}

function distToRegion([px, py]: Pt, poly: Pt[]): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j];
    const [x2, y2] = poly[i];
    if (y1 > py !== y2 > py && px < ((x1 - x2) * (py - y2)) / (y1 - y2) + x2) inside = !inside;
    const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    const k = l2 ? Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2)) : 0;
    best = Math.min(best, Math.hypot(px - x1 - k * (x2 - x1), py - y1 - k * (y2 - y1)));
  }
  return inside ? -best : best;
}

/**
 * Steel left between a notch and a hole / slot of the same face, mm (0 or less = the notch cuts into it). Direction not
 * known = the smaller of the two ways round. null = a size or the notch position is not known.
 */
export function steelLeftMm(n: Notch, depthMm: number, lengthMm: number, h: { positionMm: number; gaugeMm: number; diaMm: number; slotLengthMm?: number | null }): number | null {
  if (n.alongMm == null || n.deepMm == null || n.fromMm == null || n.toMm == null) return null;
  const c = (n.fromMm + n.toMm) / 2;
  const a2 = n.deepMm;
  const [f2, t2] = n.at === 'A' ? [0, a2] : n.at === 'B' ? [lengthMm - a2, lengthMm] : [c - a2 / 2, c + a2 / 2];
  const ways = n.dirKnown ? [n] : [n, { ...n, alongMm: a2, deepMm: n.alongMm, fromMm: f2, toMm: t2 }];
  const half = Math.max(((h.slotLengthMm ?? h.diaMm) - h.diaMm) / 2, 0);
  const steps = half ? 10 : 0;
  let best = Infinity;
  for (const w of ways) {
    const reg = notchRegion(w, depthMm);
    if (!reg) return null;
    for (let i = 0; i <= steps; i++) best = Math.min(best, distToRegion([h.positionMm - half + (steps ? (2 * half * i) / steps : 0), h.gaugeMm], reg) - h.diaMm / 2);
  }
  return best;
}
