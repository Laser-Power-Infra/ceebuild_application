// Lab & Instruments master (spec 7B, extends the F-09 register): type-specific specs, calibration certificate
// values checked against the specs, due-date trigger with a lead time. Pure module.

export interface SpecField {
  key: string;
  label: string;
  unit?: string;
  /** MIN: certificate value must be ≥ the required spec (range, capacity). MAX: ≤ (least count, error). EQ: same text. */
  rule: 'MIN' | 'MAX' | 'EQ';
}

export type CertCheck = 'OK' | 'MISMATCH' | 'INCOMPLETE';

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/,/g, '').replace(/[^\d.+-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** Parse the instrument type's spec_fields JSON safely. */
export function parseSpecFields(v: unknown): SpecField[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {}))
    .filter((x) => typeof x.key === 'string' && x.key)
    .map((x) => ({ key: String(x.key), label: String(x.label ?? x.key), unit: x.unit ? String(x.unit) : undefined, rule: (['MIN', 'MAX', 'EQ'].includes(String(x.rule)) ? String(x.rule) : 'EQ') as SpecField['rule'] }));
}

/**
 * Certificate validated against the specs: each required spec of the type must be on the certificate and meet
 * the rule. A spec with no required value is not judged. Missing certificate value = INCOMPLETE.
 */
export function validateCertificate(fields: SpecField[], required: Record<string, unknown>, cert: Record<string, unknown>): { status: CertCheck; notes: string[] } {
  const notes: string[] = [];
  let incomplete = false;
  let mismatch = false;
  for (const f of fields) {
    const req = required[f.key];
    if (req === null || req === undefined || String(req).trim() === '') continue;
    const got = cert[f.key];
    const u = f.unit ? ` ${f.unit}` : '';
    if (got === null || got === undefined || String(got).trim() === '') {
      incomplete = true;
      notes.push(`${f.label}: not on the certificate (required ${req}${u})`);
      continue;
    }
    if (f.rule === 'EQ') {
      if (String(got).trim().toUpperCase() !== String(req).trim().toUpperCase()) {
        mismatch = true;
        notes.push(`${f.label}: certificate ${got}, required ${req}`);
      }
      continue;
    }
    const r = num(req);
    const g = num(got);
    if (r === null || g === null) {
      incomplete = true;
      notes.push(`${f.label}: not a number (${got} / ${req})`);
      continue;
    }
    if (f.rule === 'MIN' && g < r) {
      mismatch = true;
      notes.push(`${f.label}: certificate ${g}${u} is below the required ${r}${u}`);
    }
    if (f.rule === 'MAX' && g > r) {
      mismatch = true;
      notes.push(`${f.label}: certificate ${g}${u} is more than the allowed ${r}${u}`);
    }
  }
  return { status: mismatch ? 'MISMATCH' : incomplete ? 'INCOMPLETE' : 'OK', notes };
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Due date = calibration date + interval months (same day of month). */
export function nextDueDate(calibrationDate: string, intervalMonths: number): string {
  const d = new Date(`${calibrationDate}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + intervalMonths);
  return d.toISOString().slice(0, 10);
}

/** Due-date trigger: alert from (due − lead days); OVERDUE after the due date. */
export function calibrationTrigger(dueDate: string | null, leadDays: number, today: string): { state: 'NO_DATE' | 'OK' | 'DUE_SOON' | 'OVERDUE'; alertFrom: string | null; daysLeft: number | null } {
  if (!dueDate) return { state: 'NO_DATE', alertFrom: null, daysLeft: null };
  const alertFrom = addDays(dueDate, -Math.max(0, leadDays));
  const daysLeft = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (dueDate < today) return { state: 'OVERDUE', alertFrom, daysLeft };
  if (today >= alertFrom) return { state: 'DUE_SOON', alertFrom, daysLeft };
  return { state: 'OK', alertFrom, daysLeft };
}

/** Instruments for the "calibrated instruments used" block of a test report: approved, in use, in calibration on the date. */
export function calibratedOn<T extends { active: boolean; approvalStatus?: string | null; dueDate: string | null }>(rows: T[], onDate: string): T[] {
  return rows.filter((r) => r.active && (r.approvalStatus ?? 'APPROVED') === 'APPROVED' && !!r.dueDate && r.dueDate >= onDate);
}
