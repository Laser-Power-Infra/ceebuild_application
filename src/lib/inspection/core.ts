// Inspection call process (GM Puja Agarwal, 28-11-2026): pure rules, no database.
//  - CCPL/<nnnn>/<FY> numbering (Indian financial year, April to March)
//  - ready qty per mark (stage-inspected and galvanised, less what other calls already offered)
//  - pre-call checklist and the approval gate
// The SQL flag "Inspection call due" (src/modules/overview/server/flags.ts) repeats readyByMark's
// rule; keep the two in step.

import { saleItemOfRaw, saleItemUnitKg } from '../bom/saleItems';

export const CALL_STATUSES = ['DRAFT', 'APPROVED', 'SENT', 'SCHEDULED', 'INSPECTED', 'ACCEPTED', 'REWORK', 'MICC_RECEIVED', 'CANCELLED'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const CALL_STATUS_LABEL: Record<CallStatus, string> = {
  DRAFT: 'Draft',
  APPROVED: 'Approved',
  // Puja 20-12-2026: "call jo raised h wo pending inspection h".
  SENT: 'Raised – pending inspection',
  SCHEDULED: 'Scheduled – pending inspection',
  INSPECTED: 'Inspected',
  ACCEPTED: 'Accepted',
  REWORK: 'Rework',
  MICC_RECEIVED: 'MICC received',
  CANCELLED: 'Cancelled',
};

export const DEFAULT_PLACE = 'Ceebuild Company Private Limited, Clipcon Complex, NH-6 Dhulagore, Sankrail, Howrah 711302';

/** Which status may follow which (by hand). Results (ACCEPTED / REWORK) come from recording the result. */
export const NEXT_STATUS: Record<CallStatus, CallStatus[]> = {
  DRAFT: ['APPROVED', 'CANCELLED'],
  APPROVED: ['SENT', 'DRAFT', 'CANCELLED'],
  SENT: ['SCHEDULED', 'CANCELLED'],
  SCHEDULED: ['INSPECTED', 'SCHEDULED', 'CANCELLED'],
  INSPECTED: ['ACCEPTED', 'REWORK'],
  ACCEPTED: ['MICC_RECEIVED'],
  REWORK: ['MICC_RECEIVED'],
  MICC_RECEIVED: [],
  CANCELLED: [],
};

export function canMove(from: string, to: string): boolean {
  return (NEXT_STATUS[from as CallStatus] ?? []).includes(to as CallStatus);
}

// ------------------------------------------------------------------ numbering

/** Indian financial year of a date, e.g. 2026-11-28 -> "2026-27", 2027-03-31 -> "2026-27", 2027-04-01 -> "2027-28". */
export function fyOf(d: Date): string {
  const y = d.getUTCFullYear();
  const start = d.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function formatCallNo(n: number, fy: string): string {
  return `CCPL/${String(n).padStart(4, '0')}/${fy}`;
}

/**
 * Next CCPL number. The running number continues from the last one used (settings, typed when
 * calls were numbered by hand); it starts again at 1 when the financial year changes. A last FY
 * left blank counts as the current year.
 */
export function nextCallNo(last: { no: number; fy: string | null }, date: Date): { no: number; fy: string; callNo: string } {
  const fy = fyOf(date);
  const no = last.fy && last.fy !== fy ? 1 : Math.max(0, last.no) + 1;
  return { no, fy, callNo: formatCallNo(no, fy) };
}

// ------------------------------------------------------------------ ready qty

export interface BomMark {
  markNo: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
  bomQty: number;
  bomKg: number;
  /** Per-piece sale item clubbed in the structure BOM (tag text from bom_pieces.raw); null / absent = structure mark. */
  saleItem?: string | null;
}

export interface StageRow {
  stage: string;
  markNo: string | null;
  accepted: number;
}

export interface CalledRow {
  markNo: string;
  inspQty: number;
  /** Set once the result is recorded: only the accepted pieces stay offered, rework comes back. */
  acceptedQty: number | null;
}

export interface MarkReadiness extends BomMark {
  /** Pieces the plant booked on any operation (largest operation total), information only. */
  fabricated: number;
  stageAccepted: number;
  galvanised: number;
  /** min(stage accepted, galvanised, BOM qty). */
  ready: number;
  /** Offered in other non-cancelled calls. */
  alreadyCalled: number;
  available: number;
}

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

/**
 * Stage-accepted pieces per mark: the "Final ..." stage when the mark has one, else the stage with
 * the most accepted pieces (stages are sequential, so summing them would count a piece twice).
 */
export function stageAcceptedByMark(rows: StageRow[]): Map<string, number> {
  const byMarkStage = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = up(r.markNo);
    if (!m) continue;
    const st = byMarkStage.get(m) ?? new Map<string, number>();
    st.set(r.stage, (st.get(r.stage) ?? 0) + (r.accepted || 0));
    byMarkStage.set(m, st);
  }
  const out = new Map<string, number>();
  for (const [m, st] of byMarkStage) {
    const fin = [...st].filter(([s]) => /^final/i.test(s.trim())).map(([, n]) => n);
    out.set(m, fin.length ? Math.max(...fin) : Math.max(0, ...st.values()));
  }
  return out;
}

export function readyByMark(input: {
  bom: BomMark[];
  stage: StageRow[];
  /** Pieces back IN from the galvaniser per mark. */
  galvIn: Map<string, number> | Record<string, number>;
  /** Lines of the order's other non-cancelled calls. */
  called: CalledRow[];
  /** Production pieces per mark (largest operation total). */
  fabricated?: Map<string, number> | Record<string, number>;
}): MarkReadiness[] {
  const get = (m: Map<string, number> | Record<string, number> | undefined, k: string) =>
    !m ? 0 : m instanceof Map ? (m.get(k) ?? 0) : (m[k] ?? 0);
  const stage = stageAcceptedByMark(input.stage);
  const called = new Map<string, number>();
  for (const c of input.called) called.set(up(c.markNo), (called.get(up(c.markNo)) ?? 0) + (c.acceptedQty ?? c.inspQty));
  return input.bom.map((b) => {
    const k = up(b.markNo);
    const stageAccepted = stage.get(k) ?? 0;
    const galvanised = get(input.galvIn, k);
    const ready = Math.max(0, Math.min(stageAccepted, galvanised, b.bomQty));
    const alreadyCalled = called.get(k) ?? 0;
    return { ...b, markNo: k, fabricated: get(input.fabricated, k), stageAccepted, galvanised, ready, alreadyCalled, available: Math.max(0, ready - alreadyCalled) };
  });
}

/**
 * BOM rows -> one row per mark (qty and weight summed; unit weight = kg / qty when not given). A sale-item
 * row (tag in raw, src/lib/bom/saleItems.ts) keeps its tag and never adds to the structure kg (bomKg 0).
 */
export function bomMarks(
  rows: { markNo: string | null; section: string | null; sectionKey: string | null; lengthMm: number | null; totalQty: number | null; unitWtKg: number | null; kgPerM: number | null; totalWtKg: number | null; raw?: unknown }[],
): BomMark[] {
  const map = new Map<string, BomMark>();
  for (const r of rows) {
    const k = up(r.markNo);
    if (!k) continue;
    const sale = saleItemOfRaw(r.raw);
    const qty = r.totalQty ?? 0;
    const unit = r.unitWtKg ?? (sale ? saleItemUnitKg(r.raw, qty) : null) ?? (r.kgPerM && r.lengthMm ? (r.kgPerM * r.lengthMm) / 1000 : null);
    const kg = sale ? 0 : (r.totalWtKg ?? (unit !== null ? unit * qty : 0));
    const cur = map.get(k);
    if (cur) {
      cur.bomQty += qty;
      cur.bomKg += kg;
      cur.unitWtKg ??= unit;
      if (sale) cur.saleItem ??= sale;
    } else {
      map.set(k, { markNo: k, section: r.section, sectionKey: r.sectionKey, lengthMm: r.lengthMm, unitWtKg: unit, bomQty: qty, bomKg: kg, ...(sale ? { saleItem: sale } : {}) });
    }
  }
  for (const m of map.values()) if (m.unitWtKg === null && m.bomQty > 0 && m.bomKg > 0) m.unitWtKg = m.bomKg / m.bomQty;
  return [...map.values()];
}

/** RM type for the annexure, from the section name. */
export function rmTypeOf(section: string | null | undefined): string {
  const s = up(section).replace(/\s+/g, '');
  if (!s) return '';
  if (/^(ISA|ANGLE|L\d)/.test(s)) return 'ANGLE';
  if (/^(ISMC|MC|CHANNEL|C\d)/.test(s)) return 'CHANNEL';
  if (/^(ISMB|MB|ISHB|BEAM|NPB|WPB)/.test(s)) return 'BEAM';
  if (/^(FLAT|FL|PL|PLATE)/.test(s)) return s.startsWith('PL') ? 'PLATE' : 'FLAT';
  if (/^(SQ|RD|ROUND|BAR)/.test(s)) return 'BAR';
  if (/PIPE|TUBE|NB|RHS|SHS/.test(s)) return 'PIPE';
  if (/^\d+X\d+$/.test(s)) return 'FLAT';
  if (/^\d+X\d+X\d+$/.test(s)) return 'ANGLE';
  return '';
}

export const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ------------------------------------------------------------------ checklist

export type CheckKey = 'lines' | 'drawing' | 'stage' | 'heat' | 'galv' | 'qapApproval' | 'qap' | 'calibration' | 'packing' | 'notice';

export interface CheckItem {
  key: CheckKey;
  label: string;
  ok: boolean;
  /** True for ticks made by hand. */
  manual: boolean;
  detail: string;
}

export interface ChecklistInput {
  /** saleItem = per-piece sale item (supplied separately) or a bought-out BOM line: not fabricated / galvanised here, so no stage / heat / galvanising check. */
  lines: { markNo: string; inspQty: number; drawingNo: string | null; sectionKey: string | null; saleItem?: boolean }[];
  /** Order-level drawing approval: PO says approved, or approval letter on the PO. */
  orderDrawingApproved: boolean;
  stageAccepted: Map<string, number>;
  galvanised: Map<string, number>;
  /** Accepted RM receipt lots of the order. */
  rmLots: { sectionKey: string; heatNo: string | null }[];
  checkQap: boolean;
  /** QAP approved by the client (Puja 01-12-2026): the inspection offer is blocked until it is. Absent = not checked. */
  qapApproval?: { approved: boolean; detail: string };
  checkCalibration: boolean;
  calibrationValidTill: string | null;
  checkPacking: boolean;
  /** Packing / weight list made in the app for this lot (auto-checks the item). */
  packingListNo?: string | null;
  /** yyyy-mm-dd */
  today: string;
  /** QAP 8.1 notice (orders with a QAP): null = enough notice, text = the shortfall. Absent = not checked. */
  noticeProblem?: string | null;
}

const list = (xs: string[], n = 6) => (xs.length > n ? `${xs.slice(0, n).join(', ')} and ${xs.length - n} more` : xs.join(', '));

export function evaluateChecklist(i: ChecklistInput): CheckItem[] {
  const lines = i.lines.filter((l) => l.inspQty > 0);
  const items: CheckItem[] = [];
  items.push({ key: 'lines', label: 'Lot has marks and qty', ok: lines.length > 0, manual: false, detail: lines.length ? `${lines.length} mark(s), ${lines.reduce((s, l) => s + l.inspQty, 0)} pcs` : 'No mark with inspection qty.' });

  const noDrg = lines.filter((l) => !l.drawingNo?.trim()).map((l) => l.markNo);
  items.push({
    key: 'drawing',
    label: 'Approved drawing reference',
    ok: i.orderDrawingApproved || (lines.length > 0 && noDrg.length === 0),
    manual: false,
    detail: i.orderDrawingApproved ? 'Drawing approved per PO / approval letter.' : noDrg.length ? `No approved drawing for ${list(noDrg)}.` : 'Every mark has an approved drawing no.',
  });

  // Sale items (supplied separately, never fabricated / galvanised here) are left out of the stage, heat and galvanising checks.
  const fab = lines.filter((l) => !l.saleItem);
  const saleNote = fab.length < lines.length ? ` Sale / bought-out item(s) ${list(lines.filter((l) => l.saleItem).map((l) => l.markNo))} not checked here (not fabricated / galvanised by us).` : '';
  const short = (m: Map<string, number>) => fab.filter((l) => (m.get(up(l.markNo)) ?? 0) < l.inspQty).map((l) => `${l.markNo} (${m.get(up(l.markNo)) ?? 0}/${l.inspQty})`);
  const stageShort = short(i.stageAccepted);
  items.push({ key: 'stage', label: 'Stage inspection done for the lot qty', ok: lines.length > 0 && stageShort.length === 0, manual: false, detail: (stageShort.length ? `Stage-accepted below lot qty: ${list(stageShort)}.` : 'Stage inspection covers every mark.') + saleNote });

  const keys = [...new Set(fab.map((l) => l.sectionKey).filter((k): k is string => !!k))];
  const noLot = keys.filter((k) => !i.rmLots.some((r) => r.sectionKey === k));
  const noHeat = keys.filter((k) => i.rmLots.some((r) => r.sectionKey === k && !r.heatNo?.trim()));
  const noKey = fab.filter((l) => !l.sectionKey).map((l) => l.markNo);
  items.push({
    key: 'heat',
    label: 'Mill TC / heat no on RM receipts',
    ok: lines.length > 0 && noLot.length === 0 && noHeat.length === 0 && noKey.length === 0,
    manual: false,
    detail: [
      noLot.length ? `No RM receipt for ${list(noLot)}.` : '',
      noHeat.length ? `Heat no missing on lots of ${list(noHeat)}.` : '',
      noKey.length ? `No section for ${list(noKey)}.` : '',
    ].filter(Boolean).join(' ') || 'Heat no recorded for every section of the lot.',
  });

  const galvShort = short(i.galvanised);
  items.push({ key: 'galv', label: 'Galvanising record', ok: lines.length > 0 && galvShort.length === 0, manual: false, detail: (galvShort.length ? `Galvanised (IN) below lot qty: ${list(galvShort)}.` : 'Galvanising IN covers every mark.') + saleNote });

  if (i.qapApproval) items.push({ key: 'qapApproval', label: 'QAP approved by the client', ok: i.qapApproval.approved, manual: false, detail: i.qapApproval.detail });
  items.push({ key: 'qap', label: 'QAP / type test', ok: i.checkQap, manual: true, detail: i.checkQap ? 'Ticked.' : 'Tick when the QAP / type test reports are ready.' });
  const calOk = i.checkCalibration && !!i.calibrationValidTill && i.calibrationValidTill >= i.today;
  items.push({
    key: 'calibration',
    label: 'Calibration certificates valid',
    ok: calOk,
    manual: true,
    detail: !i.checkCalibration ? 'Tick and give the valid-till date.' : !i.calibrationValidTill ? 'Valid-till date missing.' : calOk ? `Valid till ${i.calibrationValidTill}.` : `Expired on ${i.calibrationValidTill}.`,
  });
  if (i.packingListNo) items.push({ key: 'packing', label: 'Packing list', ok: true, manual: false, detail: `Packing / weight list ${i.packingListNo}.` });
  else items.push({ key: 'packing', label: 'Packing list', ok: i.checkPacking, manual: true, detail: i.checkPacking ? 'Ticked.' : 'Make the packing list (Packing & Weight Lists) or tick when ready.' });
  if (i.noticeProblem !== undefined) {
    items.push({ key: 'notice', label: 'QAP 8.1 notice (3 working days)', ok: i.noticeProblem === null, manual: false, detail: i.noticeProblem ?? 'Enough notice before the proposed inspection date.' });
  }
  return items;
}

/**
 * Approval gate: every item green, or an Admin override with a remark. Returns the problem as text,
 * or null when the call may be approved / sent.
 */
export function approvalBlock(items: CheckItem[], override: { isAdmin: boolean; note: string | null | undefined }): string | null {
  const red = items.filter((c) => !c.ok);
  if (!red.length) return null;
  if (items.find((c) => c.key === 'lines' && !c.ok)) return 'The lot has no marks with inspection qty.';
  if (override.isAdmin && (override.note ?? '').trim().length >= 5) return null;
  return `Checklist not complete: ${red.map((c) => c.label).join('; ')}. ${override.isAdmin ? 'Give an override remark (5+ characters) to approve anyway.' : 'An Admin can approve with an override remark.'}`;
}

/** Always in cc of an inspection call and its reminders (Puja 28-11-2026): Soumitra and Puja; the raiser is added too. */
export const FIXED_CC = ['techsupport@laserpowerinfra.com', 'puja.agarwal@laserpowerinfra.com'] as const;

/** Fields a non-Admin (factory) may change on a call: inspection date, lot qty, contact person. */
export const FACTORY_EDITABLE = ['proposedDate', 'contactPerson', 'contactMobile', 'lines'] as const;

/** Reminder due for a SENT call with no date confirmed: 1st at 3 days, 2nd at 7 days. */
export function reminderDue(sentDays: number, remindersSent: number): 1 | 2 | null {
  if (sentDays >= 7 && remindersSent < 2) return 2;
  if (sentDays >= 3 && remindersSent < 1) return 1;
  return null;
}

/** Split "a@x.com; b@y.com, c@z" into clean addresses. */
export function splitEmails(s: string | null | undefined): string[] {
  return String(s ?? '')
    .split(/[;,\s]+/)
    .map((x) => x.trim())
    .filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
}
