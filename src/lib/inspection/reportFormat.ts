// Joint Inspection Report set in the format accepted earlier (SBPDCL / AYCL 18-08-2026, UPCL 02-12-2026, WBSEDCL 15-10-2026).
// Pure. The wording is the old report's; a result is worded only after it is entered from the inspection – never pre-filled.
export const REPORT_FIELDS = [
  ['customer', 'Customer'],
  ['contractor', 'Contractor'],
  ['project', 'Project'],
  ['noaNo', 'NOA / LOA no. and date'],
  ['inspectionRef', 'Inspection ref. no. and date'],
  ['authorizationNo', 'Authorisation letter no.'],
  ['officer', 'Name of inspecting officer'],
  ['officerOrg', 'Inspecting officer: designation / organisation'],
  ['inspectionDate', 'Date of inspection'],
  ['offerDate', 'Date of site offer'],
  ['testReference', 'Test reference (approved drawings, IS)'],
  ['routineDate', 'Routine test date'],
  ['zincMicron', 'Zinc coating found, micron (Elcometer)'],
  ['zincUniformity', 'Zinc uniformity found (IS 2633)'],
  ['sealing', 'Sealing detail'],
  ['deviation', 'Deviation, if any'],
] as const;
export type ReportField = (typeof REPORT_FIELDS)[number][0];
export const RESULT_KEYS = ['visual', 'dimension', 'weight', 'mechanical'] as const;
export type ResultKey = (typeof RESULT_KEYS)[number];

export interface ReportMaterial {
  name: string;
  orderId: number;
  unit: string;
  callQty: number;
  /** Sets of the whole order (the BOM is for these); empty = callQty. */
  orderQty?: number;
  /** Marks of this material; empty = every other mark of the order. */
  marks?: string[];
  poType?: string;
  /** Marks of the inspection call that belong to another order (sourceOrderId): qty of the call, ready pieces read there. */
  callRows?: { sourceOrderId: number; po: string; markNo: string; description: string; section: string; lengthMm: number; unitWtKg: number; qty: number }[];
  accepted?: number | null;
}
export interface ReportData extends Partial<Record<ReportField, string>> {
  materials?: ReportMaterial[];
  results?: Partial<Record<ResultKey, 'OK'>>;
}

export const RESULT_TEXT: Record<ResultKey, { ref: string; test: string; ok: string }> = {
  visual: { ref: '(a)', test: 'Visual Examination', ok: 'Materials of the offered lot were visually checked for good workmanship and found satisfactory and free from surface defects. Erection marks were checked for each item and found as per BOM (Annexure-I).' },
  dimension: { ref: '(b)', test: 'Dimension Verification', ok: 'Randomly selected samples of each item were verified as per BOM / approved drawings and observed within acceptable tolerance limits. (Report Attached)' },
  weight: { ref: '(c)', test: 'Weighment Verification', ok: 'Randomly selected samples of each item under BOM were verified for weight per metre / length of section / weight per piece and found within tolerance limits. (Report Attached)' },
  mechanical: { ref: '(d)', test: 'Mechanical, Galvanizing & Chemical Analysis', ok: 'Found Satisfactory as per Approved Drawing and IS Specification.' },
};

export interface OfferMark {
  orderId: number;
  markNo: string;
  description: string;
  section: string;
  lengthMm: number | null;
  unitWtKg: number | null;
  bomQty: number;
  offered: number;
}

/** The material a mark belongs to: named marks first, else the order's material without a mark list. */
export function materialOf(m: { orderId: number; markNo: string }, materials: ReportMaterial[]): number {
  const key = m.markNo.trim().toUpperCase();
  const own = materials.findIndex((x) => x.orderId === m.orderId && (x.marks ?? []).some((k) => k.trim().toUpperCase() === key));
  return own >= 0 ? own : materials.findIndex((x) => x.orderId === m.orderId && !(x.marks ?? []).length);
}

/** One inspection call as the scope of the report (Puja 26-12-2026): its marks and pieces, never the whole BOM of the order. */
export function callScope(orderId: number, lines: { markNo: string; inspQty: number; inspKg: number }[]): { material: ReportMaterial; qty: Map<string, number> } | null {
  const qty = new Map<string, number>();
  let kg = 0;
  for (const l of lines) {
    const k = l.markNo.trim().toUpperCase();
    if (!k || !(l.inspQty > 0)) continue;
    qty.set(k, (qty.get(k) ?? 0) + l.inspQty);
    kg += l.inspKg;
  }
  return qty.size ? { material: { name: 'Galvanized Pre-Fabricated Steel items', orderId, unit: 'MT', callQty: Math.round(kg) / 1000, marks: [...qty.keys()] }, qty } : null;
}

/** Qty offered now: MT from the pieces × unit weight; a set / no. unit = complete sets the offered pieces make. */
export function offeredOf(mat: ReportMaterial, marks: OfferMark[]): number {
  if (/^MT$/i.test(mat.unit)) return Math.round(marks.reduce((t, m) => t + m.offered * (m.unitWtKg ?? 0), 0)) / 1000;
  const shares = marks.filter((m) => m.bomQty > 0).map((m) => m.offered / m.bomQty);
  return shares.length ? Math.floor(Math.min(...shares, 1) * (mat.orderQty ?? mat.callQty) + 1e-6) : 0;
}

/** Rows of a material sold per set: only the pieces of the complete sets offered. */
export function rowsOffered(mat: ReportMaterial, marks: OfferMark[]): OfferMark[] {
  if (/^MT$/i.test(mat.unit)) return marks;
  const sets = offeredOf(mat, marks);
  const of = mat.orderQty ?? mat.callQty;
  return of > 0 ? marks.map((m) => ({ ...m, offered: Math.min(m.offered, Math.round((m.bomQty * sets) / of)) })).filter((m) => m.offered > 0) : marks;
}

/** The report is complete once the officer, date, all results, the readings and every accepted qty are entered. */
export function reportMissing(d: ReportData): string[] {
  const out: string[] = [];
  for (const [k, l] of REPORT_FIELDS) if (['noaNo', 'inspectionRef', 'officer', 'inspectionDate', 'zincMicron', 'zincUniformity'].includes(k) && !d[k]?.trim()) out.push(l);
  for (const k of RESULT_KEYS) if (d.results?.[k] !== 'OK') out.push(RESULT_TEXT[k].test);
  if (!d.materials?.length || d.materials.some((m) => m.accepted === null || m.accepted === undefined)) out.push('Quantity accepted');
  return out;
}

/** "86-102" of the readings; one value when all are the same; null without a reading. */
export function micronRange(readings: number[]): string | null {
  const xs = readings.filter((x) => Number.isFinite(x) && x > 0);
  if (!xs.length) return null;
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  return lo === hi ? String(lo) : `${lo}-${hi}`;
}

/** The report as it stands: what is typed on the report page wins, else what is entered elsewhere in the app. */
export function withLive(d: ReportData, live: ReportData): ReportData {
  const out: ReportData = { ...d, results: { ...live.results, ...d.results } };
  for (const [k] of REPORT_FIELDS) out[k] = d[k]?.trim() || live[k];
  return out;
}
