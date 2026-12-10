// Backlog 1.9 (Puja 09-12-2026): part drawings generated automatically after an RM receipt (pure helpers, unit-tested).

/** The orders of one receipt save that get the automatic part drawings: each order once, in first-seen order. */
export function ordersForPartDrawings(orderIds: number[]): number[] {
  return [...new Set(orderIds.filter((id) => Number.isInteger(id) && id > 0))];
}

/** Note shown with the saved receipt (none when nothing was generated). */
export function partDrawingsAfterReceiptNote(generated: number): string | null {
  return generated > 0 ? `${generated} part drawing(s) generated automatically (material received).` : null;
}
