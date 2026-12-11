// Production Entry details, split confirmation, "Other / Manual – to be mapped" and Satya's card
// validation (Puja build guide 01-12-2026, messages 1-4). Pure rules, tested in tests/entryDetails.test.ts.
import { isAdminRole } from '@/lib/auth/session';

import { normMarkNo, type EntrySource } from './dailyEntry';

export const SHIFT_CODES = ['A', 'B', 'C'] as const;

export interface EntryHeader {
  /** Production date (YYYY-MM-DD, IST). */
  date: string;
  shift: string;
  operatorName: string | null;
  /** null = take it from the bar of the card (plan line source). */
  materialSource: EntrySource | null;
  /** Who did the work; null = not stated (older / system entries). */
  labourBy: LabourBy | null;
  /** Contractor party (FAB_CONTRACTOR) when labourBy = CONTRACTOR; null = not chosen (server fills the only one). */
  contractorPartyId: number | null;
}

// In-house / contractor labour on every production entry (user 05-12-2026: "against each production entry two
// options to be given: production done by in-house labour or the contractor labour").
export const LABOUR_BY = ['INHOUSE', 'CONTRACTOR'] as const;
export type LabourBy = (typeof LABOUR_BY)[number];
export const LABOUR_LABELS: Record<LabourBy, string> = { INHOUSE: 'In-house labour', CONTRACTOR: 'Contractor labour' };
export const LABOUR_NOT_STATED = 'Not stated';
/** Old work before job cards, booked backwards from the legacy register / Power BI (Puja 06-12-2026): no contractor labour cost. */
export const LABOUR_LEGACY = 'LEGACY';
export const LABOUR_LEGACY_LABEL = 'Legacy – before job cards (no labour cost)';

/** Labour from the form: INHOUSE / CONTRACTOR (anything else = not stated); a contractor only with CONTRACTOR. */
export function parseLabour(i: Record<string, unknown>): { labourBy: LabourBy | null; contractorPartyId: number | null } {
  const v = String(i.labourBy ?? '').trim().toUpperCase().replace(/[\s-]+/g, '');
  const labourBy = v === 'INHOUSE' || v === 'CONTRACTOR' ? (v as LabourBy) : null;
  const id = Number(i.contractorPartyId);
  return { labourBy, contractorPartyId: labourBy === 'CONTRACTOR' && Number.isSafeInteger(id) && id > 0 ? id : null };
}

/**
 * Contractor for a CONTRACTOR entry: the chosen one (must be an active fabrication contractor), else the only active
 * one; several and none chosen = error. INHOUSE / not stated = no contractor. Throws Error with the message to show.
 */
export function resolveContractor(labourBy: LabourBy | null, chosen: number | null, contractors: { id: number; name: string }[]): number | null {
  if (labourBy !== 'CONTRACTOR') return null;
  if (chosen) {
    if (!contractors.some((c) => c.id === chosen)) throw new Error('The contractor chosen is not an active fabrication contractor.');
    return chosen;
  }
  if (contractors.length === 1) return contractors[0].id;
  if (!contractors.length) throw new Error('No active fabrication contractor in the party master (vendor type FAB_CONTRACTOR) – add one, or choose In-house labour.');
  throw new Error('Choose the contractor who did the work.');
}

/** Contractor labour is due on the entry: contractor work, or not stated (older entries – as before). In-house = no. */
export const contractorLabourDue = (labourBy: string | null | undefined) => labourBy !== 'INHOUSE' && labourBy !== LABOUR_LEGACY;

export const labourLabel = (labourBy: string | null | undefined, contractor?: string | null) =>
  labourBy === 'INHOUSE' ? LABOUR_LABELS.INHOUSE : labourBy === LABOUR_LEGACY ? LABOUR_LEGACY_LABEL : labourBy === 'CONTRACTOR' ? `${LABOUR_LABELS.CONTRACTOR}${contractor ? ` – ${contractor}` : ''}` : LABOUR_NOT_STATED;

/**
 * Date (default today, back-entry allowed up to `maxBackDays`, never in the future), shift A / B / C,
 * operator name, material source. Throws Error with the message to show.
 */
/** Earliest production date an entry may carry (`min` of the date box, so the 60-day refusal shows before Save). */
export const ENTRY_MAX_BACK_DAYS = 60;
export function entryMinDate(today: string, maxBackDays = ENTRY_MAX_BACK_DAYS): string {
  return new Date(Date.parse(today) - maxBackDays * 86_400_000).toISOString().slice(0, 10);
}

export function parseEntryHeader(i: Record<string, unknown>, today: string, maxBackDays = ENTRY_MAX_BACK_DAYS): EntryHeader {
  const raw = typeof i.date === 'string' && i.date.trim() ? i.date.trim() : today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) throw new Error('Invalid production date.');
  if (raw > today) throw new Error('Production date cannot be in the future.');
  const back = (Date.parse(today) - Date.parse(raw)) / 86_400_000;
  if (back > maxBackDays) throw new Error(`Production date more than ${maxBackDays} days back – send it as a late entry request (Stage entry › Late entry, with proof).`);
  const shift = String(i.shift ?? 'A').trim().toUpperCase() || 'A';
  if (!(SHIFT_CODES as readonly string[]).includes(shift)) throw new Error('Shift must be A, B or C.');
  const operatorName = String(i.operatorName ?? '').trim().replace(/\s+/g, ' ').slice(0, 100) || null;
  const ms = String(i.materialSource ?? '').trim().toUpperCase();
  const materialSource = ms === 'OLD_STOCK' || ms === 'NEW_BAR' ? (ms as EntrySource) : null;
  return { date: raw, shift, operatorName, materialSource, ...parseLabour(i) };
}

/** Material source from the bar of the plan line ("old stock …", "offcut", "reserved new bar"). */
export function sourceFromBar(planLineSource: string | null | undefined): EntrySource | null {
  const s = String(planLineSource ?? '').toLowerCase();
  if (!s) return null;
  const old = s.includes('old stock') || s.includes('offcut');
  const nw = s.includes('new bar');
  if (old && !nw) return 'OLD_STOCK';
  if (nw && !old) return 'NEW_BAR';
  // Both kinds of bar of the same length on the line: the operator chooses (default old stock first).
  return 'OLD_STOCK';
}

export interface SplitLine {
  key: string;
  markNo: string;
  /** Pieces still to make on the line at this stage. */
  balance: number;
  /** Pieces ready at this stage (previous stage done); null = first stage (bars). */
  ready: number | null;
}

/**
 * Proposed split of one quantity (one cut length) over several marks: lines in the given order
 * (order priority), each up to what it can take now (ready, else balance). Anything left is excess.
 */
export function proposeSplit(total: number, lines: SplitLine[]): { alloc: { key: string; pieces: number }[]; excess: number } {
  let left = Math.max(0, Math.floor(total));
  const alloc = lines.map((l) => {
    const cap = Math.max(0, Math.min(l.balance, l.ready ?? l.balance));
    const take = Math.min(cap, left);
    left -= take;
    return { key: l.key, pieces: take };
  });
  return { alloc, excess: left };
}

/** The confirmed split must add up to the total and use whole pieces only. Returns the error or null. */
export function checkSplit(total: number, alloc: { key: string; pieces: number }[], lines: SplitLine[]): string | null {
  if (!Number.isInteger(total) || total <= 0) return 'Total pieces must be a whole number above 0.';
  if (!alloc.length) return 'No mark in the split.';
  const keys = new Set(lines.map((l) => l.key));
  let sum = 0;
  for (const a of alloc) {
    if (!keys.has(a.key)) return 'The split has a line that is not of this cut length.';
    if (!Number.isInteger(a.pieces) || a.pieces < 0) return 'Pieces per mark must be whole numbers (0 or more).';
    sum += a.pieces;
  }
  if (sum !== total) return `The split adds up to ${sum}, not ${total} – correct the pieces per mark.`;
  return null;
}

export interface OtherIn {
  orderId: number | null;
  manualMarkNo: string | null;
  lengthMm: number | null;
  pieces: number;
  remark: string;
}

/**
 * "Other / Manual – to be mapped": with an order the mark no. and cut length are required (mapped later
 * to a card line / BOM mark); without an order a remark is required (what was it?).
 */
export function checkOther(o: OtherIn): string | null {
  if (!Number.isInteger(o.pieces) || o.pieces <= 0) return 'Pieces must be a whole number above 0.';
  if (o.orderId) {
    if (!normMarkNo(o.manualMarkNo)) return 'Type the mark no. (as on the drawing / BOM).';
    if (!o.lengthMm || o.lengthMm <= 0) return 'Type the cut length (mm).';
    return null;
  }
  if (o.remark.trim().length < 3) return 'Choose the order (and type mark + length), or give a remark of what was made.';
  return null;
}

export interface CardLineCand {
  cardLineId: number;
  orderId: number;
  markNo: string;
  cutLengthMm: number;
  sectionKey: string;
  ops: string[];
  balance: number;
}

/**
 * Card lines a manual entry can be mapped to, best first: same order, operation on the route, then
 * exact mark, mark ending in "-<typed>", same cut length (±1 mm), same section; lines without any
 * match (other order / operation) are left out.
 */
export function rankCardLines<T extends CardLineCand>(e: { orderId: number | null; markNo: string | null; lengthMm: number | null; sectionKey: string | null; operation: string }, lines: T[]): (T & { score: number; why: string })[] {
  const m = normMarkNo(e.markNo);
  return lines
    .filter((l) => (!e.orderId || l.orderId === e.orderId) && l.ops.includes(e.operation))
    .map((l) => {
      const lm = normMarkNo(l.markNo);
      const why: string[] = [];
      let score = 0;
      if (m && lm === m) (score += 8), why.push('mark');
      else if (m && lm.endsWith(`-${m}`)) (score += 6), why.push('mark (prefix)');
      if (e.lengthMm && Math.abs(l.cutLengthMm - e.lengthMm) <= 1) (score += 4), why.push('length');
      if (e.sectionKey && l.sectionKey === e.sectionKey) (score += 2), why.push('section');
      if (l.balance > 0) score += 1;
      return { ...l, score, why: why.join(' + ') || 'same order' };
    })
    .filter((l) => !m || l.score >= 4)
    .sort((a, b) => b.score - a.score || b.balance - a.balance);
}

/**
 * Release gate: every card validated by Satya; otherwise only an Admin with a reason (override, logged).
 * Returns the error, or null when the plan may be released (override = true when it needs logging).
 */
export function validationGate(cards: { cardNo: string; validatedAt: Date | string | null }[], role: string, reason: string | null | undefined): { error: string | null; override: boolean; pending: string[] } {
  const pending = cards.filter((c) => !c.validatedAt).map((c) => c.cardNo);
  if (!pending.length) return { error: null, override: false, pending };
  const why = String(reason ?? '').trim();
  if (isAdminRole(role) && why.length >= 3) return { error: null, override: true, pending };
  return {
    error: `Not validated by Satya: ${pending.slice(0, 8).join(', ')}${pending.length > 8 ? ' …' : ''}. Production validates each card before release${isAdminRole(role) ? ', or release with an override reason' : ''}.`,
    override: false,
    pending,
  };
}

export interface ListFilters {
  from: string;
  to: string;
  machineId: number | null;
  orderId: number | null;
}

/** Filters of the entry list / day report: date range (default today, from ≤ to, at most 92 days), machine, order. */
export function cleanListFilters(v: Record<string, unknown>, today: string): ListFilters {
  const d = (x: unknown, dflt: string) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x)) ? x : dflt);
  const from = d(v.from ?? v.date, today);
  let to = d(v.to, from);
  if (to < from) to = from;
  const maxTo = new Date(Date.parse(from) + 91 * 86_400_000).toISOString().slice(0, 10);
  if (to > maxTo) to = maxTo;
  return { from, to, machineId: Number(v.machineId) > 0 ? Number(v.machineId) : null, orderId: Number(v.orderId) > 0 ? Number(v.orderId) : null };
}
