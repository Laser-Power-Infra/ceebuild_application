// Accounts – mapping to orders (Puja 01-12-2026, mail E "Mapping to orders from 01-12-2026"). Pure.
//   * Opening cost as on 01-12-2026 per open order: the app's own actual / standard cost items dated before the
//     cut-off (indent -> PO -> inward RM, galvanising lots, contractor work, freight, inspection / packing,
//     rework), grouped by head. ETC (estimate to complete) lines never count.
//   * Voucher -> order tag / split suggestion for vouchers from the tag-from date: the finance module's
//     automatic allocation is the suggestion; a manual tl_order_links row is the confirmed tag.

const r2 = (n: number) => Math.round(n * 100) / 100;

export const OPENING_HEADS = ['RM', 'RM_STOCK', 'FAB', 'GALV', 'FREIGHT', 'INSP_PACK', 'BOUGHT_OUT', 'REWORK'] as const;
export type OpeningHead = (typeof OPENING_HEADS)[number];
export const OPENING_HEAD_LABEL: Record<string, string> = {
  RM: 'RM (indent → PO → inward)',
  RM_STOCK: 'RM from stock',
  FAB: 'Fabrication / contractor work',
  GALV: 'Galvanising lots',
  FREIGHT: 'Freight',
  INSP_PACK: 'Inspection + packing',
  BOUGHT_OUT: 'Bought-outs',
  REWORK: 'Rework',
  MANUAL: 'Manual adjustment',
};

export interface CostItemLite {
  category: string;
  basis: string;
  date: string;
  amount: number;
  kg?: number;
}

/** Opening cost per head: items with basis other than ETC, dated strictly before `cutoff`. */
export function openingCost(items: CostItemLite[], cutoff: string): { byHead: { head: string; amount: number; kg: number; lines: number }[]; total: number } {
  const m = new Map<string, { amount: number; kg: number; lines: number }>();
  for (const i of items) {
    if (i.basis === 'ETC' || !(i.date < cutoff)) continue;
    const x = m.get(i.category) ?? { amount: 0, kg: 0, lines: 0 };
    x.amount += i.amount;
    x.kg += i.kg ?? 0;
    x.lines += 1;
    m.set(i.category, x);
  }
  const order = (h: string) => {
    const k = (OPENING_HEADS as readonly string[]).indexOf(h);
    return k < 0 ? 99 : k;
  };
  const byHead = [...m].map(([head, x]) => ({ head, amount: r2(x.amount), kg: Math.round(x.kg * 1000) / 1000, lines: x.lines })).sort((a, b) => order(a.head) - order(b.head));
  return { byHead, total: r2(byHead.reduce((a, h) => a + h.amount, 0)) };
}

/** Parse "PO1:60, PO2:40" style split input into shares (fractions summing to 1). */
export function parseSplit(entries: { orderId: number; pct: number }[]): { orderId: number; share: number }[] {
  const clean = entries.filter((e) => e.orderId > 0 && Number.isFinite(e.pct) && e.pct > 0);
  if (!clean.length) throw new Error('Give at least one order with a share above 0 %.');
  const ids = new Set(clean.map((e) => e.orderId));
  if (ids.size !== clean.length) throw new Error('The same order appears twice in the split.');
  const tot = clean.reduce((a, e) => a + e.pct, 0);
  if (Math.abs(tot - 100) > 0.01) throw new Error(`Shares add up to ${r2(tot)} % – they must add up to 100 %.`);
  return clean.map((e) => ({ orderId: e.orderId, share: Math.round((e.pct / 100) * 10000) / 10000 }));
}

export type TagState = 'TAGGED' | 'SUGGESTED' | 'UNMAPPED';
/** State of a voucher for the tagging list. */
export function tagState(manual: { orderId: number; share: number }[] | undefined, suggested: { orderId: number; share: number }[]): TagState {
  if (manual && manual.length) return 'TAGGED';
  return suggested.length ? 'SUGGESTED' : 'UNMAPPED';
}
