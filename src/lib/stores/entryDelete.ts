/**
 * Entry-level delete with Admin approval (Puja 07-12-2026). Pure and client-safe.
 *
 * Stores entries (store stock rows = found / opening / offcut / spare bars in rm_store_stock, RM inward lots in
 * rm_receipt_lots) and factory production entries (production_entry) are never deleted outright:
 *  - the maker of the entry (or the department head / Admin) asks "Request delete" with a reason;
 *  - nothing is deleted then: the row shows "Delete pending approval" and its pcs / kg are On hold (never Free,
 *    never assigned, allocated, cut or issued) until Admin decides in Approvals (approval_requests ENTRY_DELETE);
 *  - Approve = soft delete (row kept, its pcs / kg taken off stock, record in entry_deletes + edit_logs);
 *    Reject needs a remark, the row is back to normal and shows the rejection;
 *  - an entry already used (assigned / allocated to an order, on a cutting job / card, issued, consumed by
 *    production, a later stage made from it) cannot be deleted: "Used in … – reverse that first";
 *  - only Admin has a direct delete (reason, same checks, logged).
 */

export const ENTRY_KINDS = ['STORE_STOCK', 'RM_LOT', 'PROD_ENTRY'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** Table of each kind (approval_requests.ref_table / entry_deletes.ref_table / edit_logs.table_name). */
export const ENTRY_TABLE: Record<EntryKind, string> = { STORE_STOCK: 'rm_store_stock', RM_LOT: 'rm_receipt_lots', PROD_ENTRY: 'production_entry' };
export const ENTRY_LABEL: Record<EntryKind, string> = { STORE_STOCK: 'Store stock entry', RM_LOT: 'RM inward lot', PROD_ENTRY: 'Production entry' };

export const isEntryKind = (k: unknown): k is EntryKind => typeof k === 'string' && (ENTRY_KINDS as readonly string[]).includes(k);
export const kindOfTable = (t: string | null | undefined): EntryKind | null => (ENTRY_KINDS.find((k) => ENTRY_TABLE[k] === t) ?? null);

export const DELETE_PENDING_LABEL = 'Delete pending approval';
export const DELETE_HOLD_REASON = 'On hold – delete pending approval';
export const NOT_SET_UP = 'Entry delete not set up on the server yet (migration 20261212090300_entry_delete_requests – set up by the app on its next start).';
export const MIN_REASON = 5;

/** Problem with the reason, or null. A reason is mandatory for a request, a direct delete and a rejection. */
export function reasonProblem(reason: unknown, what = 'the reason'): string | null {
  const r = String(reason ?? '').trim();
  if (r.length < MIN_REASON) return `Give ${what} (${MIN_REASON}+ characters).`;
  return null;
}

export interface DeleteActor {
  id: number | null;
  name: string;
  /** Admin (Management counts as Admin in this app). */
  isAdmin: boolean;
  /** Head of the department the entry belongs to (stores / factory); null = not known. */
  isDeptHead?: boolean;
}
export interface EntryOwner {
  createdById?: number | null;
  createdByName?: string | null;
}

const norm = (s: string | null | undefined) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** The maker of the entry (same login id, else same name), the department head or Admin may ask for a delete. */
export function mayRequestDelete(actor: DeleteActor, owner: EntryOwner): boolean {
  if (actor.isAdmin || actor.isDeptHead) return true;
  if (owner.createdById != null && actor.id != null) return owner.createdById === actor.id;
  const n = norm(owner.createdByName);
  if (!n) return false;
  // Stored names may carry the login in brackets ("Satya (satya)").
  const a = norm(actor.name);
  return !!a && (n === a || n.startsWith(`${a} (`));
}

/** Only Admin deletes directly. */
export const mayDeleteDirect = (actor: Pick<DeleteActor, 'isAdmin'>) => actor.isAdmin;

/** "Used in … – reverse that first", or null when the entry is not used anywhere. */
export function usedMessage(uses: string[]): string | null {
  const u = [...new Set(uses.map((x) => x.trim()).filter(Boolean))];
  if (!u.length) return null;
  const shown = u.slice(0, 4).join('; ');
  return `Used in ${shown}${u.length > 4 ? ` (+${u.length - 4} more)` : ''} – reverse that first.`;
}

export type DeleteState = 'ACTIVE' | 'DELETE_PENDING' | 'DELETED';
export type DeleteAction = 'REQUEST' | 'APPROVE' | 'REJECT' | 'WITHDRAW' | 'ADMIN_DELETE';

/** State machine: ACTIVE -request-> DELETE_PENDING -approve-> DELETED; reject / withdraw -> ACTIVE; Admin direct -> DELETED. */
export function nextDeleteState(state: DeleteState, action: DeleteAction): { next: DeleteState } | { error: string } {
  if (state === 'DELETED') return { error: 'This entry is already deleted.' };
  if (state === 'ACTIVE') {
    if (action === 'REQUEST') return { next: 'DELETE_PENDING' };
    if (action === 'ADMIN_DELETE') return { next: 'DELETED' };
    return { error: 'No delete request is pending for this entry.' };
  }
  // DELETE_PENDING
  if (action === 'REQUEST') return { error: 'A delete request is already pending for this entry.' };
  if (action === 'APPROVE' || action === 'ADMIN_DELETE') return { next: 'DELETED' };
  return { next: 'ACTIVE' };
}

export interface DeleteStatusIn {
  deleted: boolean;
  pendingRequestId: number | null;
  /** Latest rejected request (only shown when no newer request / delete exists). */
  lastRejected?: { id: number; remark: string | null; byName: string | null; at: string | null } | null;
}
export interface DeleteStatus {
  state: DeleteState;
  requestId: number | null;
  /** Text for the row: "Delete pending approval (#12)", "Delete rejected by X: remark", "Deleted". */
  note: string | null;
  rejected: boolean;
}

export function deleteStatus(s: DeleteStatusIn): DeleteStatus {
  if (s.deleted) return { state: 'DELETED', requestId: null, note: 'Deleted (kept for the audit)', rejected: false };
  if (s.pendingRequestId) return { state: 'DELETE_PENDING', requestId: s.pendingRequestId, note: `${DELETE_PENDING_LABEL} (#${s.pendingRequestId})`, rejected: false };
  const r = s.lastRejected;
  if (r) return { state: 'ACTIVE', requestId: null, note: `Delete rejected${r.byName ? ` by ${r.byName}` : ''}: ${r.remark ?? '–'}`, rejected: true };
  return { state: 'ACTIVE', requestId: null, note: null, rejected: false };
}

// ------------------------------------------------------------------------------------------------ used checks

export interface StoreStockUseIn {
  active: boolean;
  qty: number;
  reservedLabel?: string | null;
  reservedIndentNo?: string | null;
  /** Cutting jobs on this row that already have a card or bookings. */
  busyJobs?: { jobNo: string; poNumber: string | null }[];
  /** Stock allocations (pending / approved) from this row. */
  allocations?: { poNumber: string | null; status: string }[];
  /** Other pending requests on the row (assign, scrap, not-to-be-cut …). */
  otherRequests?: { id: number; type: string }[];
  /** Cards that took bars of this row ("used by entries" log). */
  usedByCards?: string[];
  /** Earlier daily production entries cut from this row. */
  dailyEntries?: number[];
}

export function storeStockUses(s: StoreStockUseIn): string[] {
  const out: string[] = [];
  if (!s.active || s.qty <= 0) out.push('stock issue / cutting (the row is already off the store)');
  if (s.reservedIndentNo) out.push(`order ${s.reservedLabel || s.reservedIndentNo} (assigned)`);
  for (const j of s.busyJobs ?? []) out.push(`cutting job ${j.jobNo}${j.poNumber ? ` (${j.poNumber})` : ''}`);
  for (const a of s.allocations ?? []) out.push(`allocation to ${a.poNumber ?? 'an order'} (${a.status.toLowerCase()})`);
  for (const r of s.otherRequests ?? []) out.push(`pending request #${r.id} (${r.type.replace(/_/g, ' ').toLowerCase()})`);
  for (const c of s.usedByCards ?? []) out.push(`card ${c} (bars taken)`);
  for (const e of s.dailyEntries ?? []) out.push(`production entry #${e}`);
  return out;
}

export interface LotUseIn {
  decision: string;
  busyJobs?: { jobNo: string; poNumber: string | null }[];
  manualAllocations?: { poNumber: string | null; bars: number }[];
  otherRequests?: { id: number; type: string }[];
}

export function lotUses(l: LotUseIn): string[] {
  const out: string[] = [];
  for (const j of l.busyJobs ?? []) out.push(`cutting job ${j.jobNo}${j.poNumber ? ` (${j.poNumber})` : ''}`);
  for (const a of l.manualAllocations ?? []) out.push(`re-allocation to ${a.poNumber ?? 'an order'} (${a.bars} bars)`);
  for (const r of l.otherRequests ?? []) out.push(`pending request #${r.id} (${r.type.replace(/_/g, ' ').toLowerCase()})`);
  return out;
}

export interface StageUseIn {
  /** Stages of the card line in order (cutting first). */
  route: string[];
  /** The entry's stage. */
  op: string;
  /** Pieces made per stage on the card line (all entries, incl. this one). */
  made: Record<string, number>;
  /** Pieces of this entry. */
  qty: number;
  cardNo: string | null;
  label?: (op: string) => string;
}

/** A later stage made more pieces than this stage would have without the entry: "<stage> on card <no> (n pcs)". */
export function laterStageUse(s: StageUseIn): string | null {
  const idx = s.route.indexOf(s.op);
  if (idx < 0) return null;
  const after = (s.made[s.op] ?? 0) - s.qty;
  for (const op of s.route.slice(idx + 1)) {
    const m = s.made[op] ?? 0;
    if (m > after) return `${s.label ? s.label(op) : op}${s.cardNo ? ` on card ${s.cardNo}` : ''} (${m} pcs made from it)`;
  }
  return null;
}

/** Pieces of the previous stage that a next stage may take: made less the pieces of entries waiting for delete. */
export const readyAfterPendingDeletes = (prevMade: number, pendingQty: number) => Math.max(0, prevMade - Math.max(0, pendingQty));

/** One-line text of the entry for the approval list. */
export function entryDetails(kind: EntryKind, d: { section?: string | null; lengthMm?: number | null; pcs?: number | null; kg?: number | null; where?: string | null; by?: string | null; on?: string | null }): string {
  const kg = d.kg != null && Number.isFinite(d.kg) ? `${Math.round(d.kg * 10) / 10} kg` : null;
  const parts = [d.section, d.lengthMm ? `${d.lengthMm} mm` : null, d.pcs != null ? `${d.pcs} pcs` : null, kg, d.where, d.by ? `entered by ${d.by}` : null, d.on].filter(Boolean);
  return `${ENTRY_LABEL[kind]}: ${parts.join(' · ')}`.slice(0, 290);
}
