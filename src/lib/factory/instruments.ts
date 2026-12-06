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

// ---------------------------------------------------------------- QC entry flow (Puja 06-12-2026)
// QC enters instruments (one or a table of several); every new instrument and every new calibration of an
// approved instrument waits for Puja's approval (approval_requests INSTRUMENT_ADD / INSTRUMENT_CALIBRATION).
// On approval the instrument is active and the F-09 TO-BE-ARRANGED flag clears by itself (computeFlags).

export interface CalibrationFields {
  calibrationDate: string | null;
  dueDate: string | null;
  agency: string | null;
  /** S3 key of the certificate; a blank new key = the old certificate stays. */
  certKey: string | null;
  certValues: Record<string, string>;
}

const same = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim();

/** True when the calibration part (date, due, agency, certificate, certificate values) of an instrument changes. */
export function calibrationChanged(before: CalibrationFields, after: CalibrationFields): boolean {
  if (!same(before.calibrationDate, after.calibrationDate) || !same(before.dueDate, after.dueDate) || !same(before.agency, after.agency)) return true;
  if (after.certKey && !same(before.certKey, after.certKey)) return true;
  const keys = new Set([...Object.keys(before.certValues ?? {}), ...Object.keys(after.certValues ?? {})]);
  return [...keys].some((k) => !same(before.certValues?.[k], after.certValues?.[k]));
}

export type InstrumentTag = 'ACTIVE' | 'PENDING' | 'DUE' | 'OK' | 'DUE_SOON' | 'EXPIRED' | 'CERT_BAD';

export interface InstrumentState {
  active: boolean;
  approvalStatus: string | null;
  /** calibrationTrigger state. */
  triggerState: 'NO_DATE' | 'OK' | 'DUE_SOON' | 'OVERDUE';
  /** A new calibration of this instrument waits for Puja. */
  calibrationPending?: boolean;
  certCheck?: string | null;
}

/**
 * Drill-down tags of one instrument row. ACTIVE = approved and in use; PENDING = new instrument or new calibration
 * waiting for Puja; DUE = active and calibration due soon, overdue or without a due date.
 */
export function instrumentTags(r: InstrumentState): InstrumentTag[] {
  const approved = (r.approvalStatus ?? 'APPROVED') === 'APPROVED';
  const tags: InstrumentTag[] = [];
  if (approved && r.active) {
    tags.push('ACTIVE');
    if (r.triggerState === 'OK') tags.push('OK');
    else tags.push('DUE', r.triggerState === 'DUE_SOON' ? 'DUE_SOON' : 'EXPIRED');
  }
  if (r.approvalStatus === 'PENDING' || r.calibrationPending) tags.push('PENDING');
  if (r.certCheck === 'MISMATCH' || r.certCheck === 'INCOMPLETE') tags.push('CERT_BAD');
  return tags;
}

/** QC page line "Instruments: N active · M awaiting approval · K calibration due". */
export function instrumentCounts(rows: InstrumentState[]): { active: number; pending: number; due: number } {
  const out = { active: 0, pending: 0, due: 0 };
  for (const r of rows) {
    const t = instrumentTags(r);
    if (t.includes('ACTIVE')) out.active++;
    if (t.includes('PENDING')) out.pending++;
    if (t.includes('DUE')) out.due++;
  }
  return out;
}

/** Bulk entry: a table row with no name and no ID no. is blank (skipped); otherwise both are required. */
export function bulkRowProblem(r: Record<string, unknown>): 'BLANK' | string | null {
  const name = String(r.name ?? '').trim();
  const no = String(r.instrumentNo ?? '').trim();
  if (!name && !no) return 'BLANK';
  if (!name) return 'Instrument name is missing.';
  if (!no) return 'ID / serial no. is missing.';
  return null;
}

/** ID nos. typed twice in one bulk table (upper case). */
export function bulkDuplicateNos(rows: Record<string, unknown>[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const r of rows) {
    const no = String(r.instrumentNo ?? '').trim().toUpperCase();
    if (!no) continue;
    if (seen.has(no)) dup.add(no);
    seen.add(no);
  }
  return [...dup];
}
