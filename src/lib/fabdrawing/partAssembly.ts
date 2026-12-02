// Auto production drawings from a drawing-capture BOM (Puja 28-11-2026, message 11):
//  - one PART drawing per mark (section, cut length, holes / bends / welds as known, finish, qty,
//    parent drawing, order and BOM line; anything assumed is listed "to confirm"),
//  - one ASSEMBLY drawing per item (plan + elevation schematic, exploded gate view, parts table
//    linking each part drawing, joints, fastener list, overall dims, fit-up sequence).
// Pure: models from the BOM, PDF bytes from a model.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { DraftBom, DraftBomLine } from '@/lib/drawingCapture/types';
import { A3_LANDSCAPE, GREY, LIGHT, MM, RED, Sheet } from './primitives';
import { sectionGeom } from './standards';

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
  parent: { drawingNo: string | null; revision: string | null; approvalRef: string | null; available?: boolean };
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
  } else if (/Belting/i.test(l.member)) ops.push('Weld to posts, 6 mm continuous fillet (IS 813)');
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
      return {
        kind: 'PART' as const,
        ref: ref(l.mark),
        ctx,
        mark: l.mark,
        member: l.member,
        item: l.item,
        section: l.section,
        lengthMm: l.lengthMm,
        qtyPerSet: l.qtyPerSet,
        sets: bom.sets,
        totalQty: l.totalQty,
        unitWtKg: l.unitWtKg,
        operations: ops,
        basis: l.basis,
        toConfirm,
        assemblyDrawingNo: assemblyDrawingNo(base),
      };
    });
}

export function buildAssemblyModel(bom: DraftBom, base: string, ref: DrawingRef, ctx: DrawingContext, opts: { title: string; dims: Partial<Record<string, number | null>> }): AssemblyDrawingModel {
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
    : ['Joints as per the approved drawing (welded / bolted) – to confirm per mark.'];
  const fasteners = bom.lines.filter((l) => l.category === 'BOUGHT_OUT' || l.group === 'Latch' || l.group === 'Hardware').map((l) => ({ item: `${l.mark} – ${l.item}`, qtyPerSet: l.qtyPerSet }));
  if (dtr) fasteners.push({ item: 'Bolts / nuts for M1 / M2 clamp strips – size and qty TO CONFIRM', qtyPerSet: 0 });
  const fitUp = dtr
    ? ['Cut and drill all parts (part drawings).', 'Fabricate gate G1: frame G-1 + KIT-2, then infill bars KIT-3 @ pitch; weld.', 'Weld latch kit L1 to the gate; latch pipe A2 KIT to post A2.', 'Paint: steel primer + two coats synthetic enamel (GTP).', 'Site: erect posts A1 / A2 / A3 in PCC, weld belting B1 / B2 / B3, fix mesh MW with M1 / M2, hang the gate.']
    : ['Fit-up as per the approved drawing – sequence to confirm.'];
  return {
    kind: 'ASSEMBLY',
    ref,
    ctx,
    title: opts.title,
    template: bom.template,
    sets: bom.sets,
    overall: { lengthMm: d.PLAN_LENGTH ?? null, widthMm: d.PLAN_WIDTH ?? null, heightMm: d.FENCE_HEIGHT ?? null, gateMm: d.GATE_WIDTH ?? null, wallMm: d.WALL_ABOVE_GL ?? null, embedMm: d.EMBED_BELOW_GL ?? null },
    parts: bom.lines.map((l) => ({ mark: l.mark, member: l.member, item: l.item, section: l.section, lengthMm: l.lengthMm, qtyPerSet: l.qtyPerSet, group: l.group, partDrawingNo: l.category === 'STRUCTURE' ? partDrawingNo(base, l.mark) : null })),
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

export const APPROVED_NOT_AVAILABLE = 'Approved drawing not available';

/** Title-block line of the approved drawing: "Approved drg X Rev R · letter …", or the red "not available" text. */
export function approvedDrawingLine(p: DrawingContext['parent']): { text: string; red: boolean } {
  const ref = `${p.drawingNo ?? '–'}${p.revision ? ` Rev ${p.revision}` : ''}${p.approvalRef ? ` · ${p.approvalRef}` : ''}`;
  if (p.available === undefined) return { text: `Parent: ${p.drawingNo ?? '–'}${p.revision ? ` Rev ${p.revision}` : ''}${p.approvalRef ? ` (${p.approvalRef})` : ''}`, red: false };
  if (p.available) return { text: `Approved drg ${ref}`, red: false };
  return { text: `${APPROVED_NOT_AVAILABLE}${p.drawingNo ? ` (${ref}${p.revision || p.approvalRef ? ' – sheet not uploaded' : ''})` : ' (no drawing no. on the BOM line)'}`, red: true };
}

function titleBlock(s: Sheet, ref: DrawingRef, ctx: DrawingContext, title: string) {
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.6 });
  const x = TBX;
  const y = M + 2;
  const w = W - M - 2 - x;
  const h = 50;
  s.rect(x, y, w, h, { w: 0.5 });
  const rows: [string, number, boolean][] = [
    [ctx.company.toUpperCase(), 10, true],
    [`PO ${ctx.poNumber}${ctx.client ? ` · ${ctx.client}` : ''}${ctx.projectRef ? ` (${ctx.projectRef})` : ''}${ctx.state ? ` · ${ctx.state}` : ''}`, 7, false],
    [title, 8.5, true],
    [`Drg no. ${ref.drawingNo}   Rev ${ref.rev}   ${ctx.date}`, 7.5, true],
    [approvedDrawingLine(ctx.parent).text, 7, approvedDrawingLine(ctx.parent).red],
    [`Prepared: ${ctx.preparedBy} (auto)   Validated: ________   Finish: ${ctx.finish}`, 7, false],
    [`Status: ${ref.status}${ref.status === 'SUPERSEDED' ? ' – DO NOT USE' : ref.status === 'DRAFT' ? ' – not for production until validated' : ''} · Not to scale – dims in mm`, 7, false],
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

function bullet(s: Sheet, title: string, items: string[], x: number, y: number, w: number, color?: typeof RED) {
  s.text(title, x, y, { size: 9, bold: true, color });
  y -= 5;
  for (const [i, t] of items.entries()) y = s.para(`${i + 1}. ${t}`, x, y, w, { size: 7.5, indent: 4, color }) - 0.6;
  return y - 3;
}

function renderPart(s: Sheet, p: PartDrawingModel) {
  titleBlock(s, p.ref, p.ctx, `PART DRAWING – mark ${p.mark}: ${p.item}`);
  s.text(`MARK ${p.mark}`, 20, H - 24, { size: 16, bold: true });
  s.text(`${p.member} – ${p.item}`, 62, H - 24, { size: 10 });
  s.text(`${p.section}  ·  cut length ${p.lengthMm ?? 'TO CONFIRM'} mm  ·  ${p.qtyPerSet} / set × ${p.sets} sets = ${p.totalQty} nos  ·  ${p.unitWtKg ?? '?'} kg / pc`, 20, H - 32, { size: 9 });
  // Bar elevation with the cut length.
  const x0 = 30;
  const maxW = 300;
  const L = p.lengthMm ?? 0;
  const k = L > 0 ? Math.min(maxW / L, 0.2) : 0;
  const dl = L > 0 ? L * k : maxW;
  const g = sectionGeom(p.section);
  const bh = Math.max(5, Math.min(14, (g.a ?? 40) * k * 2.5));
  const by = H - 80;
  s.rect(x0, by, dl, bh, { fill: LIGHT, w: 0.4 });
  if (g.shape === 'ANGLE') s.line(x0, by + bh * 0.2, x0 + dl, by + bh * 0.2, { w: 0.15 });
  s.text('A', x0 - 4, by + bh / 2 - 1, { size: 8, bold: true });
  s.text('B', x0 + dl + 2, by + bh / 2 - 1, { size: 8, bold: true });
  if (L > 0) s.dimH(x0, x0 + dl, by - 8, `${L}`, by);
  else s.text('CUT LENGTH TO CONFIRM', x0 + dl / 2, by - 8, { size: 8, color: RED, align: 'center' });
  if (/Post/i.test(p.member) && L > 0) {
    // Earthing hole: position not dimensioned on the approved drawing.
    s.circle(x0 + dl * 0.75, by + bh / 2, 1.2);
    s.text('18 dia earthing hole – position TO CONFIRM', x0 + dl * 0.75, by + bh + 3, { size: 7, color: RED, align: 'center' });
  }
  // Section sketch.
  const cx = 375;
  const cy = by + 4;
  if (g.shape === 'ANGLE' && g.a) {
    const kk = 30 / g.a;
    const t = Math.max((g.t ?? 6) * kk, 1.5);
    s.poly([[cx - 15, cy - 15], [cx + 15, cy - 15], [cx + 15, cy - 15 + t], [cx - 15 + t, cy - 15 + t], [cx - 15 + t, cy + 15], [cx - 15, cy + 15]], { fill: LIGHT });
  } else if (g.shape === 'FLAT' && g.a) {
    s.rect(cx - 15, cy - 2, 30, 4, { fill: LIGHT });
  } else if (g.shape === 'ROUND' || g.shape === 'PIPE') {
    s.circle(cx, cy, 8, { fill: LIGHT });
  } else {
    s.rect(cx - 6, cy - 6, 12, 12, { fill: LIGHT });
  }
  s.text(`SECTION ${p.section}`, cx, cy - 22, { size: 7.5, bold: true, align: 'center' });

  let y = by - 22;
  y = bullet(s, 'OPERATIONS (shop sequence)', p.operations, 20, y, 220);
  y = bullet(s, 'BASIS (from the approved drawing / template)', [p.basis, `BOM line ${p.mark} · assembly drawing ${p.assemblyDrawingNo}`], 20, y, 220);
  bullet(s, 'TO BE CONFIRMED BY PRODUCTION BEFORE CUTTING', p.toConfirm.length ? p.toConfirm : ['Nothing open.'], 20, y, 220, p.toConfirm.length ? RED : undefined);
}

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
    { title: 'Part drawing', w: 70 },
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
