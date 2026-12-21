// Direct-dispatch orders (Puja 19-12-2026): an OBND order never gets an RM indent or production – only dispatch entries.

/** A PO copy file of this order named "OBND" with the order's own PO no. (e.g. "PO Ceebuild OBND O226Y-00051.PDF"). */
export function isObndPoFile(fileName: string, poNumber: string): boolean {
  if (!/\bOBND\b/i.test(fileName)) return false;
  const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const po = key(poNumber);
  return po.length >= 4 && key(fileName).includes(po);
}

/** Puja 21-12-2026 ("obnd … us category ke orders ka PO no alag series se shuru hota hai" – confirmed: O2 + 2 digits +
 *  "Y-", e.g. O224Y-00008, O226Y-00051): an order whose own PO no. is in that series is an OBND order. OZ… is not. */
export function isObndPoSeries(poNumber: string | null | undefined): boolean {
  return /^O2\d{2}Y-?\d+/i.test(String(poNumber ?? '').trim().replace(/^PO\s*(NO\.?)?\s*[-:]?\s*/i, ''));
}

export const DIRECT_DISPATCH_MSG = 'Direct-dispatch order (OBND): no RM indent or production is ever made for it – enter its dispatches directly (Dispatch & billing → Dispatch).';
