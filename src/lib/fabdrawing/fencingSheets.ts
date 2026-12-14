// Fencing part drawings with production-stage and assembly-stage guidelines (Puja 12-12-2026, rule 248; Assam DTR
// fencing orders OZ26826-003 / OZ26D08-001 and KESCo Kanpur N926Y-00023). Pure: stage rows, a 3D (oblique) view of the
// part with numbered stage balloons, the "3D VIEW + PRODUCTION STAGES" page that follows the part's production drawing
// page, and the ASSEMBLY-STAGE GUIDELINES sheet of a sub-assembly.
//  - Values only from the BOM line / approved drawing data on the model; anything not known (holes, cut-length
//    tolerance, weld size) is printed in red "TO CONFIRM" – never guessed. No generic tolerance.
//  - Finish GALV = hot dip galvanising IS 2629 / IS 4759 + coating check per QAP; PAINT = primer + finish paint
//    (KESCo: red-oxide primer + 2 coats bus-green enamel) + DFT check.
//  - The word "lot" is never printed (transaction / line item).

import type { PDFDocument, PDFFont } from 'pdf-lib';
import { rgb } from 'pdf-lib';
import { A3_LANDSCAPE, GREY, LIGHT, MM, RED, Sheet } from './primitives';
import type { PartDrawingModel, PartHole } from './partAssembly';

const [W, H] = A3_LANDSCAPE;
const M = 10;
const WHITE = rgb(1, 1, 1);
const BLUE = rgb(0.1, 0.25, 0.6);

export type FinishKind = 'GALV' | 'PAINT';
export const TO_CONFIRM = 'TO CONFIRM';

/** Where a stage balloon points on the 3D view. */
export type BalloonAt = 'SECTION' | 'ENDS' | 'HOLES' | 'BENDS' | 'WELD' | 'EDGES' | 'STAMP' | 'BODY' | 'SURFACE' | 'TAG';

export interface FencingStageRow {
  no: number;
  stage: string;
  todo: string;
  check: string;
  at: BalloonAt;
  /** Something on the row is TO CONFIRM: printed in red. */
  red: boolean;
}

export interface SheetExtras {
  finish: FinishKind;
  finishText: string;
  /** kg / m of the section (BOM line). */
  kgPerM: number | null;
  /** Cut-length tolerance as written on the approved drawing; null = not given (TO CONFIRM, never generic). */
  lengthTol: string | null;
  /** Welding of this mark: what it joins (sub-assembly), weld size / WPS when known. null = not welded. */
  weld: { joins: string; size: string | null; wps: string | null } | null;
  /** BOM line reference printed in the title block ("BOM upload #51 row 3"). */
  bomLine: string;
  /** Approved drawing no. + rev for the title block. */
  approvedRef: string;
  /** Red stamp across the sheet (e.g. "ADVANCE – SUBJECT TO MC / RE-APPROVAL"); null = none. */
  stamp: string | null;
  /** Sheet status line ("R1 – ISSUED FOR PRODUCTION – pending GM validation"). */
  statusText: string;
  /** Extra open points of the mark (mail / production queries), printed red under TO CONFIRM. */
  openPoints: string[];
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Unit weight (kg / pc) from kg/m × cut length, else the model's; total = unit × total qty. */
export function partWeights(p: Pick<PartDrawingModel, 'lengthMm' | 'unitWtKg' | 'totalQty'>, kgPerM: number | null): { unit: number | null; total: number | null } {
  const unit = kgPerM != null && p.lengthMm ? r3((kgPerM * p.lengthMm) / 1000) : p.unitWtKg ?? null;
  return { unit, total: unit != null ? r3(unit * (p.totalQty || 0)) : null };
}

const holesText = (h: PartHole[] | null | undefined) => {
  if (h == null) return null;
  if (!h.length) return 'none';
  const by = new Map<number, PartHole[]>();
  for (const x of h) by.set(x.diaMm, [...(by.get(x.diaMm) ?? []), x]);
  return [...by].map(([d, hs]) => `${hs.length} × Ø${r1(d)} @ ${hs.map((x) => r1(x.positionMm)).sort((a, b) => a - b).join(', ')} from end A`).join('; ');
};

/** Production stages of one part in shop order (Puja 12-12-2026 list). Pure. */
export function fencingStages(p: Pick<PartDrawingModel, 'mark' | 'section' | 'lengthMm' | 'holes' | 'bends' | 'features'>, x: Pick<SheetExtras, 'finish' | 'finishText' | 'lengthTol' | 'weld'>): FencingStageRow[] {
  const rows: Omit<FencingStageRow, 'no'>[] = [];
  const L = p.lengthMm && p.lengthMm > 0 ? `${r1(p.lengthMm)} mm` : null;
  const tol = x.lengthTol ? x.lengthTol : `tolerance ${TO_CONFIRM} (not on the approved drawing – no generic tolerance)`;
  rows.push({ stage: 'RM issue', todo: `Issue ${p.section || 'section TO CONFIRM'} against this line item; check section / size / thickness, straightness, no rust pitting`, check: 'Section and thickness = drawing (vernier / tape); mill TC on file', at: 'SECTION', red: !p.section });
  rows.push({ stage: 'Cutting / cropping', todo: L ? `Cut to ${L}, square both ends (end A = datum)` : `Cut length ${TO_CONFIRM}`, check: `Length ${L ?? TO_CONFIRM}, ${tol}`, at: 'ENDS', red: !L || !x.lengthTol });
  const ht = holesText(p.holes);
  rows.push(
    ht === null
      ? { stage: 'Punching / drilling', todo: `Holes not captured – take dia and positions from the approved drawing (${TO_CONFIRM} before punching)`, check: 'Hole dia and positions from end A – first piece checked by QC', at: 'HOLES', red: true }
      : ht === 'none'
        ? { stage: 'Punching / drilling', todo: 'No holes on this part', check: '–', at: 'HOLES', red: false }
        : { stage: 'Punching / drilling', todo: `Punch / drill ${ht}`, check: 'Dia (go / no-go) and positions from end A on the first piece', at: 'HOLES', red: false },
  );
  const bends = p.bends ?? [];
  const notches = (p.features ?? []).filter((f) => f.kind === 'NOTCH' || f.kind === 'SLOT');
  const tails = (p.features ?? []).filter((f) => f.kind === 'FISHTAIL');
  if (bends.length || notches.length || tails.length)
    rows.push({
      stage: 'Bending / notching',
      todo: [
        bends.length ? `Bend ${bends.map((b) => `${r1(b.angleDeg)}° @ ${r1(b.positionMm)}`).join(', ')}` : '',
        notches.length ? `${notches.length} notch / slot as per view` : '',
        ...tails.map((f) => `Fish-tail end A: slit ${f.lengthMm ?? TO_CONFIRM} along the root (heel), cold-bend each leg ${f.angleDeg ?? TO_CONFIRM}° outward${f.note ? ` (${f.note.replace(/^.*?–\s*/, '')})` : ''}`),
      ]
        .filter(Boolean)
        .join('; '),
      check: 'Angle (protractor) and position from end A',
      at: 'BENDS',
      red: false,
    });
  else rows.push({ stage: 'Bending / notching', todo: 'Not required on this part', check: '–', at: 'BENDS', red: false });
  if (x.weld)
    rows.push({ stage: 'Welding', todo: `Welded in sub-assembly: ${x.weld.joins}. Weld size ${x.weld.size ?? TO_CONFIRM}, WPS ${x.weld.wps ?? TO_CONFIRM}`, check: 'Fit-up before weld; no weld over holes; visual check of the weld', at: 'WELD', red: !x.weld.size || !x.weld.wps });
  else rows.push({ stage: 'Welding', todo: 'Not welded (loose part)', check: '–', at: 'WELD', red: false });
  rows.push({ stage: 'Deburring and cleaning', todo: 'Grind burrs on cut ends and holes; remove oil, scale and spatter', check: 'No sharp edge / burr (hand feel)', at: 'EDGES', red: false });
  rows.push({ stage: 'Hard stamping', todo: `Hard-stamp mark no. ${p.mark} on face A at the stamp position`, check: 'Mark readable, away from holes / bends', at: 'STAMP', red: false });
  rows.push({ stage: x.finish === 'GALV' ? 'Stage inspection before galvanising' : 'Stage inspection before painting', todo: 'QC checks length, holes, bends, welds and stamping against this sheet', check: 'QC sign on the job card – no part goes on without it', at: 'BODY', red: false });
  if (x.finish === 'GALV') {
    rows.push({ stage: 'Hot dip galvanising', todo: x.finishText || 'Hot dip galvanising – IS 2629 / IS 4759', check: 'Vent / drain holes open; challan by mark', at: 'SURFACE', red: false });
    rows.push({ stage: 'Post-galvanising inspection', todo: 'Coating thickness and uniformity as per the QAP', check: 'Elcometer reading per QAP; no bare spot / lumps', at: 'SURFACE', red: false });
  } else {
    rows.push({ stage: 'Painting', todo: x.finishText || 'Primer + finish paint as per the approved GTP', check: 'Surface clean and dry before primer', at: 'SURFACE', red: false });
    rows.push({ stage: 'Post-painting inspection', todo: 'Dry film thickness and finish as per the approved GTP', check: 'DFT reading; no runs / bare spots', at: 'SURFACE', red: false });
  }
  rows.push({ stage: 'Bundling and tagging', todo: `Bundle mark-wise; tag with mark ${p.mark}, qty and order`, check: 'Count per bundle = tag', at: 'TAG', red: false });
  return rows.map((r, i) => ({ no: i + 1, ...r }));
}

// ------------------------------------------------------------------ 3D view

type Profile = { pts: [number, number][]; round: boolean; w: number; h: number };

/** Cross-section outline (mm, y across / z up) from the section text; null = not known. */
export function sectionProfile(section: string): Profile | null {
  const s = section.toUpperCase();
  const n = (s.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  if (/ANGLE|ISA|\bL\s?\d/.test(s) && n.length >= 3) {
    const [a, b, t] = n;
    return { pts: [[0, 0], [a, 0], [a, t], [t, t], [t, b], [0, b]], round: false, w: a, h: b };
  }
  if (/FLAT|\bFL\b|STRIP|PLATE/.test(s) && n.length >= 2) {
    const [w, t] = n;
    return { pts: [[0, 0], [t, 0], [t, w], [0, w]], round: false, w: t, h: w };
  }
  if (/SQ/.test(s) && n.length >= 1) return { pts: [[0, 0], [n[0], 0], [n[0], n[0]], [0, n[0]]], round: false, w: n[0], h: n[0] };
  if (/PIPE|NB/.test(s) && n.length >= 1) {
    const od = ({ 15: 21.3, 20: 26.9, 25: 33.7, 32: 42.4, 40: 48.3, 50: 60.3 } as Record<number, number>)[n[0]] ?? n[0];
    return circle(od);
  }
  if (/ROUND|\bRD\b|\bRB\b|ROD|BAR/.test(s) && n.length >= 1) return circle(n[0]);
  return null;
}
function circle(d: number): Profile {
  const pts: [number, number][] = [];
  for (let i = 0; i < 20; i++) pts.push([d / 2 + (d / 2) * Math.cos((i / 20) * 2 * Math.PI), d / 2 + (d / 2) * Math.sin((i / 20) * 2 * Math.PI)]);
  return { pts, round: true, w: d, h: d };
}

interface IsoFrame {
  at: (x: number, y: number, z: number) => [number, number];
  L: number;
  prof: Profile;
}

/** Oblique 3D view of the part in `box`: front face = section, length receding at 18°. Returns the frame or null. */
function drawIso(s: Sheet, box: { x: number; y: number; w: number; h: number }, p: PartDrawingModel): IsoFrame | null {
  const prof = sectionProfile(p.section);
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  if (!prof || !L) {
    s.text(`3D view: ${!prof ? 'section not recognised' : 'cut length'} ${TO_CONFIRM}`, box.x + box.w / 2, box.y + box.h / 2, { size: 10, bold: true, color: RED, align: 'center' });
    return null;
  }
  const ang = (18 * Math.PI) / 180;
  const secPaper = Math.min(34, box.h * 0.3);
  const sS = secPaper / Math.max(prof.w, prof.h);
  const lenRoom = Math.min((box.w - 30 - secPaper) / Math.cos(ang), (box.h - 30 - secPaper) / Math.sin(ang));
  // True proportion to the section when it fits (short parts look short), else compressed to the room.
  const sL = Math.min(lenRoom / L, sS);
  const ox = box.x + 14;
  const oy = box.y + 18;
  const at = (x: number, y: number, z: number): [number, number] => [ox + y * sS + x * sL * Math.cos(ang), oy + z * sS + x * sL * Math.sin(ang)];
  const back = prof.pts.map(([y, z]) => at(L, y, z));
  const front = prof.pts.map(([y, z]) => at(0, y, z));
  s.poly(back, { w: 0.3, fill: WHITE });
  if (prof.round) {
    // Silhouette: the two tangent lines (top / bottom of the circle along the view direction).
    const c = prof.w / 2;
    const k = [-Math.sin(ang), Math.cos(ang)];
    for (const sg of [1, -1]) {
      const y = c + sg * c * k[0];
      const z = c + sg * c * k[1];
      const [x1, y1] = at(0, y, z);
      const [x2, y2] = at(L, y, z);
      s.line(x1, y1, x2, y2, { w: 0.4 });
    }
  } else {
    prof.pts.forEach((_pt, i) => {
      const [x1, y1] = front[i];
      const [x2, y2] = back[i];
      s.line(x1, y1, x2, y2, { w: i === 0 ? 0.25 : 0.35 });
    });
  }
  s.poly(front, { w: 0.45, fill: LIGHT });
  // End labels and length.
  const [ax, ay] = at(0, prof.w / 2, -6 / sS);
  const [bx, by] = at(L, prof.w / 2, -6 / sS);
  s.text('END A (datum)', ax - 2, ay - 4, { size: 7, bold: true });
  s.text('END B', bx + 2, by - 2, { size: 7, bold: true });
  s.text(`L = ${r1(L)} mm${sL < sS ? ' (length not to scale)' : ''}`, (ax + bx) / 2 + 6, (ay + by) / 2 - 6, { size: 7.5, bold: true, color: GREY });
  // Holes on face A (y = 0 face for flats / angles: the vertical leg).
  for (const h of p.holes ?? []) {
    const z = h.gaugeMm != null && h.gaugeMm > 0 ? h.gaugeMm : prof.h / 2;
    const [hx, hy] = at(Math.min(Math.max(h.positionMm, 0), L), 0, Math.min(z, prof.h));
    s.circle(hx, hy, Math.max(0.9, Math.min(2.4, (h.diaMm * sS) / 2)), { w: 0.3 });
  }
  for (const b of p.bends ?? []) {
    const [x1, y1] = at(b.positionMm, 0, 0);
    const [x2, y2] = at(b.positionMm, 0, prof.h);
    s.line(x1, y1, x2, y2, { w: 0.35, dash: [1.5, 1], color: RED });
  }
  return { at, L, prof };
}

/** Point on the part each balloon points at. */
function balloonTarget(f: IsoFrame, at: BalloonAt, p: PartDrawingModel, k: number): [number, number] {
  const { L, prof } = f;
  const mid = prof.h / 2;
  switch (at) {
    case 'SECTION':
      return f.at(0, prof.w * 0.5, prof.h * 0.5);
    case 'ENDS':
      return f.at(L, prof.w * 0.6, prof.h);
    case 'HOLES': {
      const h = (p.holes ?? [])[0];
      return f.at(h ? h.positionMm : L * 0.25, 0, h?.gaugeMm && h.gaugeMm > 0 ? h.gaugeMm : mid);
    }
    case 'BENDS':
      return f.at((p.bends ?? [])[0]?.positionMm ?? L * 0.4, 0, prof.h);
    case 'WELD':
      return f.at(L * 0.55, prof.w, prof.h);
    case 'EDGES':
      return f.at(L, 0, 0);
    case 'STAMP':
      return f.at(L * 0.5, 0, mid);
    case 'BODY':
      return f.at(L * (0.3 + 0.08 * k), 0, prof.h * 0.8);
    case 'SURFACE':
      return f.at(L * (0.7 + 0.06 * k), prof.w, prof.h * 0.5);
    case 'TAG':
      return f.at(L * 0.95, prof.w, prof.h);
  }
}

function balloons(s: Sheet, f: IsoFrame | null, box: { x: number; y: number; w: number; h: number }, rows: FencingStageRow[], p: PartDrawingModel) {
  if (!f) return;
  const R = 3.4;
  const seen = new Map<BalloonAt, number>();
  const pts = rows.map((r) => {
    const k = seen.get(r.at) ?? 0;
    seen.set(r.at, k + 1);
    return { r, t: balloonTarget(f, r.at, p, k) };
  });
  // Balloons on two rails: targets above the part's centre line go to the top rail, the rest to the bottom rail;
  // on each rail in target order (left to right), so the leaders do not cross.
  const top = box.y + box.h - 10;
  const bot = box.y + 8;
  const a0 = f.at(0, f.prof.w / 2, f.prof.h / 2);
  const a1 = f.at(f.L, f.prof.w / 2, f.prof.h / 2);
  const lineY = (x: number) => a0[1] + ((a1[1] - a0[1]) * (x - a0[0])) / Math.max(1e-6, a1[0] - a0[0]);
  let upperSet = pts.filter((q) => q.t[1] >= lineY(q.t[0]));
  let lowerSet = pts.filter((q) => q.t[1] < lineY(q.t[0]));
  // Keep the rails balanced (at most one more on a rail).
  while (upperSet.length > lowerSet.length + 1) {
    const mv = upperSet.reduce((a, q) => (q.t[1] - lineY(q.t[0]) < a.t[1] - lineY(a.t[0]) ? q : a));
    upperSet = upperSet.filter((q) => q !== mv);
    lowerSet = [...lowerSet, mv];
  }
  while (lowerSet.length > upperSet.length + 1) {
    const mv = lowerSet.reduce((a, q) => (lineY(q.t[0]) - q.t[1] < lineY(a.t[0]) - a.t[1] ? q : a));
    lowerSet = lowerSet.filter((q) => q !== mv);
    upperSet = [...upperSet, mv];
  }
  const placed = [
    ...[...upperSet].sort((a, b) => a.t[0] - b.t[0]).map((q, i, arr) => ({ q, bx: box.x + 18 + ((box.w - 36) * (i + 0.5)) / arr.length, by: top, upper: true })),
    ...[...lowerSet].sort((a, b) => a.t[0] - b.t[0]).map((q, i, arr) => ({ q, bx: box.x + 18 + ((box.w - 36) * (i + 0.5)) / arr.length, by: bot, upper: false })),
  ];
  placed.forEach(({ q, bx, by, upper }) => {
    s.line(q.t[0], q.t[1], bx, by + (upper ? -R : R), { w: 0.2, color: q.r.red ? RED : BLUE });
    s.circle(q.t[0], q.t[1], 0.6, { w: 0.1, fill: q.r.red ? RED : BLUE });
    s.circle(bx, by, R, { w: 0.35, fill: WHITE });
    s.text(String(q.r.no), bx, by - 1.3, { size: 8, bold: true, align: 'center', color: q.r.red ? RED : BLUE });
  });
}

// ------------------------------------------------------------------ pages

function frame(s: Sheet) {
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.6 });
}

function titleBlock(s: Sheet, p: PartDrawingModel, x: SheetExtras, title: string) {
  const bx = 250;
  const by = M + 2;
  const bw = W - M - 2 - bx;
  const rows: [string, number, boolean, boolean][] = [
    [p.ctx.company.toUpperCase(), 10, true, false],
    [`PO ${p.ctx.poNumber}${p.ctx.client ? ` · ${p.ctx.client}` : ''}${p.ctx.projectRef ? ` (${p.ctx.projectRef})` : ''}${p.ctx.state ? ` · ${p.ctx.state}` : ''}`, 7, false, false],
    [title, 8.5, true, false],
    [`Drg no. ${p.ref.drawingNo}   Rev ${p.ref.rev}   ${p.ctx.date}`, 7.5, true, false],
    [`Approved drg ${x.approvedRef}`, 7, false, /not available|TO CONFIRM/i.test(x.approvedRef)],
    [`BOM line: ${x.bomLine}`, 7, false, false],
    [x.statusText, 7, true, false],
  ];
  const bh = 52;
  s.rect(bx, by, bw, bh, { w: 0.5, fill: WHITE });
  let yy = by + bh;
  const rh = bh / rows.length;
  for (const [t, size, bold, red] of rows) {
    yy -= rh;
    s.line(bx, yy, bx + bw, yy, { w: 0.2 });
    s.text(t, bx + 2, yy + rh * 0.3, { size, bold, maxWidth: bw - 4, color: red ? RED : undefined });
  }
}

function stampOver(s: Sheet, stamp: string | null) {
  if (!stamp) return;
  const w = s.textWidth(stamp, 16, true) + 10;
  const x = W / 2 - w / 2;
  const y = H - M - 16;
  s.rect(x, y, w, 11, { w: 0.8, stroke: RED, fill: WHITE });
  s.text(stamp, W / 2, y + 3.2, { size: 16, bold: true, color: RED, align: 'center' });
}

function wrap(s: Sheet, t: string, width: number, size: number, bold = false): string[] {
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

/** Rows of a table with wrapped cells; returns the y below. Rows marked red print red. */
function wrapTable(s: Sheet, x: number, yTop: number, cols: { title: string; w: number }[], rows: { cells: string[]; red?: boolean; bold?: boolean }[], size: number, floor: number): number {
  const pad = 1.1;
  const lead = size * 0.42;
  const head = 5.2;
  const width = cols.reduce((a, c) => a + c.w, 0);
  s.rect(x, yTop - head, width, head, { fill: LIGHT, w: 0.2 });
  let cx = x;
  for (const c of cols) {
    s.text(c.title, cx + pad, yTop - head + 1.6, { size: size + 0.3, bold: true, maxWidth: c.w - 2 * pad });
    cx += c.w;
  }
  let y = yTop - head;
  for (const r of rows) {
    const cells = r.cells.map((t, i) => wrap(s, t, cols[i].w - 2 * pad, size, r.bold || i === 1));
    const hh = Math.max(...cells.map((c) => c.length)) * lead + 1.6;
    if (y - hh < floor) {
      s.text('… continued on the drawing validation page', x + pad, y - 3, { size: 6, color: GREY });
      break;
    }
    cx = x;
    cells.forEach((lines, i) => {
      lines.forEach((ln, k) => s.text(ln, cx + pad, y - 1.2 - lead * (k + 1) + 0.6, { size, bold: r.bold || i === 1, color: r.red ? RED : undefined }));
      cx += cols[i].w;
      if (i < cols.length - 1) s.line(cx, y, cx, y - hh, { w: 0.12 });
    });
    y -= hh;
    s.line(x, y, x + width, y, { w: 0.12 });
  }
  s.line(x, yTop, x, y, { w: 0.25 });
  s.line(x + width, yTop, x + width, y, { w: 0.25 });
  return y;
}

/** Page 2 of a part sheet: 3D view with stage balloons, the production stages table and the part data. */
export function renderStagePage(s: Sheet, p: PartDrawingModel, x: SheetExtras) {
  frame(s);
  const rows = fencingStages(p, x);
  const w = partWeights(p, x.kgPerM);
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  // Header.
  s.text(`MARK ${p.mark}`, M + 4, H - M - 9, { size: 15, bold: true });
  s.text(`${p.member} – ${p.section} · L ${L ? r1(L) : TO_CONFIRM} mm · ${p.totalQty} nos`, M + 4 + s.textWidth(`MARK ${p.mark}`, 15, true) + 5, H - M - 8.5, { size: 9, maxWidth: 190 });
  s.text('3D VIEW + PRODUCTION STAGES (balloon no. = stage no.)', M + 4, H - M - 15.5, { size: 8, bold: true, color: GREY });
  stampOver(s, x.stamp);
  // 3D view.
  const view = { x: M + 3, y: 84, w: 255, h: H - M - 22 - 84 };
  s.rect(view.x, view.y, view.w, view.h, { w: 0.35 });
  const f = drawIso(s, { x: view.x + 4, y: view.y + 14, w: view.w - 8, h: view.h - 26 }, p);
  balloons(s, f, view, rows, p);
  // Stages table (right column).
  const tx = 270;
  const tw = W - M - 3 - tx;
  s.text('PRODUCTION STAGES', tx, H - M - 9, { size: 9, bold: true });
  wrapTable(
    s,
    tx,
    H - M - 12,
    [
      { title: '#', w: 6 },
      { title: 'Stage', w: 30 },
      { title: 'What to do', w: tw - 6 - 30 - 42 },
      { title: 'Check / sign', w: 42 },
    ],
    rows.map((r) => ({ cells: [String(r.no), r.stage, r.todo, r.check], red: r.red })),
    5.8,
    M + 58,
  );
  // Part data (bottom left).
  const data: [string, string, boolean][] = [
    ['Mark / member', `${p.mark} – ${p.member}`, false],
    ['Section', p.section || TO_CONFIRM, !p.section],
    ['Cut length', L ? `${r1(L)} mm, ${x.lengthTol ?? `tolerance ${TO_CONFIRM} (approved drawing)`}` : TO_CONFIRM, !L || !x.lengthTol],
    ['Quantity', `${p.qtyPerSet} / set × ${p.sets} sets = ${p.totalQty} pcs`, false],
    ['kg / m', x.kgPerM != null ? `${x.kgPerM}` : '–', false],
    ['Unit wt / total wt', `${w.unit != null ? `${w.unit} kg / pc` : '–'} · ${w.total != null ? `${w.total} kg total` : '–'} (kg basis)`, false],
    ['Finish', x.finishText, false],
  ];
  const dy = 80;
  s.text('PART DATA', M + 4, dy, { size: 8, bold: true });
  data.forEach(([k, v, red], i) => {
    const y = dy - 5 - i * 4.6;
    s.text(k, M + 4, y, { size: 6.8, bold: true });
    s.text(v, M + 34, y, { size: 6.8, color: red ? RED : undefined, maxWidth: 108 });
  });
  // TO CONFIRM (bottom middle).
  const open = [...new Set([...x.openPoints, ...p.toConfirm])];
  const ox = 150;
  s.text(open.length ? `${TO_CONFIRM} (never guessed – confirm before cutting)` : 'Nothing to confirm', ox, dy, { size: 8, bold: true, color: open.length ? RED : undefined });
  let y = dy - 5;
  for (const [i, t] of open.entries()) {
    if (y < M + 6) break;
    y = s.para(`${i + 1}. ${t}`, ox, y, 96, { size: 6.2, indent: 3, color: RED }) - 0.6;
  }
  titleBlock(s, p, x, `PRODUCTION STAGES – mark ${p.mark}`);
}

// ------------------------------------------------------------------ assembly guidelines

export interface GuidePart {
  mark: string;
  member: string;
  section: string;
  lengthMm: number | null;
  qtyPerSet: number;
  drawingNo: string | null;
}

export interface AssemblyGuideModel {
  drawingNo: string;
  rev: string;
  title: string;
  ctx: PartDrawingModel['ctx'];
  approvedRef: string;
  finish: FinishKind;
  sets: number;
  parts: GuidePart[];
  /** Specific notes of this sub-assembly (positions, order of fit-up). */
  notes: string[];
  /** Open points (red). */
  toConfirm: string[];
  /** Gate on hinge + latch: the trial fit step is added. */
  trialFit: boolean;
  /** Sub-assembly welded in the shop (else bolted / loose: no weld steps). */
  welded: boolean;
  stamp: string | null;
  statusText: string;
}

/** Assembly-stage steps (Puja 12-12-2026 list), adapted to welded / painted / gate sub-assemblies. Pure. */
export function guideSteps(g: Pick<AssemblyGuideModel, 'finish' | 'trialFit' | 'welded' | 'parts'>): { step: string; check: string }[] {
  const marks = g.parts.map((p) => `${p.mark} × ${p.qtyPerSet}`).join(', ');
  const steps: { step: string; check: string }[] = [
    { step: `Parts check: ${marks} – mark stamp, length and qty against this list`, check: 'Count and length per mark' },
    { step: 'Datum marking: mark the datum end / centre lines and the fixing positions from the approved drawing', check: 'Positions from one datum' },
    { step: g.welded ? 'Set up on the jig / flat table; clamp the main members' : 'Lay out on the flat table in the order of fixing', check: 'Table level, members flat' },
  ];
  if (g.welded) {
    steps.push({ step: 'Tack weld all joints (small tacks only)', check: 'Joints as per the approved drawing' });
    steps.push({ step: 'Square and diagonal check; correct before full weld', check: `Diagonals equal – tolerance ${TO_CONFIRM} (approved drawing)` });
    steps.push({ step: 'QC sign before full weld', check: 'QC sign on the job card' });
    steps.push({ step: `Full weld: skip welding (balanced sequence) to avoid distortion; no weld over holes${g.finish === 'GALV' ? '; keep drain / vent holes open for galvanising' : ''}`, check: `Weld size ${TO_CONFIRM} (approved drawing / WPS); visual check` });
    steps.push({ step: 'Remove slag and spatter; grind sharp edges', check: 'Clean welds' });
  } else {
    steps.push({ step: 'Trial fit of the bolted / loose parts; holes must match without reaming', check: 'Holes in line' });
  }
  steps.push({ step: 'Hard-stamp the assembly mark next to the part marks', check: 'Readable' });
  if (g.trialFit) steps.push({ step: `Trial fit of the gate on the hinge and the latch ${g.finish === 'GALV' ? 'before galvanising' : 'before painting'}; gate swings free, latch engages`, check: 'Free swing, latch OK – QC sign' });
  steps.push({ step: g.finish === 'GALV' ? 'Send to galvanising as ONE assembly (tag with the assembly mark and order)' : 'Paint as ONE assembly (primer + finish coats per GTP); tag with the assembly mark and order', check: 'Challan / tag by assembly mark' });
  return steps;
}

export function renderGuidePage(s: Sheet, g: AssemblyGuideModel) {
  frame(s);
  s.text('ASSEMBLY-STAGE GUIDELINES', M + 4, H - M - 9, { size: 15, bold: true });
  s.text(g.title, M + 4, H - M - 16, { size: 10, bold: true, maxWidth: 230 });
  stampOver(s, g.stamp);
  // Parts table (left).
  const rowsP = g.parts.map((p) => ({ cells: [p.mark, p.member, p.section, p.lengthMm ? String(r1(p.lengthMm)) : TO_CONFIRM, String(p.qtyPerSet), String(p.qtyPerSet * g.sets), p.drawingNo ?? '–'], red: !p.lengthMm }));
  s.text('PARTS OF THIS SUB-ASSEMBLY (check before fit-up)', M + 4, H - M - 24, { size: 8, bold: true });
  let y = wrapTable(
    s,
    M + 4,
    H - M - 27,
    [
      { title: 'Mark', w: 20 },
      { title: 'Member', w: 52 },
      { title: 'Section', w: 30 },
      { title: 'L mm', w: 14 },
      { title: '/ set', w: 11 },
      { title: 'Total', w: 13 },
      { title: 'Part drawing', w: 46 },
    ],
    rowsP,
    6,
    120,
  );
  y -= 7;
  s.text('NOTES', M + 4, y, { size: 8, bold: true });
  y -= 4.5;
  for (const [i, t] of g.notes.entries()) {
    if (y < 100) break;
    y = s.para(`${i + 1}. ${t}`, M + 4, y, 182, { size: 6.6, indent: 3 }) - 0.6;
  }
  if (g.toConfirm.length) {
    y -= 2;
    s.text(TO_CONFIRM, M + 4, y, { size: 8, bold: true, color: RED });
    y -= 4.5;
    for (const [i, t] of g.toConfirm.entries()) {
      if (y < M + 6) break;
      y = s.para(`${i + 1}. ${t}`, M + 4, y, 182, { size: 6.6, indent: 3, color: RED }) - 0.6;
    }
  }
  // Steps (right).
  const tx = 200;
  const tw = W - M - 3 - tx;
  s.text('ASSEMBLY STAGES (in this order)', tx, H - M - 24, { size: 8, bold: true });
  const steps = guideSteps(g);
  wrapTable(
    s,
    tx,
    H - M - 27,
    [
      { title: '#', w: 7 },
      { title: 'Step', w: tw - 7 - 50 - 16 },
      { title: 'Check', w: 50 },
      { title: 'Sign', w: 16 },
    ],
    steps.map((st, i) => ({ cells: [String(i + 1), st.step, st.check, ''], red: st.check.includes(TO_CONFIRM) })),
    6.4,
    M + 58,
  );
  // Title block.
  const fake: PartDrawingModel = { kind: 'PART', ref: { drawingNo: g.drawingNo, rev: g.rev, status: 'ISSUED' }, ctx: g.ctx, mark: '', member: '', item: '', section: '', lengthMm: null, qtyPerSet: 0, sets: g.sets, totalQty: 0, unitWtKg: null, operations: [], basis: '', toConfirm: [], assemblyDrawingNo: '' };
  titleBlock(s, fake, { finish: g.finish, finishText: '', kgPerM: null, lengthTol: null, weld: null, bomLine: `${g.parts.length} marks, ${g.sets} sets`, approvedRef: g.approvedRef, stamp: g.stamp, statusText: g.statusText, openPoints: [] }, `ASSEMBLY GUIDELINES – ${g.title}`.slice(0, 90));
}

/** Adds one A3 landscape page and returns its Sheet. */
export function addA3(doc: PDFDocument, font: PDFFont, bold: PDFFont): Sheet {
  return new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
}
