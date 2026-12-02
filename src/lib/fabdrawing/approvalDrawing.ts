// Drawing for approval (Minmoy 30-11-2026): the general-arrangement (GA) drawing Ceebuild prepares from
// its own BOM and SUBMITS to the client / department for approval. It is never the approved drawing:
// the client's approval is their signed copy, uploaded later as the APPROVED drawing file. The sheet
// therefore carries a "SUBMITTED FOR APPROVAL – NOT APPROVED" stamp and a blank client approval box.
//
// Pure: grouping, numbering, totals and the PDF (pdf-lib, A3 landscape). No I/O.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { A3_LANDSCAPE, GREY, LIGHT, MM, RED, Sheet } from './primitives';
import { drawDtrSchematic, type AssemblyDrawingModel } from './partAssembly';
import { sectionGeom } from './standards';

export { APPROVAL_STATUSES, APPROVAL_LABEL, AWAITING_APPROVAL_DAYS, type ApprovalStatus } from './approvalStatus';

export type GaCategory = 'STRUCTURE' | 'NUTS_BOLTS' | 'BOUGHT_OUT';
export interface GaPart {
  mark: string;
  member: string;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  /** Sets of the structure this line is for (order qty); null = to confirm. */
  sets: number | null;
  /** Total pieces for the order (qty / set x sets, or the BOM total). */
  totalQty: number | null;
  /** Standard weight of one piece (kg). */
  unitWtKg: number | null;
  category: GaCategory;
}

export type Arrangement = 'DTR_FENCING' | 'POLE' | 'MEMBERS';

export interface GaModel {
  drawingNo: string;
  revision: string;
  /** DD-MM-YYYY */
  date: string;
  title: string;
  company: string;
  client: string | null;
  projectRef: string | null;
  state: string | null;
  poNumber: string | null;
  docketNo: string | null;
  /** Client's standard / tender drawing the item follows (reference only). */
  clientDrawingRef: string | null;
  basis: string;
  preparedBy: string;
  checkedBy: string | null;
  approvedBy: string | null;
  finish: string;
  notes: string[];
  arrangement: Arrangement;
  /** DTR fencing overall dims when known (captured from the drawing): the existing template schematic. */
  dtrOverall: AssemblyDrawingModel['overall'] | null;
  parts: GaPart[];
  revNote: string | null;
  /**
   * Order setting "Our drawings need client approval" (spec section 2, 02-12-2026 r2): false = internal
   * production drawing, printed WITHOUT the "submitted for approval" stamp and the client approval box.
   * Undefined / true = for the client's approval (as before).
   */
  clientApproval?: boolean;
}

// ------------------------------------------------------------------ numbering

/** "CB/<docket>/GA-<item>". */
export const gaDrawingNo = (docketNo: string | null, itemCode: string) => `CB/${(docketNo ?? 'NO-DOCKET').trim()}/GA-${itemCode}`;

/** R0, R1, ... : the revision after the highest given (R0 when none). */
export function nextRevision(existing: (string | null | undefined)[]): string {
  const nums = existing.map((r) => Number(String(r ?? '').replace(/^R/i, ''))).filter((n) => Number.isInteger(n) && n >= 0);
  return `R${nums.length ? Math.max(...nums) + 1 : 0}`;
}

/** Mark family: the mark without its running number ("STP-CL-2" -> STP-CL, "CL-11(1)" -> CL, "DTR-DP-7C" -> DTR-DP). */
export function markFamily(mark: string | null | undefined): string {
  let m = String(mark ?? '').trim().toUpperCase();
  const slash = m.lastIndexOf('/');
  if (slash >= 0) m = m.slice(slash + 1);
  m = m.replace(/\(\d+\)$/, '').replace(/(?:-\d+[A-Z]?)+$/, '').replace(/-$/, '');
  return m || 'MISC';
}

/**
 * One drawing per item / structure of the order BOM: the mapping's item (item BOM structure or client
 * drawing no.); lines with no drawing reference (loose components of a register PO) per mark family.
 */
export function approvalGroupKey(itemKey: string, mark: string | null | undefined): string {
  return itemKey === 'dwg:NONE' ? `dwg:NONE|fam:${markFamily(mark)}` : itemKey;
}

/** Short item code for the drawing no. ("EPC-PD-2023-HT-011" -> HT011, "Type A enclosure" -> TAE, family "STP-CL" -> STPCL). */
export function gaItemCode(source: { drawingRef?: string | null; name?: string | null; family?: string | null }): string {
  const ref = String(source.drawingRef ?? '').trim();
  // Only a drawing number (upper case with digits), not a note like "Satwik approved drg (KESCo sign ...)".
  if (ref && ref === ref.toUpperCase() && /\d/.test(ref) && ref.length <= 60) {
    const segs = ref.toUpperCase().split(/[-/\s]+/).filter(Boolean);
    const code = segs.slice(-2).join('').replace(/[^A-Z0-9]/g, '');
    if (code) return code.slice(0, 14);
  }
  if (source.family) return source.family.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 14) || 'ITEM';
  const words = String(source.name ?? '').toUpperCase().match(/[A-Z0-9]+/g) ?? [];
  const code = words.map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
  return code.slice(0, 10) || 'ITEM';
}

/** A code not yet used (adds -2, -3 ...). */
export function uniqueCode(code: string, used: Set<string>): string {
  if (!used.has(code)) return code;
  for (let i = 2; ; i++) if (!used.has(`${code}-${i}`)) return `${code}-${i}`;
}

// ------------------------------------------------------------------ arrangement and totals

/** Poles of a structure from its name ("4 Pole", "DP", "Double Pole", single by default). */
export function polesOf(name: string): number {
  const s = name.toUpperCase();
  const m = s.match(/\b(\d)\s*-?\s*POLE/);
  if (m) return Math.min(4, Math.max(1, Number(m[1])));
  if (/\bDOUBLE\b|\bDP\b|\bH[\s-]*POLE\b/.test(s)) return 2;
  return 1;
}

/** Which arrangement view fits the item. */
export function arrangementOf(name: string, parts: Pick<GaPart, 'section' | 'category'>[]): Arrangement {
  const s = name.toUpperCase();
  if (/FENC/.test(s)) return 'DTR_FENCING';
  const shapes = parts.filter((p) => p.category === 'STRUCTURE').map((p) => sectionGeom(p.section).shape);
  if (/POLE|\bDP\b|STRUCTURE|\bKV\b/.test(s) && shapes.some((x) => x === 'CHANNEL' || x === 'ANGLE')) return 'POLE';
  return 'MEMBERS';
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const steel = (p: GaPart) => p.category === 'STRUCTURE';

/** Weight per set (only when every steel line is for the same number of sets) and for the order qty. */
export function gaTotals(parts: GaPart[]): { sets: number | null; perSetKg: number | null; orderKg: number; pieces: number; missingWt: number } {
  const st = parts.filter(steel);
  const setVals = [...new Set(st.map((p) => p.sets))];
  const sets = setVals.length === 1 ? (setVals[0] ?? null) : null;
  let perSet = 0;
  let orderKg = 0;
  let pieces = 0;
  let missingWt = 0;
  for (const p of st) {
    const qty = p.totalQty ?? (p.qtyPerSet !== null && p.sets !== null ? p.qtyPerSet * p.sets : null);
    pieces += qty ?? 0;
    if (p.unitWtKg === null) {
      missingWt++;
      continue;
    }
    perSet += p.unitWtKg * (p.qtyPerSet ?? 0);
    orderKg += p.unitWtKg * (qty ?? 0);
  }
  return { sets, perSetKg: sets !== null && st.every((p) => p.qtyPerSet !== null) ? r3(perSet) : null, orderKg: r3(orderKg), pieces: r3(pieces), missingWt };
}

/** Finish text for the drawing (never defaulted to galvanised). */
export function finishText(finish: 'HDG' | 'PRIMER_PAINTED' | 'MS_BLACK' | 'OTHER' | null, paintNote: string | null, other: string | null = null): string {
  if (finish === 'HDG') return 'Hot-dip galvanised to IS 4759 / IS 2629 after fabrication (no paint).';
  if (finish === 'PRIMER_PAINTED') return paintNote ? `Painted: ${paintNote}` : 'Painted (primer + finish coats as per the order).';
  if (finish === 'MS_BLACK') return 'MS black (not galvanised, not painted).';
  if (finish === 'OTHER') return other ? `As specified: ${other}` : 'As specified in the order.';
  return 'FINISH NOT SPECIFIED – confirm with party before fabrication.';
}

// ------------------------------------------------------------------ rendering

const [W, H] = A3_LANDSCAPE;
const M = 10;
const RX = 296; // right column
const RW = W - M - 2 - RX;
const LX = 15;
const LW = RX - LX - 6;
const ROW = 4.6;
const fmt = (v: number | null, d = 3) => (v === null ? '–' : String(Math.round(v * 10 ** d) / 10 ** d));
const label = (mark: string) => {
  const i = mark.lastIndexOf('/');
  return i >= 0 ? mark.slice(i + 1) : mark;
};
const ROWS_FIRST = 24;
const ROWS_NEXT = 52;

export function sheetCount(parts: number): number {
  return parts <= ROWS_FIRST ? 1 : 1 + Math.ceil((parts - ROWS_FIRST) / ROWS_NEXT);
}

function stamp(s: Sheet) {
  const y = H - M - 26;
  s.rect(RX, y, RW, 22, { w: 0.9, stroke: RED });
  s.rect(RX + 1.2, y + 1.2, RW - 2.4, 22 - 2.4, { w: 0.3, stroke: RED });
  s.text('SUBMITTED FOR APPROVAL', RX + RW / 2, y + 13, { size: 15, bold: true, color: RED, align: 'center', maxWidth: RW - 6 });
  s.text('NOT APPROVED – NOT FOR PRODUCTION', RX + RW / 2, y + 5, { size: 9.5, bold: true, color: RED, align: 'center', maxWidth: RW - 6 });
}

function titleBlock(s: Sheet, m: GaModel, sheetNo: number, total: number) {
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.6 });
  const x = RX;
  const w = RW;
  const ay = 98;
  const ah = 50;
  if (m.clientApproval === false) {
    // Internal production drawing: no client approval box (order setting "need client approval" = No).
    s.rect(x, ay, w, ah, { w: 0.5 });
    s.rect(x, ay + ah - 6, w, 6, { fill: LIGHT, w: 0.3 });
    s.text('INTERNAL PRODUCTION DRAWING', x + 2, ay + ah - 4.3, { size: 7, bold: true, maxWidth: w - 4 });
    s.para('Client approval of our drawings is not required for this order (order set-up). The client-approved drawing governs; this sheet is released to production only after factory validation.', x + 2, ay + ah - 11, w - 4, { size: 6.8 });
  } else {
  // Client approval box (left blank for the client).
  s.rect(x, ay, w, ah, { w: 0.5 });
  s.rect(x, ay + ah - 6, w, 6, { fill: LIGHT, w: 0.3 });
  s.text('CLIENT / DEPARTMENT APPROVAL (to be filled by the client)', x + 2, ay + ah - 4.3, { size: 7, bold: true, maxWidth: w - 4 });
  const rows = ['Approved  [  ]     Approved with comments  [  ]     Not approved  [  ]', 'Approval ref. no.:', 'Name / designation:', 'Signature & seal:', 'Date:', 'Remarks:'];
  let yy = ay + ah - 6;
  const rh = (ah - 6) / rows.length;
  for (const t of rows) {
    yy -= rh;
    s.line(x, yy, x + w, yy, { w: 0.15 });
    s.text(t, x + 2, yy + rh * 0.3, { size: 6.8, maxWidth: w - 4 });
  }
  }
  // Title block.
  const ty = M + 2;
  const th = ay - 2 - ty;
  s.rect(x, ty, w, th, { w: 0.5 });
  const lines: [string, number, boolean][] = [
    [m.company.toUpperCase(), 10, true],
    [`Client: ${m.client ?? '–'}${m.projectRef || m.state ? ` (${[m.state, m.projectRef].filter(Boolean).join(' – ')})` : ''}`, 7, false],
    [`PO: ${m.poNumber ?? '– (offer stage)'}   ·   Docket: ${m.docketNo ?? '–'}`, 7, false],
    [`Client drawing ref.: ${m.clientDrawingRef ?? '–'}`, 6.8, false],
    [m.title, 8.5, true],
  ];
  let ly = ty + th;
  const lh = 6.2;
  for (const [t, size, bold] of lines) {
    ly -= lh;
    s.line(x, ly, x + w, ly, { w: 0.2 });
    s.text(t, x + 2, ly + lh * 0.3, { size, bold, maxWidth: w - 4 });
  }
  // Drawing no / rev / date / sheet.
  ly -= 8;
  s.line(x, ly, x + w, ly, { w: 0.2 });
  const c = [0, 58, 72, 94, w];
  c.slice(1, -1).forEach((cx) => s.line(x + cx, ly, x + cx, ly + 8, { w: 0.2 }));
  s.text('Drawing no.', x + 1.5, ly + 5.8, { size: 5, color: GREY });
  s.text(m.drawingNo, x + 1.5, ly + 1.6, { size: 7.5, bold: true, maxWidth: 55 });
  s.text('Rev', x + 59.5, ly + 5.8, { size: 5, color: GREY });
  s.text(m.revision, x + 59.5, ly + 1.6, { size: 8, bold: true });
  s.text('Date', x + 73.5, ly + 5.8, { size: 5, color: GREY });
  s.text(m.date, x + 73.5, ly + 1.6, { size: 7 });
  s.text('Sheet', x + 95.5, ly + 5.8, { size: 5, color: GREY });
  s.text(`${sheetNo} of ${total}`, x + 95.5, ly + 1.6, { size: 7 });
  // Ours: prepared / checked / approved.
  ly -= 9;
  s.line(x, ly, x + w, ly, { w: 0.2 });
  const third = w / 3;
  [1, 2].forEach((i) => s.line(x + third * i, ly, x + third * i, ly + 9, { w: 0.2 }));
  const sig = (t: string, name: string | null, i: number) => {
    s.text(t, x + third * i + 1.5, ly + 6.6, { size: 5, color: GREY });
    s.text(name ?? '', x + third * i + 1.5, ly + 1.8, { size: 7, maxWidth: third - 3 });
  };
  sig('Prepared (Ceebuild)', m.preparedBy, 0);
  sig('Checked (Ceebuild)', m.checkedBy, 1);
  sig('Approved (Ceebuild)', m.approvedBy, 2);
  // Revision / basis / scale.
  const rest = [
    m.revNote ? `${m.revision}: ${m.revNote}` : `${m.revision}: first issue${m.clientApproval === false ? '' : ' for approval'}`,
    `Basis: ${m.basis}`,
    `Not to scale – all dimensions in mm. Status: ${m.clientApproval === false ? 'internal production drawing' : 'submitted for approval'}.`,
  ];
  for (const t of rest) {
    if (ly - 5 < ty) break;
    ly -= 5;
    s.text(t, x + 2, ly + 1.4, { size: 6.3, maxWidth: w - 4, color: t.startsWith('Not to scale') ? GREY : undefined });
  }
}

function notesColumn(s: Sheet, m: GaModel) {
  let y = H - M - 32;
  s.text('MATERIAL / FINISH', RX, y, { size: 8.5, bold: true });
  y -= 4.5;
  y = s.para(m.finish, RX, y, RW, { size: 7, color: /NOT SPECIFIED/.test(m.finish) ? RED : undefined }) - 2;
  s.text('GENERAL NOTES', RX, y, { size: 8.5, bold: true });
  y -= 4.5;
  for (const [i, n] of m.notes.entries()) {
    if (y < 156) break;
    y = s.para(`${i + 1}. ${n}`, RX, y, RW, { size: 6.6, indent: 3.5 }) - 0.6;
  }
}

function partsTable(s: Sheet, parts: GaPart[], yTop: number, title: string) {
  s.text(title, LX, yTop + 2, { size: 8.5, bold: true });
  const cols = [
    { title: 'Mark', w: 26 },
    { title: 'Member', w: 64 },
    { title: 'Section', w: 30 },
    { title: 'Length', w: 15, align: 'right' as const },
    { title: 'Qty/set', w: 15, align: 'right' as const },
    { title: 'Unit wt kg', w: 19, align: 'right' as const },
    { title: 'Wt/set kg', w: 19, align: 'right' as const },
    { title: 'Sets', w: 16, align: 'right' as const },
    { title: 'Total qty', w: 18, align: 'right' as const },
    { title: 'Total kg', w: 23, align: 'right' as const },
  ];
  const rows = parts.map((p) => {
    const wtSet = p.unitWtKg !== null && p.qtyPerSet !== null ? p.unitWtKg * p.qtyPerSet : null;
    const total = p.totalQty ?? (p.qtyPerSet !== null && p.sets !== null ? p.qtyPerSet * p.sets : null);
    const kg = p.unitWtKg !== null && total !== null ? p.unitWtKg * total : null;
    return {
      cells: [
        label(p.mark),
        p.category === 'STRUCTURE' ? p.member : `${p.member} (${p.category === 'NUTS_BOLTS' ? 'nuts & bolts' : 'bought-out'})`,
        p.section ?? '–',
        p.lengthMm === null ? '–' : String(p.lengthMm),
        fmt(p.qtyPerSet),
        fmt(p.unitWtKg),
        fmt(wtSet, 2),
        p.sets === null ? 'TBC' : fmt(p.sets),
        fmt(total),
        fmt(kg, 1),
      ],
      fill: p.category === 'STRUCTURE' ? undefined : rgb(0.96, 0.96, 0.96),
    };
  });
  return s.table(LX, yTop, cols, rows, ROW, 6.3);
}

function totalsBox(s: Sheet, m: GaModel, y: number) {
  const t = gaTotals(m.parts);
  const lines = [
    `Steel weight per set: ${t.perSetKg === null ? '– (marks are ordered in different quantities – see total)' : `${fmt(t.perSetKg, 2)} kg`}`,
    `Order quantity: ${t.sets === null ? 'per mark (see Sets column)' : `${fmt(t.sets)} set(s)`}  ·  ${fmt(t.pieces, 0)} pieces  ·  total steel ${fmt(t.orderKg, 1)} kg (${fmt(t.orderKg / 1000, 3)} MT)`,
  ];
  if (t.missingWt) lines.push(`${t.missingWt} line(s) without a standard weight – not in the totals (to confirm).`);
  for (const [i, l] of lines.entries()) s.text(l, LX, y - 4 - i * 4.2, { size: 7.3, bold: i < 2, color: i === 2 ? RED : undefined, maxWidth: LW });
}

// ---- arrangement views (top-left band, x 15..290, y 152..285)

const BAND = { x: LX, y: 152, w: LW, h: H - M - 6 - 152 };

function balloon(s: Sheet, text: string, x: number, y: number) {
  s.text(label(text), x, y, { size: 6, bold: true, maxWidth: 30 });
}

function drawPole(s: Sheet, m: GaModel) {
  const st = m.parts.filter(steel);
  const poles = polesOf(`${m.title} ${m.clientDrawingRef ?? ''}`);
  const top = BAND.y + BAND.h - 14;
  const bottom = BAND.y + 6;
  const cx = BAND.x + BAND.w / 2;
  const span = poles === 1 ? 0 : Math.min(150, 50 * (poles - 1));
  const xs = Array.from({ length: poles }, (_, i) => (poles === 1 ? cx : cx - span / 2 + (span * i) / (poles - 1)));
  // Poles (by others).
  for (const x of xs) {
    s.rect(x - 2, bottom, 4, top - bottom, { w: 0.3, stroke: GREY });
    s.line(x, bottom, x, top, { w: 0.1, color: GREY, dash: [3, 1.5] });
  }
  s.text(`POLE${poles > 1 ? 'S' : ''} (by others – not in scope)`, xs[xs.length - 1] + 5, bottom + 2, { size: 6, color: GREY });
  const maxLen = Math.max(1, ...st.map((p) => p.lengthMm ?? 0));
  const k = Math.min(0.08, (BAND.w - 40) / maxLen);
  const seen = new Set<string>();
  const uniq = st.filter((p) => {
    const key = label(p.mark);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const channels = uniq.filter((p) => sectionGeom(p.section).shape === 'CHANNEL').slice(0, 6);
  const angles = uniq.filter((p) => sectionGeom(p.section).shape === 'ANGLE').slice(0, 6);
  const small = uniq.filter((p) => !channels.includes(p) && !angles.includes(p)).slice(0, 10);
  // Channels: cross-arms near the top.
  let y = top - 4;
  for (const p of channels) {
    const L = Math.max(8, (p.lengthMm ?? 0) * k);
    const mid = poles === 1 ? cx : (xs[0] + xs[xs.length - 1]) / 2;
    s.rect(mid - L / 2, y - 2, L, 2.6, { fill: LIGHT, w: 0.35 });
    balloon(s, p.mark, mid + L / 2 + 2, y - 1.4);
    s.text(`${p.section ?? ''} × ${p.lengthMm ?? '?'}`, mid - L / 2, y + 1.3, { size: 5.2, color: GREY });
    y -= 9;
  }
  // Angles: bracing between poles, belting / support on a single pole.
  const ay = Math.max(bottom + 30, y - 6);
  angles.forEach((p, i) => {
    if (poles > 1) {
      const a = xs[i % (xs.length - 1)];
      const b = xs[(i % (xs.length - 1)) + 1];
      const y1 = ay - (i % 3) * 14;
      if (i % 2 === 0) s.line(a, y1, b, y1 - 14, { w: 0.8 });
      else s.line(a, y1 - 14, b, y1, { w: 0.8 });
      s.line(a, y1, b, y1, { w: 0.6 });
      balloon(s, p.mark, (a + b) / 2 + 2, y1 + 1);
    } else {
      const L = Math.max(8, (p.lengthMm ?? 0) * k);
      const y1 = ay - i * 8;
      s.rect(cx - L / 2, y1, L, 1.6, { fill: LIGHT, w: 0.3 });
      balloon(s, p.mark, cx + L / 2 + 2, y1);
    }
  });
  // Flats / clamps / brackets: shown on the pole, called out on the left.
  small.forEach((p, i) => {
    const yy = top - 6 - i * ((top - bottom - 10) / Math.max(small.length, 1));
    const x = xs[0];
    s.rect(x - 3.5, yy, 7, 1.6, { fill: LIGHT, w: 0.3 });
    s.line(x - 3.5, yy + 0.8, BAND.x + 32, yy + 0.8, { w: 0.1, color: GREY });
    balloon(s, p.mark, BAND.x + 2, yy);
    s.text(`${p.section ?? ''} × ${p.lengthMm ?? '?'}`, BAND.x + 2, yy - 2.6, { size: 5, color: GREY, maxWidth: 30 });
  });
  const more = uniq.length - channels.length - angles.length - small.length;
  if (more > 0) s.text(`+ ${more} more mark(s) – see the parts list`, BAND.x + 2, bottom - 2, { size: 6, color: GREY });
}

function drawFencing(s: Sheet, m: GaModel) {
  if (m.dtrOverall && drawDtrSchematic(s, m.dtrOverall)) return;
  // Developed elevation from the BOM: uprights + horizontal flats + vertical infill, gate bay last.
  const st = m.parts.filter(steel);
  const isGate = (p: GaPart) => /GATE/i.test(p.member);
  const uprights = st.filter((p) => /UPRIGHT|POST|PILLAR/i.test(p.member) || (sectionGeom(p.section).shape === 'ANGLE' && (p.lengthMm ?? 0) >= 1800));
  const horiz = st.filter((p) => /HORIZONTAL|BELT|TIE/i.test(p.member) && !isGate(p));
  const gate = st.filter(isGate);
  const posts = Math.max(2, Math.round(uprights[0]?.qtyPerSet ?? 4));
  const H0 = uprights[0]?.lengthMm ?? 2400;
  const bays = Math.max(1, posts - 1);
  const x0 = BAND.x + 30;
  const x1 = BAND.x + BAND.w - 10;
  const gl = BAND.y + 22;
  const hh = Math.min(BAND.h - 40, 80);
  const bw = (x1 - x0) / bays;
  s.line(x0 - 8, gl, x1 + 8, gl, { w: 0.3, dash: [2, 1] });
  s.text('GL', x1 + 9, gl - 1, { size: 6 });
  for (let i = 0; i < posts; i++) s.rect(x0 + i * bw - 1, gl, 2, hh, { fill: rgb(0.3, 0.3, 0.3), w: 0.1 });
  for (let i = 0; i < bays; i++) {
    const a = x0 + i * bw + 1;
    const b = x0 + (i + 1) * bw - 1;
    const gateBay = gate.length > 0 && i === bays - 1;
    for (const f of [0.08, 0.5, 0.92]) s.line(a, gl + hh * f, b, gl + hh * f, { w: gateBay ? 0.5 : 0.7 });
    for (let x = a + 3; x < b - 1; x += gateBay ? 4 : 2.5) s.line(x, gl + hh * 0.08, x, gl + hh * 0.92, { w: 0.1, color: GREY });
    if (gateBay) {
      s.rect(a + 1, gl + 2, b - a - 2, hh - 4, { w: 0.6 });
      s.text('GATE', (a + b) / 2, gl + hh + 2, { size: 6.5, bold: true, align: 'center' });
    }
  }
  s.dimV(gl, gl + hh, x0 - 10, `${H0}`);
  if (uprights[0]) balloon(s, uprights[0].mark, x0 - 2, gl + hh + 2);
  horiz.slice(0, 3).forEach((p, i) => balloon(s, `${p.mark} (${p.lengthMm ?? '?'})`, x0 + bw * (i + 0.3), gl + hh * 0.5 + 1.5));
  gate.slice(0, 3).forEach((p, i) => balloon(s, p.mark, x1 - bw + 4, gl + hh * (0.25 + i * 0.2)));
  s.text(`DEVELOPED ELEVATION – 1 set: ${posts} uprights, ${bays} bays${gate.length ? ' (last bay = gate)' : ''}; bay widths as the horizontal members in the parts list`, BAND.x, BAND.y + BAND.h - 4, { size: 7.5, bold: true, maxWidth: BAND.w });
  s.text('Plan dimensions: as the client\'s drawing / site – overall length = sum of the bays.', BAND.x, BAND.y + BAND.h - 9, { size: 6.3, color: GREY, maxWidth: BAND.w });
}

function drawMembers(s: Sheet, m: GaModel) {
  const st = m.parts.filter(steel);
  const seen = new Set<string>();
  const uniq = st.filter((p) => !seen.has(label(p.mark)) && !!seen.add(label(p.mark)));
  const shown = uniq.slice(0, 18);
  const cols = 3;
  const cw = BAND.w / cols;
  const rowsN = Math.ceil(shown.length / cols) || 1;
  const rh = Math.min(22, (BAND.h - 14) / rowsN);
  const maxLen = Math.max(1, ...shown.map((p) => p.lengthMm ?? 0));
  const k = (cw - 22) / maxLen;
  shown.forEach((p, i) => {
    const cx = BAND.x + (i % cols) * cw + 4;
    const cy = BAND.y + BAND.h - 14 - Math.floor(i / cols) * rh - rh / 2;
    const L = Math.max(6, (p.lengthMm ?? 0) * k);
    const g = sectionGeom(p.section);
    const bh = g.shape === 'FLAT' ? 2 : g.shape === 'CHANNEL' ? 3.4 : 2.8;
    s.text(label(p.mark), cx, cy + bh + 2.2, { size: 6.5, bold: true, maxWidth: cw - 8 });
    s.text(`${p.member}`.slice(0, 60), cx + Math.min(32, cw / 3), cy + bh + 2.2, { size: 5.3, color: GREY, maxWidth: cw - Math.min(32, cw / 3) - 6 });
    s.rect(cx, cy, L, bh, { fill: LIGHT, w: 0.3 });
    if (g.shape === 'ANGLE' || g.shape === 'CHANNEL') s.line(cx, cy + bh * 0.3, cx + L, cy + bh * 0.3, { w: 0.1 });
    if (p.lengthMm) s.dimH(cx, cx + L, cy - 3, `${p.lengthMm}`, cy, 5.5);
    s.text(p.section ?? '', cx + L + 1.5, cy + 0.4, { size: 5.3, maxWidth: cw - L - 6 });
  });
  s.text('MEMBERS (1 piece each, schematic) – holes / bends / notches as the client\'s standard drawing', BAND.x, BAND.y + BAND.h - 4, { size: 7.5, bold: true, maxWidth: BAND.w });
  if (uniq.length > shown.length) s.text(`+ ${uniq.length - shown.length} more mark(s) – see the parts list`, BAND.x, BAND.y + 1, { size: 6, color: GREY });
}

function arrangement(s: Sheet, m: GaModel) {
  if (m.arrangement === 'POLE') {
    s.text('GENERAL ARRANGEMENT (schematic, not to scale)', BAND.x, BAND.y + BAND.h - 4, { size: 8.5, bold: true });
    if (m.clientDrawingRef) s.text(`Member positions as the client's standard drawing ${m.clientDrawingRef}`, BAND.x, BAND.y + BAND.h - 8.5, { size: 6.3, color: GREY, maxWidth: BAND.w });
    drawPole(s, m);
  } else if (m.arrangement === 'DTR_FENCING') drawFencing(s, m);
  else drawMembers(s, m);
}

/** The drawing for approval as an A3 landscape PDF (sheet 1: arrangement + parts; more sheets: parts continued). */
export async function renderApprovalDrawingPdf(m: GaModel): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`${m.drawingNo} ${m.revision} – ${m.clientApproval === false ? 'internal production drawing' : 'submitted for approval'}`);
  doc.setCreator('Ceebuild dashboard – drawing for approval');
  const total = sheetCount(m.parts.length);
  const chunks: GaPart[][] = [m.parts.slice(0, ROWS_FIRST)];
  for (let i = ROWS_FIRST; i < m.parts.length; i += ROWS_NEXT) chunks.push(m.parts.slice(i, i + ROWS_NEXT));
  chunks.forEach((chunk, i) => {
    const s = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
    titleBlock(s, m, i + 1, total);
    if (m.clientApproval !== false) stamp(s);
    notesColumn(s, m);
    if (i === 0) {
      arrangement(s, m);
      const y = partsTable(s, chunk, 144, `PARTS LIST${total > 1 ? ` (continued on sheet 2)` : ''}`);
      if (total === 1) totalsBox(s, m, y);
    } else {
      const y = partsTable(s, chunk, H - M - 10, `PARTS LIST (continued, sheet ${i + 1} of ${total})`);
      if (i === total - 1) totalsBox(s, m, y);
    }
  });
  return doc.save();
}
