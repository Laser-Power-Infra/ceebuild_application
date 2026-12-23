// Parametric BOM template: DTR fencing (APDCL RDSS type, drawing RDSS/ASSAM/22). Pure.
//
// The drawing has no parts list: members, cut lengths and qty per set come from the governing
// dimensions read off the plan / elevation (captured values) plus the fabrication rules below.
// The rules are the ones behind Ceebuild BOM CPL0000108 + Rev 2 (28-11-2026) and are shown on every
// line ("basis"), so production can check each length against the drawing. A captured value below
// the confidence limit is never used silently: the lines that depend on it carry its confidence and
// are highlighted until a person confirms the value.

import { LOW_CONFIDENCE, type Captured, type DraftBom, type DraftBomLine } from './types';

/** Governing dimensions of the DTR fencing drawing (captured from the drawing or typed). */
export const DTR_PARAMS = [
  { key: 'PLAN_LENGTH', label: 'Plan length (outer, mm)', hint: 'Plan of DTR fencing: long side, e.g. 3200' },
  { key: 'PLAN_WIDTH', label: 'Plan width (outer, mm)', hint: 'Plan: short side, e.g. 2150' },
  { key: 'GATE_WIDTH', label: 'Gate opening (mm)', hint: 'Plan: GATE, e.g. 1200' },
  { key: 'PILLAR_SIZE', label: 'Post pillar / PCC size (mm)', hint: 'Plan: 230 x 230 PCC around each post' },
  { key: 'FENCE_HEIGHT', label: 'Fence height above wall (mm)', hint: 'Elevation: mesh / gate panel above the brick wall, e.g. 1200 + 300 = 1500' },
  { key: 'WALL_ABOVE_GL', label: 'Brick wall above GL (mm)', hint: 'Elevation, e.g. 300 (client correction: 300 above FGL)' },
  { key: 'EMBED_BELOW_GL', label: 'Post embedment below GL (mm)', hint: 'Elevation, e.g. 600' },
  { key: 'BAR_PITCH', label: 'Gate bar pitch (mm c/c)', hint: 'GTP: MS 12 mm square bar @ 100 c/c' },
  { key: 'POST_SPACING', label: 'Max post spacing (mm, blank = posts at corners + gate only)', hint: 'Only when the plan shows intermediate posts' },
] as const;
export type DtrParamKey = (typeof DTR_PARAMS)[number]['key'];
export type DtrParams = Partial<Record<DtrParamKey, Captured<number>>>;

/** Sections, from the GTP particulars (captured) – defaults are the APDCL GTP. */
export interface DtrSections {
  post: string;
  flat: string;
  gateBar: string;
  latchRod: string;
  latchPlate: string;
  latchPipe: string;
}
export const DTR_DEFAULT_SECTIONS: DtrSections = {
  post: 'Angle 75x75x6',
  flat: 'Flat 75x6',
  gateBar: 'SQ bar 12',
  latchRod: 'Round 16',
  latchPlate: 'Flat 50x6',
  latchPipe: 'Pipe 20 NB (B)',
};

/** Fabrication rules of the template (not on the drawing): editable, defaults as BOM CPL0000108. */
export interface DtrRules {
  /** Post stops this much above the bottom of the post pit (PCC base). */
  postBottomClearMm: number;
  /** Belting flat stops this much short of the pillar face, each end (pillar/2 + this from the post centre). */
  beltClearMm: number;
  /** Gate leaf: opening less this = horizontal flat length (hinge + latch clearances, frame verticals). */
  gateDeductMm: number;
  /** Gate infill bars: gate height less this (top + bottom). */
  gateBarDeductMm: number;
  /** Mesh clamp strip: fence height less this. */
  clampDeductMm: number;
  /** Chain-link mesh run: perimeter less gate less this per post. */
  meshPerPostDeductMm: number;
  /** Mesh weight kg per running m (4 mm wire, 75 x 75, 1500 high). */
  meshKgPerM: number;
  /** Hinge kg per piece. */
  hingeKg: number;
}
export const DTR_DEFAULT_RULES: DtrRules = {
  postBottomClearMm: 60,
  beltClearMm: 25,
  gateDeductMm: 205,
  gateBarDeductMm: 100,
  clampDeductMm: 50,
  meshPerPostDeductMm: 140,
  meshKgPerM: 4.5,
  hingeKg: 0.35,
};

/** kg/m of the template sections (GTP Sections master values); the server passes the master. */
export const DTR_KG_PER_M: Record<string, number> = {
  'Angle 75x75x6': 6.8,
  'Flat 75x6': 3.5325,
  'SQ bar 12': 1.13,
  'Round 16': 1.58,
  'Flat 50x6': 2.355,
  'Pipe 20 NB (B)': 1.56, // IS 1239 Pt 1 medium 20 NB – Puja 23-12-2026 (1.58 from 11-12 to 23-12-2026)
};

const r3 = (v: number) => Math.round(v * 1000 + 1e-6) / 1000;
/** Unit weight kg = kg/m x length / 1000, 3 decimals (as the BOM sheet). */
export const unitWt = (kgPerM: number | null, lengthMm: number | null) => (kgPerM === null || lengthMm === null ? null : Math.round(kgPerM * lengthMm + 1e-6) / 1000);

export class MissingParamError extends Error {
  constructor(readonly missing: string[]) {
    super(`Enter / confirm: ${missing.join(', ')}`);
  }
}

/**
 * DTR fencing BOM from the captured dimensions. Throws MissingParamError when a required
 * dimension is missing (it is never guessed).
 */
export function dtrFencingBom(input: { params: DtrParams; sets: number; sections?: Partial<DtrSections>; rules?: Partial<DtrRules>; kgPerM?: Record<string, number | null> }): DraftBom {
  const p = input.params;
  const S = { ...DTR_DEFAULT_SECTIONS, ...(input.sections ?? {}) };
  const R = { ...DTR_DEFAULT_RULES, ...(input.rules ?? {}) };
  const kg = (sec: string) => input.kgPerM?.[sec] ?? DTR_KG_PER_M[sec] ?? null;
  const required: DtrParamKey[] = ['PLAN_LENGTH', 'PLAN_WIDTH', 'GATE_WIDTH', 'PILLAR_SIZE', 'FENCE_HEIGHT', 'WALL_ABOVE_GL', 'EMBED_BELOW_GL', 'BAR_PITCH'];
  const missing = required.filter((k) => p[k]?.value === null || p[k]?.value === undefined || !(Number(p[k]!.value) > 0));
  if (missing.length) throw new MissingParamError(missing.map((k) => DTR_PARAMS.find((d) => d.key === k)!.label));
  if (!(input.sets > 0)) throw new MissingParamError(['No. of sets']);
  const v = (k: DtrParamKey) => Number(p[k]!.value);
  const c = (...ks: DtrParamKey[]) => Math.min(1, ...ks.map((k) => p[k]?.confidence ?? 1));

  const L = v('PLAN_LENGTH');
  const W = v('PLAN_WIDTH');
  const G = v('GATE_WIDTH');
  const P = v('PILLAR_SIZE');
  const H = v('FENCE_HEIGHT');
  const WALL = v('WALL_ABOVE_GL');
  const EMB = v('EMBED_BELOW_GL');
  const PITCH = v('BAR_PITCH');
  const spacing = p.POST_SPACING?.value ? Number(p.POST_SPACING.value) : null;

  // Posts: 4 corners + 1 gate post (the gate hangs on a corner post) + intermediates on spans over the spacing.
  const gateSidePanel = L - G - P;
  const spans = [L, W, W, gateSidePanel];
  const intermediates = spacing ? spans.reduce((a, s) => a + Math.max(0, Math.ceil(s / spacing) - 1), 0) : 0;
  const posts = 5 + intermediates;
  const endDeduct = P / 2 + R.beltClearMm; // each end, from the outer plan dimension

  const lines: DraftBomLine[] = [];
  const add = (l: Omit<DraftBomLine, 'unitWtKg' | 'wtPerSetKg' | 'totalQty' | 'totalWtKg' | 'kgPerM'> & { kgPerM?: number | null }) => {
    const k = l.kgPerM === undefined ? kg(l.section) : l.kgPerM;
    // Unrounded unit weight for the set / total weights (as the BOM sheet), shown to 3 decimals.
    const uw = l.category === 'BOUGHT_OUT' && l.lengthMm === null ? k : k === null || l.lengthMm === null ? null : (k * l.lengthMm) / 1000;
    const flags = [...l.flags];
    if (l.confidence < LOW_CONFIDENCE) flags.unshift('Low-confidence dimension behind this line – confirm against the drawing');
    if (k === null) flags.push(`kg/m of ${l.section} not in the GTP Sections master`);
    lines.push({
      ...l,
      kgPerM: k,
      unitWtKg: uw === null ? null : r3(uw),
      wtPerSetKg: uw === null || l.qtyPerSet === null ? null : r3(uw * l.qtyPerSet),
      totalQty: l.qtyPerSet === null ? null : l.qtyPerSet * input.sets,
      totalWtKg: uw === null || l.qtyPerSet === null ? null : r3(uw * l.qtyPerSet * input.sets),
      flags,
    });
  };

  const postLen = H + WALL + EMB - R.postBottomClearMm;
  const postBasis = `fence ${H} + wall ${WALL} + embedment ${EMB} - ${R.postBottomClearMm} clear of PCC base`;
  const postFlags = ['Holes: 18 dia earthing hole (drawing) + mesh-strip holes – TO ADD (see M1/M2)'];
  add({ mark: 'A1', member: 'GI Post', item: 'Post – corner', section: S.post, lengthMm: postLen, qtyPerSet: 1, category: 'STRUCTURE', basis: postBasis, confidence: c('FENCE_HEIGHT', 'WALL_ABOVE_GL', 'EMBED_BELOW_GL'), flags: postFlags, group: 'Posts' });
  add({ mark: 'A2', member: 'GI Post', item: 'Post – gate (with latch pipe A2 KIT)', section: S.post, lengthMm: postLen, qtyPerSet: 1, category: 'STRUCTURE', basis: postBasis, confidence: c('FENCE_HEIGHT', 'WALL_ABOVE_GL', 'EMBED_BELOW_GL'), flags: [], group: 'Posts' });
  add({
    mark: 'A3',
    member: 'GI Post',
    item: 'Post – intermediate / corner',
    section: S.post,
    lengthMm: postLen,
    qtyPerSet: posts - 2,
    category: 'STRUCTURE',
    basis: `${postBasis}; qty = 3 corners${intermediates ? ` + ${intermediates} intermediate` : ''}`,
    confidence: c('FENCE_HEIGHT', 'WALL_ABOVE_GL', 'EMBED_BELOW_GL', ...(spacing ? (['POST_SPACING'] as const) : [])),
    flags: [],
    group: 'Posts',
  });

  const beltNote = intermediates ? ['Belting taken continuous over intermediate posts – confirm joints'] : [];
  add({ mark: 'B1', member: 'Belting Flat', item: 'Belting – long side', section: S.flat, lengthMm: L - 2 * endDeduct, qtyPerSet: 2, category: 'STRUCTURE', basis: `plan length ${L} - 2 x (${P}/2 + ${R.beltClearMm}); top + bottom`, confidence: c('PLAN_LENGTH', 'PILLAR_SIZE'), flags: beltNote, group: 'Belting' });
  add({ mark: 'B2', member: 'Belting Flat', item: 'Belting – short sides', section: S.flat, lengthMm: W - 2 * endDeduct, qtyPerSet: 4, category: 'STRUCTURE', basis: `plan width ${W} - 2 x (${P}/2 + ${R.beltClearMm}); top + bottom, 2 sides`, confidence: c('PLAN_WIDTH', 'PILLAR_SIZE'), flags: beltNote, group: 'Belting' });
  add({ mark: 'B3', member: 'Belting Flat', item: 'Belting – gate side', section: S.flat, lengthMm: gateSidePanel - 2 * endDeduct, qtyPerSet: 2, category: 'STRUCTURE', basis: `plan length ${L} - gate ${G} - gate pillar ${P} - 2 x (${P}/2 + ${R.beltClearMm}); top + bottom`, confidence: c('PLAN_LENGTH', 'GATE_WIDTH', 'PILLAR_SIZE'), flags: [], group: 'Belting' });

  const clamp = H - R.clampDeductMm;
  const clampFlags = ['Not drawn on the approved drawing (added in BOM Rev 2) – section and holes to CONFIRM before cutting'];
  add({ mark: 'M1', member: 'Mesh clamp strip', item: 'Vertical flat – fixes chain-link mesh to post', section: S.flat, lengthMm: clamp, qtyPerSet: posts, category: 'STRUCTURE', basis: `fence height ${H} - ${R.clampDeductMm}; one per post`, confidence: Math.min(c('FENCE_HEIGHT'), 0.6), flags: clampFlags, group: 'Mesh strips' });
  add({ mark: 'M2', member: 'Mesh clamp strip', item: 'Vertical flat – fixes mesh at gate-side posts', section: S.flat, lengthMm: clamp, qtyPerSet: 2, category: 'STRUCTURE', basis: `fence height ${H} - ${R.clampDeductMm}; gate-side posts`, confidence: Math.min(c('FENCE_HEIGHT'), 0.6), flags: clampFlags, group: 'Mesh strips' });

  const gateH = H + WALL;
  const gateHoriz = G - R.gateDeductMm;
  const bars = Math.floor(gateHoriz / PITCH);
  add({ mark: 'G-1', member: 'Gate', item: 'Gate horizontal', section: S.flat, lengthMm: gateHoriz, qtyPerSet: 3, category: 'STRUCTURE', basis: `gate ${G} - ${R.gateDeductMm} (hinge / latch clearance + frame); top, middle, bottom`, confidence: c('GATE_WIDTH'), flags: [], group: 'Gate G1' });
  add({ mark: 'G-1 KIT-2', member: 'Gate', item: 'Gate vertical', section: S.flat, lengthMm: gateH, qtyPerSet: 2, category: 'STRUCTURE', basis: `fence ${H} + wall ${WALL} (gate from GL)`, confidence: c('FENCE_HEIGHT', 'WALL_ABOVE_GL'), flags: [], group: 'Gate G1' });
  add({ mark: 'G-1 KIT-3', member: 'Gate', item: `Gate infill bars @${PITCH} c/c`, section: S.gateBar, lengthMm: gateH - R.gateBarDeductMm, qtyPerSet: bars, category: 'STRUCTURE', basis: `gate height ${gateH} - ${R.gateBarDeductMm}; qty = floor(${gateHoriz} / ${PITCH})`, confidence: c('FENCE_HEIGHT', 'WALL_ABOVE_GL', 'GATE_WIDTH', 'BAR_PITCH'), flags: [], group: 'Gate G1' });

  // Standard latch kit and hardware (not dimensioned on the drawing: template kit, as CPL0000108).
  const kit = ['Standard latch / hinge kit of the template (not dimensioned on the drawing)'];
  add({ mark: 'L1', member: 'Latch', item: 'Lock handle', section: S.latchRod, lengthMm: 450, qtyPerSet: 1, category: 'STRUCTURE', basis: 'template kit', confidence: 1, flags: kit, group: 'Latch' });
  add({ mark: 'L1 KIT-1', member: 'Latch', item: 'Latch plate', section: S.latchPlate, lengthMm: 150, qtyPerSet: 1, category: 'STRUCTURE', basis: 'template kit', confidence: 1, flags: [], group: 'Latch' });
  add({ mark: 'L1 KIT-2', member: 'Latch', item: 'Locking washer', section: S.latchPlate, lengthMm: 50, qtyPerSet: 3, category: 'STRUCTURE', basis: 'template kit', confidence: 1, flags: [], group: 'Latch' });
  add({ mark: 'A2 KIT', member: 'Latch', item: 'Latch hole pipe', section: S.latchPipe, lengthMm: 60, qtyPerSet: 1, category: 'STRUCTURE', basis: 'template kit', confidence: 1, flags: [], group: 'Latch' });
  add({ mark: 'KABJA', member: 'Hinge', item: 'Hinge 1x4 inch', section: 'Bought-out', kgPerM: R.hingeKg, lengthMm: null, qtyPerSet: 2, category: 'BOUGHT_OUT', basis: 'template kit (kg per piece)', confidence: 1, flags: [], group: 'Hardware' });
  const meshRun = 2 * (L + W) - G - posts * R.meshPerPostDeductMm;
  add({
    mark: 'MW',
    member: 'Mesh',
    item: `Chain-link mesh 4 mm, 75x75, ${H} high`,
    section: 'Bought-out',
    kgPerM: R.meshKgPerM,
    lengthMm: meshRun,
    qtyPerSet: 1,
    category: 'BOUGHT_OUT',
    basis: `perimeter 2 x (${L} + ${W}) - gate ${G} - ${posts} posts x ${R.meshPerPostDeductMm}`,
    confidence: c('PLAN_LENGTH', 'PLAN_WIDTH', 'GATE_WIDTH'),
    flags: [],
    group: 'Hardware',
  });

  const wtPerSet = r3(lines.reduce((a, l) => a + (l.wtPerSetKg ?? 0), 0));
  const openPoints: string[] = [];
  for (const d of DTR_PARAMS) {
    const x = p[d.key];
    if (x && x.value !== null && x.confidence < LOW_CONFIDENCE) openPoints.push(`${d.label}: ${x.value} read with low confidence (${Math.round(x.confidence * 100)}%) – confirm.`);
  }
  openPoints.push('M1 / M2 mesh clamp strips: section, hole dia / pitch and qty per set to confirm (not drawn on the approved drawing).');
  openPoints.push('Posts A1 / A2 / A3: holes for M1 / M2 to match the strips (drawing shows the 18 dia earthing hole only).');
  return { template: 'DTR_FENCING', sets: input.sets, lines, wtPerSetKg: wtPerSet, totalWtKg: r3(wtPerSet * input.sets), openPoints };
}

/** Template parameters from the captured dimensions (AI) – missing keys stay missing. */
export function dtrParamsFromCapture(dims: { key: string; valueMm: number | null; confidence: number; note: string | null }[]): DtrParams {
  const out: DtrParams = {};
  for (const d of DTR_PARAMS) {
    const hit = dims.find((x) => x.key === d.key && x.valueMm !== null);
    if (hit) out[d.key] = { value: hit.valueMm, confidence: hit.confidence, source: 'AI', note: hit.note };
  }
  return out;
}

/** Sections from the captured GTP particulars, falling back to the template default (flagged). */
export function dtrSectionsFromGtp(gtp: { item: string; section: string }[]): { sections: DtrSections; notes: string[] } {
  const s = { ...DTR_DEFAULT_SECTIONS };
  const notes: string[] = [];
  const find = (re: RegExp) => gtp.find((g) => re.test(`${g.item} ${g.section}`));
  const angle = find(/ANGLE|POST/i)?.section.match(/(\d+)\s*[xX×]\s*(\d+)\s*[xX×]\s*(\d+)/);
  if (angle) s.post = `Angle ${angle[1]}x${angle[2]}x${angle[3]}`;
  else notes.push(`Post section not read from the GTP – template default ${s.post}.`);
  const flat = gtp.find((g) => /FLAT/i.test(g.item) && /\d+\s*[xX×]\s*\d+/.test(g.section))?.section.match(/(\d+)\s*[xX×]\s*(\d+)/);
  if (flat) s.flat = `Flat ${flat[1]}x${flat[2]}`;
  else notes.push(`Flat section not read from the GTP – template default ${s.flat}.`);
  const sq = find(/SQUARE|SQ\b/i)?.section.match(/(\d+)/);
  if (sq) s.gateBar = `SQ bar ${sq[1]}`;
  else notes.push(`Gate bar not read from the GTP – template default ${s.gateBar}.`);
  return { sections: s, notes };
}
