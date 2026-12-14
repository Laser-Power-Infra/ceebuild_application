// Assam DTR fencing as per the client approved drawing RDSS/ASSAM/22 Rev 00 (APDCL letter
// APDCL/CGM(PP&D)/RDSS/GTP/LASER/64 dt 10-08-2023; Puja 14-12-2026) – maintenance job ASSAM_DRG_1412 for WO-29
// (CEE-000542, 33 sets) and WO-9 (CEE-000538, 100 sets). Pure: the post hole / feature schedule (one Ø18 earthing hole,
// fish-tail end A, belting weld positions), the BOM line values kept as BOM CPL0000108 Rev 3, the weld check against the
// stored data and small helpers. Never the word for a quantity group of material – line item / challan only.
//
// Post geometry (end A = bottom / fish-tail end, all from end A):
//   embedded below FGL 540 · earthing hole FGL+600 = 1140, gauge 40, leg A · bottom belting flat seated on the coping top
//   FGL+350 = 890 · top belting flat flush with the post top FGL+1800 = 2340.

import type { PartHole } from '@/lib/fabdrawing/partAssembly';
import type { PartFeature } from '@/lib/drawingmap/partLayout';

export const ASSAM_DRG = 'RDSS/ASSAM/22';
export const ASSAM_DRG_REV = '00';
export const APDCL_LETTER = 'APDCL/CGM(PP&D)/RDSS/GTP/LASER/64 dt 10-08-2023';
export const REASON = 'As per approved drg RDSS/ASSAM/22 – Puja 14-12-2026';
export const BASIS_NOTE = 'Not on approved drg – as BOM CPL0000108 Rev 3 (PO)';
export const REV_NOTE = 'A3 description + basis notes as per approved drg';
export const FISH_TAIL_NOTE = 'detail as drawing symbol – size Ceebuild standard';

export const POST_MARKS = ['A1', 'A2', 'A3'] as const;
export const STRIP_MARKS = ['M1', 'M2'] as const;
export const KIT_MARKS = ['K1', 'A1-KIT', 'A1-KIT2'] as const;
/** Production drawings re-issued for both orders (one sheet per mark). */
export const SHEET_MARKS = [...POST_MARKS, ...STRIP_MARKS, ...KIT_MARKS] as const;

/** Post levels from the approved drawing (mm). */
export const POST = {
  embedMm: 540,
  earthAboveFglMm: 600,
  holeDiaMm: 18,
  gaugeMm: 40,
  topAboveFglMm: 1800,
  copingTopAboveFglMm: 350,
  fishTailSlitMm: 150,
  fishTailAngleDeg: 15,
} as const;
export const EARTH_HOLE_FROM_A = POST.embedMm + POST.earthAboveFglMm; // 1140
export const TOP_FLAT_FROM_A = POST.embedMm + POST.topAboveFglMm; // 2340 (= post length)
export const BOTTOM_FLAT_FROM_A = POST.embedMm + POST.copingTopAboveFglMm; // 890

/** Mesh strips M1 / M2 exactly as BOM CPL0000108 Rev 3 (no holes – welded). */
export const STRIP_SPEC: Record<(typeof STRIP_MARKS)[number], { section: string; lengthMm: number; qtyPerSet: number }> = {
  M1: { section: 'Flat 75x6', lengthMm: 1450, qtyPerSet: 5 },
  M2: { section: 'Flat 75x6', lengthMm: 1450, qtyPerSet: 2 },
};

export const up = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
/** Mark key without spaces ("A2 KIT" = "A2KIT"). */
export const mk = (s: unknown) => up(s).replace(/\s+/g, '');

/** The one earthing hole of a post (leg A). */
export function postHoles(): PartHole[] {
  return [{ diaMm: POST.holeDiaMm, positionMm: EARTH_HOLE_FROM_A, gaugeMm: POST.gaugeMm, face: 0, source: 'DRAWING', note: `for earthing – FGL+${POST.earthAboveFglMm} (${ASSAM_DRG})` }];
}

/** Fish-tail at end A: slit along the root (heel), each leg cold-bent outward. */
export function fishTailFeature(): PartFeature {
  return {
    kind: 'FISHTAIL',
    positionMm: 0,
    lengthMm: POST.fishTailSlitMm,
    angleDeg: POST.fishTailAngleDeg,
    face: null,
    note: `${POST.fishTailSlitMm} slit along the root (heel), each leg cold-bent ${POST.fishTailAngleDeg}° outward – ${FISH_TAIL_NOTE}`,
    toConfirm: false,
    source: 'STANDARD',
  };
}

/** Belting welds on the post: bottom flat on the coping top, top flat flush with the post top (positions from end A). */
export function postWelds(lengthMm: number | null): PartFeature[] {
  const top = lengthMm && lengthMm > 0 ? Math.min(lengthMm, TOP_FLAT_FROM_A) : TOP_FLAT_FROM_A;
  return [
    { kind: 'WELD', positionMm: BOTTOM_FLAT_FROM_A, sizeMm: null, weldType: 'FILLET', face: null, note: `bottom belting flat B1 / B2 / B3 – bottom edge seated on the coping top FGL+${POST.copingTopAboveFglMm}; weld size not on the approved drg`, toConfirm: false, source: 'DRAWING' },
    { kind: 'WELD', positionMm: top, sizeMm: null, weldType: 'FILLET', face: null, note: `top belting flat B1 / B2 / B3 – top edge flush with the post top FGL+${POST.topAboveFglMm}; weld size not on the approved drg`, toConfirm: false, source: 'DRAWING' },
  ];
}

/** Hole / feature schedule of a post A1 / A2 / A3; toConfirm lists what the data does not settle. */
export function postSchedule(lengthMm: number | null): { holes: PartHole[]; features: PartFeature[]; toConfirm: string[] } {
  const toConfirm: string[] = [];
  if (lengthMm !== TOP_FLAT_FROM_A) toConfirm.push(`Post cut length ${lengthMm ?? 'blank'} mm differs from ${TOP_FLAT_FROM_A} (${POST.embedMm} embedded + FGL+${POST.topAboveFglMm}, top flat flush with the post top) – TO CONFIRM`);
  return { holes: postHoles(), features: [fishTailFeature(), ...postWelds(lengthMm)], toConfirm };
}

/** drawing_features rows (one per kind / position group) of a post. */
export interface FeatureRowSpec {
  kind: string;
  positions: string | null;
  diaMm: number | null;
  offsetMm: number | null;
  face: string | null;
  count: number | null;
  bendAngle: number | null;
  weldType: string | null;
  weldLength: number | null;
  source: string;
  toConfirm: boolean;
  note: string;
}
export function postFeatureRows(lengthMm: number | null): FeatureRowSpec[] {
  const s = postSchedule(lengthMm);
  const h = s.holes[0];
  const ft = s.features.find((f) => f.kind === 'FISHTAIL')!;
  const welds = s.features.filter((f) => f.kind === 'WELD');
  return [
    { kind: 'HOLE', positions: String(h.positionMm), diaMm: h.diaMm, offsetMm: h.gaugeMm ?? null, face: 'leg A', count: 1, bendAngle: null, weldType: null, weldLength: null, source: 'DRAWING', toConfirm: false, note: `${h.note} – ${REASON}` },
    { kind: 'FISHTAIL', positions: '0', diaMm: null, offsetMm: null, face: null, count: 1, bendAngle: ft.angleDeg ?? null, weldType: null, weldLength: ft.lengthMm ?? null, source: 'STANDARD', toConfirm: false, note: `${ft.note} – ${REASON}` },
    ...welds.map((w) => ({ kind: 'WELD', positions: String(w.positionMm), diaMm: null, offsetMm: null, face: null, count: 1, bendAngle: null, weldType: 'FILLET', weldLength: null, source: 'DRAWING', toConfirm: false, note: `${w.note} – ${REASON}` })),
  ];
}

/** "1 × Ø18 @ 1140 g 40 leg A; FISH-TAIL @ 0 …; WELD @ 890" – one line for the report. */
export function scheduleText(holes: { diaMm: number; positionMm: number; gaugeMm?: number | null; face?: number | string | null }[] | null | undefined, features: PartFeature[] | null | undefined = [], bends: { positionMm: number; angleDeg: number }[] | null | undefined = []): string {
  const parts: string[] = [];
  if (holes == null) parts.push('holes not captured');
  else if (!holes.length) parts.push('no holes');
  else {
    const by = new Map<string, number[]>();
    for (const h of holes) {
      const k = `Ø${h.diaMm}|${h.gaugeMm ?? '–'}|${h.face ?? 0}`;
      by.set(k, [...(by.get(k) ?? []), h.positionMm]);
    }
    for (const [k, ps] of by) {
      const [d, g, f] = k.split('|');
      parts.push(`${ps.length} × ${d} @ ${[...ps].sort((a, b) => a - b).join(' / ')} g ${g}${f && f !== '0' ? ` face ${f}` : ''}`);
    }
  }
  for (const f of features ?? []) parts.push(`${f.kind}${f.positionMm != null ? ` @ ${f.positionMm}` : ''}${f.kind === 'FISHTAIL' ? ` (slit ${f.lengthMm ?? '?'}, ${f.angleDeg ?? '?'}°)` : ''}`);
  for (const b of bends ?? []) parts.push(`BEND ${b.angleDeg}° @ ${b.positionMm}`);
  return parts.join('; ');
}

/** A3 is a corner post only. */
export function a3Description(desc: string | null | undefined): string | null {
  if (desc == null) return null;
  return desc.replace(/intermediate\s*\/\s*corner/i, 'corner');
}

const LOW = /low.?confidence/i;
/** The "low-confidence – confirm" flags removed from a BOM line (raw values and issues), the basis note put in. */
export function scrubLowConfidence(raw: Record<string, unknown> | null | undefined, issues: string | null | undefined, basis: string = BASIS_NOTE): { raw: Record<string, unknown>; issues: string | null; removed: string[] } {
  const out: Record<string, unknown> = { ...(raw ?? {}) };
  const removed: string[] = [];
  for (const [k, v] of Object.entries(out)) {
    if (typeof v === 'string' && LOW.test(v) && k !== 'basis') {
      removed.push(v);
      delete out[k];
    } else if (Array.isArray(v)) {
      const keep = v.filter((x) => !(typeof x === 'string' && LOW.test(x)));
      if (keep.length !== v.length) {
        removed.push(...v.filter((x) => typeof x === 'string' && LOW.test(x)).map(String));
        out[k] = keep;
      }
    }
  }
  const segs = String(issues ?? '')
    .split(/\s*[;|]\s*/)
    .filter(Boolean);
  const keepSegs = segs.filter((s) => !LOW.test(s));
  removed.push(...segs.filter((s) => LOW.test(s)));
  if (out.basis && out.basis !== basis) out.basisBefore = out.basis;
  out.basis = basis;
  out.basisNote = basis;
  return { raw: out, issues: keepSegs.length ? keepSegs.join('; ') : null, removed };
}

/** Revision no. in a BOM upload name ("Rev 3 – hinge parts …" = 3); null = none. */
export function bomRevNo(fileName: string | null | undefined): number | null {
  const m = String(fileName ?? '').match(/\bRev\.?\s*(\d+)\b/i);
  return m ? Number(m[1]) : null;
}

/** Next revision no. after the given ones (numbers or "R2" / "2"); 0 when there is none. */
export function nextRev(revs: (string | number | null | undefined)[]): number {
  const ns = revs
    .map((r) => String(r ?? '').replace(/\D/g, ''))
    .filter((s) => s !== '')
    .map(Number);
  return ns.length ? Math.max(...ns) + 1 : 0;
}

/**
 * Bought-out hinge 1x4 inch (KABJA) – never on the BOM, its purchase lines cancelled. Args: mark, then description /
 * item / section. A fabricated mark is never the KABJA, even when its description says "kabja" (K1 = "Hinge plate
 * (kabja)", Flat 50x6 x 300 – kept on the BOM, Puja 14-12-2026): a BOM mark (K1, A1-KIT, …) or a steel section = no.
 */
const FABRICATED_MARK = /^(A1-KIT|[AKMVHGB]\d)/i;
const STEEL_SECTION = /\b(flat|fl|angle|isa|channel|ismc|round|rod|square|sq|pipe|plate|bar)\b/i;
export function isKabja(mark?: string | null, ...texts: (string | null | undefined)[]): boolean {
  const m = String(mark ?? '').trim();
  if (/^kabja$/i.test(m)) return true;
  const t = texts.map((x) => String(x ?? '')).join(' ');
  if (/hinge\s*1\s*[x×]\s*4/i.test(`${m} ${t}`)) return true;
  if (m && FABRICATED_MARK.test(m)) return false;
  if (STEEL_SECTION.test(t)) return false;
  return /kabja/i.test(`${m} ${t}`);
}

export interface WeldCheckInput {
  /** Cut length of the posts on the BOM (A1 / A2 / A3). */
  postLengths: { mark: string; lengthMm: number | null }[];
  /** Drawing-capture values (null = not captured). */
  params: { FENCE_HEIGHT?: number | null; WALL_ABOVE_GL?: number | null; EMBED_BELOW_GL?: number | null };
  /** Template rule: post stops this much above the bottom of the pit (dtrFencing DTR_DEFAULT_RULES). */
  postBottomClearMm: number;
  /** Weld positions stored for posts / belting (drawing features, earlier sheets): where + positions. */
  stored: { where: string; positionsMm: number[] }[];
}
export interface WeldCheckRow {
  check: string;
  approved: string;
  found: string;
  result: 'SAME' | 'DIFFERS' | 'NOT IN DATA';
  action: string;
}

/** Weld / level check: the approved drawing's values against what the data and the drawing generator have. Pure. */
export function weldCheck(i: WeldCheckInput): WeldCheckRow[] {
  const rows: WeldCheckRow[] = [];
  const res = (a: number, b: number | null | undefined): WeldCheckRow['result'] => (b == null ? 'NOT IN DATA' : Math.abs(a - b) < 0.5 ? 'SAME' : 'DIFFERS');
  for (const p of i.postLengths) {
    const r = res(TOP_FLAT_FROM_A, p.lengthMm);
    rows.push({ check: `Post ${p.mark} cut length (top flat flush with the post top = FGL+${POST.topAboveFglMm})`, approved: `${TOP_FLAT_FROM_A} (${POST.embedMm} embedded + ${POST.topAboveFglMm})`, found: p.lengthMm == null ? 'blank' : `${p.lengthMm} (BOM)`, result: r, action: r === 'SAME' ? '–' : 'Reported only – BOM length not changed (TO CONFIRM)' });
  }
  const { FENCE_HEIGHT: fh, WALL_ABOVE_GL: wall, EMBED_BELOW_GL: emb } = i.params;
  const embedded = emb == null ? null : emb - i.postBottomClearMm;
  rows.push({ check: 'Post embedded below FGL', approved: String(POST.embedMm), found: emb == null ? 'not captured' : `${embedded} (capture ${emb} − ${i.postBottomClearMm} clear of PCC base)`, result: res(POST.embedMm, embedded), action: 'Approved value used on the sheets' });
  const top = fh == null || wall == null ? null : fh + wall;
  rows.push({ check: 'Post top above FGL', approved: String(POST.topAboveFglMm), found: top == null ? 'not captured' : `${top} (fence ${fh} + wall ${wall})`, result: res(POST.topAboveFglMm, top), action: 'Approved value used on the sheets' });
  rows.push({ check: 'Coping top above FGL (bottom belting flat seat)', approved: String(POST.copingTopAboveFglMm), found: wall == null ? 'not captured' : `${wall} (brick wall above GL in the capture; coping not captured)`, result: res(POST.copingTopAboveFglMm, wall), action: `Bottom flat weld at ${BOTTOM_FLAT_FROM_A} from end A on the new sheets` });
  rows.push({ check: 'Earthing hole from end A', approved: `${EARTH_HOLE_FROM_A} (FGL+${POST.earthAboveFglMm})`, found: embedded == null ? 'not captured' : `${embedded + POST.earthAboveFglMm} (capture embedment + ${POST.earthAboveFglMm})`, result: res(EARTH_HOLE_FROM_A, embedded == null ? null : embedded + POST.earthAboveFglMm), action: `Hole at ${EARTH_HOLE_FROM_A} on the new sheets` });
  const want = [BOTTOM_FLAT_FROM_A, TOP_FLAT_FROM_A];
  for (const s of i.stored) {
    const odd = s.positionsMm.filter((p) => !want.some((w) => Math.abs(w - p) < 0.5));
    rows.push({ check: `Stored weld positions – ${s.where}`, approved: want.join(' / '), found: s.positionsMm.length ? s.positionsMm.join(' / ') : 'no position (along the joint)', result: !s.positionsMm.length ? 'NOT IN DATA' : odd.length ? 'DIFFERS' : 'SAME', action: odd.length || !s.positionsMm.length ? `Replaced by ${want.join(' / ')} on the posts` : '–' });
  }
  rows.push({ check: 'Drawing generator (assembly joints text)', approved: `bottom flat bottom edge ${BOTTOM_FLAT_FROM_A}, top flat top edge ${TOP_FLAT_FROM_A} from end A`, found: '"6 mm continuous fillet weld, top and bottom" – no position', result: 'NOT IN DATA', action: 'Positions put on the post sheets (Rev 3); weld size stays TO CONFIRM' });
  return rows;
}
