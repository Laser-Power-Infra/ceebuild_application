// Production gate per mark (spec section 2, 02-12-2026 r2): no production card for a mark until its
// current drawing is validated by Satya, and never while a client query (Route B) on the mark is open.
// An Admin override per mark (reason, who, when logged) lets the card through. Pure (tested).

export const OPEN_ROUTE_B = ['ROUTE_B_OPEN', 'IN_QUERY', 'CLARIFICATION_AWAITED'] as const;

export const MARK_STATUS_LABEL: Record<string, string> = {
  NO_DRAWING: 'No generated drawing yet',
  PENDING: 'For factory validation',
  VALIDATED: 'Validated',
  CHANGE_REQUESTED: 'Change requested (Route A)',
  QUERY_DRAFT: 'Client query being drafted (Route B)',
  CLARIFICATION_AWAITED: 'Clarification awaited',
  RECHECK: 'New revision – validate again',
};

export interface MarkGateInput {
  /** The order is under the gate (created on / after GATE_FROM_DATE). */
  applies: boolean;
  /** Current drawing reference of the mark (DF:<id> / GD:<id>), null = no generated drawing. */
  currentRef: string | null;
  /** Latest validation row of the mark (any revision). */
  validation: { status: string; drawingRef: string } | null;
  /** Route B requests on the mark that are not resolved. */
  openQueries: { status: string }[];
  /** An Admin override is on file for the mark. */
  override: boolean;
  /**
   * Rule 247 (Puja 11-12-2026): the mark's released drawing-pack sheet has TO CONFIRM points – "On hold – drawing" with
   * the reason, for every order (also those before the gate date) until a new revision clears it or an Admin overrides.
   */
  hold?: string | null;
}

export type MarkState = 'NO_DRAWING' | 'PENDING' | 'VALIDATED' | 'CHANGE_REQUESTED' | 'QUERY_DRAFT' | 'CLARIFICATION_AWAITED' | 'RECHECK';

export function markState(i: Omit<MarkGateInput, 'applies' | 'override'>): MarkState {
  if (i.openQueries.some((q) => q.status === 'CLARIFICATION_AWAITED')) return 'CLARIFICATION_AWAITED';
  if (i.openQueries.length) return 'QUERY_DRAFT';
  if (!i.currentRef) return 'NO_DRAWING';
  if (!i.validation) return 'PENDING';
  if (i.validation.drawingRef !== i.currentRef) return 'RECHECK';
  if (i.validation.status === 'VALIDATED') return 'VALIDATED';
  if (i.validation.status === 'CHANGE_REQUESTED') return 'CHANGE_REQUESTED';
  return 'PENDING';
}

export interface MarkGate {
  ok: boolean;
  state: MarkState;
  overridden: boolean;
  reason: string | null;
}

export function markGate(i: MarkGateInput, mark: string): MarkGate {
  const state = markState(i);
  if (i.hold && !i.override) return { ok: false, state, overridden: false, reason: `Mark ${mark}: On hold – drawing (${i.hold}). Clear the points (re-run the drawing pack with the data) or an Admin overrides the mark with a reason.` };
  if (!i.applies) return { ok: true, state, overridden: false, reason: null };
  if (state === 'VALIDATED') return { ok: true, state, overridden: false, reason: null };
  if (i.override) return { ok: true, state, overridden: true, reason: null };
  const why =
    state === 'CLARIFICATION_AWAITED' || state === 'QUERY_DRAFT'
      ? `client query open (${MARK_STATUS_LABEL[state]})`
      : state === 'NO_DRAWING'
        ? 'no part drawing generated yet'
        : state === 'RECHECK'
          ? 'drawing revised since the validation – validate again'
          : `drawing not validated by the factory (${MARK_STATUS_LABEL[state]})`;
  return { ok: false, state, overridden: false, reason: `Mark ${mark}: ${why}. Validate on /factory/drawing-validation, or an Admin overrides the mark with a reason.` };
}

/** The gate applies to orders created on / after the settings date (YYYY-MM-DD). Invalid date = applies. */
export function gateApplies(orderCreatedAt: Date, gateFrom: string): boolean {
  const t = Date.parse(`${gateFrom}T00:00:00+05:30`);
  if (!Number.isFinite(t)) return true;
  return orderCreatedAt.getTime() >= t;
}

/**
 * The validation row the gate reads (`rows` of one mark, newest first): the newest row of the mark's CURRENT drawing, as
 * on the validation screen; none = the mark's newest row (an older revision validated = "validate again"). A newer row
 * of another drawing (a superseded revision, a combined sheet) must not hide the current drawing's validation.
 */
export function gateRow<T extends { drawingRef: string }>(rows: T[], currentRef: string | null): T | null {
  return rows.find((r) => r.drawingRef === currentRef) ?? rows[0] ?? null;
}

/**
 * Part drawings still waiting per order (the WhatsApp count): a validation row counts only when it is the newest row of
 * the mark's CURRENT drawing (`rows` newest first, key "orderId|mark"). The row of a superseded revision stays PENDING
 * for ever – counting it kept "N still to validate" going after the new sheet was validated.
 */
export function pendingOnCurrent(rows: { orderId: number; mark: string; drawingRef: string; status: string }[], currentRef: Map<string, string>): Map<number, number> {
  const out = new Map<number, number>();
  const seen = new Set<string>();
  for (const r of rows) {
    const k = `${r.orderId}|${r.mark}`;
    if (currentRef.get(k) !== r.drawingRef || seen.has(k)) continue;
    seen.add(k);
    if (['PENDING', 'CHANGE_REQUESTED', 'CLARIFICATION_AWAITED'].includes(r.status)) out.set(r.orderId, (out.get(r.orderId) ?? 0) + 1);
  }
  return out;
}

// ------------------------------------------------------------------ revisions

/** Revision after `rev` for a validation-driven change: 0 / R0 / any number -> A, A -> B, Z -> AA. */
export function nextRevisionLetter(rev: string | number | null | undefined): string {
  const s = String(rev ?? '').trim().toUpperCase();
  if (!/^[A-Z]+$/.test(s)) return 'A';
  const chars = s.split('');
  let i = chars.length - 1;
  while (i >= 0) {
    if (chars[i] !== 'Z') {
      chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
      return chars.join('');
    }
    chars[i] = 'A';
    i--;
  }
  return `A${chars.join('')}`;
}
