// Order of the rows on Stage entry (bar cards in Cutting, order · mark line items in the later stages, galvanising OUT
// readiness). ONE function for every list of the screen: the stage-wise priority (backlog 3.9) decides it here – the
// tables render rows exactly in the order this returns. Today: mark priority P1 … P5 first (stable), else the order the
// server gives (pieces ready first, then the order priority High / Normal / Low). Pure and client-safe.
import { sortByMarkPriority } from '../planning/markPriority';

export function sortRows<T extends { markPriority?: number | null }>(rows: readonly T[]): T[] {
  return sortByMarkPriority(rows, (r) => r.markPriority ?? null);
}
