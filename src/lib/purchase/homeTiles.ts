/**
 * Figures of the Purchase home tiles (Puja 06-12-2026). Pure: the same filters as the lists the tiles open
 * (/purchase/section?v=lines&g=all&s=toorder and ?v=pending), so list total = tile figure. null = source failed ("–").
 */
export const TO_PLACE_STATUSES = ['TO_ORDER', 'QUOTE_AWAITED'] as const;
export const isToPlace = (status: string) => (TO_PLACE_STATUSES as readonly string[]).includes(status);

export function purchaseHomeFigures(
  lines: { status: string; kg: number | null }[] | null,
  pending: { balanceKg: number; followUpDue: boolean }[] | null,
) {
  const place = lines?.filter((l) => isToPlace(l.status)) ?? null;
  return {
    toPlace: place ? { n: place.length, kg: place.reduce((s, l) => s + (l.kg ?? 0), 0) } : null,
    openPos: pending ? { n: pending.length, balanceKg: pending.reduce((s, p) => s + p.balanceKg, 0), followUpDue: pending.filter((p) => p.followUpDue).length } : null,
  };
}
