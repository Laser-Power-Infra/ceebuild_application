/** "as of" line of a tile: dd Mon, stale (amber) when older than `staleDays` (Puja 06-12-2026: never a silent old / false 0). */
export function asOfInfo(asOf: string | null | undefined, today: string, staleDays: number | null | undefined) {
  if (!asOf) return null;
  const d = asOf.slice(0, 10);
  const age = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
  const txt = new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  return { text: `as of ${txt}`, age, stale: staleDays != null && age > staleDays };
}

/** Monday of the week of `today` (yyyy-mm-dd). */
export function weekStart(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86_400_000).toISOString().slice(0, 10);
}
