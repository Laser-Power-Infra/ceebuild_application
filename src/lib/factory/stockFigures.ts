/**
 * Steel stock figures – one definition for the Home "Steel stock" tile, its drill list and Factory › Stock
 * (Puja 06-12-2026, fix list 12: Home showed 41.7 MT, the Stock page 39.1 MT; fix 13: stock on hold / to be returned /
 * wrong material, e.g. Flat 75x8 13,339 kg, must not count as free stock). Pure and client-safe.
 *
 * Steel stock = every row of the Stock page section list (src/modules/satya/server/summary.ts): uncut store bars and
 * offcuts, received uncut steel on orders, cut pieces and pieces in process / ready not dispatched.
 * Puja 17-12-2026 ("hold bolkar koi stock nahi hoga"): there is no stock called "on hold". Every row is in one of her 4
 * boxes (rule 44): cut or uncut, for an order or free. Free = no order; assigned = the rest. A row with something to
 * settle (wrong material, delete asked, chosen for an order, length to be measured) stays in its box with a remark.
 * Planning still reads the source fields itself, so a piece chosen for one order is never given to another.
 */

/** Stock-page groups that are free (no order). */
export const FREE_GROUPS = ['UNCUT_FREE', 'CUT_NOT_ASSIGNED'] as const;

export interface StockFigureRow {
  group: string;
  kg: number;
}

export interface StockFigures {
  totalKg: number;
  freeKg: number;
  assignedKg: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export const isFree = (r: Pick<StockFigureRow, 'group'>) => (FREE_GROUPS as readonly string[]).includes(r.group);

/** What is still to be settled on a store row, in words, from its stored status fields; null = nothing. */
export function stockRemark(s: { notToCut?: string | null; assignPending?: boolean; deletePending?: boolean }): string | null {
  if (s.deletePending) return 'Delete asked – with Admin';
  const n = String(s.notToCut ?? '').trim();
  if (n) return /^not to be cut/i.test(n) ? n : `Not to be cut: ${n}`;
  if (s.assignPending) return 'Chosen for an order – with Puja';
  return null;
}

/** Total / free / assigned of a stock list (kg). total = free + assigned. */
export function stockFigures(rows: StockFigureRow[]): StockFigures {
  let total = 0;
  let free = 0;
  for (const r of rows) {
    const kg = Number(r.kg) || 0;
    total += kg;
    if (isFree(r)) free += kg;
  }
  return { totalKg: r3(total), freeKg: r3(free), assignedKg: r3(total - free) };
}
