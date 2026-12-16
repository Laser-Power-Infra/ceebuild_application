/**
 * Store rows less the bars asked by PENDING stock allocations (Puja 16-12-2026: stock asked for another order is never
 * planned for this one). A row already reserved to an order is left as it is; a row fully asked drops out.
 */
export function lessAsked<R extends { id: number; qty: number; reservedIndentNo: string | null }>(rows: R[], asked: ReadonlyMap<number, number>): R[] {
  const out: R[] = [];
  for (const r of rows) {
    const a = r.reservedIndentNo ? 0 : (asked.get(r.id) ?? 0);
    if (a <= 0) out.push(r);
    else if (r.qty - a > 0) out.push({ ...r, qty: r.qty - a });
  }
  return out;
}
