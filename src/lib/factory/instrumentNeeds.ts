// Required lab instruments (Fix 22, Puja 06-12-2026): the list of instruments the QA checks need, pre-populated from
// the QA check lines (qa_check_lines) and the post-galvanising tests, each with its required spec (range / least
// count …, editable master lab_instrument_needs). Satya marks each as available with the instrument (make, serial,
// range, calibration); a missing or not-matching instrument is "To arrange". Puja approves only spec mismatches –
// new instruments and calibrations keep their own approval (INSTRUMENT_ADD / INSTRUMENT_CALIBRATION). Pure.

import { validateCertificate, type CertCheck, type SpecField } from './instruments';

export interface CheckLineIn {
  code: string;
  label: string;
  unit: string | null;
  form: string;
  stage: string | null;
  active?: boolean;
}

/** One row of the editable master (lab_instrument_needs). */
export interface NeedMasterRow {
  code: string;
  label: string;
  instrumentType: string;
  /** QA check line codes / post-galvanising test codes this instrument is needed for. */
  checkCodes: string[];
  source: 'CHECK_LINE' | 'POST_GALV';
  requiredSpecs: Record<string, string>;
  requiredText: string | null;
  sortOrder: number;
  active: boolean;
}

/** Post-galvanising tests (QAP 5.4–5.6) that need an instrument of their own; the coating gauge is a check line. */
export const POST_GALV_TESTS: { code: string; label: string }[] = [
  { code: 'PREECE', label: 'Preece test (uniformity of coating)' },
  { code: 'ADHESION', label: 'Adhesion test (knife / pivoted hammer)' },
];

/**
 * Instrument type for a check line nobody has mapped yet (a new check line still shows up as a need, "spec to set"):
 * µm = coating gauge; kg/m = weighing scale; fillet = weld gauge; lengths / fit-up = tape; other mm = vernier.
 */
export function inferInstrumentType(l: Pick<CheckLineIn, 'code' | 'unit' | 'stage' | 'form'>): string {
  const u = String(l.unit ?? '').toLowerCase();
  const c = l.code.toUpperCase();
  if (u.includes('µm') || u.includes('um') || l.form === 'GALVANIZING') return 'DFT_GAUGE';
  if (u.includes('kg')) return 'WEIGH_SCALE';
  if (c.includes('FILLET')) return 'WELD_GAUGE';
  if (c.includes('LEN') || l.stage === 'CUTTING' || l.stage === 'FIT_UP' || c.includes('FITUP')) return 'TAPE';
  if (u === 'mm') return 'VERNIER';
  return 'OTHER';
}

export interface NeedRow {
  code: string;
  label: string;
  instrumentType: string;
  source: 'CHECK_LINE' | 'POST_GALV';
  /** Labels of the checks / tests that need it. */
  checks: string[];
  /** Codes of those checks / tests (stored with an inferred row when it is first marked). */
  checkCodes: string[];
  requiredSpecs: Record<string, string>;
  requiredText: string | null;
  /** No required spec set yet (new check line, not in the master). */
  specToSet: boolean;
  /** Not in the master table yet (built from a check line). */
  inferred: boolean;
}

/**
 * Required instruments: the master rows whose checks are active (or post-galvanising tests), plus one inferred row
 * per instrument type for active check lines not covered by any master row.
 */
export function buildNeeds(lines: CheckLineIn[], master: NeedMasterRow[]): NeedRow[] {
  const active = lines.filter((l) => l.active !== false);
  const byCode = new Map(active.map((l) => [l.code.toUpperCase(), l]));
  const galv = new Map(POST_GALV_TESTS.map((t) => [t.code, t.label]));
  const covered = new Set<string>();
  const out: NeedRow[] = [];
  for (const m of [...master].filter((x) => x.active).sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))) {
    const codes = m.checkCodes.map((c) => c.trim().toUpperCase()).filter(Boolean);
    const checks = codes.map((c) => byCode.get(c)?.label ?? galv.get(c) ?? null).filter((x): x is string => !!x);
    codes.forEach((c) => covered.add(c));
    // A master row whose checks are all switched off is not required now.
    if (codes.length && !checks.length) continue;
    out.push({ code: m.code, label: m.label, instrumentType: m.instrumentType, source: m.source, checks, checkCodes: codes, requiredSpecs: m.requiredSpecs, requiredText: m.requiredText, specToSet: !Object.values(m.requiredSpecs).some((v) => String(v ?? '').trim()), inferred: false });
  }
  const extra = new Map<string, NeedRow>();
  for (const l of active) {
    if (covered.has(l.code.toUpperCase())) continue;
    const type = inferInstrumentType(l);
    const code = `AUTO_${type}`;
    const have = out.find((r) => r.instrumentType === type && !r.inferred);
    if (have) {
      // Same type already required: the new check line uses it too (its spec may need a look).
      have.checks.push(l.label);
      continue;
    }
    const x = extra.get(code) ?? { code, label: `Instrument for: ${l.label}`, instrumentType: type, source: 'CHECK_LINE' as const, checks: [], checkCodes: [], requiredSpecs: {}, requiredText: null, specToSet: true, inferred: true };
    x.checks.push(l.label);
    x.checkCodes.push(l.code.toUpperCase());
    extra.set(code, x);
  }
  return [...out, ...extra.values()];
}

/** Instrument spec values for the comparison: its own specs, else the range / least count typed on the register. */
export function instrumentSpecValues(fields: SpecField[], inst: { specs: Record<string, string>; rangeText: string | null; leastCount: string | null }): Record<string, string> {
  const out: Record<string, string> = { ...inst.specs };
  const rangeKey = fields.find((f) => f.rule === 'MIN')?.key;
  const lcKey = fields.find((f) => /least|resolution|readab/i.test(f.key))?.key;
  if (rangeKey && !String(out[rangeKey] ?? '').trim() && inst.rangeText) {
    // "0-300 mm" / "0 – 1000 µm" = the upper end.
    const nums = String(inst.rangeText).replace(/,/g, '').match(/\d+(\.\d+)?/g);
    if (nums?.length) out[rangeKey] = nums[nums.length - 1];
  }
  if (lcKey && !String(out[lcKey] ?? '').trim() && inst.leastCount) {
    const n = String(inst.leastCount).replace(/,/g, '').match(/\d+(\.\d+)?/);
    if (n) out[lcKey] = n[0];
  }
  return out;
}

/** Instrument spec vs the required spec (same rules as the certificate check: MIN range, MAX least count, EQ). */
export function specCheck(fields: SpecField[], required: Record<string, string>, inst: { specs: Record<string, string>; rangeText: string | null; leastCount: string | null }): { status: CertCheck; notes: string[] } {
  return validateCertificate(fields, required, instrumentSpecValues(fields, inst));
}

export type Availability = 'TO_CHECK' | 'AVAILABLE' | 'NOT_AVAILABLE';
export const AVAILABILITY: Availability[] = ['TO_CHECK', 'AVAILABLE', 'NOT_AVAILABLE'];

export interface NeedStateIn {
  availability: Availability;
  /** Linked instrument, if any. */
  instrument: { approvalStatus: string | null; active: boolean; triggerState: 'NO_DATE' | 'OK' | 'DUE_SOON' | 'OVERDUE' } | null;
  specStatus: CertCheck | null;
  /** Puja's decision on a spec mismatch. */
  specApproval: 'PENDING' | 'APPROVED' | 'REJECTED' | null;
  specToSet: boolean;
}

/**
 * "To arrange" reasons of one required instrument (empty = arranged). A spec mismatch counts only until Puja approves
 * it; a new instrument / calibration waiting for Puja keeps it "To arrange" as before (F-09 flag rule).
 */
export function needProblems(s: NeedStateIn): string[] {
  if (s.availability === 'TO_CHECK') return ['Not checked yet – mark available or not'];
  if (s.availability === 'NOT_AVAILABLE') return ['Not available – to arrange'];
  if (!s.instrument) return ['Available, but no instrument picked from the register'];
  const out: string[] = [];
  if (s.instrument.approvalStatus === 'PENDING') out.push('New instrument awaiting Puja');
  else if (s.instrument.approvalStatus === 'REJECTED') out.push('Instrument rejected');
  else if (!s.instrument.active) out.push('Instrument not in use');
  else if (s.instrument.triggerState === 'OVERDUE') out.push('Calibration overdue');
  else if (s.instrument.triggerState === 'NO_DATE') out.push('No calibration date / certificate');
  if (s.specStatus === 'MISMATCH') {
    if (s.specApproval === 'APPROVED') return out;
    out.push(s.specApproval === 'REJECTED' ? 'Spec does not match – rejected by Puja' : s.specApproval === 'PENDING' ? 'Spec does not match – awaiting Puja' : 'Spec does not match – save the marking again to send it to Puja');
  } else if (s.specStatus === 'INCOMPLETE' && !s.specToSet) out.push('Range / least count not entered on the instrument');
  return out;
}

export function needsSummary(rows: { problems: string[] }[]): { required: number; arranged: number; toArrange: number } {
  const toArrange = rows.filter((r) => r.problems.length).length;
  return { required: rows.length, arranged: rows.length - toArrange, toArrange };
}

/** Plain-words required spec, e.g. "Range ≥ 300 mm · Least count ≤ 0.02 mm". */
export function requiredSpecText(fields: SpecField[], req: Record<string, string>, text: string | null): string {
  const parts = fields
    .filter((f) => String(req[f.key] ?? '').trim())
    .map((f) => `${f.label} ${f.rule === 'MIN' ? '≥' : f.rule === 'MAX' ? '≤' : '='} ${req[f.key]}${f.unit ? ` ${f.unit}` : ''}`);
  return [parts.join(' · '), text ?? ''].filter(Boolean).join(' – ') || 'Spec to set';
}
