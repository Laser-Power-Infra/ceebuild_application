// Legacy load steps 8–13 (Puja 30-11 "past data – COMPLETE mapping"): pure rules used to build the
// history tables (lg_order, lg_planning*, lg_indent*, lg_job_card, lg_movement_link, lg_dispatch,
// lg_production_progress, lg_inspection_flag, lg_jw_opening_balance) from the as-is legacy rows.
// No DB, no file I/O – tests/legacyHistory.test.ts.

import { parseLegacyDate, daysBetween } from './diffRules';
import { legacyNum } from './sectionWeights';

// ------------------------------------------------------------------ PO refs (step 8)

const PO_CODE = /^[A-Z0-9]{4,8}-\d{3,5}$/i;
const NO_PO = /^(|0|-|#N\/A|NA|N\/A|\(PO NOT ENTERED\)|PO NOT ENTERED)$/i;

/** Match key for a PO (same as orders.po_number matching in the register import): upper case, no spaces. */
export const poKey = (po: string) => po.toUpperCase().replace(/\s+/g, '');

/**
 * PO refs in one legacy cell. A cell holding several POs (tab 21 / 30 / S4 "BA26Y-00001\nBD26Y-00001",
 * "NC26Y-00008/NC26Y-00016") is split only when every token is a PO code; anything else is one ref, kept
 * as written (single spaces). Blank, "0", "(PO not entered)" -> no PO.
 */
export function splitPoRefs(raw: string | null | undefined): string[] {
  const s = String(raw ?? '').trim();
  if (NO_PO.test(s)) return [];
  const tokens = s.split(/[\n@/,;]+/).map((t) => t.trim()).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => PO_CODE.test(t))) return [...new Set(tokens.map((t) => t.toUpperCase()))];
  return [s.replace(/\s+/g, ' ')];
}

/** The ref is not a PO number (mail ref, LOA by mail, several numbers in one ref, stock note). */
export const isPoNumber = (po: string) => !/@|<|MAIL|LOA|SHORT ?LISTED|PLANING|STOCK|,/i.test(po);

/**
 * Order label per CLAUDE.md: Laser POs show (State – project) in brackets; other clients just the PO.
 * Missing state is shown as "State missing" so it is never silently dropped.
 */
export function orderLabel(po: string, client: string | null, state: string | null, project: string | null): string {
  if (!client || !/^Laser Power/i.test(client)) return po;
  const st = state || 'State missing';
  return project ? `${po} (${st} – ${project})` : `${po} (${st})`;
}

export type LinkStatus = 'LINKED_APP_ORDER' | 'LEGACY_ONLY';
/** A PO already in the app is linked (never a second order); otherwise it is a legacy-only past order. */
export const linkStatus = (appOrderId: number | null | undefined): LinkStatus => (appOrderId ? 'LINKED_APP_ORDER' : 'LEGACY_ONLY');

// ------------------------------------------------------------------ dispatch (step 13)

export type DispatchStatus = 'MATCHED_APP_ORDER' | 'MATCHED_PAST_ORDER' | 'PO_TO_BE_UPDATED';

/**
 * Dispatch line status: matched to the order of its own PO (app order first, else the legacy past
 * order); no PO on the line -> "PO to be updated" (the planning line's PO is only shown as a suggestion,
 * never filled in).
 */
export function dispatchStatus(poRefs: string[], appOrderId: number | null, lgOrderId: number | null): DispatchStatus {
  if (!poRefs.length) return 'PO_TO_BE_UPDATED';
  if (appOrderId) return 'MATCHED_APP_ORDER';
  if (lgOrderId) return 'MATCHED_PAST_ORDER';
  return 'PO_TO_BE_UPDATED';
}

// ------------------------------------------------------------------ movements (step 11)

export type MoveType = 'ANIL OUT' | 'ANIL IN' | 'GAL OUT' | 'GAL IN' | 'RE-GI OUT' | 'RE-GI IN' | 'JOB OUT' | 'JOB IN' | 'SEGREGATION' | 'SALE' | 'OTHER';

/** S1 material_out_purpose -> movement type; direction OUT (to party / customer) or IN (back). */
export function moveType(purpose: string): { type: MoveType; process: string | null; direction: 'OUT' | 'IN' | null } {
  const p = purpose.toUpperCase().replace(/\s+/g, ' ').trim();
  const table: [RegExp, MoveType, string | null, 'OUT' | 'IN' | null][] = [
    [/^RE-?GI OUT$/, 'RE-GI OUT', 'RE-GALVANISING', 'OUT'],
    [/^RE-?GI IN$/, 'RE-GI IN', 'RE-GALVANISING', 'IN'],
    [/^GAL OUT$/, 'GAL OUT', 'GALVANISING', 'OUT'],
    [/^GAL IN$/, 'GAL IN', 'GALVANISING', 'IN'],
    // "ANIL" in the old sheets = annealing (user 05-12-2026).
    [/^ANIL OUT$/, 'ANIL OUT', 'ANNEALING', 'OUT'],
    [/^ANIL IN$/, 'ANIL IN', 'ANNEALING', 'IN'],
    [/^JOB OUT$/, 'JOB OUT', 'JOB WORK', 'OUT'],
    [/^JOB IN$/, 'JOB IN', 'JOB WORK', 'IN'],
    [/^SEGREGATION$/, 'SEGREGATION', null, null],
    [/^SALE$/, 'SALE', null, 'OUT'],
  ];
  for (const [re, type, process, direction] of table) if (re.test(p)) return { type, process, direction };
  return { type: 'OTHER', process: null, direction: null };
}

/** New-logic kg of a movement = pcs x standard unit weight (null when the item has no standard weight). */
export const stdKg = (pcs: number | null, stdUnitWt: number | null) => (pcs === null || stdUnitWt === null ? null : Math.round(pcs * stdUnitWt * 1000) / 1000);

// ------------------------------------------------------------------ job-work opening balance (tab 17)

export type BalanceDecision = { load: true; status: 'PROVISIONAL' } | { load: false; reason: string };

/**
 * Mark-wise job-work balance as on 20-11-2026: positive -> loaded "Provisional" until physically
 * confirmed; negative (more back than sent) -> NOT loaded, listed as an exception; zero -> nothing open.
 */
export function openingBalanceDecision(pcs: number | null, kg: number | null): BalanceDecision {
  if (pcs === null && kg === null) return { load: false, reason: 'Balance not a number' };
  if ((pcs ?? 0) < 0 || (kg ?? 0) < -0.0005) return { load: false, reason: 'Negative balance – more received back than sent (not loaded, to check physically)' };
  if ((pcs ?? 0) === 0 && Math.abs(kg ?? 0) < 0.0005) return { load: false, reason: 'Zero balance – nothing open' };
  return { load: true, status: 'PROVISIONAL' };
}

// ------------------------------------------------------------------ job cards (step 10)

export type JobCardStatus = 'RETURNED' | 'RETURNED_LATE' | 'OPEN' | 'OPEN_PAST_TARGET' | 'NOT_DATED';

/** Job card status as of the snapshot date: returned (on time / late) or open (within / past target). */
export function jobCardStatus(issue: string | null, target: string | null, returned: string | null, asOf: string) {
  const turnaround = issue && returned ? daysBetween(issue, returned) : null;
  if (returned) {
    const late = target ? Math.max(0, daysBetween(target, returned)) : null;
    return { status: (late ? 'RETURNED_LATE' : 'RETURNED') as JobCardStatus, turnaroundDays: turnaround, lateDays: late };
  }
  if (!issue && !target) return { status: 'NOT_DATED' as JobCardStatus, turnaroundDays: null, lateDays: null };
  if (target && target < asOf) return { status: 'OPEN_PAST_TARGET' as JobCardStatus, turnaroundDays: null, lateDays: daysBetween(target, asOf) };
  return { status: 'OPEN' as JobCardStatus, turnaroundDays: null, lateDays: null };
}

// ------------------------------------------------------------------ indent / stock category (step 9)

export type StockCategory = 'INDENT' | 'OLD STOCK' | 'OLD RM' | 'HOLD' | 'OTHER' | 'NONE';

/** S4 INDENT NO: "CIND158/25-26" -> indent; OLD STOCK / OLD RM / HOLD = stock category; blank = none. */
export function indentRef(raw: string | null | undefined): { category: StockCategory; indentNo: string | null; note: string | null } {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s || /^#/.test(s)) return { category: 'NONE', indentNo: null, note: s || null };
  const m = s.match(/^(CIND\s*\d+[A-Z]?(?:\/\d{2}-\d{2})?)\s*(.*)$/i);
  if (m) return { category: 'INDENT', indentNo: m[1].replace(/\s+/g, '').toUpperCase(), note: m[2].replace(/^[(\s-]+|[)\s]+$/g, '') || null };
  if (/HOLD/i.test(s)) return { category: 'HOLD', indentNo: null, note: s };
  if (/OLD[ _-]?RM/i.test(s)) return { category: 'OLD RM', indentNo: null, note: s };
  if (/STOCK/i.test(s)) return { category: 'OLD STOCK', indentNo: null, note: s };
  return { category: 'OTHER', indentNo: null, note: s };
}

// ------------------------------------------------------------------ production / inspection (12, 13)

/** S4 process columns (pcs block, then the kg block repeats the names: "CUTTING (2)" in the view). */
export const PROCESS_STEPS = ['CUTTING', 'PUNCHING', 'BENDING', 'WELDING', 'NOTCHING', 'MARKING', 'THEAREDING', 'PACKING', 'DRILLING', 'HIT BENDING'] as const;
/** Process steps that have a kg column in the second block (DRILLING / HIT BENDING have pcs only). */
export const PROCESS_KG = new Set(['CUTTING', 'PUNCHING', 'BENDING', 'WELDING', 'NOTCHING', 'MARKING', 'THEAREDING', 'PACKING']);
export const processLabel = (p: string) => (p === 'THEAREDING' ? 'THREADING' : p);

/** A legacy quantity cell: number, "TBC" for a sheet error (#N/A, #REF!), null when blank. */
export function qtyCell(raw: string | null | undefined): number | 'TBC' | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^#/.test(s)) return 'TBC';
  return legacyNum(s);
}

/** S4 inspection / DI flag: Y -> YES, "INSP NOT REQUIRED" -> NOT_REQUIRED, blank -> null, other -> TBC. */
export function flagCell(raw: string | null | undefined): 'YES' | 'NOT_REQUIRED' | 'TBC' | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^(Y|YES|DONE)$/i.test(s)) return 'YES';
  if (/NOT REQUIRED/i.test(s)) return 'NOT_REQUIRED';
  return 'TBC';
}

export { parseLegacyDate };
