// Legacy dispatch PO confirmation (Puja 01-12-2026, checklist item 25: "Customer PO no. missing on
// 1,549 MT of dispatches"). The confirmation lives in lg_dispatch_po_confirm, lg_row / lg_dispatch are
// never changed. Pure helpers. PO matching uses the legacy loader's key (lg_order.po_key).

import { isPoNumber, poKey } from './history';

export { poKey };

/** A typed PO as it is stored: trimmed, single spaces, max 120 characters. */
export function cleanPo(po: unknown): string {
  return String(po ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export interface ConfirmRequest {
  lgRowId: string;
  /** SUGGESTED = take the planning PO shown, ENTERED = the typed PO. */
  mode: 'SUGGESTED' | 'ENTERED';
  po?: string | null;
}

/** The PO to store for one line, or the reason it cannot be confirmed. */
export function resolveConfirm(req: ConfirmRequest, line: { status: string; suggestedPo: string | null }): { po: string } | { error: string } {
  if (line.status !== 'PO_TO_BE_UPDATED') return { error: 'Line already has its PO (not "PO to be updated").' };
  const po = req.mode === 'SUGGESTED' ? cleanPo(line.suggestedPo) : cleanPo(req.po);
  if (!po) return { error: req.mode === 'SUGGESTED' ? 'No suggested PO on this line – type the PO.' : 'Type the customer PO.' };
  if (!poKey(po) || !isPoNumber(po)) return { error: `"${po}" is not a PO number.` };
  return { po };
}
