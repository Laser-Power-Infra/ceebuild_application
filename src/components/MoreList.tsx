'use client';

import { useState, type ReactNode } from 'react';

/**
 * A list shown in full, collapsed to the first `limit` items by default, with a "show all N" /
 * "show less" toggle (Puja 01-12-2026: no "…and N more" text that hides items without a way to see them).
 */
export function MoreList({ items, limit, sep = ', ', noun = 'more' }: { items: string[]; limit: number; sep?: string; noun?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <>
      {shown.join(sep)}
      {items.length > limit && (
        <>
          {' '}
          <button type="button" className="font-semibold underline" onClick={() => setAll((x) => !x)} aria-expanded={all}>
            {all ? 'show less' : `and ${items.length - limit} ${noun} (show all)`}
          </button>
        </>
      )}
    </>
  );
}

/** Same as MoreList for rendered rows: the first `limit` items, then a "show all N" / "show less" toggle. */
export function MoreItems<T>({ items, limit, render, noun = 'more' }: { items: T[]; limit: number; render: (item: T, index: number) => ReactNode; noun?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <>
      {shown.map(render)}
      {items.length > limit && (
        <button type="button" className="text-left font-semibold underline" onClick={() => setAll((x) => !x)} aria-expanded={all}>
          {all ? 'show less' : `show all ${items.length} (${items.length - limit} ${noun})`}
        </button>
      )}
    </>
  );
}
