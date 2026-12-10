/**
 * BOM validated -> stock re-match (Puja 09-12-2026, stock-assign requests #15 / #24 UA25Y-00013, #26 BG26Y-00007,
 * #22 BB26Y-00017 rejected because the order's BOM was not validated).
 *
 * Pure decisions, no DB:
 *  - `rejectedForDraftBom`: a stock-assign request rejected with a remark (or a rule result) saying the BOM was not
 *    validated ("BOM not validated", "BOM not yet validated", "BOM is not validated" …).
 *  - `bomTaskDecision`: an order needs Satya's "Validate the BOM" task when it is live, its latest BOM is not validated
 *    (draft / none) and it has such a rejected request; an open task for the order is never added twice.
 *  - `rematchDecision`: once the BOM is validated (CORRECT), the stock-to-indent matching re-runs for that order only
 *    when a request of the order was rejected for the draft BOM AFTER the last re-run (null = never) – so at most once
 *    per validation, and never for an order without such a rejection.
 */

export interface AssignRequestFact {
  id: number;
  status: string;
  remark: string | null;
  /** Rule / apply result written on the request (the auto rule writes "BOM not validated (draft)" there). */
  result?: string | null;
  /** When it was decided (rejected); null = not decided. */
  decidedAt: Date | string | null;
}

const DRAFT_BOM_RX = /\bBOM\b[^.;\n]{0,25}?\bnot\s+(?:yet\s+)?(?:been\s+)?validated\b/i;

/** True when the text says the BOM is not validated. */
export function saysBomNotValidated(text: string | null | undefined): boolean {
  return !!text && DRAFT_BOM_RX.test(text);
}

/** Rejected stock-assign requests whose remark / result says the BOM was not validated. */
export function rejectedForDraftBom(reqs: AssignRequestFact[]): AssignRequestFact[] {
  return reqs.filter((r) => r.status === 'REJECTED' && (saysBomNotValidated(r.remark) || saysBomNotValidated(r.result ?? null)));
}

const ms = (d: Date | string | null | undefined) => (d === null || d === undefined ? null : new Date(d).getTime());

export interface BomTaskIn {
  live: boolean;
  /** Latest BOM upload status: 'CORRECT' | 'DRAFT' | null (no BOM). */
  bomStatus: string | null;
  requests: AssignRequestFact[];
  /** An open "Validate the BOM" task already exists for the order. */
  openTask: boolean;
}

export interface Decision {
  ok: boolean;
  why: string;
  requestIds: number[];
}

/** Does the order get Satya's "Validate the BOM" task? */
export function bomTaskDecision(x: BomTaskIn): Decision {
  const rej = rejectedForDraftBom(x.requests).map((r) => r.id);
  if (!rej.length) return { ok: false, why: 'No stock-assign request rejected for a draft BOM', requestIds: [] };
  if (!x.live) return { ok: false, why: 'Order not live (cancelled / closed)', requestIds: rej };
  if (x.bomStatus === 'CORRECT') return { ok: false, why: 'BOM already validated – the stock match re-runs (no task)', requestIds: rej };
  if (x.openTask) return { ok: false, why: 'Task already open for Satya', requestIds: rej };
  return { ok: true, why: x.bomStatus ? 'BOM draft – task for Satya' : 'No BOM – task for Satya (upload + validate)', requestIds: rej };
}

export interface RematchIn {
  live: boolean;
  bomStatus: string | null;
  requests: AssignRequestFact[];
  /** Time of the last re-match of the order (null = never). */
  lastRunAt: Date | string | null;
}

/** After the BOM is validated: re-run the stock match for this order? */
export function rematchDecision(x: RematchIn): Decision {
  if (x.bomStatus !== 'CORRECT') return { ok: false, why: 'BOM not validated', requestIds: [] };
  if (!x.live) return { ok: false, why: 'Order not live (cancelled / closed)', requestIds: [] };
  const last = ms(x.lastRunAt);
  const rej = rejectedForDraftBom(x.requests).filter((r) => last === null || (ms(r.decidedAt) ?? 0) > last);
  if (!rej.length) {
    return { ok: false, why: last === null ? 'No stock-assign request rejected for a draft BOM' : 'Already re-matched after the last such rejection', requestIds: [] };
  }
  return { ok: true, why: `Request(s) ${rej.map((r) => `#${r.id}`).join(', ')} rejected – BOM not validated; BOM now validated`, requestIds: rej.map((r) => r.id) };
}
