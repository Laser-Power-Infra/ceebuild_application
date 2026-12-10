// Stage entry › Cutting – section and cut-length filter (Puja 10-12-2026). Pure and client-safe: it works in memory on
// the bar cards and "pcs done today" lines the page has already loaded (no extra query). URL params: fsec = the section
// key, flen = the cut length in mm (exact). Since 10-12-2026 every cutting list uses it (see cutMatchAny below).
import { sectionKey } from '../bom/parse';

export interface CutFilter {
  /** Section key (sectionKey(): "Angle 50x50x6" = "ISA 50 × 50 × 6" = ISA50X50X6), null = all sections. */
  sec: string | null;
  /** Cut length in mm, exact; null = all lengths. */
  len: number | null;
}

/** One row the filter looks at: a section as written + one cut length (null = the row has no length, e.g. an empty card). */
export interface CutRow {
  section: string | null | undefined;
  lengthMm: number | null | undefined;
}

/** The section key however the section is written (case, spaces, "x" / "×", family names); '' = no section. */
export function cutSecKey(section: string | null | undefined): string {
  const t = String(section ?? '').trim();
  if (!t) return '';
  return sectionKey(t) ?? t.toUpperCase().replace(/[×*]/g, 'X').replace(/[\s\-_]/g, '');
}

/** fsec / flen from the URL; blank or not a positive length = no filter. */
export function readCutFilter(sp: { fsec?: string | null; flen?: string | null }): CutFilter {
  const sec = cutSecKey(sp.fsec) || null;
  const raw = String(sp.flen ?? '').trim();
  const n = raw ? Number(raw) : NaN;
  return { sec, len: Number.isFinite(n) && n > 0 ? n : null };
}

/** Does a row (section as written + cut length) pass the filter? */
export function cutMatch(f: CutFilter, section: string | null | undefined, lengthMm: number | null | undefined): boolean {
  if (f.sec && cutSecKey(section) !== f.sec) return false;
  if (f.len != null && lengthMm !== f.len) return false;
  return true;
}

/**
 * A bar card passes when its section matches and – with a length chosen – at least one of its OPEN lines (balance > 0)
 * has that cut length. A card already finished has no open line: its lines are looked at instead, so a card done today
 * still shows under its own length.
 */
export function cardMatchesCut(f: CutFilter, card: { section: string; completed: boolean; lineItems: { cutLengthMm: number; balance: number }[] }): boolean {
  if (f.sec && cutSecKey(card.section) !== f.sec) return false;
  if (f.len == null) return true;
  return cardLines(card).some((l) => l.cutLengthMm === f.len);
}

const cardLines = <L extends { balance: number }>(card: { completed: boolean; lineItems: L[] }): L[] => (card.completed ? card.lineItems : card.lineItems.filter((l) => l.balance > 0));

/** The rows of a bar card for the dropdowns (its open lines, all lines once finished; no line = the section alone). */
export function cardCutRows(card: { section: string; completed: boolean; lineItems: { cutLengthMm: number; balance: number }[] }): CutRow[] {
  const lines = cardLines(card);
  return lines.length ? lines.map((l) => ({ section: card.section, lengthMm: l.cutLengthMm })) : [{ section: card.section, lengthMm: null }];
}

/**
 * Dropdown options: every section present (key + the label as first written, sorted by label) and the cut lengths
 * present – of the chosen section only when one is chosen – ascending. A chosen section with no row stays in the list
 * (labelled by its key) so the dropdown shows what the URL asks for.
 */
export function cutFilterOptions(rows: readonly CutRow[], f: CutFilter): { sections: { key: string; label: string }[]; lengths: number[] } {
  const secs = new Map<string, string>();
  for (const r of rows) {
    const k = cutSecKey(r.section);
    if (k && !secs.has(k)) secs.set(k, String(r.section).trim());
  }
  if (f.sec && !secs.has(f.sec)) secs.set(f.sec, f.sec);
  const lengths = new Set<number>();
  for (const r of rows) {
    if (typeof r.lengthMm !== 'number' || !(r.lengthMm > 0)) continue;
    if (f.sec && cutSecKey(r.section) !== f.sec) continue;
    lengths.add(r.lengthMm);
  }
  return {
    sections: [...secs].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true, sensitivity: 'base' })),
    lengths: [...lengths].sort((a, b) => a - b),
  };
}

/**
 * The filter as applied: a length that is not cut on the chosen section (left over from another section, or typed in
 * the URL) is dropped, so the list never goes empty on a stale length; the section stays as chosen.
 */
export function resolveCutFilter(f: CutFilter, rows: readonly CutRow[]): CutFilter {
  if (f.len == null) return f;
  return cutFilterOptions(rows, f).lengths.includes(f.len) ? f : { ...f, len: null };
}

/** "&fsec=…&flen=…" for links and the forms' _back (empty when no filter). */
export function cutFilterQs(f: CutFilter): string {
  return `${f.sec ? `&fsec=${encodeURIComponent(f.sec)}` : ''}${f.len != null ? `&flen=${f.len}` : ''}`;
}

export const cutFilterOn = (f: CutFilter): boolean => !!f.sec || f.len != null;

// ---- Every cutting list (Puja 10-12-2026, "Cutting per job section – add the filter"): the same fsec / flen on the
// production plan, the order's Production tab, Today on the floor and Stage entry, so a filter carries between them.

export const NO_CUT_FILTER: CutFilter = { sec: null, len: null };

/**
 * A row with several cut lengths (a production card, a cutting job, a combined-plan group): its section matches and –
 * with a length chosen – one of its lengths is that length. A row without lengths passes on its section alone only when
 * no length is chosen.
 */
export function cutMatchAny(f: CutFilter, section: string | null | undefined, lengths: readonly (number | null | undefined)[]): boolean {
  if (f.sec && cutSecKey(section) !== f.sec) return false;
  if (f.len == null) return true;
  return lengths.some((l) => l === f.len);
}

/** The filter for a list that shows no cut length (sections only): the length is not looked at. */
export const sectionOnly = (f: CutFilter): CutFilter => (f.len == null ? f : { sec: f.sec, len: null });

/** fsec / flen as form fields (hidden inputs of a GET form or an action's back link); empty when off. */
export function cutFilterFields(f: CutFilter): Record<string, string> {
  const o: Record<string, string> = {};
  if (f.sec) o.fsec = f.sec;
  if (f.len != null) o.flen = String(f.len);
  return o;
}

/** A link with fsec / flen set (removed when the filter is off), keeping its other values and #anchor. */
export function withCutFilter(href: string, f: CutFilter): string {
  const abs = /^[a-z][a-z0-9+.-]*:/i.test(href);
  const u = new URL(href, 'http://local.invalid');
  if (f.sec) u.searchParams.set('fsec', f.sec);
  else u.searchParams.delete('fsec');
  if (f.len != null) u.searchParams.set('flen', String(f.len));
  else u.searchParams.delete('flen');
  return abs ? u.toString() : `${u.pathname}${u.search}${u.hash}`;
}

/** "3 of 9 cards" – the count next to the filter (the total alone when the filter is off). */
export const shownOf = (shown: number, total: number, noun: string): string => (shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`);
