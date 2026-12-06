// Power BI export files loaded like the legacy data (Puja 06-12-2026: "same jo humne legacy data ka kia iska bhi krna h,
// ensure koi data agr already legacy data m tha to overlook krna, duplicate ni"). Pure – tests/pbiOverlap.test.ts.
//
// * PO / Indent details -> erp_po_lines / erp_indent_lines (the 25-11 seed). A row is skipped when the same row is
//   there (content hash) and ALSO when the same PO / indent line is there with other running figures (GRN qty, PO qty,
//   balance): loading it would count the line twice (every reader sums the lines). Those are reported, not loaded.
// * Progress Report -> legacy store S11 "Progress Report" (lg_row, append by key). A job-card line already in the
//   migrated planning register (register_lines: planning no + BOM sl no + mark) is skipped.

import { markKey, poKey, splitPoCell } from '../register/transform';

/** Power BI's own footer rows ("Total", "No filters applied", "Applied filters: …"). */
export const isPbiFooter = (first: unknown) => /^(Total|No filters applied|Applied filters)/i.test(String(first ?? '').trim());

/** A cell as text, like the Power BI API gives it: dates as yyyy-mm-dd (India date), numbers as written. */
export function pbiCellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    const ist = new Date(v.getTime() + 330 * 60_000);
    const d = ist.toISOString();
    return d.slice(11, 19) === '00:00:00' ? d.slice(0, 10) : `${d.slice(0, 10)} ${d.slice(11, 19)}`;
  }
  return String(v).trim();
}

const n3 = (v: unknown) => (v === null || v === undefined || v === '' ? '' : (Math.round(Number(v) * 1000) / 1000).toString());
const n4 = (v: unknown) => (v === null || v === undefined || v === '' ? '' : (Math.round(Number(v) * 10000) / 10000).toString());
const t = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

export type ErpSourceKind = 'PO' | 'INDENT';
/** Fields of an ERP line (as mapped by the ERP import). */
export type ErpLine = Record<string, unknown>;

/** The line itself, without its running figures (GRN qty / PO qty / balances change from pull to pull). */
export function erpLineKey(source: ErpSourceKind, d: ErpLine): string {
  return source === 'PO'
    ? [t(d.poNo), t(d.itemName), t(d.uom), n4(d.rate), n3(d.poQty), day(d.orderDate)].join('|')
    : [t(d.indentNo), t(d.itemName), t(d.uom), n3(d.indentQty), day(d.requireDate), t(d.deliverySch)].join('|');
}
/** The running figures of a line (what may differ between two pulls of the same line). */
export function erpRunning(source: ErpSourceKind, d: ErpLine): string {
  return source === 'PO' ? `GRN ${n3(d.grnQty) || '–'}, bal ${n3(d.balToGrn) || '–'}` : `PO qty ${n3(d.poQty) || '–'}, bal ${n3(d.balToPo) || '–'}`;
}

export interface ErpPlanRow {
  row: number;
  hash: string;
  d: ErpLine;
}
export interface ErpOverlap {
  load: ErpPlanRow[];
  same: number;
  changed: { row: number; line: string; was: string; now: string }[];
}

/**
 * Which rows of a pull to load: not when the content hash is there (same row), not when the same line is there
 * with other running figures (changed – reported). Repeated identical lines count by occurrence.
 */
export function planErpOverlap(source: ErpSourceKind, rows: ErpPlanRow[], existingHashes: Set<string>, existingLines: Map<string, string[]>): ErpOverlap {
  const out: ErpOverlap = { load: [], same: 0, changed: [] };
  const used = new Map<string, number>();
  for (const r of rows) {
    if (existingHashes.has(r.hash)) {
      out.same++;
      const k = erpLineKey(source, r.d);
      used.set(k, (used.get(k) ?? 0) + 1);
      continue;
    }
    const k = erpLineKey(source, r.d);
    const had = existingLines.get(k) ?? [];
    const n = used.get(k) ?? 0;
    if (n < had.length) {
      used.set(k, n + 1);
      out.changed.push({ row: r.row, line: k, was: had[n], now: erpRunning(source, r.d) });
      continue;
    }
    out.load.push(r);
  }
  return out;
}

/** Register match key of a job-card line: planning no + BOM sl no + mark (the PO cell is written in many ways). */
export const progressKey = (planningNo: unknown, bomSlNo: unknown, mark: unknown) => [t(planningNo), String(bomSlNo ?? '').trim().replace(/\.0+$/, ''), markKey(String(mark ?? ''))].join('|');
/** PO keys of a Progress Report PO cell (multi-PO cells split like the register). */
export const progressPoKeys = (cell: unknown) => splitPoCell(String(cell ?? '')).map(poKey);

export interface ProgressPlan {
  load: number[];
  inRegister: { row: number; key: string; poMatches: boolean }[];
}
/** Rows (indexes) of the Progress Report not yet in the migrated register; the others are skipped and listed. */
export function planProgressOverlap(rows: { planning: unknown; po: unknown; bomSl: unknown; mark: unknown }[], register: Map<string, Set<string>>): ProgressPlan {
  const out: ProgressPlan = { load: [], inRegister: [] };
  rows.forEach((r, i) => {
    const k = progressKey(r.planning, r.bomSl, r.mark);
    const pos = register.get(k);
    if (pos) out.inRegister.push({ row: i + 1, key: k, poMatches: progressPoKeys(r.po).some((p) => pos.has(p)) });
    else out.load.push(i);
  });
  return out;
}

// ---------------------------------------------------------------- completing the app's register from the Progress Report
// Puja 06-12-2026: "jo entries app m entry krne se complete hota h app ka data usko entry krk complete kro lekin remark m
// legacy mark krdena". A register line gets only what it lacks (blank / "TBC" from #N/A); a value it has is never
// overwritten (differences are reported). Every filled line carries the flag LEGACY_PBI_0612 and its old values.

export const PBI_TAG = 'LEGACY_PBI_0612';
export const PBI_LABEL = 'Legacy – Power BI Progress Report export 06-12-2026';
export const PBI_SOURCE = 'PBI_0612';

type Qty = { nos: number | null | 'TBC'; kg: number | null | 'TBC' };
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
};
const dateOf = (v: unknown): string | null => {
  const s = v instanceof Date ? pbiCellText(v) : String(v ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
const textOf = (v: unknown) => {
  const s = String(v ?? '').trim();
  return s ? s : null;
};

/** Process done (register keys) from the Progress Report: job card returned, segregation, sale. */
const PROCESS_FROM: [string, string, string | null][] = [
  ['JOB_RETURNED', 'JOB RET(NOS)', 'JOB RETURNED(KG)'],
  ['SEGREGATION', 'SEG (NOS)', null],
  ['SALE', 'SALE (NOS)', null],
];
/** Job work out / in (register keys). */
const JOBWORK_FROM: [string, string, string | null][] = [
  ['JOB_OUT', 'JOB_OUT(NOS)', 'JOB_OUT(KG)'],
  ['JOB_IN', 'JOB_IN(NOS)', 'JOB_IN(KG)'],
  ['ANL_OUT', 'ANIL_OUT (NOS)', 'ANIL OUT (KG)'],
  ['GAL_OUT', 'GAL_OUT_FINAL_(NOS)', 'GAL OUT FINAL QTY(KG)'],
  ['GAL_IN', 'GAL_IN_(NOS)', null],
  ['REGI_OUT', 'REGI_OUT(NOS)', 'REGI_OUT(KG)'],
  ['REGI_IN', 'REGI_IN(NOS)', 'REGI_IN(KG)'],
];

export interface PbiRegisterValues {
  planningNo: string;
  poCell: string;
  project: string | null;
  itemDescription: string | null;
  memberDescription: string | null;
  markNo: string | null;
  rmType: string | null;
  section: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
  bomSlNo: string | null;
  reqNos: number | null;
  reqKg: number | null;
  indentRaw: string | null;
  rmOrderQty: number | null;
  rmOrderLengthMm: number | null;
  rmReceivedQty: number | null;
  jobAllocatedDate: string | null;
  jobActualReturnDate: string | null;
  processDone: Record<string, Qty>;
  jobWork: Record<string, Qty>;
  drawingUrl: string | null;
}

/** One Progress Report row (object keyed by the export's column names) -> register values. */
export function progressValues(r: Record<string, unknown>): PbiRegisterValues {
  const map = (from: [string, string, string | null][]) => {
    const o: Record<string, Qty> = {};
    for (const [k, nc, kc] of from) {
      const q = { nos: num(r[nc]), kg: kc ? num(r[kc]) : null };
      if (q.nos !== null || q.kg !== null) o[k] = q;
    }
    return o;
  };
  return {
    planningNo: String(r['PLANING NO'] ?? '').trim(),
    poCell: String(r['PARTY PO NO'] ?? '').trim(),
    project: textOf(r['PROJECT_DETAILS']),
    itemDescription: textOf(r['Item Description']),
    memberDescription: textOf(r['Member Desc']),
    markNo: textOf(r['Drg Mark No']),
    rmType: textOf(r['RM TYPE']),
    section: textOf(r['Section']),
    lengthMm: num(r['Length mm']),
    unitWtKg: num(r['Unit Wt per Pc']),
    bomSlNo: textOf(r['BOM SLNO'])?.replace(/\.0+$/, '') ?? null,
    reqNos: num(r['BOM QTY(NOS)']),
    reqKg: num(r['BOM_QTY(KG)']),
    indentRaw: textOf(r['INDENT NO']),
    rmOrderQty: num(r['RM ORDER QTY']),
    rmOrderLengthMm: num(r['RM ORDER LENGTH']),
    rmReceivedQty: num(r['RM RECEIVED QTY']),
    jobAllocatedDate: dateOf(r['JOB_ISSUE_DATE']),
    jobActualReturnDate: dateOf(r['JOB RETURN DATE']),
    processDone: map(PROCESS_FROM),
    jobWork: map(JOBWORK_FROM),
    drawingUrl: textOf(r['FINAL DRAWING ATTACH']),
  };
}

/** Register fields the Progress Report can complete (scalar ones). */
export const FILLABLE = ['rmOrderQty', 'rmOrderLengthMm', 'rmReceivedQty', 'jobAllocatedDate', 'jobActualReturnDate', 'drawingUrl'] as const;
export type Fillable = (typeof FILLABLE)[number];

const hasTbc = (q: unknown) => !!q && typeof q === 'object' && Object.values(q as object).some((x) => x === 'TBC');
const blank = (v: unknown) => v === null || v === undefined || v === '' || v === 'TBC';
const same = (a: unknown, b: unknown) => (typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : String(a ?? '') === String(b ?? ''));

export interface RegisterNow {
  rmOrderQty: number | null;
  rmOrderLengthMm: number | null;
  rmReceivedQty: number | null;
  jobAllocatedDate: string | null;
  jobActualReturnDate: string | null;
  drawingUrl: string | null;
  indentKind: string;
  processDone: Record<string, Qty> | null;
  jobWork: Record<string, Qty> | null;
}
export interface FillPlan {
  /** Fields to write (only blanks / TBC). */
  set: Partial<Record<Fillable, number | string>> & { processDone?: Record<string, Qty>; jobWork?: Record<string, Qty>; indentRaw?: string };
  /** Old values of what is written (kept on the line). */
  was: Record<string, unknown>;
  /** Fields where the register has a value and Power BI another (not overwritten, reported). */
  differs: { field: string; register: unknown; powerBi: unknown }[];
}

/** What the Progress Report adds to one register line: blanks and TBC only, never over a value. */
export function fillPlan(now: RegisterNow, p: PbiRegisterValues): FillPlan {
  const out: FillPlan = { set: {}, was: {}, differs: [] };
  for (const f of FILLABLE) {
    const v = p[f];
    if (v === null) continue;
    if (blank(now[f])) {
      (out.set as Record<string, unknown>)[f] = v;
      out.was[f] = now[f] ?? null;
    } else if (!same(now[f], v)) out.differs.push({ field: f, register: now[f], powerBi: v });
  }
  if (now.indentKind === 'NONE' && p.indentRaw) {
    out.set.indentRaw = p.indentRaw;
    out.was.indent = null;
  }
  for (const k of ['processDone', 'jobWork'] as const) {
    const cur = { ...(now[k] ?? {}) };
    let changed = false;
    for (const [key, q] of Object.entries(p[k])) {
      const c = cur[key];
      if (!c || hasTbc(c)) {
        cur[key] = q;
        changed = true;
      } else if (!same(c.nos, q.nos)) out.differs.push({ field: `${k}.${key}`, register: c.nos, powerBi: q.nos });
    }
    if (changed) {
      out.set[k] = cur;
      out.was[k] = now[k] ?? null;
    }
  }
  return out;
}
