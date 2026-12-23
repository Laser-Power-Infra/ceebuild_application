// Part drawing basis + fallback geometry + rule checks (Puja 08-12-2026, Lanarsy PO 112 annexure:
// "detailed part drawing is reqd with all views of the part with final view too", "it should not be on hold as
// already preapproved drawings have been referred"). Pure (tested):
//  - every hole / slot / notch / weld carries its SOURCE: the approved drawing of this order (DRAWING), an earlier
//    approved drawing of the same item / client (REFERENCE, its no. in the note), the drawing standards (STANDARD,
//    IS 800 clearance / IS SP:6 gauge / edge factor) or typed (MANUAL);
//  - a part whose values are not all from this order's approved sheet is printed "FOR APPROVAL" – never held:
//    the stages are released and QC checks the first-off piece against the drawing before the batch;
//  - a bolted part with no captured holes gets the standard end holes (source STANDARD) instead of a blank view;
//  - the rule checks (section, length, holes inside the part, edge distance, gauge inside the leg, hole dia vs
//    bolt, bends / welds inside the length) run on every part before it is drawn and print on the sheet.

import { gaugeFor, holeDia, minEdge, sectionGeom, DEFAULT_STANDARDS, type DrawingStandard } from './standards';
import { faceIndex, sectionFaces, type PartFeature } from '../drawingmap/partLayout';
import { notchOf, slotLengthMm, steelLeftMm } from '../drawingmap/notchShape';

export type ValueSource = 'DRAWING' | 'REFERENCE' | 'STANDARD' | 'MANUAL';

export const SOURCE_LABEL: Record<ValueSource, string> = {
  DRAWING: 'Approved drg (this order)',
  REFERENCE: 'Earlier approved drg',
  STANDARD: 'IS / drawing standard',
  MANUAL: 'Typed',
};

/** Source of a value; anything unknown counts as typed. */
export function sourceOf(v: string | null | undefined): ValueSource {
  const s = String(v ?? '').toUpperCase();
  return s === 'DRAWING' || s === 'REFERENCE' || s === 'STANDARD' ? s : 'MANUAL';
}

/** "Earlier approved drg 351DM" – the reference drawing no. is kept in the feature note ("ref 351DM" / "351DM"). */
export function sourceText(source: string | null | undefined, note?: string | null): string {
  const s = sourceOf(source);
  // HOLES_CAPTURE_1012 / rule 214: read from the client's approved sheet by the feature capture.
  if (s === 'DRAWING' && /approved sheet \(captured\)|read from the approved sheet/i.test(String(note ?? ''))) return 'Approved sheet (captured)';
  const ref = s === 'REFERENCE' ? String(note ?? '').replace(/^\s*ref(erence)?\s*(drg|drawing)?\s*[:\-–]?\s*/i, '').trim() : '';
  return ref ? `${SOURCE_LABEL[s]} ${ref}` : SOURCE_LABEL[s];
}

export interface BasisHole {
  diaMm: number;
  positionMm: number;
  gaugeMm?: number | null;
  face?: number | string | null;
  source?: string | null;
  note?: string | null;
}

export interface BasisInput {
  mark: string;
  member?: string | null;
  item?: string | null;
  section: string;
  lengthMm: number | null;
  holes?: BasisHole[] | null;
  bends?: { positionMm: number; angleDeg: number }[] | null;
  features?: (PartFeature & { source?: string | null })[] | null;
  operations?: string[] | null;
  /** Bolt of the part when known ("M16", 16); else from the member text, else the standard M16. */
  bolt?: string | number | null;
  ctx?: { parent?: { drawingNo?: string | null; available?: boolean; sheet?: boolean } | null } | null;
}

export interface PartBasis {
  /** Not every value is from this order's approved sheet: the sheet says FOR APPROVAL (never HOLD). */
  forApproval: boolean;
  /** Sources used, in print order, e.g. ["Earlier approved drg 351DM", "IS / drawing standard"]. */
  sources: string[];
  /** One line for the title block / card. */
  text: string;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Basis of a part drawing from the sources of its values and the approved sheet on file. */
export function partBasis(p: BasisInput): PartBasis {
  const vals: { source?: string | null; note?: string | null }[] = [...(p.holes ?? []), ...(p.features ?? [])];
  const sheet = !(p.ctx?.parent?.sheet === false || p.ctx?.parent?.available === false);
  const sources = [...new Set(vals.map((v) => sourceText(v.source ?? (sheet ? 'DRAWING' : 'MANUAL'), v.note)))];
  const allApproved = sheet && vals.every((v) => v.source == null || sourceOf(v.source) === 'DRAWING');
  const forApproval = !allApproved;
  const no = p.ctx?.parent?.drawingNo ?? null;
  const text = forApproval
    ? `FOR APPROVAL – values from ${sources.length ? sources.join(' + ') : 'the drawing standards'}${!sheet && no ? ` (approved sheet ${no} not on file)` : ''}; stages released, QC checks the first-off piece against this drawing`
    : `As approved drawing ${no ?? ''}`.trim();
  return { forApproval, sources, text };
}

/** Members that are bolted at site (holes expected even when none are captured). */
const BOLTED = /\b(clamp|brac\w*|belting|tie|cross\s*arm|bracket|cleat|strip|stay|support)\b/i;
const NOT_BOLTED = /\b(welded\s*(piece|flat)|stiffener|gusset\s*welded|rod|bolt|eye)\b/i;

/** Bolt dia from the part / member text ("M16", "M12x40"), else null. */
function boltOfText(t: string): number | null {
  const m = t.toUpperCase().match(/\bM\s?(\d{1,2})\b/);
  return m ? Number(m[1]) : null;
}

/**
 * Standard end holes for a bolted part with no captured holes (source STANDARD): one hole at each end, end distance =
 * max(edge factor × hole dia, half the face width) rounded up to 5 mm, on the IS SP:6 gauge of the leg (angle) / centre of the web or flat.
 * null = not a bolted part, or the section / length is not known (then nothing is assumed).
 */
export function standardHoles(p: BasisInput, stds: DrawingStandard[] = DEFAULT_STANDARDS): BasisHole[] | null {
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  const text = `${p.member ?? ''} ${p.item ?? ''} ${(p.operations ?? []).join(' ')}`;
  if (!L || NOT_BOLTED.test(text) || !(BOLTED.test(text) || /\b(drill|punch|hole)/i.test(text))) return null;
  const g = sectionGeom(p.section);
  if (!g.a || (g.shape !== 'ANGLE' && g.shape !== 'CHANNEL' && g.shape !== 'FLAT')) return null;
  const bolt = typeof p.bolt === 'number' ? p.bolt : (boltOfText(String(p.bolt ?? '')) ?? boltOfText(text) ?? 16);
  const dia = holeDia(bolt, stds);
  if (!dia) return null;
  const face = g.a;
  const gauge = g.shape === 'ANGLE' ? (gaugeFor(g.a, stds) ?? r1(g.a / 2)) : r1(face / 2);
  // Shop value: rounded up to the next 5 mm.
  const end = Math.ceil(Math.max(minEdge(dia, g.shape === 'FLAT' ? g.a : null, stds), face / 2) / 5) * 5;
  if (L < 2 * end + dia) return [{ diaMm: dia, positionMm: r1(L / 2), gaugeMm: gauge, face: 0, source: 'STANDARD', note: 'one hole at mid-length (short part)' }];
  return [
    { diaMm: dia, positionMm: end, gaugeMm: gauge, face: 0, source: 'STANDARD', note: `end distance ${end}` },
    { diaMm: dia, positionMm: r1(L - end), gaugeMm: gauge, face: 0, source: 'STANDARD', note: `end distance ${end}` },
  ];
}

/**
 * Notch clear of the holes / slots of its face (Puja 23-12-2026). Fails when the cut runs into a hole, and when it cannot
 * be checked because a size, gauge or position is missing – that is said, never passed. null = nothing to compare.
 */
function notchClash(p: BasisInput, L: number | null): PartCheck | null {
  const feats = p.features ?? [];
  const faces = sectionFaces(sectionGeom(p.section));
  const cuts = feats.filter((f) => f.kind === 'NOTCH');
  const hs = [
    ...(p.holes ?? []).map((h) => ({ name: `Ø${r1(h.diaMm)}`, positionMm: h.positionMm as number | null, gaugeMm: h.gaugeMm ?? null, diaMm: h.diaMm as number | null, len: h.diaMm as number | null, face: h.face })),
    ...feats.filter((f) => f.kind === 'SLOT').map((f) => ({ name: `slot ${f.sizeMm ?? '?'}x${slotLengthMm(f) ?? '?'}`, positionMm: f.positionMm, gaugeMm: f.gaugeMm ?? null, diaMm: f.sizeMm ?? null, len: slotLengthMm(f), face: f.face })),
  ];
  if (!cuts.length || !hs.length) return null;
  const bad: string[] = [];
  const open = new Set<string>();
  let min = Infinity;
  let compared = 0;
  for (const c of cuts) {
    const n = notchOf(c, L);
    const fi = faceIndex(c.face, faces.length);
    const depth = faces[fi]?.depthMm;
    for (const h of hs.filter((x) => faceIndex(x.face, faces.length) === fi)) {
      compared++;
      if (!L || !depth) open.add('section / length');
      else if (n.alongMm == null || n.deepMm == null) open.add('notch size');
      else if (n.at == null) open.add('notch position');
      else if (h.positionMm == null) open.add('slot position');
      else if (h.diaMm == null || h.len == null) open.add('slot size');
      else if (h.gaugeMm == null) open.add('hole gauge');
      else {
        const left = steelLeftMm(n, depth, L, { positionMm: h.positionMm, gaugeMm: h.gaugeMm, diaMm: h.diaMm, slotLengthMm: h.len })!;
        min = Math.min(min, left);
        if (left <= 0) bad.push(`notch at ${n.at === 'MID' ? r1(c.positionMm!) : `end ${n.at}`} cuts into ${h.name} @ ${r1(h.positionMm)}`);
      }
    }
  }
  if (!compared) return null;
  const detail = [...bad, ...(open.size ? [`cannot be checked – ${[...open].join(', ')} missing`] : [])];
  return { rule: 'Notch clear of holes', ok: !detail.length, detail: detail.length ? detail.join(', ') : `least steel ${r1(min)} mm` };
}

export interface PartCheck {
  rule: string;
  ok: boolean;
  detail: string;
}

/**
 * Rule checks of one part before it is drawn / used (AI validation rule, Puja 03-12-2026: section, length and every
 * feature checked against the item, the approved drawing and the BOM). `bom` = the order BOM line of the mark.
 */
export function partChecks(p: BasisInput, bom: { section?: string | null; lengthMm?: number | null } | null, stds: DrawingStandard[] = DEFAULT_STANDARDS, sameSection: (a: string, b: string) => boolean = (a, b) => a.replace(/\s+/g, '').toUpperCase() === b.replace(/\s+/g, '').toUpperCase()): PartCheck[] {
  const out: PartCheck[] = [];
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  const g = sectionGeom(p.section);
  if (bom?.section) out.push({ rule: 'Section = BOM', ok: sameSection(p.section, bom.section), detail: `${p.section} / BOM ${bom.section}` });
  if (bom?.lengthMm) out.push({ rule: 'Length = BOM', ok: !!L && Math.abs(L - bom.lengthMm) <= 2, detail: `${L ?? '–'} / BOM ${bom.lengthMm} mm (±2)` });
  out.push({ rule: 'Cut length known', ok: !!L, detail: L ? `${L} mm` : 'missing' });
  const holes = p.holes ?? [];
  const bad: string[] = [];
  const edge: string[] = [];
  const gauge: string[] = [];
  for (const h of holes) {
    if (L && (h.positionMm < 0 || h.positionMm > L)) bad.push(`Ø${r1(h.diaMm)} @ ${r1(h.positionMm)}`);
    const e = minEdge(h.diaMm, g.shape === 'FLAT' ? g.a : null, stds);
    const near = L ? Math.min(h.positionMm, L - h.positionMm) : h.positionMm;
    // Edge factor (1.5 d) is the minimum; a hole may sit closer only when the approved drawing shows it.
    if (near + 0.01 < Math.min(e, 1.5 * h.diaMm) && sourceOf(h.source) !== 'DRAWING') edge.push(`Ø${r1(h.diaMm)} @ ${r1(h.positionMm)} (${r1(near)} < ${r1(e)})`);
    const depth = g.shape === 'ANGLE' ? g.a : g.shape === 'CHANNEL' ? (h.face === 1 || /flange/i.test(String(h.face ?? '')) ? g.b : g.a) : g.a;
    if (h.gaugeMm != null && depth && (h.gaugeMm - h.diaMm / 2 < 0 || h.gaugeMm + h.diaMm / 2 > depth)) gauge.push(`Ø${r1(h.diaMm)} g ${r1(h.gaugeMm)} on ${depth}`);
  }
  if (holes.length) {
    out.push({ rule: 'Holes inside the part', ok: !bad.length, detail: bad.length ? bad.join(', ') : `${holes.length} hole(s)` });
    out.push({ rule: 'Edge / end distance', ok: !edge.length, detail: edge.length ? edge.join(', ') : '≥ 1.5 × dia' });
    out.push({ rule: 'Gauge inside the face', ok: !gauge.length, detail: gauge.length ? gauge.join(', ') : 'ok' });
  }
  const nc = notchClash(p, L);
  if (nc) out.push(nc);
  const outside = [...(p.bends ?? []).map((b) => b.positionMm), ...(p.features ?? []).map((f) => f.positionMm).filter((x): x is number => x != null)].filter((x) => L && (x < 0 || x > L));
  if ((p.bends ?? []).length || (p.features ?? []).length) out.push({ rule: 'Bends / slots / welds inside the length', ok: !outside.length, detail: outside.length ? outside.map(r1).join(', ') : 'ok' });
  return out;
}

/** "6 / 6 checks passed" or "2 checks failed: …" for the sheet. */
export function checksLine(cs: PartCheck[]): { text: string; ok: boolean } {
  const failed = cs.filter((c) => !c.ok);
  if (!failed.length) return { text: `Rule checks: ${cs.length} / ${cs.length} passed (${cs.map((c) => c.rule).join(', ')})`, ok: true };
  return { text: `Rule checks FAILED – ${failed.map((c) => `${c.rule}: ${c.detail}`).join('; ')}`, ok: false };
}
