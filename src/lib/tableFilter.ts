// Client-side filtering for the indent / RM receipt / cutting plan tables (Puja 28-11). Pure.

export interface FilterCol<T> {
  key: string;
  value: (r: T) => string | number | null;
  /** Several values per row for a select filter (e.g. the items behind a line). */
  values?: (r: T) => string[];
}

export interface FilterToggle<T> {
  key: string;
  test: (r: T) => boolean;
}

export interface FilterState {
  /** One value per column, or several (any of them – e.g. the RM indent register's section multi-select); '' / [] = off. */
  selects: Record<string, string | string[]>;
  ranges: Record<string, { min: string; max: string }>;
  toggles: Record<string, boolean>;
  search: string;
}

/** Rows passing every active filter: select per column, numeric range, toggles, free-text search. */
export function applyFilters<T>(rows: T[], cols: FilterCol<T>[], state: FilterState, toggles: FilterToggle<T>[] = []): T[] {
  const q = state.search.trim().toLowerCase();
  return rows.filter((r) => {
    for (const c of cols) {
      const sel = state.selects[c.key];
      const want = Array.isArray(sel) ? sel : sel ? [sel] : [];
      if (want.length) {
        const vals = c.values ? c.values(r) : [String(c.value(r) ?? '')];
        if (!want.some((w) => vals.includes(w))) return false;
      }
      const rg = state.ranges[c.key];
      if (rg && (rg.min !== '' || rg.max !== '')) {
        const v = Number(c.value(r));
        if (!Number.isFinite(v)) return false;
        if (rg.min !== '' && v < Number(rg.min)) return false;
        if (rg.max !== '' && v > Number(rg.max)) return false;
      }
    }
    for (const t of toggles) if (state.toggles[t.key] && !t.test(r)) return false;
    if (q && !cols.some((c) => String(c.value(r) ?? '').toLowerCase().includes(q))) return false;
    return true;
  });
}

/** Sum of a numeric column over rows (the totals row follows the filtered rows). */
export const sumOf = <T>(rows: T[], value: (r: T) => string | number | null) => rows.reduce((a, r) => a + (Number(value(r)) || 0), 0);
