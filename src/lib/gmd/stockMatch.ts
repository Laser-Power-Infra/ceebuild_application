// GMD physical stock match for Ceebuild bought-out items (Puja 21-12-2026: "ye gmd k stock m check kr skte ho" /
// "enquiry to quotation wala"). Pure: which words of a bought-out line must all appear in a GMD PhysicalStock row.

const KIND_WORDS = ['BOLT', 'NUT', 'WASHER', 'SCREW', 'STUD', 'MESH', 'CHAIN', 'HINGE', 'PADLOCK', 'LOCK', 'GASKET', 'PIPE', 'FLANGE', 'THIMBLE', 'CLAMP'];

/** Search words for one bought-out item: its kind (BOLT, MESH …) + its sizes (M10, 35, 50X50 …). Empty = no search. */
export function stockSearchWords(item: string): string[] {
  const up = item.toUpperCase().replace(/[×*]/g, 'X');
  const kinds = KIND_WORDS.filter((w) => new RegExp(`\\b${w}S?\\b`).test(up));
  if (!kinds.length) return [];
  const sizes = new Set<string>();
  for (const m of up.matchAll(/\bM(\d{1,2})\s*X\s*(\d{1,3})\b/g)) {
    sizes.add(`M${m[1]}`);
    sizes.add(m[2]);
  }
  for (const m of up.matchAll(/\bM(\d{1,2})\b/g)) sizes.add(`M${m[1]}`);
  for (const m of up.matchAll(/\b(\d{2,3})\s*X\s*(\d{2,3})\b/g)) if (!/^M/.test(m[0])) sizes.add(`${m[1]}X${m[2]}`);
  const stainless = /\bSS\b|STAINLESS/.test(up) ? ['SS'] : [];
  return [kinds[0], ...sizes, ...stainless];
}

/** Does a GMD stock row's text carry every search word, each as a whole word? (spaces / × ignored for size words). */
export function stockRowMatches(rowText: string, words: string[]): boolean {
  if (!words.length) return false;
  const t = rowText.toUpperCase().replace(/[×*]/g, 'X').replace(/(\d)\s*X\s*(?=\d)/g, '$1X'); // only between figures: HEX BOLT stays two words
  return words.every((w) => {
    // whole words only – GMD is valve stock: SS is not CLASS, BOLT is not BOLTED, M10 is not M100
    if (/^\d/.test(w)) return new RegExp(`(^|[^0-9])${w}([^0-9]|$)`).test(t); // 35, 50X50
    if (/^M\d+$/.test(w)) return new RegExp(`(^|[^A-Z0-9])${w}([^0-9]|$)`).test(t); // M10, M10X35
    if (w === 'SS') return /(^|[^A-Z])SS([^A-Z]|$)/.test(t); // SS, SS304
    return new RegExp(`(^|[^A-Z])${w}S?([^A-Z]|$)`).test(t); // BOLT, BOLTS
  });
}

// ---- Decision per bought-out line (rule 296, Puja 21-12-2026): saved mapping (indent item -> GMD ERP code) first, else
// the word match – one GMD item = certain, several = "to confirm" on the Fix list (never picked by the app).

export const GMD_NOT_LINKED = 'GMD stock not linked';
export const GMD_NOT_REACHABLE = 'GMD stock not reachable';
export const GMD_NONE = 'Not in GMD stock';

/** Key of an indent item in the mapping table: letters and digits only. */
export const gmdItemKey = (item: string) => item.toUpperCase().replace(/[×*]/g, 'X').replace(/[^A-Z0-9]/g, '').slice(0, 300);

/** Square washers are made in-house from scrap – never looked up in GMD stock. */
export const isSquareWasher = (item: string) => {
  const up = item.toUpperCase().replace(/[×*]/g, 'X');
  // by the word, or by the in-house sizes 50x5 / 65x5 (same sizes as classifyFab SQ_WASHER)
  return /WASHER/.test(up) && (/\b(SQ|SQR|SQUARE)\b/.test(up) || /(50X50X5|65X65X5|50X5|65X5)(?!\d)/.test(up.replace(/\s+/g, '')));
};

export interface GmdRow {
  erpCode: string | null;
  text: string;
  /** GMD "rate_unit" – the only unit GMD keeps; null = not filled. */
  unit: string | null;
  availableQty: number;
  /** Booked for GMD valve contracts. */
  valveQty: number;
}
export interface GmdItem extends GmdRow {
  /** availableQty − valveQty per stock row, never below 0, summed over the locations. */
  freeQty: number;
}
export type GmdDecision =
  | { status: 'MATCH'; basis: 'Mapped' | 'One item fits'; item: GmdItem }
  | { status: 'NONE'; why: string }
  | { status: 'UNSURE'; candidates: GmdItem[] };

/** Stock rows of one ERP code (all locations) as one item. */
function sumRows(rows: GmdRow[]): GmdItem {
  const r2 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    erpCode: rows[0].erpCode,
    text: rows[0].text.replace(/\s+/g, ' ').trim().slice(0, 120),
    unit: rows.find((r) => r.unit)?.unit ?? null,
    availableQty: r2(rows.reduce((s, r) => s + r.availableQty, 0)),
    valveQty: r2(rows.reduce((s, r) => s + r.valveQty, 0)),
    freeQty: r2(rows.reduce((s, r) => s + Math.max(0, r.availableQty - r.valveQty), 0)),
  };
}

/**
 * mapped = the ERP code saved for this item ('' = confirmed "not a GMD item"), undefined = nothing saved.
 * null = the line is not looked up at all (square washer).
 */
export function gmdDecide(item: string, rows: GmdRow[], mapped?: string): GmdDecision | null {
  if (isSquareWasher(item)) return null;
  if (mapped === '') return { status: 'NONE', why: 'confirmed – not a GMD item' };
  if (mapped) {
    const own = rows.filter((r) => r.erpCode?.trim().toUpperCase() === mapped.toUpperCase());
    return own.length ? { status: 'MATCH', basis: 'Mapped', item: sumRows(own) } : { status: 'NONE', why: `${mapped} has no stock` };
  }
  const words = stockSearchWords(item);
  if (!words.length) return { status: 'NONE', why: 'no item of this kind' };
  const groups = new Map<string, GmdRow[]>();
  for (const r of rows.filter((x) => stockRowMatches(x.text, words))) {
    const k = r.erpCode?.trim().toUpperCase() || `?${r.text}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const items = [...groups.values()].map(sumRows).sort((a, b) => b.freeQty - a.freeQty);
  if (!items.length) return { status: 'NONE', why: 'no description + size match' };
  // certain only with a size in the match: 'SS split pin (hinge pins)' = HINGE + SS could be any valve hinge part
  const sized = words.some((w) => /\d/.test(w));
  return items.length === 1 && sized ? { status: 'MATCH', basis: 'One item fits', item: items[0] } : { status: 'UNSURE', candidates: items };
}

const n = (x: number) => x.toLocaleString('en-IN');
/** "GMD stock: <qty> <UOM> · <ERP code> · <description>" – qty is the free qty, with the valve bookings shown when any. */
export const gmdItemText = (g: GmdItem) => `${n(g.freeQty)}${g.unit ? ` ${g.unit}` : ''}${g.valveQty > 0 ? ` free (stock ${n(g.availableQty)} − valves ${n(g.valveQty)})` : ''} · ${g.erpCode ?? '–'} · ${g.text}`;

/** What the indent register shows under a bought-out line. */
export interface GmdNote {
  text: string;
  tone: 'ok' | 'none' | 'unsure' | 'off';
  /** Several GMD items fit: the line is on the Fix list until one is confirmed. */
  unsure?: boolean;
  /** Time of the GMD read (ISO). */
  asOf?: string;
}
export function gmdNote(item: string, stock: { rows: GmdRow[]; at: number } | string, mapped?: string): GmdNote | null {
  if (isSquareWasher(item)) return null;
  if (typeof stock === 'string') return { text: stock, tone: 'off' };
  const d = gmdDecide(item, stock.rows, mapped)!;
  const asOf = new Date(stock.at).toISOString();
  if (d.status === 'MATCH') return { text: `GMD stock: ${gmdItemText(d.item)}`, tone: 'ok', asOf };
  if (d.status === 'NONE') return { text: mapped !== undefined ? `${GMD_NONE} (${d.why})` : GMD_NONE, tone: 'none', asOf };
  return { text: `GMD stock – ${d.candidates.length} items may fit, to confirm`, tone: 'unsure', unsure: true, asOf };
}
