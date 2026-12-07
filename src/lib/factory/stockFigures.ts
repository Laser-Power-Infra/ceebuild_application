/**
 * Steel stock figures – one definition for the Home "Steel stock" tile, its drill list and Factory › Stock
 * (Puja 06-12-2026, fix list 12: Home showed 41.7 MT, the Stock page 39.1 MT; fix 13: stock on hold / to be returned /
 * wrong material, e.g. Flat 75x8 13,339 kg, must not count as free stock). Pure and client-safe.
 *
 * Steel stock = every row of the Stock page section list (src/modules/satya/server/summary.ts): uncut store bars and
 * offcuts, received uncut steel on orders, cut pieces, pieces in process / ready not dispatched, plus store rows on
 * hold. Free = uncut free bars + offcuts / cut pieces with no order, NOT on hold. On hold = a store row marked
 * "Not to be cut" (reason, e.g. wrong material / to return to the supplier) or held by a pending stock-assign request.
 * Assigned = the rest (on an order).
 */

/** Stock-page groups that are free (no order). */
export const FREE_GROUPS = ['UNCUT_FREE', 'CUT_NOT_ASSIGNED'] as const;

export interface StockFigureRow {
  group: string;
  kg: number;
  /** Why the row is on hold (not free); null / undefined = not on hold. */
  hold?: string | null;
}

export interface StockFigures {
  totalKg: number;
  freeKg: number;
  assignedKg: number;
  holdKg: number;
  holdRows: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export const isHeld = (r: Pick<StockFigureRow, 'hold'>) => !!(r.hold && r.hold.trim());
export const isFree = (r: StockFigureRow) => !isHeld(r) && (FREE_GROUPS as readonly string[]).includes(r.group);

/** Reason a free store row is on hold, from its stored status fields; null = free. */
export function stockHoldReason(s: { notToCut?: string | null; assignPending?: boolean; deletePending?: boolean }): string | null {
  // Puja 07-12-2026: an entry waiting for delete approval is on hold – never free, assigned, cut or issued.
  if (s.deletePending) return 'On hold – delete pending approval';
  const n = String(s.notToCut ?? '').trim();
  if (n) return `On hold – not to be cut: ${n}`;
  if (s.assignPending) return 'On hold – proposed for an order, waiting for approval';
  return null;
}

/** Total / free / assigned / on hold of a stock list (kg). total = free + assigned + on hold. */
export function stockFigures(rows: StockFigureRow[]): StockFigures {
  let total = 0;
  let free = 0;
  let hold = 0;
  let holdRows = 0;
  for (const r of rows) {
    const kg = Number(r.kg) || 0;
    total += kg;
    if (isHeld(r)) {
      hold += kg;
      holdRows++;
    } else if (isFree(r)) free += kg;
  }
  return { totalKg: r3(total), freeKg: r3(free), assignedKg: r3(total - free - hold), holdKg: r3(hold), holdRows };
}
