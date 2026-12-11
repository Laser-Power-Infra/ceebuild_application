// RM indent register filters (Puja 11-12-2026: "Add section filters on the RM indent page – rather give all possible
// filters on the tab for RM indent"). Pure and client-safe – tests/indentRegisterFilter.test.ts; the screen is
// src/modules/rm/ui/IndentRegister.tsx (/planning/indent and Order › RM indent).
//  - Filters on top of the status tabs: section (several), length from / to, length type, indent no. (several), indent
//    type (primary / supplementary – the register lists issued indents only, so no draft choice), ordered to (several), supplier PO no. (several), mark (text inside the line's marks), hold reason, due /
//    delivery date from / to (lines with a date only), stock lot kind, MT range and the free-text search. The tab counts
//    follow every other filter; each choice shows how many rows it would give with the other filters (and the tab) on.
//  - The line is tracked by the indent no. only (Puja 11-12-2026: "tracking only through indent no against clients"): no
//    party name / PO no. / docket no. filter, and the search never looks at client data (the rows carry none).
//  - One filter system: the selects (any of the chosen values) and the number ranges go through applyFilters
//    (src/lib/tableFilter.ts, the indent / receipt / cutting tables' filter); the rest are its toggles.
//  - Kept in the URL (r… params, other params left alone) so Back and a shared link keep them.
import { applyFilters, type FilterCol, type FilterToggle } from '@/lib/tableFilter';
import { REGISTER_STATUSES, registerTotals, statusCounts, type LotUsed, type RegisterRow, type RegisterStatus } from './indentRegister';

export type RegisterTab = 'All' | RegisterStatus;
export const REGISTER_TABS: readonly RegisterTab[] = ['All', ...REGISTER_STATUSES];

/** Indent type choice (the register lists issued indents only – Puja 11-12-2026 – so there is no draft choice). */
export const INDENT_TYPE_PICKS = { PRIMARY: 'Primary indent', SUPPLEMENTARY: 'Supplementary indent' } as const;
export type IndentTypePick = keyof typeof INDENT_TYPE_PICKS;

/** Hold reason / stock lot choices besides the values themselves. */
export const ANY = 'ANY';
export const NONE = 'NONE';
export const LOT_KIND_LABEL: Record<LotUsed['kind'], string> = { STORE: 'Store row', RECEIVED: 'Received lot', ALLOCATED: 'Approved stock allocation' };
/** Supplier PO choice for lines without a supplier PO no. */
export const NO_PO = '(no supplier PO no.)';

export interface RegisterFilter {
  tab: RegisterTab;
  /** Section keys (any of them). */
  sec: string[];
  /** Length (mm) from / to. */
  lmin: number | null;
  lmax: number | null;
  /** Length types ("Custom cut length", "Standard 6 m", "Store stock length", "Received bars (given to the order)" …). */
  ltype: string[];
  /** Indent nos. */
  ind: string[];
  /** Primary / supplementary indent. */
  ityp: IndentTypePick | null;
  /** "Ordered to" choices (orderedToKey). */
  oto: string[];
  /** Supplier PO nos. (NO_PO = lines without one). */
  po: string[];
  /** Text inside one of the line's marks. */
  mark: string;
  /** ANY / NONE / one hold reason as shown. */
  hold: string | null;
  /** Due / delivery date from / to (yyyy-mm-dd). */
  dfrom: string | null;
  dto: string | null;
  /** ANY / NONE / STORE / RECEIVED / ALLOCATED. */
  lot: string | null;
  /** Required MT from / to. */
  mtmin: number | null;
  mtmax: number | null;
  q: string;
}

export const NO_REGISTER_FILTER: RegisterFilter = {
  tab: 'All',
  sec: [],
  lmin: null,
  lmax: null,
  ltype: [],
  ind: [],
  ityp: null,
  oto: [],
  po: [],
  mark: '',
  hold: null,
  dfrom: null,
  dto: null,
  lot: null,
  mtmin: null,
  mtmax: null,
  q: '',
};

/** One filter = one facet (what "×" on its chip clears). */
export const FACETS = ['sec', 'len', 'ltype', 'ind', 'ityp', 'oto', 'po', 'mark', 'hold', 'due', 'lot', 'mt', 'q'] as const;
export type Facet = (typeof FACETS)[number] | 'tab';

// ------------------------------------------------------------- URL

/** URL params of the register (prefixed so they never clash with the order page's ?tab=). */
export const REGISTER_PARAM = {
  tab: 'rt',
  sec: 'rsec',
  lmin: 'rlmin',
  lmax: 'rlmax',
  ltype: 'rlt',
  ind: 'rind',
  ityp: 'rityp',
  oto: 'roto',
  po: 'rpo',
  mark: 'rmk',
  hold: 'rhold',
  dfrom: 'rdf',
  dto: 'rdt',
  lot: 'rlot',
  mtmin: 'rmtmin',
  mtmax: 'rmtmax',
  q: 'rq',
} as const satisfies Record<keyof RegisterFilter, string>;
const PARAM_NAMES: string[] = Object.values(REGISTER_PARAM);

type Query = URLSearchParams | string | Record<string, string | string[] | undefined>;

function searchParamsOf(q: Query): URLSearchParams {
  if (q instanceof URLSearchParams) return q;
  if (typeof q === 'string') return new URLSearchParams(q.startsWith('?') ? q.slice(1) : q);
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) sp.append(k, x);
  return sp;
}

const clip = (s: string) => s.trim().slice(0, 120);
const numOf = (v: string | null, whole: boolean): number | null => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return whole ? Math.round(n) : n;
};
const dateOf = (v: string | null) => {
  const t = String(v ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
};

/** The filter from the URL (?rsec=A&rsec=B&rlmin=…); anything unreadable = off. */
export function parseRegisterFilter(q: Query): RegisterFilter {
  const sp = searchParamsOf(q);
  const one = (k: keyof RegisterFilter) => sp.get(REGISTER_PARAM[k]);
  const many = (k: keyof RegisterFilter) => [...new Set(sp.getAll(REGISTER_PARAM[k]).map(clip).filter(Boolean))];
  const tab = one('tab');
  const ityp = one('ityp');
  const lot = one('lot');
  const hold = clip(one('hold') ?? '');
  return {
    tab: REGISTER_TABS.includes(tab as RegisterTab) ? (tab as RegisterTab) : 'All',
    sec: many('sec'),
    lmin: numOf(one('lmin'), true),
    lmax: numOf(one('lmax'), true),
    ltype: many('ltype'),
    ind: many('ind'),
    ityp: ityp && ityp in INDENT_TYPE_PICKS ? (ityp as IndentTypePick) : null,
    oto: many('oto'),
    po: many('po'),
    mark: clip(one('mark') ?? ''),
    hold: hold || null,
    dfrom: dateOf(one('dfrom')),
    dto: dateOf(one('dto')),
    lot: lot && (lot === ANY || lot === NONE || lot in LOT_KIND_LABEL) ? lot : null,
    mtmin: numOf(one('mtmin'), false),
    mtmax: numOf(one('mtmax'), false),
    q: clip(one('q') ?? ''),
  };
}

/** The URL params of a filter (only what is set; tab "All" left out). */
export function registerFilterParams(f: RegisterFilter): [string, string][] {
  const out: [string, string][] = [];
  const put = (k: keyof RegisterFilter, v: string | number | null | undefined) => {
    if (v !== null && v !== undefined && String(v).trim() !== '') out.push([REGISTER_PARAM[k], String(v)]);
  };
  if (f.tab !== 'All') put('tab', f.tab);
  for (const v of f.sec) put('sec', v);
  put('lmin', f.lmin);
  put('lmax', f.lmax);
  for (const v of f.ltype) put('ltype', v);
  for (const v of f.ind) put('ind', v);
  put('ityp', f.ityp);
  for (const v of f.oto) put('oto', v);
  for (const v of f.po) put('po', v);
  put('mark', f.mark.trim());
  put('hold', f.hold);
  put('dfrom', f.dfrom);
  put('dto', f.dto);
  put('lot', f.lot);
  put('mtmin', f.mtmin);
  put('mtmax', f.mtmax);
  put('q', f.q.trim());
  return out;
}

/** `href` with the register params replaced by `f` (every other param and the #hash kept); `extra` params set too. */
export function withRegisterFilter(href: string, f: RegisterFilter, extra: Record<string, string> = {}): string {
  const u = new URL(href, 'http://local');
  for (const k of PARAM_NAMES) u.searchParams.delete(k);
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  for (const [k, v] of registerFilterParams(f)) u.searchParams.append(k, v);
  const qs = u.searchParams.toString();
  return `${u.pathname}${qs ? `?${qs}` : ''}${u.hash}`;
}

/** The RM indent register (/planning/indent) filtered to one indent – how every Purchase screen opens an indent no.
 *  (Puja 11-12-2026, rule 240: "tracking only through indent no against clients", never the order page). */
export const indentRegisterHref = (indentNo: string | readonly string[]): string =>
  withRegisterFilter('/planning/indent', { ...NO_REGISTER_FILTER, ind: (typeof indentNo === 'string' ? [indentNo] : [...indentNo]).filter(Boolean) });

// ------------------------------------------------------------- filtering

const markKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const ymd = (d: string | null) => (d ? d.slice(0, 10) : null);
/** Supplier PO nos. of a row ("R-PO-138, R-PO-141" → both), NO_PO when none. */
export const poRefsOf = (r: Pick<RegisterRow, 'poRef'>): string[] => {
  const xs = (r.poRef ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return xs.length ? xs : [NO_PO];
};

const hayOf = new WeakMap<RegisterRow, string>();
/** Every word typed must be in the row's own words: indent, section, length, marks, ordered to, supplier PO, lots, hold. */
function haystack(r: RegisterRow): string {
  const hit = hayOf.get(r);
  if (hit !== undefined) return hit;
  const s = [
    r.indentNo,
    r.indentStatusLabel,
    r.indentKind === 'SUPPLEMENTARY' ? 'supplementary' : 'primary',
    r.sectionLabel,
    r.sectionKey,
    r.lengthType,
    String(r.lengthMm),
    r.marks.join(' '),
    r.status,
    r.orderedTo,
    r.orderedToKeys.join(' '),
    r.poRef,
    r.holdReason,
    ...r.lots.flatMap((l) => [l.lot, l.markNo, l.assignedBy, l.basis]),
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
  hayOf.set(r, s);
  return s;
}

const COLS: FilterCol<RegisterRow>[] = [
  { key: 'sec', value: (r) => r.sectionKey },
  { key: 'ltype', value: (r) => r.lengthType },
  { key: 'ind', value: (r) => r.indentNo },
  { key: 'oto', value: (r) => r.orderedToKeys.join('; '), values: (r) => r.orderedToKeys },
  { key: 'po', value: (r) => r.poRef, values: poRefsOf },
  { key: 'len', value: (r) => r.lengthMm },
  { key: 'mt', value: (r) => r.requiredKg / 1000 },
];

const typeIs = (k: IndentTypePick) => (r: RegisterRow) => r.indentKind === k;

const rangeOf = (min: number | null, max: number | null) => ({ min: min === null ? '' : String(min), max: max === null ? '' : String(max) });

/** The rows passing the filter; `skip` = facets left out (the tab counts skip the tab, each choice list skips itself). */
export function filterRegister(rows: RegisterRow[], f: RegisterFilter, skip: readonly Facet[] = []): RegisterRow[] {
  const on = (k: Facet) => !skip.includes(k);
  const words = f.q.toUpperCase().split(/\s+/).filter(Boolean);
  const mark = markKey(f.mark);
  const toggles: FilterToggle<RegisterRow>[] = [
    { key: 'tab', test: (r) => r.status === f.tab },
    { key: 'ityp', test: (r) => !!f.ityp && typeIs(f.ityp)(r) },
    { key: 'mark', test: (r) => r.marks.some((m) => markKey(m).includes(mark)) },
    { key: 'hold', test: (r) => (f.hold === ANY ? !!r.holdReason : f.hold === NONE ? !r.holdReason : r.holdReason === f.hold) },
    {
      key: 'due',
      test: (r) => {
        const d = ymd(r.deliveryDate);
        return !!d && (!f.dfrom || d >= f.dfrom) && (!f.dto || d <= f.dto);
      },
    },
    { key: 'lot', test: (r) => (f.lot === ANY ? r.lots.length > 0 : f.lot === NONE ? r.lots.length === 0 : r.lots.some((l) => l.kind === f.lot)) },
    { key: 'q', test: (r) => words.every((w) => haystack(r).includes(w)) },
  ];
  const active: Record<string, boolean> = {
    tab: on('tab') && f.tab !== 'All',
    ityp: on('ityp') && !!f.ityp,
    mark: on('mark') && !!mark,
    hold: on('hold') && !!f.hold,
    due: on('due') && !!(f.dfrom || f.dto),
    lot: on('lot') && !!f.lot,
    q: on('q') && words.length > 0,
  };
  return applyFilters(
    rows,
    COLS,
    {
      selects: { sec: on('sec') ? f.sec : [], ltype: on('ltype') ? f.ltype : [], ind: on('ind') ? f.ind : [], oto: on('oto') ? f.oto : [], po: on('po') ? f.po : [] },
      ranges: { len: on('len') ? rangeOf(f.lmin, f.lmax) : rangeOf(null, null), mt: on('mt') ? rangeOf(f.mtmin, f.mtmax) : rangeOf(null, null) },
      toggles: active,
      search: '',
    },
    toggles,
  );
}

/** Any filter set besides the tab ("Clear filters" shows, the filter line is drawn). */
export const hasRegisterFilter = (f: RegisterFilter): boolean => registerFilterParams({ ...f, tab: 'All' }).length > 0;

/** The filter with one facet cleared (its chip's ×); 'tab' = back to All. */
export function clearFacet(f: RegisterFilter, facet: Facet): RegisterFilter {
  const n = NO_REGISTER_FILTER;
  switch (facet) {
    case 'len':
      return { ...f, lmin: null, lmax: null };
    case 'due':
      return { ...f, dfrom: null, dto: null };
    case 'mt':
      return { ...f, mtmin: null, mtmax: null };
    default:
      return { ...f, [facet]: n[facet] };
  }
}

/** Every filter off, the tab kept ("Clear filters"). */
export const clearFilters = (f: RegisterFilter): RegisterFilter => ({ ...NO_REGISTER_FILTER, tab: f.tab });

// ------------------------------------------------------------- choices, counts, totals

export interface Choice {
  value: string;
  label: string;
  /** Rows this choice gives with the other filters (and the tab) on. */
  count: number;
}

const byText = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

/** Choices of a facet: every value present in the register (so a choice never disappears), counted on the other filters. */
function choices(rows: RegisterRow[], facetRows: RegisterRow[], valuesOf: (r: RegisterRow) => string[], labelOf: (v: string) => string, selected: readonly string[] = []): Choice[] {
  const count = new Map<string, number>();
  for (const r of rows) for (const v of new Set(valuesOf(r))) if (v) count.set(v, 0);
  for (const v of selected) if (v && !count.has(v)) count.set(v, 0);
  for (const r of facetRows) for (const v of new Set(valuesOf(r))) if (v) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].map(([value, n]) => ({ value, label: labelOf(value), count: n })).sort((a, b) => byText(a.label, b.label));
}

export interface RegisterView {
  /** Rows of the table (every filter + the tab). */
  shown: RegisterRow[];
  /** Tab chips: every filter but the tab. */
  counts: Record<RegisterTab, number>;
  totals: ReturnType<typeof registerTotals>;
  /** Section key → label (first label seen). */
  sectionLabels: Map<string, string>;
  choices: {
    sec: Choice[];
    ltype: Choice[];
    ind: Choice[];
    ityp: Choice[];
    oto: Choice[];
    po: Choice[];
    hold: Choice[];
    lot: Choice[];
  };
}

/** Everything the register screen draws from the rows and the filter. */
export function registerView(rows: RegisterRow[], f: RegisterFilter): RegisterView {
  const shown = filterRegister(rows, f);
  const counts = statusCounts(filterRegister(rows, f, ['tab']));
  const sectionLabels = new Map<string, string>();
  for (const r of rows) if (!sectionLabels.has(r.sectionKey)) sectionLabels.set(r.sectionKey, r.sectionLabel);
  const without = (k: Facet) => filterRegister(rows, f, [k]);
  const typRows = without('ityp');
  const holdRows = without('hold');
  const lotRows = without('lot');
  const holds = [...new Set(rows.map((r) => r.holdReason).filter((h): h is string => !!h))].sort(byText);
  return {
    shown,
    counts,
    totals: registerTotals(shown),
    sectionLabels,
    choices: {
      sec: choices(rows, without('sec'), (r) => [r.sectionKey], (v) => sectionLabels.get(v) ?? v, f.sec),
      ltype: choices(rows, without('ltype'), (r) => [r.lengthType], (v) => v, f.ltype),
      ind: choices(rows, without('ind'), (r) => [r.indentNo], (v) => v, f.ind),
      ityp: (Object.keys(INDENT_TYPE_PICKS) as IndentTypePick[]).map((k) => ({ value: k, label: INDENT_TYPE_PICKS[k], count: typRows.filter(typeIs(k)).length })),
      oto: choices(rows, without('oto'), (r) => r.orderedToKeys, (v) => v, f.oto),
      po: choices(rows, without('po'), poRefsOf, (v) => v, f.po),
      hold: [
        { value: ANY, label: 'Any hold reason', count: holdRows.filter((r) => !!r.holdReason).length },
        { value: NONE, label: 'No hold', count: holdRows.filter((r) => !r.holdReason).length },
        ...holds.map((h) => ({ value: h, label: h, count: holdRows.filter((r) => r.holdReason === h).length })),
      ],
      lot: [
        { value: ANY, label: 'Any stock lot', count: lotRows.filter((r) => r.lots.length > 0).length },
        { value: NONE, label: 'No stock lot', count: lotRows.filter((r) => r.lots.length === 0).length },
        ...(Object.keys(LOT_KIND_LABEL) as LotUsed['kind'][]).map((k) => ({ value: k, label: LOT_KIND_LABEL[k], count: lotRows.filter((r) => r.lots.some((l) => l.kind === k)).length })),
      ],
    },
  };
}

// ------------------------------------------------------------- the filter line

const dmy = (d: string) => d.split('-').reverse().join('-');
const fromTo = (a: string | number | null, b: string | number | null, unit = '') => `${a ?? '…'} – ${b ?? '…'}${unit}`;
const list = (xs: string[], label: (v: string) => string = (v) => v) => (xs.length > 3 ? `${xs.slice(0, 3).map(label).join(', ')} +${xs.length - 3}` : xs.map(label).join(', '));

/** The active filters as chips (tab not included – the tab chips show it), in screen order. */
export function registerFilterChips(f: RegisterFilter, sectionLabels: Map<string, string> = new Map()): { facet: Facet; text: string }[] {
  const out: { facet: Facet; text: string }[] = [];
  const add = (facet: Facet, on: boolean, text: () => string) => {
    if (on) out.push({ facet, text: text() });
  };
  add('sec', f.sec.length > 0, () => `Section: ${list(f.sec, (k) => sectionLabels.get(k) ?? k)}`);
  add('len', f.lmin !== null || f.lmax !== null, () => `Length ${fromTo(f.lmin, f.lmax, ' mm')}`);
  add('ltype', f.ltype.length > 0, () => `Length type: ${list(f.ltype)}`);
  add('ind', f.ind.length > 0, () => `Indent: ${list(f.ind)}`);
  add('ityp', !!f.ityp, () => INDENT_TYPE_PICKS[f.ityp!]);
  add('oto', f.oto.length > 0, () => `Ordered to: ${list(f.oto)}`);
  add('po', f.po.length > 0, () => `Supplier PO: ${list(f.po)}`);
  add('mark', !!f.mark.trim(), () => `Mark contains "${f.mark.trim()}"`);
  add('hold', !!f.hold, () => (f.hold === ANY ? 'On hold (any reason)' : f.hold === NONE ? 'Not on hold' : `Hold: ${f.hold}`));
  add('due', !!(f.dfrom || f.dto), () => `Due ${fromTo(f.dfrom ? dmy(f.dfrom) : null, f.dto ? dmy(f.dto) : null)}`);
  add('lot', !!f.lot, () => (f.lot === ANY ? 'With a stock lot' : f.lot === NONE ? 'No stock lot' : `Stock lot: ${LOT_KIND_LABEL[f.lot as LotUsed['kind']]}`));
  add('mt', f.mtmin !== null || f.mtmax !== null, () => `Required ${fromTo(f.mtmin, f.mtmax, ' MT')}`);
  add('q', !!f.q.trim(), () => `Search "${f.q.trim()}"`);
  return out;
}

/** One line for the Excel "Filters" sheet / the screen: "Tab: To buy · Section: Flat 50x6 · Length 1000 – … mm". */
export function registerFilterText(f: RegisterFilter, sectionLabels?: Map<string, string>): string {
  const parts = [...(f.tab !== 'All' ? [`Tab: ${f.tab}`] : []), ...registerFilterChips(f, sectionLabels).map((c) => c.text)];
  return parts.length ? parts.join(' · ') : 'No filter';
}
