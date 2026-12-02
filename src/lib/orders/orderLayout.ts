/**
 * Order page layout (Puja 01-12-2026, msg 9 §2 "simplify the app"; tabs per UI templates rev 1 ORD-01): the old ~18 tabs are now
 * sub-sections of 9 tabs, the stage strip is one line (current stage + next action), empty
 * sub-sections are folded away. Pure module: used by OrderPage.tsx and tests.
 */

// ORD-01 of Puja's UI templates rev 1 (02-12-2026) replaces the 5 tabs with the template's 9:
// Overview | Financial status | Documents | Indents | Production | Inspection plan | Dispatch & billing | Pending | Mail threads.
export const ORDER_GROUPS = [
  { key: 'overview', label: 'Overview' },
  { key: 'financial', label: 'Financial status' },
  { key: 'documents', label: 'Documents' },
  { key: 'indents', label: 'Indents' },
  { key: 'production', label: 'Production' },
  { key: 'inspplan', label: 'Inspection plan' },
  { key: 'dispatch', label: 'Dispatch & billing' },
  { key: 'pending', label: 'Pending' },
  { key: 'mails', label: 'Mail threads' },
] as const;
export type OrderGroup = (typeof ORDER_GROUPS)[number]['key'];

/** One sub-section of the order page (an old tab). `group` defaults to Documents. */
export type OrderSectionDef<K extends string = string> = { key: K; label: string; group?: OrderGroup; alwaysShow?: boolean };

export const groupOf = (s: { group?: OrderGroup }): OrderGroup => s.group ?? 'documents';

/**
 * Sub-sections of `group` to show: a section is hidden (folded under "show empty") only when its
 * count is known to be 0, it is not marked alwaysShow and it is not the next action's target.
 */
export function splitSections<K extends string>(
  sections: OrderSectionDef<K>[],
  group: OrderGroup,
  counts: Partial<Record<string, number>> | null,
  keep: (string | null | undefined)[] = [],
): { shown: OrderSectionDef<K>[]; empty: OrderSectionDef<K>[] } {
  const inGroup = sections.filter((s) => groupOf(s) === group);
  const isEmpty = (s: OrderSectionDef<K>) => !s.alwaysShow && !keep.includes(s.key) && counts != null && counts[s.key] === 0;
  return { shown: inGroup.filter((s) => !isEmpty(s)), empty: inGroup.filter(isEmpty) };
}

/** The next step of an order in plain words, and the sub-section where it is done (null: none / not on a tab). */
const NEXT_ACTION: Record<string, { label: string; section: string | null }> = {
  'PO received': { label: 'Upload the BOM', section: 'bom' },
  'BOM/drawing on hold – awaiting client confirmation': { label: 'Get client confirmation and release the hold', section: 'po' },
  'BOM uploaded': { label: 'Check the BOM against the approved drawings', section: 'mapping' },
  'BOM correct': { label: 'Raise the RM indent', section: 'indent' },
  'RM indented': { label: 'Receive RM (lengths) and make the cutting plan', section: 'receipt' },
  'RM received': { label: 'Start production', section: 'production' },
  'In production': { label: 'Record stage inspection', section: 'stage' },
  'Stage inspected': { label: 'Send to galvanising', section: 'galv' },
  'At galvanising': { label: 'Receive from galvanising', section: 'galv' },
  Galvanised: { label: 'Offer for inspection / MC', section: 'inspection' },
  Inspected: { label: 'Get the DI', section: 'di' },
  'DI issued': { label: 'Dispatch', section: 'dispatch' },
  'Part dispatched': { label: 'Dispatch the balance', section: 'dispatch' },
  Dispatched: { label: 'Raise the invoice', section: 'billing' },
  Billed: { label: 'Collect the payment', section: 'billing' },
  'Rework – awaiting return': { label: 'Receive the returned material', section: null },
  'Rework – material received': { label: 'Start the rework', section: null },
  'Rework – in rework': { label: 'Finish the rework', section: 'production' },
  'Rework – done': { label: 'Inspect and dispatch back', section: 'inspection' },
};

/** Next action for `status`; the section is dropped when the role cannot open it (`canOpen`). */
export function nextAction(status: string, canOpen: (section: string) => boolean = () => true): { label: string; section: string | null } | null {
  const a = NEXT_ACTION[status];
  if (!a) return null;
  return { label: a.label, section: a.section && canOpen(a.section) ? a.section : null };
}

/** Rows of a long table: filtered by `q` (all words, any field), first `limit` unless `all`. */
export function filterRows<T>(rows: T[], q: string, text: (r: T) => string, limit: number, all: boolean): { rows: T[]; matching: number } {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = words.length ? rows.filter((r) => words.every((w) => text(r).toLowerCase().includes(w))) : rows;
  return { rows: all ? hit : hit.slice(0, limit), matching: hit.length };
}
