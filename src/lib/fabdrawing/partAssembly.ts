// Auto production drawings from a drawing-capture BOM (Puja 28-11-2026, message 11):
//  - one PART drawing per mark (section, cut length, holes / bends / welds as known, finish, qty,
//    parent drawing, order and BOM line; anything assumed is listed "to confirm"),
//  - one ASSEMBLY drawing per item (plan + elevation schematic, exploded gate view, parts table
//    linking each production drawing, joints, fastener list, overall dims, fit-up sequence).
// Pure: models from the BOM, PDF bytes from a model.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { CapturedAssembly, DraftBom, DraftBomLine } from '@/lib/drawingCapture/types';
import { A3_LANDSCAPE, GREY, LIGHT, MM, RED, Sheet } from './primitives';
import { sectionGeom } from './standards';
import { FEATURE_MISSING, partStages, type PartStageRow } from './stageTable';
import { checksLine, partBasis, partChecks, sourceText, standardHoles } from './featureBasis';
import { finalView } from './finalView';
import { sameSection } from '../drawingValidation/data';
import { faceOutline, notchOf, notchOpen, notchRegion, notchText, slotLengthMm, type Notch, type Pt } from '../drawingmap/notchShape';
import { STAGE_COL, faceIndex, featureLabel, fitPartView, holeChain, labelRows, markingSpot, partPageLayout, scaleText, sectionFaces, type Box, type PartFeature } from '../drawingmap/partLayout';

export interface DrawingRef {
  drawingNo: string;
  /** Number (0, 1 …) or a validation revision letter (A, B …, spec section 2). */
  rev: number | string;
  status: string;
}
export interface DrawingContext {
  company: string;
  poNumber: string;
  client: string | null;
  projectRef: string | null;
  state: string | null;
  /**
   * Approved (client) drawing behind the part. available: true = approved sheet on file, false = not
   * available (title block says "Approved drawing not available" in red), undefined = not checked.
   */
  parent: { drawingNo: string | null; revision: string | null; approvalRef: string | null; available?: boolean; /** Approved sheet on file (features can be read from it); false = approved by letter only or missing. */ sheet?: boolean };
  finish: string;
  date: string;
  preparedBy: string;
}

export interface PartDrawingModel {
  kind: 'PART';
  ref: DrawingRef;
  ctx: DrawingContext;
  mark: string;
  member: string;
  item: string;
  section: string;
  lengthMm: number | null;
  qtyPerSet: number;
  sets: number;
  totalQty: number;
  unitWtKg: number | null;
  operations: string[];
  basis: string;
  toConfirm: string[];
  assemblyDrawingNo: string;
  /**
   * Holes captured for the part (validated drawing data, drawing features or the part code geometry):
   * undefined / null = not captured (the view says so in red), [] = no holes. Optional: older stored models have none.
   */
  holes?: PartHole[] | null;
  bends?: { positionMm: number; angleDeg: number }[] | null;
  /** Slots / notches / welds (drawing features), drawn and dimensioned like the holes. Optional: older models have none. */
  features?: PartFeature[] | null;
  /** Common part code (geometry shared across marks / POs), shown in front of the mark. */
  partCode?: string | null;
  /**
   * Route of the mark (operation codes, prodStages plannedRoute: edited > drawing steps > register PROCESS ROUTE) when
   * known; undefined / null = derive the process stages from the geometry. Optional: older stored models have none.
   */
  route?: string[] | null;
  routeSource?: string | null;
  /** Forming item (first-off sample); undefined = by section / description (needsFormingDefault). */
  needsForming?: boolean | null;
  /** Saw kerf per cut (plan_settings.kerf_mm) when known. */
  kerfMm?: number | null;
  /** The order BOM line of the mark (section, cut length) for the rule checks; undefined on older models. */
  bom?: { section: string | null; lengthMm: number | null } | null;
  /** Production card no(s). of the mark, filled at print time (card PDF); shown in the part data. */
  cards?: string[] | null;
  /**
   * Holes are never assumed on this sheet (per-mark sheets, PER_MARK_DRAWINGS_1012, Puja 10-12-2026): no standard IS end
   * holes for a bolted part – holes not captured print "Holes not captured – see approved drawing" in red.
   */
  holesNeverAssumed?: boolean | null;
}

export interface PartHole {
  diaMm: number;
  /** From end A along the member (mm). */
  positionMm: number;
  /** Gauge / edge distance across the face (mm). */
  gaugeMm?: number | null;
  /** Face: 0 = leg A / web / face, 1 = leg B / flange (or the captured text, e.g. "LEG B"). */
  face?: number | string | null;
  /** Source of the hole (featureBasis.ValueSource); old models have none (= the drawing behind the part). */
  source?: string | null;
  /** Reference drawing no. (source REFERENCE) / rule note (STANDARD). */
  note?: string | null;
}

export interface AssemblyDrawingModel {
  kind: 'ASSEMBLY';
  ref: DrawingRef;
  ctx: DrawingContext;
  title: string;
  template: DraftBom['template'];
  sets: number;
  overall: { lengthMm: number | null; widthMm: number | null; heightMm: number | null; gateMm: number | null; wallMm: number | null; embedMm: number | null };
  parts: { mark: string; member: string; item: string; section: string; lengthMm: number | null; qtyPerSet: number; group: string; partDrawingNo: string | null }[];
  joints: string[];
  fasteners: { item: string; qtyPerSet: number }[];
  fitUp: string[];
  toConfirm: string[];
  wtPerSetKg: number;
}

export const partDrawingNo = (base: string, mark: string) => `${base}/P-${mark.replace(/\s+/g, '')}`;
export const assemblyDrawingNo = (base: string) => `${base}/ASSY`;

/** Operations of a part as far as the BOM / template knows them; the rest is "to confirm". */
function partOps(l: DraftBomLine): { ops: string[]; toConfirm: string[] } {
  const ops = [`Cut ${l.section} to ${l.lengthMm ?? '?'} mm (square cut both ends)`];
  const toConfirm = [...l.flags];
  if (/Post/i.test(l.member)) {
    ops.push('Drill / punch 18 dia earthing hole (approved drawing)');
    toConfirm.push('Hole dia and pitch for the mesh clamp strips (M1 / M2) – match the strips');
  } else if (/Belting/i.test(l.member)) toConfirm.push('Welding to posts – only if the approved drawing shows it (rule 221: never from the description)');
  else if (/clamp/i.test(l.member)) toConfirm.push('Bolt holes to match posts – dia and pitch');
  else if (/Gate/i.test(l.member)) ops.push('Weld into the gate frame, 6 mm continuous fillet (IS 813)');
  if (l.lengthMm === null && l.category !== 'BOUGHT_OUT') toConfirm.push('Cut length missing');
  return { ops, toConfirm: [...new Set(toConfirm)] };
}

export function buildPartModels(bom: DraftBom, base: string, ref: (mark: string) => DrawingRef, ctx: DrawingContext): PartDrawingModel[] {
  return bom.lines
    .filter((l) => l.category === 'STRUCTURE')
    .map((l) => {
      const { ops, toConfirm } = partOps(l);
      // AI take-off (user 11-12-2026): holes / operations read from the approved drawing go on the part sheet.
      let holes: PartHole[] | null | undefined;
      if (l.holes) {
        holes = l.holes.filter((h) => h.positionMm !== null).map((h) => ({ diaMm: h.diaMm, positionMm: h.positionMm!, gaugeMm: h.gaugeMm, face: h.face, source: 'DRAWING', note: [h.nos > 1 ? `${h.nos} nos` : null, h.purpose].filter(Boolean).join(' · ') || null }));
        const noPos = l.holes.filter((h) => h.positionMm === null);
        if (noPos.length) toConfirm.push(`Hole position not dimensioned on the drawing: ${noPos.map((h) => `${h.nos} x ${h.diaMm} dia${h.purpose ? ` (${h.purpose})` : ''}`).join(', ')} – mark from the approved drawing`);
        if (l.holes.length) ops.push(`Punch / drill holes: ${l.holes.map((h) => `${h.nos} x ${h.diaMm} dia${h.face ? ` ${h.face}` : ''}`).join(', ')}`);
      }
      for (const o of l.ops ?? []) ops.push(o);
      if (l.qtyPerSet === null) toConfirm.push('Qty per set not read from the drawing – enter it on the BOM');
      return {
        ...(holes !== undefined ? { holes, holesNeverAssumed: true } : {}),
        kind: 'PART' as const,
        ref: ref(l.mark),
        ctx,
        mark: l.mark,
        member: l.member,
        item: l.item,
        section: l.section,
        lengthMm: l.lengthMm,
        qtyPerSet: l.qtyPerSet ?? 0,
        sets: bom.sets,
        totalQty: l.totalQty ?? 0,
        unitWtKg: l.unitWtKg,
        operations: [...new Set(ops)],
        basis: l.basis,
        toConfirm: [...new Set(toConfirm)],
        assemblyDrawingNo: assemblyDrawingNo(base),
      };
    });
}

export function buildAssemblyModel(bom: DraftBom, base: string, ref: DrawingRef, ctx: DrawingContext, opts: { title: string; dims: Partial<Record<string, number | null>>; assemblies?: CapturedAssembly[] | null }): AssemblyDrawingModel {
  const d = opts.dims;
  const dtr = bom.template === 'DTR_FENCING';
  const joints = dtr
    ? [
        'Belting flats B1 / B2 / B3 to posts: 6 mm continuous fillet weld, top and bottom (IS 813).',
        'Gate frame G-1 / G-1 KIT-2: welded corners; infill bars G-1 KIT-3 welded at each crossing.',
        'Gate G1 hung on post A2 side with 2 hinges (KABJA); latch L1 + plate + washers, latch pipe A2 KIT on post A2.',
        'Chain-link mesh (MW) fixed to the posts with clamp strips M1 / M2 (bolted – holes to confirm) and tack-welded to the belting.',
        'Posts grouted in 230 x 230 PCC 1:2:4, 600 below GL (civil, by others).',
      ]
    : opts.assemblies?.some((a) => a.joints.length)
      ? opts.assemblies.flatMap((a) => a.joints.map((j) => `${a.name}: ${j}`)).slice(0, 40)
      : ['Joints as per the approved drawing (welded / bolted) – to confirm per mark.'];
  const fasteners = bom.lines.filter((l) => l.category === 'BOUGHT_OUT' || l.group === 'Latch' || l.group === 'Hardware').map((l) => ({ item: `${l.mark} – ${l.item}`, qtyPerSet: l.qtyPerSet ?? 0 }));
  if (dtr) fasteners.push({ item: 'Bolts / nuts for M1 / M2 clamp strips – size and qty TO CONFIRM', qtyPerSet: 0 });
  const fitUp = dtr
    ? ['Cut and drill all parts (production drawings).', 'Fabricate gate G1: frame G-1 + KIT-2, then infill bars KIT-3 @ pitch; weld.', 'Weld latch kit L1 to the gate; latch pipe A2 KIT to post A2.', 'Paint: steel primer + two coats synthetic enamel (GTP).', 'Site: erect posts A1 / A2 / A3 in PCC, weld belting B1 / B2 / B3, fix mesh MW with M1 / M2, hang the gate.']
    : opts.assemblies?.length
      ? opts.assemblies.map((a) => `${a.name}${a.qtyPerSet ? ` (${a.qtyPerSet} / set)` : ''}: ${a.marks.map((m) => `${m.mark}${m.qty ? ` x${m.qty}` : ''}`).join(', ')}${a.notes.length ? ` – ${a.notes.join('; ')}` : ''}`).slice(0, 40)
      : ['Fit-up as per the approved drawing – sequence to confirm.'];
  return {
    kind: 'ASSEMBLY',
    ref,
    ctx,
    title: opts.title,
    template: bom.template,
    sets: bom.sets,
    overall: { lengthMm: d.PLAN_LENGTH ?? null, widthMm: d.PLAN_WIDTH ?? null, heightMm: d.FENCE_HEIGHT ?? null, gateMm: d.GATE_WIDTH ?? null, wallMm: d.WALL_ABOVE_GL ?? null, embedMm: d.EMBED_BELOW_GL ?? null },
    parts: bom.lines.map((l) => ({ mark: l.mark, member: l.member, item: l.item, section: l.section, lengthMm: l.lengthMm, qtyPerSet: l.qtyPerSet ?? 0, group: l.group, partDrawingNo: l.category === 'STRUCTURE' ? partDrawingNo(base, l.mark) : null })),
    joints,
    fasteners,
    fitUp,
    toConfirm: bom.openPoints,
    wtPerSetKg: bom.wtPerSetKg,
  };
}

// ------------------------------------------------------------------ rendering

const [W, H] = A3_LANDSCAPE;
const M = 10;
const TBX = 250;
const WHITE = rgb(1, 1, 1);

export const APPROVED_NOT_AVAILABLE = 'Approved drawing not available';
/** Red text of a per-mark sheet whose holes are not captured (never assumed). */
export const HOLES_NOT_CAPTURED = 'Holes not captured – see approved drawing';

/** Title-block line of the approved drawing: "Approved drg X Rev R · letter …", or the red "not available" text. */
export function approvedDrawingLine(p: DrawingContext['parent']): { text: string; red: boolean } {
  const ref = `${p.drawingNo ?? '–'}${p.revision ? ` Rev ${p.revision}` : ''}${p.approvalRef ? ` · ${p.approvalRef}` : ''}`;
  if (p.available === undefined) return { text: `Parent: ${p.drawingNo ?? '–'}${p.revision ? ` Rev ${p.revision}` : ''}${p.approvalRef ? ` (${p.approvalRef})` : ''}`, red: false };
  if (p.available) return { text: `Approved drg ${ref}`, red: false };
  return { text: `${APPROVED_NOT_AVAILABLE}${p.drawingNo ? ` (${ref}${p.revision || p.approvalRef ? ' – sheet not uploaded' : ''})` : ' (no drawing no. on the BOM line)'}`, red: true };
}

function titleBlock(s: Sheet, ref: DrawingRef, ctx: DrawingContext, title: string, box: Box = { x: TBX, y: M + 2, w: W - M - 2 - TBX, h: 50 }, scaleNote = 'Not to scale – dims in mm') {
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.6 });
  const { x, y, w, h } = box;
  s.rect(x, y, w, h, { w: 0.5 });
  const rows: [string, number, boolean][] = [
    [ctx.company.toUpperCase(), 10, true],
    [`PO ${ctx.poNumber}${ctx.client ? ` · ${ctx.client}` : ''}${ctx.projectRef ? ` (${ctx.projectRef})` : ''}${ctx.state ? ` · ${ctx.state}` : ''}`, 7, false],
    [title, 8.5, true],
    [`Drg no. ${ref.drawingNo}   Rev ${ref.rev}   ${ctx.date}`, 7.5, true],
    [approvedDrawingLine(ctx.parent).text, 7, approvedDrawingLine(ctx.parent).red],
    [`Prepared: ${ctx.preparedBy} (auto)   Validated: ________   Finish: ${ctx.finish}`, 7, false],
    [`Status: ${ref.status}${ref.status === 'SUPERSEDED' ? ' – DO NOT USE' : ref.status === 'DRAFT' ? ' – not for production until validated' : ''} · ${scaleNote}`, 7, false],
  ];
  let yy = y + h;
  const rh = h / rows.length;
  for (const [t, size, bold] of rows) {
    yy -= rh;
    s.line(x, yy, x + w, yy, { w: 0.2 });
    s.text(t, x + 2, yy + rh * 0.3, { size, bold, maxWidth: w - 4, color: t.startsWith('Status: SUPERSEDED') || t.startsWith(APPROVED_NOT_AVAILABLE) ? RED : undefined });
  }
  if (ref.status === 'SUPERSEDED') s.text('SUPERSEDED', W / 2, H / 2, { size: 60, bold: true, color: RED, align: 'center' });
}

/**
 * Mark as stamped on the piece = the full BOM mark (Puja 19-12-2026: "approved drawing no. / code", e.g.
 * EPC-PD-2023-HT-014/R08, not R08 alone). The drawing's own number carries it ("CB/<docket>/PD/P-<BOM mark>"); a mark
 * that has no drawing no. in front (LCC 4P-45) stays as it is.
 */
export function stampMarkOf(p: Pick<PartDrawingModel, 'mark'> & { ref?: Pick<DrawingRef, 'drawingNo'> }): string {
  const full = p.ref?.drawingNo?.match(/\/PD\/P-(.+)$/)?.[1] ?? '';
  const at = full.toUpperCase().lastIndexOf(`/${p.mark.replace(/\s+/g, '').toUpperCase()}`);
  const rest = at > 0 ? full.slice(at + 1 + p.mark.replace(/\s+/g, '').length) : null;
  // The code itself, or the code with its length ("R09-2344"); never another code that starts the same.
  return rest !== null && (rest === '' || /^-\d+$/.test(rest)) ? full : p.mark;
}

function bullet(s: Sheet, title: string, items: string[], x: number, y: number, w: number, color?: typeof RED) {
  s.text(title, x, y, { size: 9, bold: true, color });
  y -= 5;
  for (const [i, t] of items.entries()) y = s.para(`${i + 1}. ${t}`, x, y, w, { size: 7.5, indent: 4, color }) - 0.6;
  return y - 3;
}

/**
 * One part = one A3 page (Puja 05-12-2026: "each part no one drawing with 70 % of the page covering the dimensional
 * view of the part"). Zones from partPageLayout (view ~71 % of the page); the part is fitted into the view by
 * fitPartView (aspect kept, slender members: length to scale, depth enlarged and the sheet marked NOT TO SCALE –
 * the figures are always the true mm). Holes are dimensioned edge – pitch – edge from end A with their gauge.
 */
function renderPart(s: Sheet, p0: PartDrawingModel) {
  const lay = partPageLayout({ w: W, h: H });
  const g = sectionGeom(p0.section);
  const faces = sectionFaces(g);
  // Puja 08-12-2026 (Lanarsy annexure format): a bolted part with no captured holes gets the standard end holes
  // (source STANDARD) instead of a blank view; every value carries its source and the sheet says FOR APPROVAL
  // unless all values are from this order's approved sheet – never a hold.
  // Per-mark sheets (PER_MARK_DRAWINGS_1012): holes are never assumed – the standard-holes option stays OFF.
  const std = p0.holes == null && !p0.holesNeverAssumed ? standardHoles(p0) : null;
  const p: PartDrawingModel = std ? { ...p0, holes: std } : p0;
  const basis = partBasis(p);
  const checks = checksLine(partChecks(p, p.bom ?? null, undefined, (a, b) => sameSection(a, b)));
  // Process stages (Puja 07-12-2026): every stage of the part on the same sheet, in the right column under the section.
  const stamp = stampMarkOf(p);
  const stages = partStages({ ...p, forApproval: basis.forApproval, stampMark: stamp });
  // The bottom FINAL_H of the view is the final view (the part as finished); the right column keeps its full height.
  // A part with notches gets a band of enlarged true-shape views of the cut ends (Puja 23-12-2026) above the final view.
  const details = endDetails(p, faces);
  const low = FINAL_H + (details.length ? DETAIL_H : 0);
  const fit0 = fitPartView({ ...lay.view, y: lay.view.y + low, h: lay.view.h - low }, { lengthMm: p.lengthMm, faces, section: true, sideColMm: STAGE_COL, depthFill: details.length ? 0.95 : undefined });
  const fit = fit0.sectionBox ? { ...fit0, sectionBox: { ...fit0.sectionBox, y: fit0.sectionBox.y - low, h: fit0.sectionBox.h + low } } : fit0;
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  const partNo = p.partCode && p.partCode !== p.mark ? `${p.partCode} · ` : '';
  titleBlock(s, p.ref, p.ctx, `PRODUCTION DRAWING – ${partNo}mark ${p.mark}: ${p.item}`, lay.title, fit.notToScale ? 'NOT TO SCALE – dims in mm' : `Scale ${scaleText(fit.sx)} – dims in mm`);

  // Zones: view frame, bottom band (data | notes | title block), header strip.
  s.rect(lay.view.x, lay.view.y, lay.view.w, lay.view.h, { w: 0.4 });
  s.rect(lay.notes.x, lay.notes.y, lay.notes.w, lay.notes.h, { w: 0.3 });
  const hy = lay.header.y + 2.6;
  const head = `${partNo}MARK ${stamp}`;
  s.text(head, lay.header.x + 3, hy, { size: 13, bold: true, maxWidth: 70 });
  s.text(`${p.member} – ${p.item}`, lay.header.x + 6 + Math.min(70, s.textWidth(head, 13, true)), hy, { size: 8, maxWidth: 110 - Math.min(70, s.textWidth(head, 13, true)) });
  s.text(`${p.section} · L ${L ?? 'TO CONFIRM'} mm · ${p.totalQty} nos`, lay.header.x + lay.header.w - 3, hy, { size: 9, bold: true, align: 'right', maxWidth: 110 });
  if (basis.forApproval) {
    const tag = 'FOR APPROVAL';
    const tw = s.textWidth(tag, 9, true) + 6;
    const tx = lay.header.x + lay.header.w / 2 - tw / 2 + 20;
    s.rect(tx, lay.header.y + 1, tw, lay.header.h - 2, { w: 0.5, stroke: RED });
    s.text(tag, tx + tw / 2, hy, { size: 9, bold: true, color: RED, align: 'center' });
  }

  // ---- dimensional view
  s.text(fit.scaleNote, lay.view.x + 3, lay.view.y + 2.5, { size: fit.notToScale ? 8 : 7, bold: fit.notToScale, color: fit.notToScale ? RED : GREY, maxWidth: lay.view.w - STAGE_COL - 8 });
  // Callouts never run into the right column (section + process stages): near end B they go left of their point.
  const rightLimit = fit.zone.x + fit.zone.w + 4;
  const callout = (t: string, x: number, gap: number, y: number, o: { size: number; bold?: boolean; color?: typeof RED; maxWidth?: number }) => {
    const w = Math.min(s.textWidth(t, o.size, o.bold), o.maxWidth ?? Infinity);
    if (x + gap + w > rightLimit) s.text(t, x - gap, y, { ...o, align: 'right' });
    else s.text(t, x + gap, y, o);
  };
  const holes = p.holes ?? null;
  const first = fit.strips[0];
  const last = fit.strips[fit.strips.length - 1];
  for (const st of fit.strips) {
    const b = st.box;
    const fx = (p.features ?? []).filter((f) => f.kind !== 'WELD' && f.positionMm != null && faceIndex(f.face ?? null, fit.strips.length) === st.face);
    const cuts = fx.filter((f) => f.kind === 'NOTCH').map((f) => notchOf(f, L));
    // Face outline with its notches / end cuts taken out (true shape on both scales).
    s.poly(faceOutline(b.w / fit.sx, st.depthMm, cuts).map(([x, y]): Pt => [b.x + x * fit.sx, b.y + y * fit.sy]), { fill: LIGHT, w: 0.45 });
    for (const n of cuts) dashedNotch(s, n, st.depthMm, (x, y) => [b.x + x * fit.sx, b.y + y * fit.sy]);
    // Angle: the other leg's thickness along the heel (hidden edge); channel: flange / web thickness.
    if ((g.shape === 'ANGLE' || g.shape === 'CHANNEL') && g.t && g.t * fit.sy < b.h / 2) s.line(b.x, b.y + g.t * fit.sy, b.x + b.w, b.y + g.t * fit.sy, { w: 0.15, dash: [1.5, 1] });
    if (g.shape === 'PIPE' || g.shape === 'ROUND') s.line(b.x - 3, b.y + b.h / 2, b.x + b.w + 3, b.y + b.h / 2, { w: 0.12, dash: [4, 1, 1, 1] });
    s.text('A', b.x - 5, b.y + b.h / 2 - 1.2, { size: 9, bold: true });
    s.text('B', b.x + b.w + 2, b.y + b.h / 2 - 1.2, { size: 9, bold: true });

    const fh = (holes ?? []).filter((h) => faceIndex(h.face, fit.strips.length) === st.face && h.diaMm > 0);
    // Holes: circle + centre lines at the true position / gauge.
    for (const h of fh) {
      const cx = b.x + h.positionMm * fit.sx;
      const cy = b.y + (h.gaugeMm != null && h.gaugeMm >= 0 ? h.gaugeMm : st.depthMm / 2) * fit.sy;
      const r = Math.min(Math.max((h.diaMm * Math.min(fit.sx, fit.sy)) / 2, 1.1), b.h / 2);
      s.circle(cx, cy, r, { w: 0.3 });
      s.line(cx - r - 1, cy, cx + r + 1, cy, { w: 0.1 });
      s.line(cx, cy - r - 1, cx, cy + r + 1, { w: 0.1 });
    }
    // Callouts under the strip, each on its own row where they would print over one another.
    const notes: { t: string; x: number; red?: boolean }[] = [];
    const byDia = new Map<number, PartHole[]>();
    for (const h of fh) byDia.set(h.diaMm, [...(byDia.get(h.diaMm) ?? []), h]);
    for (const [dia, hs] of byDia) {
      const h0 = hs.reduce((a, h) => (h.positionMm < a.positionMm ? h : a), hs[0]);
      const cx = b.x + h0.positionMm * fit.sx;
      notes.push({ t: `${hs.length} hole${hs.length > 1 ? 's' : ''} Ø${r1(dia)}`, x: cx });
    }
    // Chain above the strip: end A – hole – hole – end B (edge, pitch, edge).
    const segs = holeChain(L, [...fh.map((h) => h.positionMm), ...fx.filter((f) => f.kind === 'SLOT').map((f) => f.positionMm!), ...cuts.filter((n) => n.at === 'MID' && n.fromMm != null).flatMap((n) => [n.fromMm!, n.toMm!]), ...fx.filter((f) => f.kind === 'NOTCH' && notchOf(f, L).at === 'MID' && notchOf(f, L).fromMm == null).map((f) => f.positionMm!)]);
    if (segs.length) {
      const base = b.y + b.h + 4;
      const xs = (mm: number) => b.x + mm * fit.sx;
      for (const mm of new Set(segs.flatMap((sg) => [sg.fromMm, sg.toMm]))) s.line(xs(mm), b.y + b.h + 0.6, xs(mm), base + 1.5, { w: 0.12 });
      s.line(xs(segs[0].fromMm), base, xs(segs[segs.length - 1].toMm), base, { w: 0.18 });
      const rows = labelRows(segs.map((sg) => ({ center: (xs(sg.fromMm) + xs(sg.toMm)) / 2, width: s.textWidth(sg.label, 6.5) })));
      segs.forEach((sg, i) => {
        const x1 = xs(sg.fromMm);
        const x2 = xs(sg.toMm);
        const len = Math.min(1.6, Math.abs(x2 - x1) / 3);
        if (len > 0.3) {
          s.arrow(x1, base, x1 - x2, 0, len);
          s.arrow(x2, base, x2 - x1, 0, len);
        }
        s.text(sg.label, (x1 + x2) / 2, base + 1 + rows[i] * 4.2, { size: 6.5, align: 'center', color: sg.kind === 'EDGE' ? GREY : undefined });
      });
    }
    // Gauges (distance across the face, from the heel / bottom edge).
    const gauges = [...new Set([...fh, ...fx.filter((f) => f.kind === 'SLOT')].map((h) => h.gaugeMm).filter((x): x is number => x != null && x > 0))].sort((a, c) => a - c).slice(0, 3);
    gauges.forEach((gv, k) => s.dimV(b.y, b.y + gv * fit.sy, b.x - 9 - k * 5.5, `g ${r1(gv)}`, 6));
    // Bends: dashed line across the face.
    for (const bd of p.bends ?? []) {
      const x = b.x + bd.positionMm * fit.sx;
      s.line(x, b.y - 1, x, b.y + b.h + 1, { w: 0.3, dash: [2, 1] });
      if (st.face === 0) s.text(`BEND ${r1(bd.angleDeg)}° @ ${r1(bd.positionMm)}`, x + 3.2, b.y + 1, { size: 6, rotate90: true, color: RED });
    }
    // Slots (elongated hole, true width / length) and notches (cut from the top edge), each with its callout.
    for (const f of fx) {
      const x = b.x + f.positionMm! * fit.sx;
      if (f.kind === 'FISHTAIL') {
        // Fish-tail at end A (symbol, ASSAM_DRG_1412): the slit along the root (heel) and the legs splayed outward.
        const slit = Math.max((f.lengthMm ?? 150) * fit.sx, 2);
        const splay = Math.min(Math.tan(((f.angleDeg ?? 15) * Math.PI) / 180) * 6, b.h * 0.6);
        s.line(x, b.y + 0.35, x + slit, b.y + 0.35, { w: 0.6 });
        s.line(x, b.y + b.h, x - 6, b.y + b.h + splay, { w: 0.3 });
        s.line(x, b.y, x - 6, b.y - splay, { w: 0.3 });
        s.dimH(x, x + slit, b.y - 7, `slit ${r1(f.lengthMm ?? 150)}`, b.y, 6);
        callout(featureLabel(f), x, 1.5, b.y + b.h + 9, { size: 6, bold: true, color: f.toConfirm ? RED : undefined, maxWidth: 90 });
        continue;
      }
      if (f.kind === 'SLOT') drawSlot(s, x, b.y + (f.gaugeMm != null && f.gaugeMm >= 0 ? f.gaugeMm : st.depthMm / 2) * fit.sy, f, Math.min(fit.sx, fit.sy), 1.4);
    }
    const slotRows = new Map<string, { n: number; x: number; red: boolean }>();
    for (const f of fx.filter((v) => v.kind === 'SLOT')) {
      const len = slotLengthMm(f);
      const k = `SLOT ${f.sizeMm ?? '?'} x ${len ?? '?'}${len == null || !f.sizeMm ? ' – SIZE TO CONFIRM' : f.toConfirm ? ' (TBC)' : ''}`;
      const e = slotRows.get(k) ?? { n: 0, x: Infinity, red: len == null || !f.sizeMm || !!f.toConfirm };
      slotRows.set(k, { ...e, n: e.n + 1, x: Math.min(e.x, b.x + f.positionMm! * fit.sx) });
    }
    for (const [k, e] of slotRows) notes.push({ t: e.n > 1 ? `${e.n} x ${k}` : k, x: e.x, red: e.red });
    fx.filter((f) => f.kind === 'NOTCH').forEach((f, k) => notes.push({ t: notchText(cuts[k]), x: b.x + f.positionMm! * fit.sx, red: notchOpen(cuts[k]) || f.toConfirm }));
    // A notch / slot without a position cannot be drawn: said in red, never left out silently.
    for (const f of (p.features ?? []).filter((v) => (v.kind === 'NOTCH' || v.kind === 'SLOT') && v.positionMm == null && faceIndex(v.face ?? null, fit.strips.length) === st.face)) notes.push({ t: `${f.kind === 'NOTCH' ? notchText(notchOf(f, L)) : featureLabel(f)} – POSITION TO CONFIRM (not drawn)`, x: b.x + b.w * 0.3, red: true });
    const placed = [{ t: st.label, x: b.x - 1.5, red: false, face: true }, ...notes.map((c) => ({ ...c, face: false }))]
      .map((c) => {
        const w = s.textWidth(c.t, 6, !c.face);
        const left = c.x + 1.5 + w > rightLimit ? Math.max(b.x, c.x - 1.5 - w) : c.x + 1.5;
        return { ...c, w, left };
      })
      .sort((u, v) => Number(v.face) - Number(u.face) || u.left - v.left);
    labelRows(placed.map((c) => ({ center: c.left + c.w / 2, width: c.w })), 3).forEach((row, k) => s.text(placed[k].t, placed[k].left, b.y - 3 - row * 2.7, { size: 6, bold: !placed[k].face, color: placed[k].face ? GREY : placed[k].red ? RED : undefined }));
    // Welds: weld symbol (arrow + reference line + fillet triangle) below the strip with size / length / pitch.
    for (const [k, f] of (p.features ?? []).filter((x) => x.kind === 'WELD' && faceIndex(x.face ?? null, fit.strips.length) === st.face).entries()) {
      const x = b.x + (f.positionMm != null ? f.positionMm : (L ?? 0) / 2) * fit.sx;
      const ry = b.y - 7 - k * 6;
      s.line(x, b.y, x + 5, ry, { w: 0.2 });
      s.line(x + 5, ry, x + 30, ry, { w: 0.2 });
      s.poly([[x + 8, ry], [x + 11, ry], [x + 8, ry - 3]], { w: 0.25 });
      s.text(featureLabel(f), x + 12, ry + 0.8, { size: 6, bold: true, color: f.toConfirm ? RED : undefined, maxWidth: Math.max(20, Math.min(90, rightLimit - x - 12)) });
    }
    // Marking (hard-stamp): the part no. / mark in the clearest stretch of face A, kept off holes, slots and bends.
    if (st.face === 0) {
      const spot = markingSpot(L, [...(holes ?? []).map((h) => h.positionMm), ...(p.features ?? []).filter((f) => f.positionMm != null).map((f) => f.positionMm!), ...(p.bends ?? []).map((bd) => bd.positionMm)]);
      const txt = `${p.partCode && p.partCode !== p.mark ? `${p.partCode} ` : ''}${stamp}`;
      const x = spot != null ? b.x + spot * fit.sx : b.x + b.w / 2;
      const tw = s.textWidth(txt, 7, true) + 3;
      const bh = Math.min(4.2, b.h * 0.7);
      s.rect(x - tw / 2, b.y + (b.h - bh) / 2, tw, bh, { w: 0.25, fill: WHITE });
      s.text(txt, x, b.y + b.h / 2 - 1.1, { size: 7, bold: true, align: 'center' });
      s.text(`STAMP MARK HERE${spot != null ? ` (@ ${r1(spot)} from A)` : ''}`, x, b.y + b.h + (b.h > 8 ? 1.5 : 9), { size: 5.5, align: 'center', color: GREY });
    }
  }
  if (holes === null && p.holesNeverAssumed) {
    s.text(`${HOLES_NOT_CAPTURED}${p.ctx.parent.drawingNo ? ` ${p.ctx.parent.drawingNo}` : ''} (never assumed – TO CONFIRM before cutting)`, first.box.x + first.box.w / 2, first.box.y + first.box.h + 5, { size: 8, bold: true, color: RED, align: 'center', maxWidth: Math.max(first.box.w, 120) });
  } else if (holes === null) {
    s.text(p.ctx.parent.sheet === false || p.ctx.parent.available === false ? `${FEATURE_MISSING} – approved drawing ${p.ctx.parent.drawingNo ?? ''} not on file: enter the holes from the earlier approved drawing (source Reference) – not on hold` : 'Holes / notches / slots NOT CAPTURED – take them from the approved drawing (TO CONFIRM before cutting)', first.box.x + first.box.w / 2, first.box.y + first.box.h + 5, { size: 8, bold: true, color: RED, align: 'center', maxWidth: Math.max(first.box.w, 120) });
  } else if (!holes.length && !(p.features ?? []).some((f) => f.kind === 'SLOT')) {
    s.text('No holes', first.box.x + first.box.w / 2, first.box.y + first.box.h + 5, { size: 7, color: GREY, align: 'center' });
  }
  // Overall cut length.
  if (L) s.dimH(last.box.x, last.box.x + last.box.w, last.box.y - 9, `${r1(L)}`, last.box.y, 8);
  else s.text('CUT LENGTH TO CONFIRM', last.box.x + last.box.w / 2, last.box.y - 9, { size: 8, bold: true, color: RED, align: 'center' });

  // ---- final view (the part as finished: bends, holes, welded pieces, mark) across the bottom of the view
  if (details.length) drawEndDetails(s, { x: lay.view.x + 3, y: lay.view.y + FINAL_H, w: lay.view.w - STAGE_COL - 6, h: DETAIL_H - 2 }, details);
  drawFinalView(s, { x: fit.zone.x, y: lay.view.y + 6, w: fit.zone.w, h: FINAL_H - 9 }, p);

  // ---- cross-section (own enlarged scale)
  if (fit.sectionBox) {
    drawSection(s, fit.sectionBox, g, p.section);
    const sb = fit.sectionBox;
    // Below the section drawing (title + 46 mm section + its dims ~ 74 mm from the top of the column).
    drawStageTable(s, { x: sb.x, y: sb.y, w: sb.w, h: sb.h - SECTION_DRAW_H }, stages);
  }

  // ---- part data (bottom left)
  const holeSummary =
    holes === null
      ? 'NOT CAPTURED – to confirm'
      : holes.length
        ? [...holes.reduce((m, h) => m.set(h.diaMm, (m.get(h.diaMm) ?? 0) + 1), new Map<number, number>())].map(([d, n]) => `${n} × Ø${r1(d)}`).join(', ')
        : 'none';
  const rows: [string, string][] = [
    ['Part no. / mark', `${p.partCode ?? '–'} / ${p.mark}`],
    ['Member', `${p.member} – ${p.item}`],
    ['Section', p.section || '–'],
    ['Cut length', L ? `${r1(L)} mm` : 'TO CONFIRM'],
    ['Quantity', p.qtyPerSet ? `${p.qtyPerSet} / set × ${p.sets} sets = ${p.totalQty} nos` : `${p.totalQty} nos`],
    ['Unit weight', p.unitWtKg != null ? `${p.unitWtKg} kg / pc` : '–'],
    ['Holes', holeSummary],
    ['Bends', p.bends === undefined || p.bends === null ? '–' : p.bends.length ? p.bends.map((b) => `${r1(b.angleDeg)}° @ ${r1(b.positionMm)}`).join(', ') : 'none'],
    ['Slots / notches', (p.features ?? []).filter((f) => f.kind !== 'WELD').map(featureLabel).join(', ') || (p.features ? 'none' : '–')],
    ['Welds', (p.features ?? []).filter((f) => f.kind === 'WELD').map(featureLabel).join(', ') || (p.features ? 'none' : '–')],
    ['Production card', p.cards && p.cards.length ? p.cards.join(', ') : '– (shown when printed with the card)'],
    ['Marking', `hard-stamp ${p.partCode && p.partCode !== p.mark ? `${p.partCode} / ` : ''}${stamp} on face A (position on the view)`],
    ['Finish', p.ctx.finish],
  ];
  const d = lay.data;
  const rowH = (d.h - 2) / (rows.length + 1);
  s.table(d.x + 1, d.y + d.h - 1, [{ title: 'PART DATA', w: 26 }, { title: '', w: d.w - 3 - 26 }], rows.map(([k, v]) => ({ cells: [k, v], bold: false })), rowH, 6.3);

  // ---- notes (bottom middle), clipped to the box
  const n = lay.notes;
  let y = n.y + n.h - 4;
  const floor = n.y + 3;
  const section = (title: string, items: string[], color?: typeof RED) => {
    if (y < floor + 3) return;
    s.text(title, n.x + 2, y, { size: 6.8, bold: true, color, maxWidth: n.w - 4 });
    y -= 3.2;
    for (const [i, t] of items.entries()) {
      if (y < floor) {
        s.text(`… ${items.length - i} more – see the drawing validation page`, n.x + 2, floor - 1.5, { size: 5.5, color: GREY });
        return;
      }
      y = s.para(`${i + 1}. ${t}`, n.x + 2, y, n.w - 4, { size: 5.8, indent: 3, color }) - 0.4;
    }
    y -= 1.2;
  };
  // Hole / feature schedule with the source of every value (the operations are in the process stages table).
  const sched = featureSchedule(p);
  section('HOLE / FEATURE SCHEDULE (from end A, mm · source)', sched.length ? sched : [holes === null ? 'No holes captured' : 'No holes / slots / notches / welds']);
  section(basis.forApproval ? 'FOR APPROVAL – NOT ON HOLD' : 'BASIS', [basis.text], basis.forApproval ? RED : undefined);
  section('RULE CHECKS (section, length, holes, edge, gauge)', [checks.text], checks.ok ? undefined : RED);
  const open = p.toConfirm.filter((t) => !(p.holes && /hole/i.test(t)));
  if (open.length) section('TO BE CONFIRMED', open, RED);
  section('BASIS', [p.basis, `Assembly drawing ${p.assemblyDrawingNo}`]);
}

/** Height of the band of enlarged end views (mm), only on parts with a notch. */
const DETAIL_H = 58;

/** Slot = two half circles and two straight sides at one scale (never stretched); unknown length = its width only. */
function drawSlot(s: Sheet, x: number, y: number, f: PartFeature, k: number, min: number) {
  const w = Math.max((f.sizeMm ?? 0) * k, min);
  const len = Math.max((slotLengthMm(f) ?? 0) * k, w);
  const half = (len - w) / 2;
  const pts: Pt[] = [];
  for (let i = 0; i <= 12; i++) pts.push([x + half + (Math.cos(-Math.PI / 2 + (Math.PI * i) / 12) * w) / 2, y + (Math.sin(-Math.PI / 2 + (Math.PI * i) / 12) * w) / 2]);
  for (let i = 0; i <= 12; i++) pts.push([x - half + (Math.cos(Math.PI / 2 + (Math.PI * i) / 12) * w) / 2, y + (Math.sin(Math.PI / 2 + (Math.PI * i) / 12) * w) / 2]);
  s.poly(pts, { fill: WHITE, w: 0.3 });
  s.line(x, y - w / 2 - 0.8, x, y + w / 2 + 0.8, { w: 0.1 });
  s.line(x - len / 2 - 0.8, y, x + len / 2 + 0.8, y, { w: 0.1 });
}

/** Notch whose shape is not on record: its full size as a dashed red box, never drawn as if cut that way. */
function dashedNotch(s: Sheet, n: Notch, depthMm: number, at: (x: number, y: number) => Pt) {
  const reg = n.shape ? null : notchRegion(n, depthMm);
  if (reg) s.poly(reg.map(([x, y]) => at(x, y)), { w: 0.25, stroke: RED, dash: [1, 0.8] });
}

interface EndDetail {
  title: string;
  /** Window along the member, mm from end A. */
  from: number;
  to: number;
  L: number;
  depthMm: number;
  /** Notches with a size inside the window. */
  cuts: Notch[];
  main: Notch;
  holes: { positionMm: number; gaugeMm: number | null; diaMm: number }[];
  slots: PartFeature[];
}

/** One enlarged view per notched end / mid-length notch of each face (at most 3 on a sheet). */
function endDetails(p: PartDrawingModel, faces: { label: string; depthMm: number | null }[]): EndDetail[] {
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  if (!L) return [];
  const out: EndDetail[] = [];
  faces.forEach((f, i) => {
    const D = f.depthMm;
    if (!D) return;
    const on = (v: string | number | null | undefined) => faceIndex(v, faces.length) === i;
    const cuts = (p.features ?? []).filter((x) => x.kind === 'NOTCH' && on(x.face)).map((x) => notchOf(x, L)).filter((n) => n.fromMm != null && n.deepMm != null);
    const holes = (p.holes ?? []).filter((h) => on(h.face)).map((h) => ({ positionMm: h.positionMm, gaugeMm: h.gaugeMm ?? null, diaMm: h.diaMm }));
    const slots = (p.features ?? []).filter((x) => x.kind === 'SLOT' && on(x.face) && x.positionMm != null);
    const reach = Math.max(1.6 * D, 60);
    const seen = new Set<string>();
    for (const n of cuts) {
      const key = n.at === 'MID' ? String(n.fromMm) : n.at!;
      if (seen.has(key)) continue;
      seen.add(key);
      const need = Math.max(reach, 1.4 * (n.toMm! - n.fromMm!));
      const mid = (n.fromMm! + n.toMm!) / 2;
      const [from, to] = n.at === 'A' ? [0, Math.min(L, need)] : n.at === 'B' ? [Math.max(0, L - need), L] : [Math.max(0, mid - need / 2), Math.min(L, mid + need / 2)];
      const inside = (x: number, half: number) => x - half >= from && x + half <= to;
      out.push({
        title: `${n.at === 'MID' ? `NOTCH @ ${r1(mid)}` : `END ${n.at}`} – ${f.label}`,
        from, to, L, depthMm: D, main: n,
        cuts: cuts.filter((c) => c.fromMm! >= from - 0.01 && c.toMm! <= to + 0.01),
        holes: holes.filter((h) => inside(h.positionMm, h.diaMm / 2)),
        slots: slots.filter((x) => inside(x.positionMm!, (slotLengthMm(x) ?? x.sizeMm ?? 0) / 2)),
      });
    }
  });
  return out.sort((a, b) => a.from - b.from).slice(0, 3);
}

/** Enlarged end views, one scale both ways: true shape of the cut with its two sizes, the holes beside it and their gauge. */
function drawEndDetails(s: Sheet, box: Box, ds: EndDetail[]) {
  s.text('ENLARGED VIEWS OF THE NOTCHED ENDS – true shape, sizes in mm', box.x + 2, box.y + box.h - 3, { size: 7, bold: true });
  const w = box.w / ds.length;
  ds.forEach((d, i) => {
    const area: Box = { x: box.x + i * w + 20, y: box.y + 12, w: w - 40, h: box.h - 27 };
    const k = Math.min(area.w / (d.to - d.from), area.h / d.depthMm);
    const ox = area.x + (area.w - (d.to - d.from) * k) / 2;
    const at = (x: number, y: number): Pt => [ox + (x - d.from) * k, area.y + y * k];
    // The window is drawn as a short piece of its own, so its outline is cut like the real end.
    const shift = (n: Notch): Notch => ({ ...n, fromMm: n.fromMm! - d.from, toMm: n.toMm! - d.from });
    const own = faceOutline(d.to - d.from, d.depthMm, d.cuts.map(shift)).map(([x, y]) => at(x + d.from, y));
    s.poly(own, { fill: LIGHT, w: 0.45 });
    for (const n of d.cuts) dashedNotch(s, n, d.depthMm, at);
    // Break lines where the member goes on.
    for (const x of [d.from > 0 ? d.from : null, d.to < d.L ? d.to : null]) {
      if (x == null) continue;
      const [bx] = at(x, 0);
      const dir = x === d.from ? 1 : -1;
      const h = d.depthMm * k;
      s.poly([[bx - dir * 0.5, area.y - 0.6], [bx + dir * 1.2, area.y - 0.6], [bx + dir * 0.4, area.y + h * 0.35], [bx + dir * 2, area.y + h * 0.65], [bx + dir * 1.2, area.y + h + 0.6], [bx - dir * 0.5, area.y + h + 0.6]], { fill: WHITE, stroke: null });
      s.line(bx + dir * 1.2, area.y - 0.6, bx + dir * 0.4, area.y + h * 0.35, { w: 0.2 });
      s.line(bx + dir * 0.4, area.y + h * 0.35, bx + dir * 2, area.y + h * 0.65, { w: 0.2 });
      s.line(bx + dir * 2, area.y + h * 0.65, bx + dir * 1.2, area.y + h + 0.6, { w: 0.2 });
    }
    for (const h of d.holes) {
      const [x, y] = at(h.positionMm, h.gaugeMm ?? d.depthMm / 2);
      const r = (h.diaMm * k) / 2;
      s.circle(x, y, r, { w: 0.3 });
      s.line(x - r - 1, y, x + r + 1, y, { w: 0.1 });
      s.line(x, y - r - 1, x, y + r + 1, { w: 0.1 });
    }
    for (const f of d.slots) drawSlot(s, ...at(f.positionMm!, f.gaugeMm ?? d.depthMm / 2), f, k, 0);
    const n = d.main;
    const [x1] = at(n.fromMm!, 0);
    const [x2] = at(n.toMm!, 0);
    const top = area.y + d.depthMm * k;
    const col = notchOpen(n) ? RED : undefined;
    // Size along the member above (below for a heel cut), depth across the face beside the end.
    s.dimH(x1, x2, n.heel ? area.y - 4 : top + 4, '', n.heel ? area.y : top, 6.5);
    s.text(`${r1(n.alongMm!)}`, (x1 + x2) / 2, n.heel ? area.y - 7 : top + 5.2, { size: 6.5, bold: true, align: 'center', color: col });
    const vx = n.at === 'B' ? at(d.L, 0)[0] + 6 : n.at === 'A' ? at(0, 0)[0] - 5 : x1 - 3;
    s.dimV(n.heel ? area.y : top - n.deepMm! * k, n.heel ? area.y + n.deepMm! * k : top, vx, `${r1(n.deepMm!)}`, 6.5);
    // Nearest hole / slot from the end, and its gauge from the heel.
    const pts = [...d.holes, ...d.slots.map((f) => ({ positionMm: f.positionMm!, gaugeMm: f.gaugeMm ?? null }))];
    if (n.at !== 'MID' && pts.length) {
      const e = n.at === 'A' ? 0 : d.L;
      const h = pts.reduce((a, c) => (Math.abs(c.positionMm - e) < Math.abs(a.positionMm - e) ? c : a));
      const [hx, hy] = at(h.positionMm, h.gaugeMm ?? d.depthMm / 2);
      if (!n.heel) s.dimH(Math.min(at(e, 0)[0], hx), Math.max(at(e, 0)[0], hx), area.y - 4, `${r1(Math.abs(h.positionMm - e))}`, area.y, 6.5);
      if (h.gaugeMm != null) s.dimV(area.y, hy, vx + (n.at === 'A' ? -6 : 6), `g ${r1(h.gaugeMm)}`, 6);
    }
    const cx = box.x + i * w + w / 2;
    s.text(`${d.title} · scale ${scaleText(k)}`, cx, box.y + box.h - 7, { size: 6, align: 'center', color: GREY, maxWidth: w - 4 });
    s.text(notchText(n), cx, box.y + 3, { size: 6.3, bold: true, align: 'center', color: col, maxWidth: w - 4 });
  });
}

/** Height of the final-view band at the bottom of the dimensional view (mm). */
const FINAL_H = 40;

/** Schedule rows: "Ø18 · face 0 · @ 40, 2470 · g 40 · Earlier approved drg 351DM". */
function featureSchedule(p: PartDrawingModel): string[] {
  const rows = new Map<string, number[]>();
  for (const h of p.holes ?? []) {
    const k = `Ø${r1(h.diaMm)}|${h.face ?? 0}|${h.gaugeMm != null ? r1(h.gaugeMm) : '–'}|${sourceText(h.source ?? (p.ctx.parent.sheet === false ? 'MANUAL' : 'DRAWING'), h.note)}`;
    rows.set(k, [...(rows.get(k) ?? []), h.positionMm]);
  }
  const out = [...rows].map(([k, ps]) => {
    const [d, face, gg, src] = k.split('|');
    return `${ps.length} × ${d} · ${face === '1' ? 'leg B / flange' : 'leg A / web'} · @ ${[...ps].sort((a, b) => a - b).map(r1).join(', ')} · g ${gg} · ${src}`;
  });
  for (const f of p.features ?? []) out.push(`${featureLabel(f)}${f.positionMm != null ? ` @ ${r1(f.positionMm)}` : ''} · ${sourceText(f.source ?? 'MANUAL', f.note)}`);
  for (const b of p.bends ?? []) out.push(`Bend ${r1(b.angleDeg)}° @ ${r1(b.positionMm)}`);
  return out;
}

/** FINAL VIEW box: the finished part in elevation (finalView.ts), fitted with its aspect kept. */
/** Exported for the drawing pack (rule 247, A4 part pages): same finished-part picture. */
export function drawFinalView(s: Sheet, box: Box, p: Pick<PartDrawingModel, 'lengthMm' | 'bends' | 'holes' | 'features' | 'section' | 'partCode' | 'mark'> & { ctx: { finish: string }; ref?: DrawingRef }) {
  s.text('FINAL VIEW – part as finished (after bending / welding / marking), not to scale', box.x, box.y + box.h + 1.5, { size: 7, bold: true, maxWidth: box.w });
  const slots = (p.features ?? []).filter((f) => f.kind === 'SLOT');
  const cuts = (p.features ?? []).filter((f) => f.kind === 'NOTCH').map((f) => notchOf(f, p.lengthMm));
  const v = finalView({ lengthMm: p.lengthMm, bends: p.bends ?? null, holes: p.holes ?? null, welds: (p.features ?? []).filter((f) => f.kind === 'WELD'), slots: slots.length, notches: cuts.length });
  if (!v) {
    s.text('Cut length not known – no final view', box.x + box.w / 2, box.y + box.h / 2, { size: 7, color: RED, align: 'center' });
    return;
  }
  const g = sectionGeom(p.section);
  const bw = v.bounds.maxX - v.bounds.minX;
  const bh = v.bounds.maxY - v.bounds.minY;
  // Member drawn as a band of its face depth (2.4–6 mm on the sheet) along the centre line, kept inside the box.
  const depth = Math.max(Math.min((g.a ?? 40) * Math.min((box.w - 20) / Math.max(bw, 1), 1), 6), 2.4);
  const k = Math.min((box.w - 20) / Math.max(bw, 1), (box.h - 10 - depth) / Math.max(bh, 1));
  const ox = box.x + 10 + (box.w - 20 - bw * k) / 2 - v.bounds.minX * k;
  const oy = box.y + 6 + depth / 2 + (box.h - 10 - depth - bh * k) / 2 - v.bounds.minY * k;
  const X = (x: number) => ox + x * k;
  const Y = (y: number) => oy + y * k;
  for (let i = 1; i < v.line.length; i++) {
    const [x1, y1] = v.line[i - 1];
    const [x2, y2] = v.line[i];
    const a = Math.atan2(y2 - y1, x2 - x1) + Math.PI / 2;
    const dx = (Math.cos(a) * depth) / 2;
    const dy = (Math.sin(a) * depth) / 2;
    s.poly([[X(x1) - dx, Y(y1) - dy], [X(x2) - dx, Y(y2) - dy], [X(x2) + dx, Y(y2) + dy], [X(x1) + dx, Y(y1) + dy]], { fill: LIGHT, w: 0.35 });
  }
  // End cuts and slots on the finished part (symbols: shown at a readable size, the figures are on the views above).
  const L = p.lengthMm!;
  for (const n of cuts.filter((c) => c.shape && (c.at === 'A' || c.at === 'B') && c.alongMm && c.deepMm)) {
    const [e, q] = n.at === 'A' ? [v.line[0], v.line[1]] : [v.line[v.line.length - 1], v.line[v.line.length - 2]];
    const l = Math.hypot(q[0] - e[0], q[1] - e[1]) || 1;
    const u: Pt = [(q[0] - e[0]) / l, (q[1] - e[1]) / l];
    const up = (n.at === 'A' ? 1 : -1) * (n.heel ? -1 : 1);
    const m: Pt = [-u[1] * up, u[0] * up];
    const at = (a: number, c: number): Pt => [X(e[0]) + u[0] * a + m[0] * c, Y(e[1]) + u[1] * a + m[1] * c];
    const a = Math.max(n.alongMm! * k, 1.8);
    const inner = depth / 2 - depth * Math.min(n.deepMm! / (g.a ?? n.deepMm!), 0.95);
    const o = 0.3; // over the band's edge line
    s.poly(n.shape === 'SQUARE' ? [at(-o, inner), at(a, inner), at(a, depth / 2 + o), at(-o, depth / 2 + o)] : [at(-o, inner), at(a, depth / 2 + o), at(-o, depth / 2 + o)], { fill: WHITE, stroke: null });
    const [p1, p2] = [at(0, inner), at(a, depth / 2)];
    if (n.shape === 'SQUARE') {
      const c = at(a, inner);
      s.line(p1[0], p1[1], c[0], c[1], { w: 0.35 });
      s.line(c[0], c[1], p2[0], p2[1], { w: 0.35 });
    } else s.line(p1[0], p1[1], p2[0], p2[1], { w: 0.35 });
  }
  // Notch along the length: on a straight part (after a bend its side is not on record; the view above shows it).
  if (v.line.length === 2)
    for (const n of cuts.filter((c) => c.shape && c.at === 'MID' && c.alongMm && c.deepMm)) {
      const side = n.heel ? -1 : 1;
      const [xa, xb, y0] = [X(n.fromMm!), X(n.toMm!), Y(0)];
      const inner = y0 + side * (depth / 2 - depth * Math.min(n.deepMm! / (g.a ?? n.deepMm!), 0.95));
      const edge = y0 + side * (depth / 2 + 0.3);
      const low: Pt[] = n.shape === 'SQUARE' ? [[xa, inner], [xb, inner]] : [[(xa + xb) / 2, inner]];
      const path: Pt[] = [[xa, edge], ...low, [xb, edge]];
      s.poly(path, { fill: WHITE, stroke: null });
      for (let i = 1; i < path.length; i++) s.line(...path[i - 1], ...path[i], { w: 0.35 });
    }
  const sv = finalView({ lengthMm: L, bends: p.bends ?? null, holes: slots.filter((f) => f.positionMm != null).map((f) => ({ positionMm: f.positionMm!, diaMm: f.sizeMm ?? 0 })) });
  for (const h of sv?.holes ?? []) {
    s.rect(X(h.x) - 1.1, Y(h.y) - 0.6, 2.2, 1.2, { w: 0.3, fill: WHITE });
  }
  for (const w of v.welds) {
    s.line(X(w.x1), Y(w.y1), X(w.x2), Y(w.y2), { w: 1.6 });
    s.poly([[X(w.x1) - 1.2, Y(w.y1)], [X(w.x1) + 1.2, Y(w.y1)], [X(w.x1), Y(w.y1) + 1.6]], { fill: rgbDark(), w: 0.1 });
  }
  for (const h of v.holes) s.circle(X(h.x), Y(h.y), Math.max(Math.min((h.diaMm * k) / 2, depth / 2.2), 0.7), { w: 0.3, fill: WHITE });
  const [ax, ay] = v.line[0];
  const [bx, by] = v.line[v.line.length - 1];
  s.text('A', X(ax) - 5, Y(ay) - 1.2, { size: 8, bold: true });
  s.text('B', X(bx) + 2.5, Y(by) - 1.2, { size: 8, bold: true });
  s.text(`${v.caption} · mark ${p.partCode && p.partCode !== p.mark ? `${p.partCode} / ` : ''}${stampMarkOf(p)} stamped on face A · ${p.ctx.finish}`, box.x + box.w / 2, box.y + 0.5, { size: 6.5, align: 'center', color: GREY, maxWidth: box.w });
}

/** Height the enlarged cross-section takes at the top of the right column (title + section + its dims). */
const SECTION_DRAW_H = 76;

/** Words of `t` wrapped to `width` mm at `size` pt. */
function wrapLines(s: Sheet, t: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of t.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (line && s.textWidth(next, size, bold) > width) {
      out.push(line);
      line = w;
    } else line = next;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

/**
 * "PROCESS STAGES" table (# | Stage | What to do | Check) in `box`, top-down from its top edge. Text wraps; the font
 * shrinks (6.2 -> 4.6 pt) until the table fits the box, then the longest cells are cut with "…" – never over the view.
 */
function drawStageTable(s: Sheet, box: Box, rows: PartStageRow[]) {
  if (!rows.length || box.h < 20) return;
  const pad = 0.9;
  const colW = [5, 21, 0, 30];
  colW[2] = box.w - colW[0] - colW[1] - colW[3];
  const titleH = 5;
  let size = 6.2;
  let lead = 0;
  let maxLines = 99;
  let cells: string[][][] = [];
  const layout = () => {
    lead = size * 0.42;
    cells = rows.map((r) => [[String(r.no)], wrapLines(s, r.stage, colW[1] - 2 * pad, size, true), wrapLines(s, r.todo, colW[2] - 2 * pad, size), wrapLines(s, r.hold && !/^HOLD/.test(r.check) ? `HOLD – ${r.check}` : r.check, colW[3] - 2 * pad, size)].map((c) => (c.length > maxLines ? [...c.slice(0, maxLines - 1), `${c[maxLines - 1]} …`] : c)));
    const headH = lead + 2 * pad + 0.6;
    return titleH + headH + cells.reduce((t, c) => t + Math.max(...c.map((x) => x.length)) * lead + 2 * pad, 0);
  };
  let need = layout();
  while (need > box.h && size > 4.6) {
    size = Math.round((size - 0.2) * 10) / 10;
    need = layout();
  }
  while (need > box.h && maxLines > 2) {
    maxLines -= 1;
    need = layout();
  }
  const top = box.y + box.h;
  s.text('PROCESS STAGES (shop order – all stages of this part)', box.x, top - 3.6, { size: 7.2, bold: true, maxWidth: box.w });
  let y = top - titleH;
  const xs = colW.map((_, i) => box.x + colW.slice(0, i).reduce((t, w) => t + w, 0));
  const drawRow = (cs: string[][], bold: boolean, fill?: typeof LIGHT, red?: boolean) => {
    const h = Math.max(...cs.map((x) => x.length)) * lead + 2 * pad;
    if (fill) s.rect(box.x, y - h, box.w, h, { fill, stroke: null });
    cs.forEach((lines, i) => {
      lines.forEach((ln, k) => s.text(ln, xs[i] + pad, y - pad - (k + 1) * lead + lead * 0.22, { size, bold: bold || i === 1, color: red && i === 2 ? RED : undefined }));
      if (i) s.line(xs[i], y, xs[i], y - h, { w: 0.15 });
    });
    s.line(box.x, y - h, box.x + box.w, y - h, { w: 0.15 });
    y -= h;
  };
  s.line(box.x, y, box.x + box.w, y, { w: 0.3 });
  const yTop = y;
  drawRow([['#'], ['Stage'], ['What to do'], ['Check']], true, LIGHT);
  rows.forEach((r, i) => drawRow(cells[i], false, r.hold ? LIGHT : undefined, r.warn));
  s.line(box.x, yTop, box.x, y, { w: 0.3 });
  s.line(box.x + box.w, yTop, box.x + box.w, y, { w: 0.3 });
  s.line(box.x, y, box.x + box.w, y, { w: 0.3 });
}

/** Cross-section of the member in its own enlarged scale, with its size dims. */
/** Exported for the drawing pack (rule 247): the enlarged cross-section. */
export function drawSection(s: Sheet, box: Box, g: ReturnType<typeof sectionGeom>, section: string) {
  const cx = box.x + box.w / 2;
  const top = box.y + box.h;
  s.text('SECTION (enlarged)', cx, top - 4, { size: 7.5, bold: true, align: 'center' });
  s.text(section || '–', cx, top - 8.5, { size: 7, align: 'center', maxWidth: box.w });
  const a = g.a ?? 0;
  const b = g.b ?? a;
  const t = g.t ?? 0;
  const size = Math.min(box.w - 16, 46);
  const ox = cx - size / 2;
  const oy = top - 16 - size;
  if (g.shape === 'ANGLE' && a > 0) {
    const k = size / Math.max(a, b);
    const tt = Math.max(t * k, 1.2);
    s.poly([[ox, oy], [ox + b * k, oy], [ox + b * k, oy + tt], [ox + tt, oy + tt], [ox + tt, oy + a * k], [ox, oy + a * k]], { fill: LIGHT, w: 0.35 });
    s.dimV(oy, oy + a * k, ox - 4, `${a}`, 6.5);
    s.dimH(ox, ox + b * k, oy - 5, `${b}`, oy, 6.5);
    if (t) s.text(`t = ${t}`, ox + b * k * 0.55, oy + tt + 2, { size: 6.5 });
  } else if (g.shape === 'CHANNEL' && a > 0 && b > 0) {
    const k = size / Math.max(a, b);
    const tt = Math.max(t * k, 1.2);
    s.poly([[ox, oy], [ox + b * k, oy], [ox + b * k, oy + tt], [ox + tt, oy + tt], [ox + tt, oy + a * k - tt], [ox + b * k, oy + a * k - tt], [ox + b * k, oy + a * k], [ox, oy + a * k]], { fill: LIGHT, w: 0.35 });
    s.dimV(oy, oy + a * k, ox - 4, `${a}`, 6.5);
    s.dimH(ox, ox + b * k, oy - 5, `${b}`, oy, 6.5);
    if (t) s.text(`t = ${t}`, ox + tt + 2, oy + (a * k) / 2, { size: 6.5 });
  } else if (g.shape === 'FLAT' && a > 0) {
    const k = size / a;
    const tt = Math.max((t || a / 10) * k, 1.5);
    s.rect(ox, oy + size / 2 - tt / 2, a * k, tt, { fill: LIGHT, w: 0.35 });
    s.dimH(ox, ox + a * k, oy + size / 2 - tt / 2 - 6, `${a}`, oy + size / 2 - tt / 2, 6.5);
    s.text(`t = ${t || '?'}`, cx, oy + size / 2 + tt / 2 + 2, { size: 6.5, align: 'center' });
  } else if ((g.shape === 'ROUND' || g.shape === 'PIPE') && a > 0) {
    s.circle(cx, oy + size / 2, size / 2.4, { fill: LIGHT, w: 0.35 });
    if (g.shape === 'PIPE') s.circle(cx, oy + size / 2, size / 3.2, { w: 0.25 });
    s.text(`${g.shape === 'PIPE' ? 'NB' : 'dia'} ${a}`, cx, oy - 3, { size: 6.5, align: 'center' });
  } else {
    s.text('Section size not read –', cx, oy + size / 2, { size: 6.5, color: RED, align: 'center' });
    s.text('see the BOM / approved drawing', cx, oy + size / 2 - 3.5, { size: 6.5, color: RED, align: 'center' });
  }
}

const r1 = (v: number) => Math.round(v * 10) / 10;

function renderAssembly(s: Sheet, a: AssemblyDrawingModel) {
  titleBlock(s, a.ref, a.ctx, `ASSEMBLY DRAWING – ${a.title} (1 set)`);
  if (!(a.template === 'DTR_FENCING' && drawDtrSchematic(s, a.overall))) {
    s.text('Arrangement: as per the approved drawing (no parametric schematic for this item).', 22, 250, { size: 9, color: GREY });
  }
  renderAssemblyTables(s, a);
}

/**
 * DTR fencing template schematic (plan, gate-side elevation, exploded gate) in the top band of an A3
 * sheet (y 190-280 mm). False (nothing drawn) when the overall dims are not known. Also used by the
 * drawing for approval (src/lib/fabdrawing/approvalDrawing.ts).
 */
export function drawDtrSchematic(s: Sheet, o: AssemblyDrawingModel['overall']): boolean {
  if (!(o.lengthMm && o.widthMm && o.heightMm)) return false;
  {
    // Plan (schematic).
    const px = 34;
    const py = 205;
    const k = Math.min(110 / o.lengthMm, 60 / o.widthMm);
    const pl = o.lengthMm * k;
    const pw = o.widthMm * k;
    s.text('PLAN (schematic)', px, py + pw + 8, { size: 8, bold: true });
    s.rect(px, py, pl, pw, { w: 0.5 });
    const post = (x: number, y: number, mk: string) => {
      s.rect(x - 1.8, y - 1.8, 3.6, 3.6, { fill: LIGHT });
      s.text(mk, x + 2.5, y + 2, { size: 6.5, bold: true });
    };
    const gate = (o.gateMm ?? 0) * k;
    post(px, py, 'A3');
    post(px, py + pw, 'A3');
    post(px + pl, py + pw, 'A3');
    post(px + pl, py, 'A1');
    post(px + pl - gate, py, 'A2');
    s.line(px + pl - gate, py, px + pl, py, { w: 1.2, color: rgbWhite() });
    s.text('G1 (gate)', px + pl - gate / 2, py - 5, { size: 6.5, align: 'center' });
    s.text('B1', px + pl / 2, py + pw + 1.5, { size: 6.5, align: 'center' });
    s.text('B2', px - 6, py + pw / 2, { size: 6.5 });
    s.text('B2', px + pl + 2, py + pw / 2, { size: 6.5 });
    s.text('B3', px + (pl - gate) / 2, py + 1.5, { size: 6.5, align: 'center' });
    s.dimH(px, px + pl, py - 11, `${o.lengthMm}`, py);
    s.dimV(py, py + pw, px - 12, `${o.widthMm}`);
    // Elevation (gate side, schematic).
    const ex = 160;
    const ey = 200;
    const ek = Math.min(150 / o.lengthMm, 70 / (o.heightMm + (o.wallMm ?? 0) + (o.embedMm ?? 0)));
    const el = o.lengthMm * ek;
    const eh = o.heightMm * ek;
    const wall = (o.wallMm ?? 0) * ek;
    const emb = (o.embedMm ?? 0) * ek;
    const gl = ey;
    s.text('ELEVATION – gate side (schematic)', ex, gl + wall + eh + 10, { size: 8, bold: true });
    s.line(ex - 6, gl, ex + el + 6, gl, { w: 0.3, dash: [2, 1] });
    s.text('GL', ex + el + 7, gl - 1, { size: 6.5 });
    s.rect(ex, gl - emb, el, emb + wall, { fill: LIGHT, w: 0.2 });
    const gx = ex + el - (o.gateMm ?? 0) * ek;
    for (const x of [ex, gx, ex + el]) s.rect(x - 0.8, gl - emb, 1.6, emb + wall + eh, { fill: rgbDark() });
    s.line(ex, gl + wall + eh, gx, gl + wall + eh, { w: 0.9 });
    s.line(ex, gl + wall, gx, gl + wall, { w: 0.9 });
    for (let x = ex + 3; x < gx - 2; x += 3) s.line(x, gl + wall, x + 3, gl + wall + eh, { w: 0.08, color: GREY });
    s.rect(gx + 1.5, gl, ex + el - gx - 3, wall + eh, { w: 0.6 });
    for (let x = gx + 4; x < ex + el - 3; x += 2.2) s.line(x, gl + 1.5, x, gl + wall + eh - 1.5, { w: 0.1 });
    s.text('MW + M1/M2', ex + (gx - ex) / 2, gl + wall + eh / 2, { size: 6.5, align: 'center' });
    s.text('G1', gx + (ex + el - gx) / 2, gl + wall + eh + 2, { size: 6.5, align: 'center' });
    s.dimV(gl + wall, gl + wall + eh, ex - 6, `${o.heightMm}`);
    if (o.wallMm) s.dimV(gl, gl + wall, ex - 12, `${o.wallMm}`);
    if (o.embedMm) s.dimV(gl - emb, gl, ex - 6, `${o.embedMm}`);
    // Exploded view of the gate.
    const xx = 330;
    const xy = 200;
    s.text('EXPLODED VIEW – gate G1', xx - 10, xy + 70, { size: 8, bold: true });
    s.rect(xx, xy + 58, 60, 2.2, { fill: LIGHT });
    s.text('G-1 (top)', xx + 73, xy + 58, { size: 6 });
    s.rect(xx, xy + 32, 60, 2.2, { fill: LIGHT });
    s.text('G-1 (mid)', xx + 73, xy + 32, { size: 6 });
    s.rect(xx, xy + 6, 60, 2.2, { fill: LIGHT });
    s.text('G-1 (bottom)', xx + 73, xy + 6, { size: 6 });
    s.rect(xx - 8, xy + 4, 2.2, 58, { fill: LIGHT });
    s.rect(xx + 68, xy + 4, 2.2, 58, { fill: LIGHT });
    s.text('KIT-2', xx + 67, xy + 1, { size: 6 });
    s.text('KIT-2', xx - 9, xy + 1, { size: 6 });
    for (let i = 0; i < 6; i++) s.line(xx + 6 + i * 9, xy + 12, xx + 6 + i * 9, xy + 54, { w: 0.4 });
    s.text('KIT-3 infill bars', xx + 30, xy + 48, { size: 6, align: 'center' });
  }
  return true;
}

function renderAssemblyTables(s: Sheet, a: AssemblyDrawingModel) {
  // Parts table.
  const rows = a.parts.map((p) => ({ cells: [p.mark, `${p.member} – ${p.item}`, p.section, p.lengthMm === null ? '–' : String(p.lengthMm), String(p.qtyPerSet), p.partDrawingNo ?? 'bought-out'] }));
  const cols = [
    { title: 'Mark', w: 22 },
    { title: 'Member', w: 70 },
    { title: 'Section', w: 30 },
    { title: 'Length', w: 16, align: 'right' as const },
    { title: 'Qty/set', w: 14, align: 'right' as const },
    { title: 'Production drawing', w: 70 },
  ];
  s.text(`PARTS TABLE (1 set, ${a.wtPerSetKg} kg; ${a.sets} sets)`, 20, 178, { size: 9, bold: true });
  s.table(20, 175, cols, rows, 5, 6.5);
  let y = 178;
  y = bullet(s, 'JOINTS', a.joints, 250, y, 160);
  y = bullet(s, 'FASTENERS / HARDWARE (per set)', a.fasteners.map((f) => `${f.item}${f.qtyPerSet ? ` × ${f.qtyPerSet}` : ''}`), 250, y, 160);
  y = bullet(s, 'FIT-UP SEQUENCE', a.fitUp, 250, y, 160);
  if (y > 70) bullet(s, 'TO CONFIRM', a.toConfirm.slice(0, 6), 250, y, 160, RED);
}

// Colour helpers (white gap for the gate opening, dark posts).
const rgbWhite = () => rgb(1, 1, 1);
const rgbDark = () => rgb(0.25, 0.25, 0.25);

export async function renderGeneratedDrawingPdf(model: PartDrawingModel | AssemblyDrawingModel): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`${model.ref.drawingNo} Rev ${model.ref.rev}`);
  doc.setCreator('Ceebuild dashboard – auto production drawings');
  const s = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
  if (model.kind === 'PART') renderPart(s, model);
  else renderAssembly(s, model);
  return doc.save();
}
