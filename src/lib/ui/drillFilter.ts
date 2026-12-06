/**
 * Tiles that FILTER a list on their own page (Puja 06-12-2026 tile rule, `filter` in tileInventory): the tile links to
 * the same page with a filter in the query + an #anchor to the list, and the list starts with one line that repeats
 * the tile name + figure + count + filter ("Open (no action yet) · 4 bills · not matched, no action"). Pure, client-safe.
 */

export interface FilterLineInput {
  /** Tile name as on the tile. */
  tile: string;
  /** Figure as the tile prints it (₹ / MT …); left out for a pure count tile (the count is the figure). */
  figure?: string | number | null;
  /** Rows in the filtered list. */
  n: number;
  noun: [string, string];
  /** Filter in words. */
  filter?: string | null;
}

/** "Tile · figure · N rows · filter" – the heading line of a filtered list. */
export function filterLine(p: FilterLineInput): string {
  const parts = [p.tile];
  if (p.figure !== null && p.figure !== undefined && p.figure !== '') parts.push(String(p.figure));
  parts.push(`${p.n.toLocaleString('en-IN')} ${p.n === 1 ? p.noun[0] : p.noun[1]}`);
  if (p.filter) parts.push(p.filter);
  return parts.join(' · ');
}

/** Link of a filter tile: `base` + the filter params (empty ones dropped) + `#anchor` of the list. */
export function filterHref(base: string, params: Record<string, string | number | null | undefined> = {}, anchor?: string | null): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') u.set(k, String(v));
  const q = u.toString();
  return `${base}${q ? `${base.includes('?') ? '&' : '?'}${q}` : ''}${anchor ? `#${anchor}` : ''}`;
}

/** Does the filtered list match the tile? Count tiles compare rows; amount tiles compare the summed figure (±1). */
export function filterMatches(tile: number | null | undefined, list: number, tol = 0): boolean {
  if (tile === null || tile === undefined) return true;
  return Math.abs(tile - list) <= tol + 1e-9;
}
