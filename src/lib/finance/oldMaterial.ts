// Old material used in a new order (rule 311, Puja 25-12-2026: "purane cut pieces naye order me use kar rahe hain to scrap
// value par hi dikhaya jaega … us order ke scrap value se nikal kar is order me transfer karo, taki pata chale kitna loss
// hua kis order me"; orders started from 20-11-2026). Pure. An old cut piece / offcut / bar bought or cut for one order
// and put on another one: the new order takes it at the scrap rate (Costing Master SCRAP_RATE of the day), the same value
// comes off the order it was bought for. What is left on that order = its loss: kg × (its purchase rate − scrap rate).
// Replaces the "lower of today's cost and the old PO rate" of rule 51 for these orders.

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface OldMove {
  /** "ALLOC:12" / "ASSIGN:345" */
  ref: string;
  date: string;
  toOrderId: number;
  /** Order it was bought / cut for; null = not traced. */
  fromOrderId: number | null;
  section: string;
  kg: number | null;
  what: string;
  /** Words of the stock origin ("From purchase – only WO-5 bought …"). */
  how: string | null;
}

export type SkipWhy = 'NOT_STARTED' | 'STARTED_BEFORE' | 'OWN_MATERIAL' | 'NEW_PURCHASE';

/** Day of the purchase named in the origin words ("(RM receipt RCV-1, 05-12-2026)"); null = no purchase named. */
export function purchaseDay(how: string | null | undefined): string | null {
  const m = /\((?:RM receipt|Tally purchase)[^;]*?,\s*(\d{2})-(\d{2})-(\d{4})\)/.exec(String(how ?? ''));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Why a move is not old material at scrap value; null = it is. `startedOn` = first production entry of the new order. */
export function skipMove(m: OldMove, startedOn: string | null, from: string): SkipWhy | null {
  if (!startedOn) return 'NOT_STARTED';
  if (startedOn < from) return 'STARTED_BEFORE';
  if (m.fromOrderId === m.toOrderId) return 'OWN_MATERIAL';
  const p = purchaseDay(m.how);
  if (p && p >= from) return 'NEW_PURCHASE';
  return null;
}

/** Scrap value of a move; null = weight or scrap rate missing (never estimated). */
export const scrapValue = (kg: number | null, rate: number | null): number | null => (kg === null || rate === null ? null : r2(kg * rate));

/** Loss left on the order the material was bought for; null = its purchase rate is not known. */
export function lossOnOld(kg: number, buyRate: number | null, scrapRate: number): number | null {
  return buyRate === null ? null : r2(kg * (buyRate - scrapRate));
}

/** Rs/kg the order paid for its own steel (purchase lines with a weight). */
export function buyRateOf(lines: { kg: number | null; amount: number }[]): number | null {
  const w = lines.filter((l) => (l.kg ?? 0) > 0 && l.amount > 0);
  const kg = w.reduce((a, l) => a + l.kg!, 0);
  return kg > 0 ? r2(w.reduce((a, l) => a + l.amount, 0) / kg) : null;
}
