// Drawing pack PDFs (rule 247, Puja 11-12-2026): A4 landscape sheets in the layout of the LCC PO 42008150 R1 / R2
// sets – header band (company, PO, docket), title, part data box, views (member faces with holes / slots / notches /
// bends dimensioned from end A, end view / section, 3D finished-part view with numbered stage balloons, STAMP spot),
// HOLE SCHEDULE, PRODUCTION STAGES; shop assembly sheets (member to scale, datum 0, ordinates, parts table, weld notes,
// fit-up sequence, hold points, tick-sheet); GA reference sheets; cover + validation pages. Pure (pdf-lib, standard
// Helvetica): models in, PDF bytes out. The status box (bottom right) is re-stamped when the file is opened
// (stampPackStatus): Draft – for approval / Released for production / Superseded / Rejected.

import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type RGB } from 'pdf-lib';
import { GREY, LIGHT, MM, RED, Sheet, safeText } from './primitives';
import { sectionGeom } from './standards';
import { drawFinalView, drawSection } from './partAssembly';
import { faceOutline, notchOf, notchOpen, notchRegion, notchText, slotLengthMm, type Pt } from '../drawingmap/notchShape';
import { featureLabel, holeChain, labelRows, markingSpot, sectionFaces, type Box } from '../drawingmap/partLayout';
import { ADVANCE_STAMP, COMPANY, COMPANY_ADDRESS, DEFAULT_WELD, TO_CONFIRM, type GaSheet, type OpenPoint, type PackPartPage, type PackStageRow, type SubAssembly, type WeightCheck } from './drawingPack';

export const A4_LANDSCAPE: [number, number] = [297, 210];
const W = 297;
const H = 210;
const M = 6;
/** Status box (mm) – stamped at open time; keep in step with stampPackStatus. */
export const PACK_STATUS_BOX: Box = { x: 202, y: 7, w: 89, h: 8.2 };
const BLUE = rgb(0.08, 0.3, 0.72);
const ORANGE = rgb(0.86, 0.43, 0.0);
const GREEN = rgb(0.05, 0.45, 0.15);
const WHITE = rgb(1, 1, 1);
const PALE_ORANGE = rgb(1, 0.95, 0.86);
const r1 = (v: number) => Math.round(v * 10) / 10;
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });

export interface PackHeader {
  poNumber: string;
  poDate: string | null;
  docket: string | null;
  client: string | null;
  projectRef: string | null;
  date: string;
  rev: number;
  /** "ADVANCE – SUBJECT TO MC / RE-APPROVAL" or null. */
  advance: string | null;
  /** Printed in the status box: "DRY RUN – NOT ISSUED" (dry run) or "DRAFT – FOR APPROVAL" (apply). */
  statusText: string;
}

interface Frame {
  title: string;
  subtitle: string;
  docNo: string;
  footNote?: string;
}

// ------------------------------------------------------------------ common pieces

function frame(s: Sheet, h: PackHeader, f: Frame, pageNo: number, pages: number, logo: PDFImage | null) {
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.5 });
  // Header band.
  let x = M + 2;
  if (logo) {
    const k = 7 / logo.height;
    s.page.drawImage(logo, { x: x * MM, y: 196 * MM, width: logo.width * k * MM, height: 7 * MM });
    x += logo.width * k + 2;
  }
  s.text(COMPANY, x, 199.6, { size: 10, bold: true });
  s.text(COMPANY_ADDRESS, x, 196.4, { size: 5.8, color: GREY });
  s.text(`${/^\s*PO\b/i.test(h.poNumber) ? '' : 'PO '}${h.poNumber}${h.poDate ? ` dt ${h.poDate}` : ''} · ${h.docket ?? 'no docket'}`, W - M - 2, 199.6, { size: 8, bold: true, align: 'right', maxWidth: 120 });
  s.text(`${h.client ?? ''}${h.projectRef ? ` (${h.projectRef})` : ''}`, W - M - 2, 196.4, { size: 6.2, align: 'right', maxWidth: 120 });
  s.line(M, 194.6, W - M, 194.6, { w: 0.35 });
  s.text(f.title, M + 2, 189.4, { size: 11.5, bold: true, maxWidth: h.advance ? 172 : 270 });
  s.text(f.subtitle, M + 2, 185.2, { size: 7.2, maxWidth: W - 2 * M - 4, color: GREY });
  s.line(M, 183.4, W - M, 183.4, { w: 0.35 });
  // Footer.
  s.line(M, 16, W - M, 16, { w: 0.35 });
  s.text(`${f.docNo} · r${h.rev} · ${h.date}${f.footNote ? ` · ${f.footNote}` : ''}`, M + 2, 11.6, { size: 6.5, bold: true, maxWidth: 150 });
  s.text(`Page ${pageNo} / ${pages}`, M + 2, 8.2, { size: 6, color: GREY });
  s.text('Blue = from the approved drawing · orange = TO CONFIRM (never assumed) · red = hold', M + 30, 8.2, { size: 5.6, color: GREY, maxWidth: 160 });
  const b = PACK_STATUS_BOX;
  s.rect(b.x, b.y, b.w, b.h, { w: 0.5 });
  s.text(h.statusText, b.x + b.w / 2, b.y + 3, { size: 7.5, bold: true, align: 'center', color: ORANGE, maxWidth: b.w - 3 });
  if (h.advance) {
    s.rect(W - M - 2 - 104, 188.2, 104, 5.4, { w: 0.6, stroke: ORANGE, fill: PALE_ORANGE });
    s.text(h.advance, W - M - 2 - 52, 189.8, { size: 7.5, bold: true, align: 'center', color: ORANGE, maxWidth: 100 });
    s.page.drawText(safeText(ADVANCE_STAMP), { x: 40 * MM, y: 55 * MM, size: 30, font: s.bold, color: ORANGE, rotate: degrees(22), opacity: 0.13 });
  }
}

interface Col {
  title: string;
  w: number;
  align?: 'left' | 'right' | 'center';
}
interface WRow {
  cells: string[];
  color?: RGB;
  fill?: RGB;
  bold?: boolean;
}

function wrap(s: Sheet, t: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of safeText(t).split(/\n/)) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${w}` : w;
      if (line && s.textWidth(next, size, bold) > width) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out.length ? out : [''];
}

/** Table with wrapped cells; rows below `floor` are not drawn (returned count = rows drawn). */
function wtable(s: Sheet, x: number, yTop: number, cols: Col[], rows: WRow[], o: { size?: number; floor?: number; headFill?: RGB; noWrap?: boolean } = {}): { y: number; drawn: number } {
  const size = o.size ?? 6;
  const lead = size * 0.42;
  const pad = 1;
  const width = cols.reduce((a, c) => a + c.w, 0);
  const floor = o.floor ?? M + 12;
  const headH = lead + 2 * pad + 0.6;
  s.rect(x, yTop - headH, width, headH, { fill: o.headFill ?? LIGHT, stroke: null });
  let cx = x;
  for (const c of cols) {
    s.text(c.title, c.align === 'right' ? cx + c.w - pad : c.align === 'center' ? cx + c.w / 2 : cx + pad, yTop - headH + pad + 0.5, { size, bold: true, align: c.align ?? 'left', maxWidth: c.w - 2 * pad });
    cx += c.w;
  }
  let y = yTop - headH;
  s.line(x, yTop, x + width, yTop, { w: 0.3 });
  s.line(x, y, x + width, y, { w: 0.2 });
  let drawn = 0;
  for (const r of rows) {
    const lines = cols.map((c, i) => (o.noWrap ? [r.cells[i] ?? ''] : wrap(s, r.cells[i] ?? '', c.w - 2 * pad, size, r.bold)));
    const n = Math.max(1, ...lines.map((l) => l.length));
    const rh = n * lead + 2 * pad;
    if (y - rh < floor) break;
    if (r.fill) s.rect(x, y - rh, width, rh, { fill: r.fill, stroke: null });
    cx = x;
    cols.forEach((c, i) => {
      lines[i].forEach((ln, k) => s.text(ln, c.align === 'right' ? cx + c.w - pad : c.align === 'center' ? cx + c.w / 2 : cx + pad, y - pad - (k + 1) * lead + lead * 0.25, { size, bold: r.bold, color: r.color, align: c.align ?? 'left', maxWidth: o.noWrap ? c.w - 2 * pad : undefined }));
      cx += c.w;
    });
    y -= rh;
    s.line(x, y, x + width, y, { w: 0.12 });
    drawn++;
  }
  cx = x;
  for (const c of cols) {
    s.line(cx, yTop, cx, y, { w: 0.15 });
    cx += c.w;
  }
  s.line(x + width, yTop, x + width, y, { w: 0.3 });
  s.line(x, y, x + width, y, { w: 0.3 });
  return { y, drawn };
}

/** Height a wrapped table needs at `size`. */
function tableHeight(s: Sheet, cols: Col[], rows: WRow[], size: number): number {
  const lead = size * 0.42;
  let h = lead + 2.6;
  for (const r of rows) h += Math.max(1, ...cols.map((c, i) => wrap(s, r.cells[i] ?? '', c.w - 2, size, r.bold).length)) * lead + 2;
  return h;
}

function balloon(s: Sheet, x: number, y: number, n: number, color: RGB = BLUE) {
  s.page.drawCircle({ x: x * MM, y: y * MM, size: 2 * MM, borderWidth: 0.25 * MM, borderColor: color, color: WHITE });
  s.text(String(n), x, y - 0.9, { size: 6, bold: true, align: 'center', color });
}

// ------------------------------------------------------------------ part page

/** Strips (faces) of the member along its length, holes / slots / notches / bends / welds dimensioned from end A. */
function memberViews(s: Sheet, box: Box, p: PackPartPage) {
  const g = sectionGeom(p.section);
  const faces = sectionFaces(g);
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  const n = faces.length;
  const depths = faces.map((f) => (f.depthMm && f.depthMm > 0 ? f.depthMm : 50));
  const sumD = depths.reduce((a, d) => a + d, 0);
  const DIM = 9;
  const free = Math.max(8, box.h - n * DIM - (n - 1) * 3 - 9);
  const sx = L ? box.w / L : 1;
  let sy = L ? Math.min(free / sumD, Math.max(sx, Math.min((free * 0.5) / sumD, sx * 20))) : (free * 0.5) / sumD;
  if (!Number.isFinite(sy) || sy <= 0) sy = 0.1;
  const drawnW = L ? L * sx : box.w;
  const notToScale = !L || faces.some((f) => !f.depthMm) || sy / sx > 1.001;
  s.text(notToScale ? `NOT TO SCALE${L ? ' – depth enlarged for clarity' : ' – cut length not known'}; figures are true mm` : `Scale 1:${Math.round(1 / sx)}`, 186, 180.4, { size: 5.6, color: notToScale ? RED : GREY, align: 'right', maxWidth: 100 });
  const holes = p.firmHoles ?? [];
  const feats = p.features;
  let top = box.y + box.h - 2;
  const xs = (mm: number) => box.x + mm * sx;
  let lastBox: Box | null = null;
  faces.forEach((f, i) => {
    top -= DIM;
    const h = depths[i] * sy;
    const b: Box = { x: box.x, y: top - h, w: drawnW, h };
    top = b.y - 3;
    lastBox = b;
    const faceIdx = (face: string | number | null | undefined) => (n > 1 && (face === 1 || /\b(B|LEG\s*B|FLANGE|2)\b/i.test(String(face ?? ''))) ? 1 : 0);
    const fx = feats.filter((ft) => ft.kind !== 'WELD' && ft.positionMm != null && faceIdx(ft.face ?? null) === i);
    // Face outline with its notches / end cuts taken out; shape not on record = dashed red box.
    const cuts = fx.filter((ft) => ft.kind === 'NOTCH').map((ft) => notchOf(ft, L));
    const at = ([x, y]: Pt): Pt => [b.x + x * sx, b.y + y * sy];
    s.poly(faceOutline(b.w / sx, depths[i], cuts).map(at), { fill: LIGHT, w: 0.4 });
    for (const c of cuts) {
      const reg = c.shape ? null : notchRegion(c, depths[i]);
      if (reg) s.poly(reg.map(at), { w: 0.25, stroke: RED, dash: [1, 0.8] });
    }
    s.text(f.label, b.x, b.y - 3.2, { size: 5.6, color: GREY });
    s.text('A', b.x - 3.5, b.y + b.h / 2 - 1, { size: 7, bold: true });
    s.text('B', b.x + b.w + 1.2, b.y + b.h / 2 - 1, { size: 7, bold: true });
    const fh = holes.filter((x) => faceIdx(x.face) === i);
    for (const hh of fh) {
      const cx = xs(hh.positionMm!);
      const cy = b.y + (hh.gaugeMm != null && hh.gaugeMm >= 0 ? Math.min(hh.gaugeMm, depths[i]) : depths[i] / 2) * sy;
      const r = Math.min(Math.max(((hh.diaMm ?? 10) * Math.min(sx, sy)) / 2, 0.8), b.h / 2);
      s.page.drawCircle({ x: cx * MM, y: cy * MM, size: r * MM, borderWidth: 0.25 * MM, borderColor: BLUE, color: WHITE });
    }
    const segs = holeChain(L, [...fh.map((hh) => hh.positionMm!), ...fx.filter((ft) => ft.kind === 'SLOT' || (ft.kind === 'NOTCH' && notchOf(ft, L).at === 'MID')).map((ft) => ft.positionMm!)]);
    if (segs.length) {
      const base = b.y + b.h + 3;
      for (const mm of new Set(segs.flatMap((sg) => [sg.fromMm, sg.toMm]))) s.line(xs(mm), b.y + b.h + 0.4, xs(mm), base + 1, { w: 0.1, color: BLUE });
      s.line(xs(segs[0].fromMm), base, xs(segs[segs.length - 1].toMm), base, { w: 0.15, color: BLUE });
      const rows = labelRows(segs.map((sg) => ({ center: (xs(sg.fromMm) + xs(sg.toMm)) / 2, width: s.textWidth(sg.label, 5.4) })));
      segs.forEach((sg, k) => s.text(sg.label, (xs(sg.fromMm) + xs(sg.toMm)) / 2, base + 0.7 + rows[k] * 2.8, { size: 5.4, align: 'center', color: sg.kind === 'EDGE' ? GREY : BLUE }));
    }
    const byDia = new Map<number, number>();
    for (const hh of fh) byDia.set(hh.diaMm ?? 0, (byDia.get(hh.diaMm ?? 0) ?? 0) + 1);
    let lx = b.x;
    for (const [d, c] of byDia) {
      s.text(`${c} × Ø${r1(d)}`, lx, b.y - 6, { size: 5.6, bold: true, color: BLUE });
      lx += 16;
    }
    const notes: { t: string; x: number; red: boolean }[] = [];
    const slotsBy = new Map<string, number>();
    for (const ft of fx) {
      const x = xs(ft.positionMm!);
      if (ft.kind === 'SLOT') {
        const len = slotLengthMm(ft);
        const k = Math.min(sx, sy);
        const sw = Math.max((ft.sizeMm ?? 0) * k, 0.9);
        const sl = Math.max((len ?? 0) * k, sw);
        const cy = b.y + (ft.gaugeMm != null && ft.gaugeMm >= 0 ? Math.min(ft.gaugeMm, depths[i]) : depths[i] / 2) * sy;
        s.rect(x - sl / 2, cy - sw / 2, sl, sw, { w: 0.25, stroke: BLUE, fill: WHITE });
        const t = `SLOT ${ft.sizeMm ?? '?'} x ${len ?? '?'}`;
        if (!slotsBy.has(t)) notes.push({ t, x, red: !len || !ft.sizeMm });
        slotsBy.set(t, (slotsBy.get(t) ?? 0) + 1);
      } else if (ft.kind === 'NOTCH') {
        const c = notchOf(ft, L);
        notes.push({ t: notchText(c), x, red: notchOpen(c) });
      } else notes.push({ t: featureLabel(ft), x, red: false });
    }
    const placed = notes
      .map((c) => {
        const t = (slotsBy.get(c.t) ?? 1) > 1 ? `${slotsBy.get(c.t)} x ${c.t}` : c.t;
        const w = s.textWidth(t, 5.2);
        return { t, w, red: c.red, left: c.x + 1 + w > b.x + b.w ? Math.max(b.x, b.x + b.w - w) : c.x + 1 };
      })
      .sort((u, v) => u.left - v.left);
    labelRows(placed.map((c) => ({ center: c.left + c.w / 2, width: c.w })), 2).forEach((row, k) => s.text(placed[k].t, placed[k].left, b.y - (byDia.size ? 8.2 : 5.6) - row * 2.2, { size: 5.2, color: placed[k].red ? RED : BLUE }));
    for (const bd of p.bends ?? []) {
      const x = xs(bd.positionMm);
      s.line(x, b.y - 1, x, b.y + b.h + 1, { w: 0.3, dash: [1.5, 1], color: BLUE });
      if (i === 0) s.text(`BEND ${r1(bd.angleDeg)}° @ ${r1(bd.positionMm)}`, x + 1, b.y + b.h + 1.5, { size: 5.2, color: BLUE });
    }
    if (i === 0) {
      const spot = markingSpot(L, [...holes.map((hh) => hh.positionMm!), ...feats.filter((ft) => ft.positionMm != null).map((ft) => ft.positionMm!), ...(p.bends ?? []).map((bd) => bd.positionMm)]);
      const x = spot != null ? xs(spot) : b.x + b.w / 2;
      const tw = s.textWidth(p.stamp, 5.6, true) + 2;
      const bh = Math.min(3.6, Math.max(b.h * 0.7, 2.4));
      s.rect(x - tw / 2, b.y + (b.h - bh) / 2, tw, bh, { w: 0.25, fill: WHITE });
      s.text(p.stamp, x, b.y + b.h / 2 - 0.9, { size: 5.6, bold: true, align: 'center' });
    }
  });
  if (p.holes === null) s.text(`Holes ${TO_CONFIRM} – not captured from the approved drawing (never assumed)`, box.x + box.w / 2, box.y + box.h - 3, { size: 6.8, bold: true, color: ORANGE, align: 'center', maxWidth: box.w });
  else if (!p.holes.length && !p.features.length) s.text('No holes on the approved drawing', box.x + box.w / 2, box.y + box.h - 3, { size: 6, color: GREY, align: 'center' });
  const lb = lastBox as Box | null;
  if (lb) {
    if (L) s.dimH(lb.x, lb.x + lb.w, lb.y - 7.5, `${fmt(L)} (cut length)`, lb.y, 6.5);
    else s.text(`CUT LENGTH ${TO_CONFIRM}`, lb.x + lb.w / 2, lb.y - 7.5, { size: 7, bold: true, color: ORANGE, align: 'center' });
  }
}

/** 3D / finished-part view with the stage balloons (where each stage acts). */
function finishedView(s: Sheet, box: Box, p: PackPartPage) {
  drawFinalView(s, box, { lengthMm: p.lengthMm, bends: p.bends, holes: (p.firmHoles ?? []).map((h) => ({ diaMm: h.diaMm!, positionMm: h.positionMm!, gaugeMm: h.gaugeMm ?? null })), features: p.features, section: p.section, partCode: null, mark: p.mark, ctx: { finish: p.finish } });
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  const X = (mm: number) => box.x + 10 + (L ? (mm / L) * (box.w - 20) : (box.w - 20) / 2);
  const at = (st: PackStageRow): number | null => {
    if (!L) return null;
    const firstHole = (p.firmHoles ?? [])[0]?.positionMm ?? null;
    switch (st.key) {
      case 'CUT':
        return L;
      case 'HOLES':
        return firstHole ?? L * 0.25;
      case 'NOTCH':
        return p.features.find((f) => f.kind === 'NOTCH')?.positionMm ?? 0;
      case 'BEND':
        return p.bends?.[0]?.positionMm ?? L * 0.4;
      case 'WELD':
        return p.features.find((f) => f.kind === 'WELD')?.positionMm ?? L * 0.6;
      case 'THREAD':
        return 0;
      case 'STAMP':
        return markingSpot(L, (p.firmHoles ?? []).map((h) => h.positionMm!)) ?? L / 2;
      case 'GALV':
        return L * 0.85;
      default:
        return null;
    }
  };
  const used: number[] = [];
  for (const st of p.stages.filter((x) => x.onView)) {
    const pos = at(st);
    if (pos === null) continue;
    let x = X(pos);
    while (used.some((u) => Math.abs(u - x) < 4.6)) x += 4.6;
    x = Math.min(x, box.x + box.w - 3);
    used.push(x);
    const y = box.y + box.h - 7;
    s.line(X(pos), box.y + box.h / 2, x, y - 2, { w: 0.15, color: BLUE });
    balloon(s, x, y, st.no, st.warn ? ORANGE : BLUE);
  }
  if (L && L > 3000) s.text(`length shortened in the 3D view (L = ${fmt(L)})`, box.x + box.w, box.y + box.h - 1.5, { size: 5.4, color: GREY, align: 'right' });
}

function partPage(s: Sheet, p: PackPartPage) {
  // Views (left), data / hole schedule (right), stages (bottom).
  const memberBox: Box = { x: 15, y: 124, w: 132, h: 54 };
  memberViews(s, memberBox, p);
  s.text('FRONT / TOP VIEW (faces) – dims from end A', 8, 180.4, { size: 6.2, bold: true });
  const g = sectionGeom(p.section);
  drawSection(s, { x: 152, y: 120, w: 34, h: 60 }, g, p.section);
  finishedView(s, { x: 8, y: 82, w: 178, h: 31 }, p);
  s.line(7, 117, 187, 117, { w: 0.15, color: GREY });

  // Right column.
  const RX = 189;
  const RW = 101;
  s.rect(RX, 172.5, RW, 10, { w: 0.3, fill: p.approvedOnFile ? rgb(0.93, 0.96, 1) : rgb(1, 0.93, 0.93), stroke: p.approvedOnFile ? BLUE : RED });
  s.text('Approved drawing', RX + 1.2, 179.6, { size: 5.6, color: GREY });
  s.para(p.approvedLine, RX + 1.2, 176.6, RW - 2.4, { size: 6.2, bold: true, color: p.approvedOnFile ? BLUE : RED });
  const data: WRow[] = p.data.map(([k, v]) => ({ cells: [k, v], color: /TO CONFIRM|ON HOLD|CHECK/.test(v) ? ORANGE : undefined }));
  if (p.usedBy.length) data.splice(4, 0, { cells: ['Used by (qty per order)', p.usedBy.join('; ')] });
  const d = wtable(s, RX, 171.5, [{ title: 'PART DATA', w: 27 }, { title: '', w: RW - 27 }], data, { size: 5.8, floor: 120 });
  s.text('HOLE SCHEDULE (from the approved drawing)', RX, d.y - 3.2, { size: 6.4, bold: true });
  const hs = wtable(
    s,
    RX,
    d.y - 4.4,
    [{ title: 'Feature', w: 14 }, { title: 'Nos', w: 7, align: 'center' }, { title: 'Dia', w: 10, align: 'center' }, { title: 'Face', w: 15 }, { title: 'Positions · source', w: RW - 46 }],
    p.holeRows.map((r) => ({ cells: [r.feature, r.nos, r.dia, r.face, `${r.positions}${r.source && r.source !== '–' ? ` · ${r.source}` : ''}`], color: r.toConfirm ? ORANGE : BLUE, fill: r.toConfirm ? PALE_ORANGE : undefined })),
    { size: 5.4, floor: 90 },
  );
  if (hs.drawn < p.holeRows.length) s.text(`… ${p.holeRows.length - hs.drawn} more row(s) – see the validation page`, RX, hs.y - 2.4, { size: 5, color: GREY });
  // Open points of the part (TO CONFIRM): what keeps it on hold.
  let y = Math.min(hs.y - 5, 98);
  const pts = p.open;
  if (pts.length) {
    s.text(p.hold ? 'ON HOLD – DRAWING (to confirm before cutting)' : 'TO CONFIRM / CHECK', RX, y, { size: 6.2, bold: true, color: p.hold ? RED : ORANGE });
    y -= 2.6;
    for (const [i, o] of pts.entries()) {
      if (y < 83) {
        s.text(`… ${pts.length - i} more – see the validation page`, RX, 82, { size: 5, color: GREY });
        break;
      }
      y = s.para(`${i + 1}. ${o.point}`, RX, y, RW, { size: 5.4, color: o.hold ? RED : ORANGE, indent: 2.5 }) - 0.3;
    }
  } else s.text('No open point on this part.', RX, y, { size: 6, color: GREEN });

  // Production stages (bottom, full width).
  s.text('PRODUCTION STAGES FOR THIS PART – balloons on the 3D view mark where each stage acts', 8, 79.2, { size: 6.6, bold: true });
  const cols: Col[] = [{ title: '#', w: 6, align: 'center' }, { title: 'Stage', w: 33 }, { title: 'Machine', w: 37 }, { title: 'Instruction', w: 117 }, { title: 'Check / tolerance', w: 81 }, { title: 'View', w: 9, align: 'center' }];
  const rows: WRow[] = p.stages.map((st) => ({ cells: [String(st.no), st.stage, st.machine, st.instruction, st.check, st.onView ? 'Y' : ''], color: st.warn ? ORANGE : undefined, fill: st.warn ? PALE_ORANGE : undefined }));
  let size = 5.6;
  while (size > 4.2 && tableHeight(s, cols, rows, size) > 59) size -= 0.2;
  const t = wtable(s, 7, 77.6, cols, rows, { size, floor: 17 });
  if (t.drawn < rows.length) s.text(`… ${rows.length - t.drawn} more stage(s)`, 8, 16.6, { size: 5, color: RED });
}

// ------------------------------------------------------------------ cover / validation

export interface PackValidationRow {
  mark: string;
  section: string;
  lengthMm: number | null;
  qty: number | null;
  weight: WeightCheck;
  drawing: string;
  holes: string;
  toConfirm: number;
  status: string;
}

export interface PdPackModel {
  header: PackHeader;
  docNo: string;
  basis: string[];
  structures: { item: string; marks: number; pcs: number; kg: number }[];
  checks: [string, string][];
  rows: PackValidationRow[];
  open: OpenPoint[];
  boughtOut: string[];
  linked: { mark: string; to: string; qty: string }[];
  parts: PackPartPage[];
}

function coverPage(s: Sheet, m: PdPackModel, pages: { a: string; b: string }) {
  let y = 178;
  s.text('Contents', 10, y, { size: 9, bold: true });
  const c = wtable(
    s,
    10,
    y - 2,
    [{ title: 'Part', w: 12, align: 'center' }, { title: 'What', w: 200 }, { title: 'Pages', w: 30, align: 'center' }],
    [
      { cells: ['A', 'Validation: BOM lines vs drawings, weight check (BOM vs computed), open points TO CONFIRM for approval', pages.a] },
      { cells: ['B', `Part drawings, one page per fabricated mark (${m.parts.length} marks): views, 3D finished-part view, data box, HOLE SCHEDULE, PRODUCTION STAGES`, pages.b] },
      ...(m.linked.length ? [{ cells: ['L', `${m.linked.length} mark(s) linked to the part pages of an earlier order (same part – never a duplicate sheet; qty per order)`, 'A'] }] : []),
    ],
    { size: 6.8 },
  );
  y = c.y - 7;
  s.text('Basis', 10, y, { size: 9, bold: true });
  y -= 4.5;
  for (const b of m.basis) y = s.para(`• ${b}`, 12, y, 270, { size: 6.8, indent: 2.5 }) - 0.8;
}

function validationPages(m: PdPackModel): ((s: Sheet) => void)[] {
  const out: ((s: Sheet) => void)[] = [];
  out.push((s) => {
    s.text('Marks covered', 10, 178, { size: 8, bold: true });
    const st = wtable(s, 10, 176, [{ title: 'Structure', w: 90 }, { title: 'Marks', w: 16, align: 'right' }, { title: 'Pcs', w: 18, align: 'right' }, { title: 'Kg black', w: 22, align: 'right' }], [
      ...m.structures.map((x) => ({ cells: [x.item, String(x.marks), String(x.pcs), fmt(x.kg)] })),
      { cells: ['Total (fabricated marks)', String(m.structures.reduce((a, x) => a + x.marks, 0)), String(m.structures.reduce((a, x) => a + x.pcs, 0)), fmt(m.structures.reduce((a, x) => a + x.kg, 0))], bold: true },
    ], { size: 6.4, floor: 100 });
    s.text('Checks', 156, 178, { size: 8, bold: true });
    const ck = wtable(s, 156, 176, [{ title: 'Check', w: 54 }, { title: 'Result', w: 80 }], m.checks.map(([k, v]) => ({ cells: [k, v], color: /TO CONFIRM|differ|missing|not /i.test(v) ? ORANGE : undefined })), { size: 6, floor: 100 });
    let y = Math.min(st.y, ck.y) - 6;
    if (m.boughtOut.length) y = s.para(`Bought-out lines (no part drawing): ${m.boughtOut.join(', ')}`, 10, y, 270, { size: 6.2, color: GREY }) - 2;
    if (m.linked.length) {
      s.text('Linked marks (sheet of an earlier order – not duplicated)', 10, y, { size: 7, bold: true });
      wtable(s, 10, y - 1.5, [{ title: 'Mark', w: 24 }, { title: 'Part page', w: 150 }, { title: 'Qty this order', w: 60 }], m.linked.map((l) => ({ cells: [l.mark, l.to, l.qty] })), { size: 6, floor: 18 });
    }
  });
  // BOM lines vs drawings (paginated).
  const cols: Col[] = [{ title: 'Mark', w: 20 }, { title: 'Section', w: 30 }, { title: 'L mm', w: 15, align: 'right' }, { title: 'Qty', w: 13, align: 'right' }, { title: 'BOM kg', w: 18, align: 'right' }, { title: 'Calc kg', w: 18, align: 'right' }, { title: 'Weight check', w: 52 }, { title: 'Approved drawing', w: 52 }, { title: 'Holes', w: 30 }, { title: 'TBC', w: 9, align: 'right' }, { title: 'Status', w: 25 }];
  const rows: WRow[] = m.rows.map((r) => ({
    cells: [r.mark, r.section, r.lengthMm != null ? fmt(r.lengthMm) : '?', r.qty != null ? String(r.qty) : '?', r.weight.bomKg != null ? fmt(r.weight.bomKg) : '–', r.weight.calcKg != null ? fmt(r.weight.calcKg) : '–', r.weight.text, r.drawing, r.holes, String(r.toConfirm || ''), r.status],
    color: r.weight.ok === false || r.toConfirm ? ORANGE : undefined,
  }));
  // One line per row (cells shrink / cut to fit), so 32 rows always fit a page.
  const PER = 32;
  for (let i = 0; i < Math.max(1, rows.length); i += PER) {
    const chunk = rows.slice(i, i + PER);
    const start = i;
    out.push((s) => {
      s.text(`BOM lines vs drawings${start ? ' (continued)' : ''} – ${m.rows.length} mark(s)`, 10, 178, { size: 8, bold: true });
      wtable(s, 7, 176, cols, chunk, { size: 5.8, floor: 18, noWrap: true });
    });
  }
  // Open points: wrapped, 20 per page (a point of up to 2 lines each); the full list is in the run report too.
  const pts = m.open;
  const PTS = 20;
  for (let i = 0; i < pts.length; i += PTS) {
    const chunk = pts.slice(i, i + PTS);
    const from = i;
    out.push((s) => {
      s.text(`Open points TO CONFIRM – for Puja's approval queue (${pts.length})${from ? ' (continued)' : ''}`, 10, 178, { size: 8, bold: true, color: ORANGE });
      const t = wtable(s, 7, 176, [{ title: '#', w: 9, align: 'right' }, { title: 'Mark', w: 22 }, { title: 'Point', w: 185 }, { title: 'Who', w: 42 }, { title: 'Hold', w: 25 }], chunk.map((o, k) => ({ cells: [String(from + k + 1), o.mark, o.point, o.who, o.hold ? 'On hold – drawing' : 'note'], color: o.hold ? RED : ORANGE })), { size: 5.6, floor: 18 });
      if (t.drawn < chunk.length) s.text(`${chunk.length - t.drawn} point(s) of this page did not fit – see the run report (Open points sheet)`, 10, 17, { size: 5.4, color: RED });
    });
  }
  return out;
}

// ------------------------------------------------------------------ shop assembly

function shopAssemblyPage(s: Sheet, a: SubAssembly) {
  if (a.kind === 'LOOSE') return loosePage(s, a, 0);
  const box: Box = { x: 14, y: 124, w: 168, h: 52 };
  s.text(`${a.parent ?? '–'} · ${a.datum}`, 8, 180.4, { size: 6.4, bold: true, maxWidth: 178 });
  const L = a.parentLengthMm && a.parentLengthMm > 0 ? a.parentLengthMm : null;
  const barY = box.y + 18;
  const sx = L ? box.w / L : 1;
  s.rect(box.x, barY, box.w, 7, { fill: LIGHT, w: 0.45 });
  s.text(`${a.parent ?? ''} (parent)`, box.x + box.w / 2, barY + 2.2, { size: 6, bold: true, align: 'center' });
  // Datum 0.
  s.poly([[box.x, barY - 1], [box.x - 2.2, barY - 4.6], [box.x + 2.2, barY - 4.6]], { w: 0.2, fill: BLUE });
  s.text('0', box.x - 4, barY - 4.4, { size: 7, bold: true, align: 'center', color: BLUE });
  if (L) s.dimH(box.x, box.x + box.w, barY - 12, `${fmt(L)}`, barY, 6.5);
  else s.text(`Parent length ${TO_CONFIRM}`, box.x + box.w / 2, barY - 12, { size: 6.5, color: ORANGE, align: 'center' });
  const unknown: string[] = [];
  let lane = 0;
  for (const mm of a.members.filter((x) => x.role === 'ATTACHMENT')) {
    if (!mm.ordinates || !L) {
      unknown.push(mm.mark);
      continue;
    }
    for (const o of mm.ordinates) {
      const x = box.x + o * sx;
      const yy = barY + 7 + 2 + (lane % 3) * 7;
      s.rect(x - 1.2, barY + 7, 2.4, 3, { fill: BLUE, stroke: null });
      s.line(x, barY + 10, x, yy + 3, { w: 0.12, color: BLUE });
      s.text(`${mm.mark} @ ${fmt(o)}`, x + 0.8, yy + 3.4, { size: 5.4, color: BLUE });
      lane++;
    }
  }
  if (unknown.length) s.para(`Positions ${TO_CONFIRM} (not captured from the approved drawing – set the first assembly by trial fit, then copy): ${unknown.join(', ')}`, box.x, barY - 18, box.w, { size: 6, color: ORANGE });

  // Parts table (right).
  const t = wtable(
    s,
    189,
    181,
    [{ title: 'Mark', w: 16 }, { title: 'Part', w: 38 }, { title: 'Qty/assy', w: 11, align: 'right' }, { title: 'Total', w: 11, align: 'right' }, { title: 'kg/pc', w: 12, align: 'right' }, { title: 'kg/assy', w: 13, align: 'right' }],
    [
      ...a.members.map((mm) => ({ cells: [mm.mark, mm.part, mm.qtyPerAssy != null ? String(mm.qtyPerAssy) : TO_CONFIRM, mm.total != null ? String(mm.total) : '–', mm.kgPc != null ? mm.kgPc.toFixed(2) : '–', mm.kgAssy != null ? mm.kgAssy.toFixed(2) : '–'], color: mm.qtyPerAssy == null ? ORANGE : undefined, bold: mm.role === 'PARENT' })),
      { cells: ['', 'Total per assembly (black)', '', '', '', a.kgAssy != null ? a.kgAssy.toFixed(1) : TO_CONFIRM], bold: true },
    ],
    { size: 5.6, floor: 100 },
  );
  s.text(`${a.nos != null ? `${a.nos} assemblies` : `No. of assemblies ${TO_CONFIRM}`} · ${a.itemLabel}`, 189, t.y - 3, { size: 6, bold: true, maxWidth: 101 });

  // Notes (bottom left).
  let y = 112;
  const head = (t2: string, color?: RGB) => {
    s.text(t2, 8, y, { size: 6.8, bold: true, color });
    y -= 3;
  };
  const item = (t2: string, color?: RGB) => {
    y = s.para(t2, 10, y, 136, { size: 5.8, color, indent: 3 }) - 0.4;
  };
  head('WELDING NOTES');
  item(`1. ${a.kind === 'WELDED' ? a.weld.text : 'Bolted in the factory – no weld'}; electrodes E6013 / IS 816.`, a.weld.isDefault ? ORANGE : undefined);
  item('2. Tack first, check every running dimension, then full weld in short runs alternating sides; cool between runs.');
  item('3. Galvanising: vent / drain holes as the approved drawing; no closed box sections without a vent.');
  y -= 1.5;
  head('FIT-UP SEQUENCE');
  for (const [i, t2] of ['Lay the parent on the table, end A at datum 0; mark every position from 0 with one tape.', 'Tack each attachment at its ordinate.', 'Square / diagonal check (assembly true, no twist).', 'QC sign on the tick-sheet before the full weld.', 'Full weld as the welding notes.', 'Trial fit (bolt to the mating part) before galvanising.'].entries()) item(`${i + 1}. ${t2}`);
  y -= 1.5;
  head('HOLD POINTS', RED);
  item('H1 – QC sign after tack, before the full weld.', RED);
  item('H2 – 4.1 release (stage inspection) before galvanising OUT.', RED);
  if (a.toConfirm.length) {
    y -= 1.5;
    head('TO CONFIRM', ORANGE);
    for (const t2 of a.toConfirm.slice(0, 6)) item(`• ${t2}`, ORANGE);
    if (a.toConfirm.length > 6) item(`… ${a.toConfirm.length - 6} more – see the validation page of the part drawings`, GREY);
  }

  // Tick-sheet (bottom right).
  const n = Math.min(Math.max(a.nos ?? 10, 1), 12);
  s.text('TICK-SHEET (per assembly)', 152, 112, { size: 6.8, bold: true });
  wtable(
    s,
    152,
    110,
    [{ title: 'Assy no.', w: 16 }, { title: 'Tack', w: 15, align: 'center' }, { title: 'Sq / diag', w: 17, align: 'center' }, { title: 'QC sign', w: 20, align: 'center' }, { title: 'Full weld', w: 18, align: 'center' }, { title: 'Trial fit', w: 17, align: 'center' }, { title: '4.1 rel.', w: 35, align: 'center' }],
    Array.from({ length: n }, (_, i) => ({ cells: [String(i + 1), '', '', '', '', '', ''] })),
    { size: 6, floor: 18 },
  );
  if ((a.nos ?? 0) > n) s.text(`${a.nos} assemblies – continue on a copy of this sheet`, 152, 17.5, { size: 5.4, color: GREY });
}

function loosePage(s: Sheet, a: SubAssembly, from: number) {
  s.text('Loose supply – each mark bundled and tagged on its own (no shop assembly)', 8, 180.4, { size: 6.6, bold: true });
  wtable(
    s,
    7,
    178,
    [{ title: 'Mark', w: 22 }, { title: 'Part', w: 120 }, { title: 'Qty', w: 16, align: 'right' }, { title: 'kg/pc', w: 18, align: 'right' }, { title: 'Total kg', w: 20, align: 'right' }, { title: 'Bundle tag', w: 70 }, { title: 'Done', w: 17, align: 'center' }],
    a.members.slice(from).map((mm) => ({ cells: [mm.mark, mm.part, mm.total != null ? String(mm.total) : '–', mm.kgPc != null ? mm.kgPc.toFixed(2) : '–', mm.kgPc != null && mm.total != null ? fmt(mm.kgPc * mm.total) : '–', `PO / mark ${mm.mark} / qty`, ''] })),
    { size: 6, floor: 18 },
  );
}

function saCover(s: Sheet, subs: SubAssembly[]) {
  s.text('One sheet per shop-welded / factory-bolted piece as it leaves the factory for galvanising: parts list, datum 0, running dimensions, weld notes, fit-up, hold points, tick-sheet.', 10, 178, { size: 6.6, maxWidth: 277 });
  wtable(
    s,
    10,
    174,
    [{ title: 'Sheet', w: 18 }, { title: 'Sub-assembly', w: 80 }, { title: 'Kind', w: 22 }, { title: 'Parent', w: 22 }, { title: 'Nos', w: 16, align: 'right' }, { title: 'Marks', w: 16, align: 'right' }, { title: 'kg / assy', w: 20, align: 'right' }, { title: 'Weld', w: 55 }, { title: 'TBC', w: 14, align: 'right' }],
    subs.map((a) => ({ cells: [a.key, `${a.title}${a.itemLabel ? ` · ${a.itemLabel}` : ''}`, a.kind === 'WELDED' ? 'Welded' : a.kind === 'BOLTED' ? 'Bolted (factory)' : 'Loose', a.parent ?? '–', a.nos != null ? String(a.nos) : '–', String(a.members.length), a.kgAssy != null ? a.kgAssy.toFixed(1) : '–', a.kind === 'WELDED' ? a.weld.text : '–', String(a.toConfirm.length || '')], color: a.toConfirm.length ? ORANGE : undefined })),
    { size: 6.2, floor: 30 },
  );
  s.para(`Weld size from the approved drawing, else ${DEFAULT_WELD} (flagged as default). Bolted site joints are not welded – only their cleats / plates appear on these sheets.`, 10, 26, 277, { size: 6, color: GREY });
}

// ------------------------------------------------------------------ GA reference

function gaPage(s: Sheet, g: GaSheet, from: number) {
  s.para(`Approved drawing(s): ${g.approved.length ? g.approved.join('; ') : `${TO_CONFIRM} – not linked`} · ${g.sets != null ? `${g.sets} set(s)` : 'sets as BOM'} · positions are a REFERENCE to the approved drawing – this sheet never replaces it.`, 8, 180.4, 280, { size: 6.4, bold: true, color: g.approved.length ? BLUE : ORANGE });
  wtable(
    s,
    7,
    174,
    [{ title: 'Mark', w: 20 }, { title: 'Member', w: 62 }, { title: 'Section', w: 30 }, { title: 'L mm', w: 16, align: 'right' }, { title: 'Qty/set', w: 14, align: 'right' }, { title: 'Total', w: 14, align: 'right' }, { title: 'Joint', w: 52 }, { title: 'Position (marking) – approved drawing', w: 75 }],
    g.rows.slice(from).map((r) => ({ cells: [r.mark, r.member, r.section, r.lengthMm != null ? fmt(r.lengthMm) : '?', r.qtyPerSet != null ? String(r.qtyPerSet) : '–', r.total != null ? String(r.total) : '–', r.joint, r.position], color: /TO CONFIRM/.test(r.position) ? ORANGE : undefined })),
    { size: 6, floor: 18 },
  );
}

// ------------------------------------------------------------------ documents

async function newDoc(): Promise<{ doc: PDFDocument; font: PDFFont; bold: PDFFont }> {
  const doc = await PDFDocument.create();
  return { doc, font: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
}

async function build(header: PackHeader, pages: { frame: Frame; draw: (s: Sheet) => void }[], logoPng: Uint8Array | null): Promise<Uint8Array> {
  const { doc, font, bold } = await newDoc();
  const logo = logoPng?.length ? await doc.embedPng(logoPng).catch(() => null) : null;
  pages.forEach((p, i) => {
    const page = doc.addPage([A4_LANDSCAPE[0] * MM, A4_LANDSCAPE[1] * MM]);
    const s = new Sheet(page, font, bold);
    p.draw(s);
    frame(s, header, p.frame, i + 1, pages.length, logo);
  });
  doc.setTitle(pages[0]?.frame.docNo ?? 'Drawing pack');
  doc.setProducer('Ceebuild app – DRAWING_PACK_1112');
  return doc.save();
}

/** PD pack: cover + validation pages + one page per part (part pages last; their order = model.parts). */
export async function renderPdPack(m: PdPackModel, logoPng: Uint8Array | null = null): Promise<{ bytes: Uint8Array; partPage: Map<string, number>; pages: number }> {
  const val = validationPages(m);
  const aFrom = 2;
  const aTo = 1 + val.length;
  const bFrom = aTo + 1;
  const bTo = aTo + m.parts.length;
  const pages: { frame: Frame; draw: (s: Sheet) => void }[] = [
    { frame: { title: `PART DRAWINGS · ${m.header.client ?? ''}`.trim(), subtitle: `PO ${m.header.poNumber} · ${m.header.docket ?? ''} · r${m.header.rev} · ${m.header.date} · validation + one part drawing per fabricated mark`, docNo: m.docNo, footNote: 'contents' }, draw: (s) => coverPage(s, m, { a: `${aFrom}–${aTo}`, b: m.parts.length ? `${bFrom}–${bTo}` : '–' }) },
    ...val.map((draw, i) => ({ frame: { title: 'A. VALIDATION SUMMARY', subtitle: `BOM lines checked for part drawings · r${m.header.rev} · ${m.header.date}${i ? ` · page ${i + 1} of the validation` : ''}`, docNo: m.docNo, footNote: 'validation' }, draw })),
    ...m.parts.map((p) => ({ frame: { title: p.title, subtitle: p.subtitle, docNo: p.docNo, footNote: p.hold ? 'ON HOLD – drawing' : undefined }, draw: (s: Sheet) => partPage(s, p) })),
  ];
  const bytes = await build(m.header, pages, logoPng);
  return { bytes, partPage: new Map(m.parts.map((p, i) => [p.mark, aTo + i])), pages: pages.length };
}

/** SA pack: cover + one sheet per shop sub-assembly + the loose sheet(s). */
export async function renderSaPack(header: PackHeader, docNo: string, subs: SubAssembly[], logoPng: Uint8Array | null = null, note: string | null = null): Promise<Uint8Array> {
  const pages: { frame: Frame; draw: (s: Sheet) => void }[] = [
    {
      frame: { title: 'SHOP ASSEMBLY (WELDING) DRAWINGS', subtitle: `PO ${header.poNumber} · ${header.docket ?? ''} · r${header.rev} · ${header.date} · factory welding / bolting level`, docNo, footNote: 'cover' },
      draw: (s) => {
        saCover(s, subs);
        if (note) s.para(note, 10, 32, 277, { size: 6.4, bold: true, color: BLUE });
      },
    },
  ];
  for (const a of subs) {
    if (a.kind === 'LOOSE') {
      for (let i = 0; i < a.members.length; i += 26) {
        const from = i;
        pages.push({ frame: { title: `SHOP ASSEMBLY  ${a.key}  LOOSE – BUNDLE BY MARK`, subtitle: `${a.members.length} mark(s) supplied loose${from ? ' (continued)' : ''}`, docNo, footNote: a.key }, draw: (s) => loosePage(s, a, from) });
      }
    } else pages.push({ frame: { title: `SHOP ASSEMBLY  ${a.key}`, subtitle: `${a.title} · ${a.kind === 'WELDED' ? 'welding level' : 'factory bolting'} · ${a.datum}`, docNo, footNote: a.key }, draw: (s) => shopAssemblyPage(s, a) });
  }
  return build(header, pages, logoPng);
}

/** GA pack: one reference sheet per structure type (continued sheets for long mark lists). */
export async function renderGaPack(header: PackHeader, docNo: string, sheets: GaSheet[], logoPng: Uint8Array | null = null): Promise<Uint8Array> {
  const pages: { frame: Frame; draw: (s: Sheet) => void }[] = [];
  for (const g of sheets) {
    for (let i = 0; i < Math.max(1, g.rows.length); i += 26) {
      const from = i;
      pages.push({ frame: { title: `${g.key}  GA REFERENCE – ${g.title}`, subtitle: `Marks and where they go (positions from the approved drawing, reference only)${from ? ' (continued)' : ''}`, docNo, footNote: g.key }, draw: (s) => gaPage(s, g, from) });
    }
  }
  if (!pages.length) pages.push({ frame: { title: 'GA REFERENCE', subtitle: 'No fabricated marks', docNo }, draw: () => undefined });
  return build(header, pages, logoPng);
}

/** Page `index` (0-based) of a PDF as its own one-page PDF (per-mark files of the PD pack). */
export async function splitPage(pdf: Uint8Array, index: number): Promise<Uint8Array> {
  return (await splitPages(pdf, [index]))[0];
}

/** Several pages (0-based) of a PDF, each as its own one-page PDF; the source is read once. */
export async function splitPages(pdf: Uint8Array, indices: number[]): Promise<Uint8Array[]> {
  const src = await PDFDocument.load(pdf, { ignoreEncryption: true });
  const out: Uint8Array[] = [];
  for (const i of indices) {
    const one = await PDFDocument.create();
    const [p] = await one.copyPages(src, [i]);
    one.addPage(p);
    out.push(await one.save());
  }
  return out;
}

// ------------------------------------------------------------------ status stamp at open time

export interface PackStatusStamp {
  text: string;
  sub?: string | null;
  tone: 'DRAFT' | 'RELEASED' | 'SUPERSEDED' | 'REJECTED';
}

/** Re-stamps the status box of every page (Draft – for approval / Released for production / Superseded / Rejected). */
export async function stampPackStatus(pdf: Uint8Array, st: PackStatusStamp, o: { outside?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const color = st.tone === 'RELEASED' ? GREEN : st.tone === 'DRAFT' ? ORANGE : RED;
  for (const page of doc.getPages()) {
    const { width } = page.getSize();
    const k = width / (W * MM);
    if (Math.abs(k - 1) > 0.05) continue; // not a pack page size
    const s = new Sheet(page, font, bold);
    // Copy for an outside job-work party: no client / project / PO on it (supplier documents never name the party).
    if (o.outside) {
      s.rect(150, 195, W - M - 150 - 0.5, 7.4, { fill: WHITE, stroke: null });
      s.text('For job work – Ceebuild drawing', W - M - 2, 199.6, { size: 7, bold: true, align: 'right' });
    }
    const b = PACK_STATUS_BOX;
    s.rect(b.x, b.y, b.w, b.h, { w: 0.6, fill: WHITE, stroke: color });
    s.text(st.text, b.x + b.w / 2, b.y + (st.sub ? 4.4 : 3), { size: 7.5, bold: true, align: 'center', color, maxWidth: b.w - 3 });
    if (st.sub) s.text(st.sub, b.x + b.w / 2, b.y + 1.2, { size: 5.4, align: 'center', color, maxWidth: b.w - 3 });
    if (st.tone === 'SUPERSEDED' || st.tone === 'REJECTED') page.drawText(st.tone, { x: 60 * MM, y: 70 * MM, size: 60, font: bold, color: RED, rotate: degrees(20), opacity: 0.2 });
  }
  return doc.save();
}
