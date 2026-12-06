/**
 * Heading of a list filtered by a tile on the same page (Puja 06-12-2026 tile rule, `filter` tiles). Server-safe: one
 * line "Tile · figure · N rows · filter", a Back link to the page without the filter (the browser back does the same,
 * filters and scroll kept), the "why 0" line when empty and, when given, the list-total = tile check.
 * The list behind a tile on another page uses <DrillListView> (/drill/<key>); this is its same-page twin.
 */
import Link from 'next/link';
import { filterLine, filterMatches, type FilterLineInput } from '@/lib/ui/drillFilter';

export function FilterHead({
  back,
  why0,
  check,
  id,
  ...line
}: FilterLineInput & {
  /** Page without this filter. */
  back: string;
  /** Why the list is empty (source / basis), shown when n = 0. */
  why0?: string;
  /** Tile figure vs list total (numbers); shown as ✓ / ✗. */
  check?: { tile: number | null; list: number; tol?: number; fmt?: (n: number) => string } | null;
  id?: string;
}) {
  const ok = check ? filterMatches(check.tile, check.list, check.tol ?? 0) : true;
  const f = check?.fmt ?? ((n: number) => n.toLocaleString('en-IN'));
  return (
    <div id={id} className="flex scroll-mt-20 flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3 py-1.5 text-xs">
      <Link href={back} className="rounded-md border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-700">
        ← Back
      </Link>
      <b className="text-slate-900">{filterLine(line)}</b>
      {check && check.tile !== null && <span className={ok ? 'text-emerald-700' : 'font-semibold text-rose-700'}>{ok ? 'list = tile ✓' : `✗ list ${f(check.list)} vs tile ${f(check.tile)}`}</span>}
      {line.n === 0 && why0 && <span className="text-amber-700">Why 0: {why0}</span>}
    </div>
  );
}
