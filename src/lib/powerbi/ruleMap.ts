// S11 report pages -> Power BI tables -> difference rules (pure). Table names are unknown until discovery,
// so pages are matched to tables by normalised name; whatever does not match is listed. tests/powerbi.test.ts

import type { RuleMapEntry } from './config';

export const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(tbl|table|fact|dim|v|vw)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const tokens = (s: string) => new Set(normName(s).split(' ').filter((t) => t.length > 1 && t !== 'and'));

export interface PageMatch {
  page: string;
  table: string | null;
  how: 'exact' | 'contains' | 'words' | null;
}

/** Best table per report page: same normalised name, else one contains the other, else ≥ 60 % shared words. */
export function matchPages(pages: string[], tables: string[]): { matches: PageMatch[]; unmatchedPages: string[]; unmatchedTables: string[] } {
  const used = new Set<string>();
  const pick = (page: string): PageMatch => {
    const n = normName(page);
    const free = tables.filter((t) => !used.has(t));
    let t = free.find((x) => normName(x) === n);
    if (t) return { page, table: t, how: 'exact' };
    t = free.filter((x) => normName(x) && (normName(x).includes(n) || n.includes(normName(x)))).sort((a, b) => Math.abs(normName(a).length - n.length) - Math.abs(normName(b).length - n.length))[0];
    if (t) return { page, table: t, how: 'contains' };
    const pt = tokens(page);
    let best: { t: string; s: number } | null = null;
    for (const x of free) {
      const xt = tokens(x);
      const inter = [...pt].filter((w) => xt.has(w)).length;
      const s = inter / Math.max(1, new Set([...pt, ...xt]).size);
      if (s >= 0.6 && (!best || s > best.s)) best = { t: x, s };
    }
    return best ? { page, table: best.t, how: 'words' } : { page, table: null, how: null };
  };
  // Exact matches first so a loose match never takes an exact one's table.
  const order = [...pages].sort((a, b) => Number(!tables.some((t) => normName(t) === normName(b))) - Number(!tables.some((t) => normName(t) === normName(a))));
  const byPage = new Map<string, PageMatch>();
  for (const p of order) {
    const m = pick(p);
    if (m.table) used.add(m.table);
    byPage.set(p, m);
  }
  const matches = pages.map((p) => byPage.get(p)!);
  return { matches, unmatchedPages: matches.filter((m) => !m.table).map((m) => m.page), unmatchedTables: tables.filter((t) => !used.has(t)) };
}

export interface RuleSourceRow {
  ruleCode: string;
  what: string;
  page: string;
  table: string | null;
  how: PageMatch['how'];
}

/** One row per rule × page of the S11 rule map, with the matched table (null = not found / not discovered). */
export function ruleSourceRows(ruleMap: RuleMapEntry[], matches: PageMatch[]): RuleSourceRow[] {
  const m = new Map(matches.map((x) => [x.page, x]));
  return ruleMap.flatMap((e) => e.rules.flatMap((r) => e.pages.map((p) => ({ ruleCode: r, what: e.what, page: p, table: m.get(p)?.table ?? null, how: m.get(p)?.how ?? null }))));
}
