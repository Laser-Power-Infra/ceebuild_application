// Audit trail and app protection (spec 7D, agreed 01-12-2026): back-dated entries, maker-checker
// targets and validation, record locks. Pure: no DB.

/** Back-dated entry: the business date is more than `days` calendar days before the day it was keyed in. */
export function isBackdated(entryYmd: string | null, createdAtIso: string | null, days: number): boolean {
  if (!entryYmd || !createdAtIso) return false;
  // Keyed-in day in IST.
  const created = new Date(Date.parse(createdAtIso) + 5.5 * 3600000).toISOString().slice(0, 10);
  const diff = (Date.parse(`${created}T00:00:00Z`) - Date.parse(`${entryYmd.slice(0, 10)}T00:00:00Z`)) / 86400000;
  return diff > days;
}

export const MAKER_CHECKER_KINDS = ['RATE', 'VENDOR_BANK', 'VENDOR_GST', 'PAYMENT_PLAN', 'CREDIT_LIMIT', 'PRICE_OVERRIDE'] as const;
export type MakerCheckerKind = (typeof MAKER_CHECKER_KINDS)[number];
export const MAKER_CHECKER_LABEL: Record<MakerCheckerKind, string> = {
  RATE: 'Rate (master / contract)',
  VENDOR_BANK: 'Vendor bank details',
  VENDOR_GST: 'Vendor GST no.',
  PAYMENT_PLAN: 'Payment plan',
  CREDIT_LIMIT: 'Client credit limit',
  PRICE_OVERRIDE: 'Price override',
};
export const isMakerCheckerKind = (k: unknown): k is MakerCheckerKind => typeof k === 'string' && (MAKER_CHECKER_KINDS as readonly string[]).includes(k);

/**
 * Fields the generic maker-checker applier may change on approval (table -> column -> kind).
 * Modules with their own apply logic register an applier instead (src/modules/controls/server/audit.ts).
 * Columns listed here must exist; anything else is "recorded only" until a module registers an applier.
 */
export const MAKER_CHECKER_TARGETS: Record<string, { columns: Record<string, MakerCheckerKind>; label: string }> = {
  party_master: { label: 'Vendor / party master', columns: { gst_no: 'VENDOR_GST', pan_no: 'VENDOR_GST', payment_terms: 'PAYMENT_PLAN' } },
  cost_rates: { label: 'Costing Master rate', columns: { value: 'RATE' } },
};

export interface ChangeSet {
  [field: string]: { old: string | null; new: string | null };
}

/** Problem with a maker-checker proposal, or null. */
export function makerCheckerProblem(kind: string, table: string, recordId: number | null, changes: ChangeSet, reason: string): string | null {
  if (!isMakerCheckerKind(kind)) return 'Unknown change type.';
  if (!/^[a-z_][a-z0-9_-]*$/i.test(table)) return 'Invalid table.';
  if (recordId !== null && !(Number.isInteger(recordId) && recordId > 0)) return 'Invalid record.';
  const fields = Object.keys(changes);
  if (!fields.length) return 'Nothing to change.';
  if (fields.some((f) => !/^[a-z_][a-z0-9_]*$/i.test(f))) return 'Invalid field name.';
  if (fields.every((f) => (changes[f].old ?? '') === (changes[f].new ?? ''))) return 'The new value is the same as the old one.';
  if (reason.trim().length < 5) return 'Give the reason (5+ characters).';
  return null;
}

/** The maker can never be the checker. */
export function checkerProblem(makerId: number | null, makerName: string | null, checker: { id: number; name: string }): string | null {
  if ((makerId && makerId === checker.id) || (!makerId && makerName && makerName.trim().toLowerCase() === checker.name.trim().toLowerCase())) {
    return 'Maker-checker: the person who proposed the change cannot approve it.';
  }
  return null;
}

/** True when every changed field is allowed by the generic applier for the table. */
export function genericApplicable(table: string, changes: ChangeSet): boolean {
  const t = MAKER_CHECKER_TARGETS[table];
  return !!t && Object.keys(changes).every((f) => f in t.columns);
}

/** Message for a change attempted on a locked record. */
export const lockedMessage = (label: string | null, reason: string | null) =>
  `${label ?? 'This record'} is approved and locked${reason ? ` (${reason})` : ''}. Raise an unlock request with the reason (Masters & Admin › Audit trail).`;

/** Tables that have a per-record timeline view (order / PO / invoice). */
export const TIMELINE_KINDS: Record<string, { label: string; tables: string[] }> = {
  order: { label: 'Order', tables: ['orders', 'order_lines', 'order_po_lines', 'order_documents', 'approval_requests'] },
  invoice: { label: 'Invoice', tables: ['invoices', 'collections'] },
  po: { label: 'Vendor PO / indent', tables: ['rm_indents', 'rm_indent_lines'] },
};
