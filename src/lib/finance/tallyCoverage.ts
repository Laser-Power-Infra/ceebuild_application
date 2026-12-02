// "Tally data coverage" (02-12-2026 r2): per report – loaded or not, and why. Pure (tested in tests/tallySyncMap.test.ts).
import { TALLY_FROM_DATE } from './tally';

export type CoverageState = 'OK' | 'PARTIAL' | 'MISSING';
export interface CoverageInput {
  code: string;
  spec: string;
  kind: 'VOUCHER' | 'SNAPSHOT' | 'MASTER' | string;
  rows: number;
  from: string | null;
  to: string | null;
  lastRun: { at: string; rowsIn: number } | null;
}
export interface CoverageNote {
  reportCode: string;
  note: string;
  notUsedInTally: boolean;
}

export const dmy = (ymd: string | null | undefined) => (ymd ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : '');

/**
 * State + reasons of one report. MISSING = no rows (reason: the note for the report, else what the last load
 * found, else "not loaded yet"); PARTIAL = voucher rows start after the month of 01-04-2025.
 */
export function coverageOf(r: CoverageInput, notes: CoverageNote[]): { state: CoverageState; reasons: string[]; notUsedInTally: boolean } {
  const own = notes.filter((n) => n.reportCode === r.code); // notes are keyed by the app code
  const all = notes.find((n) => n.reportCode === 'ALL');
  const reasons: string[] = own.map((n) => n.note);
  const notUsedInTally = own.some((n) => n.notUsedInTally);
  if (r.rows === 0) {
    if (!reasons.length) {
      if (r.lastRun) reasons.push(`Last load (${dmy(r.lastRun.at.slice(0, 10))}) found ${r.lastRun.rowsIn} rows in the Tally sync DB.`);
      else reasons.push('Not loaded yet – run scripts/tally_from_sqlite.ts <ceebuild_tally.db> --apply (or the n8n Tally import).');
    }
    return { state: 'MISSING', reasons, notUsedInTally };
  }
  if (r.kind === 'VOUCHER' && r.from && r.from.slice(0, 7) > TALLY_FROM_DATE.slice(0, 7)) {
    reasons.unshift(`No vouchers before ${dmy(r.from)} (required from ${dmy(TALLY_FROM_DATE)}).`);
    if (all) reasons.push(all.note);
    return { state: 'PARTIAL', reasons, notUsedInTally };
  }
  return { state: 'OK', reasons, notUsedInTally };
}
