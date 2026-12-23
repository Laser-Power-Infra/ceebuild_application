// Production part drawing page (Puja 05-12-2026: "each part no one drawing with 70 % of the page covering the
// dimensional view of the part"). Pure layout maths, no pdf-lib: the page zones (view ~70 % of the page, title
// block / part data / notes in the bottom band), the fit of the part into the view (aspect kept; a slender member
// is scaled on its length and only its depth is enlarged – then the sheet says NOT TO SCALE and every dimension
// figure stays the true value) and the hole dimension chain (edge – pitch – edge). Drawn by
// src/lib/fabdrawing/partAssembly.ts. Units: mm on the sheet, origin bottom-left (PDF convention).

import { notchOf, notchText, slotLengthMm } from './notchShape';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const boxArea = (b: Box) => b.w * b.h;

/** A3 landscape (mm). */
export const PART_PAGE: { w: number; h: number } = { w: 420, h: 297 };

// Page proportions (fractions of the page height / frame width). Drawing geometry only – no business values.
const MARGIN_K = 10 / 297;
const BAND_K = 46 / 297; // bottom band: part data | notes | title block
const HEADER_K = 10 / 297; // mark title strip above the view
const DATA_K = 0.35; // of the frame width
const NOTES_K = 0.28;

export interface PartPageLayout {
  page: { w: number; h: number };
  frame: Box;
  /** Mark / part no. title strip above the view. */
  header: Box;
  /** The dimensional view area (part + its dimensions + section). */
  view: Box;
  /** Part data table (bottom left). */
  data: Box;
  /** Operations / basis / to confirm (bottom middle). */
  notes: Box;
  /** Title block (bottom right). */
  title: Box;
  /** view area / page area. */
  viewRatio: number;
}

export function partPageLayout(page: { w: number; h: number } = PART_PAGE): PartPageLayout {
  const m = Math.round(page.h * MARGIN_K * 10) / 10;
  const frame: Box = { x: m, y: m, w: page.w - 2 * m, h: page.h - 2 * m };
  const band = page.h * BAND_K;
  const head = page.h * HEADER_K;
  const header: Box = { x: frame.x, y: frame.y + frame.h - head, w: frame.w, h: head };
  const view: Box = { x: frame.x, y: frame.y + band, w: frame.w, h: frame.h - band - head };
  const dw = frame.w * DATA_K;
  const nw = frame.w * NOTES_K;
  const data: Box = { x: frame.x, y: frame.y, w: dw, h: band };
  const notes: Box = { x: frame.x + dw, y: frame.y, w: nw, h: band };
  const title: Box = { x: frame.x + dw + nw, y: frame.y, w: frame.w - dw - nw, h: band };
  return { page, frame, header, view, data, notes, title, viewRatio: boxArea(view) / (page.w * page.h) };
}

// ------------------------------------------------------------------ fit of the part into the view

/** Space inside the view (mm): end labels / gauge dims left, the factory stamp + hole chains on top, overall length below. */
export const VIEW_PAD = { left: 26, right: 12, top: 24, bottom: 8 };
/** Column on the right of the view for the enlarged cross-section. */
export const SECTION_COL = 64;
/** Right column of a part drawing with the process-stages table (enlarged section on top, stages below). */
export const STAGE_COL = 112;
/** Height above each face strip for its hole chain (two label rows). */
export const DIM_ABOVE = 15;
/** Height below the last strip for the overall length. */
export const DIM_BELOW = 14;
/** Gap between two face strips (besides the next strip's chain). */
export const STRIP_GAP = 4;
/** A slender member's depth is enlarged until the faces fill this share of the free height … */
export const DEPTH_FILL = 0.45;
/** … but never more than this many times its true scale. */
export const MAX_EXAGGERATION = 20;

export interface FitInput {
  /** Cut length (mm); null / 0 = not known (drawn full width, NOT TO SCALE). */
  lengthMm: number | null;
  /** Width of each face drawn as a strip along the length (angle: leg A, leg B; channel: web, flange; flat: width). */
  faces: { label: string; depthMm: number | null }[];
  /** Reserve the right column for the cross-section. */
  section: boolean;
  /** Width of that right column (mm), default SECTION_COL; the part drawing widens it (STAGE_COL) for the process-stages table under the section. */
  sideColMm?: number;
  /** Share of the free height a slender member's faces may fill (default DEPTH_FILL). */
  depthFill?: number;
}

export interface FitStrip {
  face: number;
  label: string;
  depthMm: number;
  box: Box;
}

export interface PartFit {
  /** Area the strips and their dimensions use. */
  zone: Box;
  sectionBox: Box | null;
  /** Sheet mm per part mm along the length (sx) and across the depth (sy). */
  sx: number;
  sy: number;
  /** sy / sx (1 = true shape). */
  exaggeration: number;
  notToScale: boolean;
  /** Why it is not to scale (printed). */
  scaleNote: string;
  lengthDrawn: number;
  strips: FitStrip[];
}

const DEFAULT_DEPTH = 50;

export function fitPartView(view: Box, input: FitInput): PartFit {
  const zone: Box = {
    x: view.x + VIEW_PAD.left,
    y: view.y + VIEW_PAD.bottom,
    w: view.w - VIEW_PAD.left - VIEW_PAD.right - (input.section ? (input.sideColMm ?? SECTION_COL) : 0),
    h: view.h - VIEW_PAD.top - VIEW_PAD.bottom,
  };
  const sectionBox: Box | null = input.section ? { x: zone.x + zone.w + 6, y: zone.y, w: (input.sideColMm ?? SECTION_COL) - 6, h: zone.h } : null;
  const faces = input.faces.length ? input.faces : [{ label: '', depthMm: null }];
  const depthKnown = faces.every((f) => !!f.depthMm && f.depthMm > 0);
  const fill = input.depthFill ?? DEPTH_FILL;
  const depths = faces.map((f) => (f.depthMm && f.depthMm > 0 ? f.depthMm : DEFAULT_DEPTH));
  const sumD = depths.reduce((a, d) => a + d, 0);
  const n = faces.length;
  const free = Math.max(10, zone.h - n * DIM_ABOVE - (n - 1) * STRIP_GAP - DIM_BELOW);
  const L = input.lengthMm && input.lengthMm > 0 ? input.lengthMm : null;

  let sx: number;
  let sy: number;
  let lengthDrawn: number;
  if (L === null) {
    lengthDrawn = zone.w;
    sy = (free * fill) / sumD;
    sx = sy;
  } else {
    const s = Math.min(zone.w / L, free / sumD);
    sx = s;
    sy = s;
    if (sumD * s < free * fill) {
      // Slender member: true scale on the length, depth enlarged (capped) – NOT TO SCALE.
      sx = zone.w / L;
      sy = Math.min(free / sumD, Math.max(s, Math.min((free * fill) / sumD, sx * MAX_EXAGGERATION)));
    }
    lengthDrawn = L * sx;
  }
  const exaggeration = sy / sx;
  const notToScale = L === null || !depthKnown || exaggeration > 1.001;
  const scaleNote =
    L === null
      ? 'NOT TO SCALE – cut length not known'
      : !depthKnown
        ? 'NOT TO SCALE – section size not read'
        : exaggeration > 1.001
          ? `NOT TO SCALE – depth enlarged ${round1(exaggeration)}x for clarity; dimension figures are true (mm)`
          : `Scale ${scaleText(sx)} – dimensions in mm`;

  // Strips stacked top-down, the block centred in the zone.
  const block = n * DIM_ABOVE + (n - 1) * STRIP_GAP + depths.reduce((a, d) => a + d * sy, 0) + DIM_BELOW;
  let top = zone.y + zone.h - Math.max(0, (zone.h - block) / 2);
  const x = zone.x + Math.max(0, (zone.w - lengthDrawn) / 2);
  const strips: FitStrip[] = faces.map((f, i) => {
    top -= DIM_ABOVE;
    const h = depths[i] * sy;
    const box: Box = { x, y: top - h, w: lengthDrawn, h };
    top = box.y - STRIP_GAP;
    return { face: i, label: f.label, depthMm: depths[i], box };
  });
  return { zone, sectionBox, sx, sy, exaggeration, notToScale, scaleNote, lengthDrawn, strips };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** "1:20", "2:1" – the nearest readable ratio of a sheet-mm-per-part-mm scale. */
export function scaleText(s: number): string {
  if (!(s > 0)) return '–';
  if (s >= 1) return `${round1(s)}:1`;
  return `1:${round1(1 / s)}`;
}

// ------------------------------------------------------------------ dimensions

export interface DimSeg {
  fromMm: number;
  toMm: number;
  kind: 'EDGE' | 'PITCH';
  label: string;
}

const fmt = (v: number) => String(round1(v));

/**
 * Hole chain along the member from end A: end A → first hole (edge distance), hole → hole (pitch), last hole → end B
 * (edge distance, when the length is known). Positions are distinct and sorted; out-of-range positions are kept (the
 * drawing shows them as they were captured – validation flags them).
 */
export function holeChain(lengthMm: number | null, positionsMm: number[]): DimSeg[] {
  const ps = [...new Set(positionsMm.filter((p) => Number.isFinite(p)).map((p) => round1(p)))].sort((a, b) => a - b);
  if (!ps.length) return [];
  const out: DimSeg[] = [];
  if (ps[0] > 0) out.push({ fromMm: 0, toMm: ps[0], kind: 'EDGE', label: fmt(ps[0]) });
  for (let i = 1; i < ps.length; i++) out.push({ fromMm: ps[i - 1], toMm: ps[i], kind: 'PITCH', label: fmt(ps[i] - ps[i - 1]) });
  const last = ps[ps.length - 1];
  if (lengthMm && lengthMm > last) out.push({ fromMm: last, toMm: lengthMm, kind: 'EDGE', label: fmt(lengthMm - last) });
  return out;
}

/**
 * Label rows for chain dimensions drawn side by side: row 0 unless its label would overlap the previous label
 * of that row, then row 1, 2 … (labels: centre x and width on the sheet, in drawing order).
 */
export function labelRows(labels: { center: number; width: number }[], gap = 1): number[] {
  const rightEdge: number[] = [];
  return labels.map((l) => {
    const left = l.center - l.width / 2;
    let row = 0;
    while (rightEdge[row] !== undefined && rightEdge[row] + gap > left) row++;
    rightEdge[row] = l.center + l.width / 2;
    return row;
  });
}

// ------------------------------------------------------------------ faces of a section

export interface SectionShape {
  shape: 'ANGLE' | 'FLAT' | 'CHANNEL' | 'PIPE' | 'ROUND' | 'OTHER';
  a: number | null;
  b: number | null;
  t: number | null;
}

/** The faces drawn as strips: angle = leg A + leg B, channel = web + flange, flat / round / pipe / other = one view. */
export function sectionFaces(g: SectionShape): { label: string; depthMm: number | null }[] {
  switch (g.shape) {
    case 'ANGLE':
      return [
        { label: `LEG A (${g.a ?? '?'})`, depthMm: g.a },
        { label: `LEG B (${g.b ?? g.a ?? '?'})`, depthMm: g.b ?? g.a },
      ];
    case 'CHANNEL':
      return [
        { label: `WEB (${g.a ?? '?'})`, depthMm: g.a },
        { label: `FLANGE (${g.b ?? '?'})`, depthMm: g.b },
      ];
    case 'FLAT':
      return [{ label: `FACE (${g.a ?? '?'} wide)`, depthMm: g.a }];
    case 'ROUND':
    case 'PIPE':
      return [{ label: `ELEVATION (dia ${g.a ?? '?'})`, depthMm: g.a }];
    default:
      return [{ label: 'ELEVATION', depthMm: g.a }];
  }
}

/** Face index of a captured hole ("LEG B", "FLANGE", 1 …); 0 when not said. */
export function faceIndex(face: string | number | null | undefined, faces: number): number {
  if (typeof face === 'number') return face >= 0 && face < faces ? face : 0;
  const s = String(face ?? '').toUpperCase();
  if (faces > 1 && /\b(B|LEG\s*B|FLANGE|2)\b/.test(s)) return 1;
  return 0;
}

/**
 * Production-drawing features other than holes / bends (Puja 05-12-2026: "they are basically production drawings,
 * not simply part drawings" – every slot, notch and weld drawn and dimensioned, with the part's marking).
 */
export interface PartFeature {
  /** FISHTAIL = end A slit along the root and the legs bent outward (post grouted in concrete; ASSAM_DRG_1412). */
  kind: 'SLOT' | 'NOTCH' | 'WELD' | 'FISHTAIL';
  /** From end A along the member, mm; null = not given (weld: along the full joint). */
  positionMm: number | null;
  /** Slot width (dia) / notch depth across the face, mm (read a notch with notchShape.notchOf). */
  sizeMm?: number | null;
  /** Slot length / notch size along the member / weld length, mm. */
  lengthMm?: number | null;
  gaugeMm?: number | null;
  face?: number | string | null;
  weldType?: string | null;
  weldPitchMm?: number | null;
  /** Fish-tail: angle each leg is bent outward (degrees); lengthMm = slit length. */
  angleDeg?: number | null;
  note?: string | null;
  toConfirm?: boolean;
  /** Where the value comes from (featureBasis.ValueSource: DRAWING | REFERENCE | STANDARD | MANUAL); the reference drawing no. is in the note. */
  source?: string | null;
}

/** Short callout of a feature, e.g. "SLOT 18 x 40", "NOTCH 20 x 30", "FILLET 6 x 50 @ 150". */
export function featureLabel(f: PartFeature): string {
  const n = (v: number | null | undefined) => (v == null ? '?' : fmt(v));
  const tbc = f.toConfirm ? ' (TBC)' : '';
  if (f.kind === 'SLOT') return `SLOT ${n(f.sizeMm)} x ${n(slotLengthMm(f))}${tbc}`;
  if (f.kind === 'FISHTAIL') return `FISH-TAIL END A – slit ${n(f.lengthMm)} along the root, legs bent ${n(f.angleDeg)}° outward${tbc}`;
  if (f.kind === 'NOTCH') return `${notchText(notchOf(f, null))}${f.note ? ` – ${f.note}` : ''}${tbc}`;
  return `${String(f.weldType || 'FILLET').toUpperCase()} WELD ${n(f.sizeMm)}${f.lengthMm ? ` x ${n(f.lengthMm)}` : ''}${f.weldPitchMm ? ` @ ${n(f.weldPitchMm)} c/c` : ''}${f.note ? ` – ${f.note}` : ''}${tbc}`;
}

/** Shop operation lines for the features (added to the drawing's OPERATIONS list). */
export function featureOps(fs: PartFeature[]): string[] {
  const at = (f: PartFeature) => (f.positionMm != null ? ` at ${fmt(f.positionMm)} mm from end A` : '');
  return fs.map((f) => (f.kind === 'WELD' ? `Weld: ${featureLabel(f)}${at(f)}` : f.kind === 'FISHTAIL' ? `Cut and cold-bend ${featureLabel(f)}` : `${f.kind === 'SLOT' ? 'Punch / cut' : 'Cut'} ${featureLabel(f)}${at(f)}`));
}

/**
 * Where the mark is hard-stamped: the middle of the longest clear stretch between the ends and every hole / slot /
 * notch / bend position (keeps the stamp off the features). null when the length is not known.
 */
export function markingSpot(lengthMm: number | null, featurePositionsMm: number[]): number | null {
  if (!lengthMm || lengthMm <= 0) return null;
  const ps = [0, ...featurePositionsMm.filter((p) => Number.isFinite(p) && p > 0 && p < lengthMm), lengthMm].sort((a, b) => a - b);
  let best = { from: 0, gap: -1 };
  for (let i = 1; i < ps.length; i++) if (ps[i] - ps[i - 1] > best.gap) best = { from: ps[i - 1], gap: ps[i] - ps[i - 1] };
  return round1(best.from + best.gap / 2);
}
