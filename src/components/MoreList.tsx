'use client';

import { useState } from 'react';

/** A list cut to the first `limit` items with a clickable "and N more" that expands it in place. */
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
            {all ? 'show less' : `and ${items.length - limit} ${noun}`}
          </button>
        </>
      )}
    </>
  );
}
