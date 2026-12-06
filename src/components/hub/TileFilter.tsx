'use client';
/**
 * "filter" tiles of client pages (Puja 06-12-2026 tile rule): the tile filters the list on the same page, the filter
 * lives in the URL (so browser / phone Back and a reload keep it), and the list gets the shared heading
 * "Tile · figure · N rows · filter" with "Why 0" when empty. Server pages use filterHref / filterHeading directly.
 */
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { filterHeading } from '@/lib/ui/drill';

/** One URL query value as page state; setting it pushes a history entry (Back undoes it), scroll kept. */
export function useUrlFilter(param: string): [string, (v: string) => void] {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = sp?.get(param) ?? '';
  const set = (v: string) => {
    const u = new URLSearchParams(sp?.toString() ?? '');
    if (v) u.set(param, v);
    else u.delete(param);
    const q = u.toString();
    router.push(`${pathname}${q ? `?${q}` : ''}`, { scroll: false });
  };
  return [value, set];
}

/** Heading of a filtered list: "← All" + tile + figure + rows + filter; "Why 0" when nothing matches. */
export function TileFilterHead({ id, tile, n, figure, noun, filter, whyZero, onClear }: { id?: string; tile: string; n: number; figure?: string | null; noun?: [string, string]; filter?: string | null; whyZero?: string; onClear: () => void }) {
  return (
    <div id={id} className="flex flex-wrap items-center gap-2 text-sm" data-tile-heading>
      <button type="button" onClick={onClear} className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
        ← All
      </button>
      <span className="font-semibold text-slate-900">{filterHeading(tile, n, { figure, noun, filter })}</span>
      {n === 0 && <span className="text-xs text-amber-700">Why 0: {whyZero ?? `no row is “${tile}”.`}</span>}
    </div>
  );
}
