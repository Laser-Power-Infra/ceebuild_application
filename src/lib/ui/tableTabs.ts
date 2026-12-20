// Rule 279 (Puja 20-12-2026: "kisi bhi page pr do table ni chahie mjhe, agr do table h to unko tab pr dalo"): which
// parts of a page become tabs. Pure (works on anything shaped like a DOM element) so it is tested without a browser.

export interface ElLike {
  parentElement: ElLike | null;
  previousElementSibling: ElLike | null;
  tagName: string;
  textContent: string | null;
  querySelector(sel: string): unknown;
}

/** At most this many tabs; a page with more table blocks (e.g. one small table per card) is left as it is. */
export const MAX_TABLE_TABS = 12;

const isHeading = (e: ElLike) => /^H[1-5]$/.test(e.tagName.toUpperCase()) || (String(e.textContent ?? '').trim().length > 0 && String(e.textContent ?? '').trim().length <= 80 && !e.querySelector('table,input,select,textarea,button'));

/** Tab groups (each = the elements shown together: an optional heading just before it + the block holding its table), or null. */
export function planTableTabs(tables: ElLike[]): { container: ElLike; groups: ElLike[][] } | null {
  if (tables.length < 2) return null;
  const chain = (e: ElLike) => {
    const out: ElLike[] = [];
    for (let p = e.parentElement; p; p = p.parentElement) out.push(p);
    return out;
  };
  let common = chain(tables[0]);
  for (const t of tables.slice(1)) {
    const c = new Set(chain(t));
    common = common.filter((x) => c.has(x));
  }
  const container = common[0];
  if (!container) return null;
  const blocks: ElLike[] = [];
  for (const t of tables) {
    let b: ElLike = t;
    while (b.parentElement && b.parentElement !== container) b = b.parentElement;
    if (!blocks.includes(b)) blocks.push(b);
  }
  if (blocks.length < 2 || blocks.length > MAX_TABLE_TABS) return null;
  const taken = new Set<ElLike>(blocks);
  const groups = blocks.map((b) => {
    const prev = b.previousElementSibling;
    if (prev && !taken.has(prev) && isHeading(prev)) {
      taken.add(prev);
      return [prev, b];
    }
    return [b];
  });
  return { container, groups };
}
