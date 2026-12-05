// Mini summary tiles (Puja 05-12-2026, common to every segment): "every page shall have small summary tiles on top,
// very small, 1 cm by 1 cm on a 14 inch screen". A CSS cm is ~1 physical cm on a 14" FHD laptop at 150 % scaling.
// One tile = a tiny label + the main figure; everything else (MT, Rs, sub-text, source) goes in the hover title.
// Client-safe (class strings only). Used by Kpi, TemplateTile, stores / growth tiles; hub `.tile` follows cb-ui.css.

/** Tile box: 1 cm high and at least 1 cm wide; grows sideways only for a longer label / number. */
export const MINI_TILE =
  'inline-flex min-h-[1cm] min-w-[1cm] max-w-[9rem] flex-col items-start justify-center gap-0 rounded-md border px-1.5 py-0.5 text-left leading-none shadow-sm';
/** Label: 9 px, one line, cut with … (full text in the title). */
export const MINI_LABEL = 'block max-w-full truncate text-[9px] font-semibold uppercase tracking-wide text-slate-500';
/** Main figure: 14 px bold. */
export const MINI_VALUE = 'block max-w-full truncate text-[14px] font-bold leading-tight tabular-nums';
/** Row of mini tiles above the page content. */
export const MINI_ROW = 'flex flex-wrap items-stretch gap-1.5';

/** Hover text of a tile: label, then every extra line that does not fit in 1 cm. */
export function miniTitle(label: string, ...extra: (string | number | null | undefined | false)[]): string {
  return [label, ...extra.filter((x): x is string | number => x !== null && x !== undefined && x !== false && String(x).trim() !== '').map(String)].join(' · ');
}
