// Per-piece sale items clubbed inside a structure BOM (Puja 09-12-2026). Pure: tests/saleItems.test.ts.
//
// A GI pipe (earthing), stay set, danger board / plate, earthing coil, a single piece longer than the
// set length, or any line whose drawing is an Approved Drawing Library row sold per SET / NOS, is a
// sale item: it is NEVER part of the fabricated structure – not in the structure weight, costing
// (RM, VA, zinc, freight), indent, cutting plan or production. It stays visible on the BOM with a
// badge and is quoted / supplied separately per set / nos.
//
// Everything that decides comes from masters: the categories and their match terms
// (sale_item_categories), the library rows with sale_unit (approved_drawings), and the length
// (plan_settings.sale_item_max_len_mm). No keyword list lives in this file.

export type SaleUnit = 'SET' | 'NOS';

/** One row of the master sale_item_categories (active only). */
export interface SaleCategory {
  code: string;
  label: string;
  /** Phrases matched on the line description / item type, e.g. "GI PIPE", "STAY SET". */
  terms: string[];
  unit: SaleUnit;
}

/** An Approved Drawing Library row with sale_unit set (not superseded). */
export interface SaleLibraryRow {
  drawingNo: string;
  itemType: string;
  unit: SaleUnit;
}

export interface SaleItemRules {
  categories: SaleCategory[];
  library: SaleLibraryRow[];
  /** A single BOM piece longer than this (mm) is a sale item; null / 0 = rule off. */
  maxLenMm: number | null;
}

export interface SaleLineIn {
  drawingNo?: string | null;
  description?: string | null;
  /** Item / structure type text of the line (bought-out name, rate key) – matched like the description. */
  itemType?: string | null;
  lengthMm?: number | null;
  /** Unit the item is quoted / ordered in (set, nos, kg …). The length rule applies only to per-nos / set items (Puja 09-12-2026). */
  quoteUnit?: string | null;
}

export interface SaleItemHit {
  /** Category code, LIBRARY or LENGTH. */
  code: string;
  label: string;
  unit: SaleUnit;
  /** Why it matched (shown on the BOM / check report / mail). */
  reason: string;
}

/** Quoted per nos / set / pc (not kg, MT, m, sqm). Unknown unit = not per piece: the length rule stays off. */
export function perPiece(u: string | null | undefined): boolean {
  return /^(SET|SETS|NO|NOS|NUMBERS?|PC|PCS|PIECES?|EA|EACH)$/.test(String(u ?? '').trim().toUpperCase().replace(/[.s]/g, ''));
}

export const unitWord = (u: SaleUnit) => (u === 'SET' ? 'set' : 'nos');
/** The badge on every BOM screen. */
export const saleItemBadge = (u: SaleUnit) => `Sale item – not part of fabricated structure (per ${unitWord(u)})`;

/** Key written into bom_pieces.raw for a sale-item line (value = the badge + reason). */
export const SALE_ITEM_RAW_KEY = 'Sale item';
/** Original weight of the line, kept in raw when the structure weight is set to 0. */
export const SALE_ITEM_WT_KEY = 'Sale item weight kg (not in structure)';

/** Drawing numbers compared without spaces / punctuation (same as drawingKey of the mapping). */
export const saleDrawingKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Upper-case words; "G.I." = "GI", punctuation splits words. */
export function words(s: string | null | undefined): string[] {
  return String(s ?? '')
    .toUpperCase()
    .replace(/\./g, '')
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
}

/** A text word matches a term word: same word, plural (S / ES), or a longer form of a 4+ letter word (EARTH -> EARTHING). */
const wordMatch = (w: string, t: string) => w === t || w === `${t}S` || w === `${t}ES` || (t.length >= 4 && w.startsWith(t));

/** The term's words appear in order in the text, at most one other word between two of them. */
export function phraseIn(text: string | null | undefined, term: string): boolean {
  const tw = words(term);
  if (!tw.length) return false;
  const xw = words(text);
  for (let s = 0; s < xw.length; s++) {
    if (!wordMatch(xw[s], tw[0])) continue;
    let pos = s;
    let ok = true;
    for (let k = 1; k < tw.length; k++) {
      let found = -1;
      for (let j = pos + 1; j <= Math.min(pos + 2, xw.length - 1); j++) if (wordMatch(xw[j], tw[k])) { found = j; break; }
      if (found < 0) { ok = false; break; }
      pos = found;
    }
    if (ok) return true;
  }
  return false;
}

// Grammar words never carry the item type ("Stay set FOR LT line"); sizes / numbers are dropped too.
const GRAMMAR = new Set(['FOR', 'OF', 'THE', 'AND', 'WITH', 'TO', 'IN', 'ON', 'AT', 'BY', 'A', 'AN']);

/** The match phrase of a library row's item type: its first three non-number words ("GI Pipe Earthing 40 mm" -> "GI PIPE EARTHING"). */
export function libraryTerm(itemType: string | null | undefined): string | null {
  const w = words(itemType).filter((x) => /^[A-Z]+$/.test(x) && x.length >= 2 && !GRAMMAR.has(x) && x !== 'MM' && x !== 'M' && x !== 'DIA' && x !== 'SWG');
  return w.length ? w.slice(0, 3).join(' ') : null;
}

/** Is this one BOM line a sale item? Library drawing no. > category term > library item type > length. */
export function matchSaleItem(line: SaleLineIn, rules: SaleItemRules): SaleItemHit | null {
  const dk = saleDrawingKey(line.drawingNo);
  if (dk) {
    const lib = rules.library.find((r) => saleDrawingKey(r.drawingNo) === dk);
    if (lib) return { code: 'LIBRARY', label: lib.itemType, unit: lib.unit, reason: `drawing ${lib.drawingNo} is a per-${unitWord(lib.unit)} sale item in the Approved Drawing Library` };
  }
  const texts = [line.description, line.itemType].filter((t): t is string => !!t && !!t.trim());
  for (const c of rules.categories) {
    const term = c.terms.find((t) => texts.some((x) => phraseIn(x, t)));
    if (term) return { code: c.code, label: c.label, unit: c.unit, reason: `"${term}" in the description (${c.label})` };
  }
  for (const r of rules.library) {
    const term = libraryTerm(r.itemType);
    if (term && texts.some((x) => phraseIn(x, term))) return { code: 'LIBRARY', label: r.itemType, unit: r.unit, reason: `"${term}" = library item ${r.drawingNo} (per ${unitWord(r.unit)})` };
  }
  if (rules.maxLenMm && rules.maxLenMm > 0 && line.lengthMm && line.lengthMm > rules.maxLenMm && perPiece(line.quoteUnit))
    return { code: 'LENGTH', label: `Single piece above ${rules.maxLenMm} mm`, unit: 'NOS', reason: `single piece ${line.lengthMm} mm is longer than ${rules.maxLenMm} mm` };
  return null;
}

/**
 * Sale items of one BOM, by line index. Only when they are CLUBBED in a structure BOM: when every
 * line is a sale item the BOM is the sale item itself (an enquiry line for GI pipe earthing) and
 * nothing is taken out.
 */
export function saleItemsInBom<T>(lines: T[], get: (l: T) => SaleLineIn, rules: SaleItemRules): Map<number, SaleItemHit> {
  const out = new Map<number, SaleItemHit>();
  if (!rules.categories.length && !rules.library.length && !(rules.maxLenMm && rules.maxLenMm > 0)) return out;
  lines.forEach((l, i) => {
    const h = matchSaleItem(get(l), rules);
    if (h) out.set(i, h);
  });
  if (out.size === lines.length) out.clear();
  return out;
}

/** The sale-item text stored in bom_pieces.raw, or null for a normal line. */
export function saleItemOfRaw(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = (raw as Record<string, unknown>)[SALE_ITEM_RAW_KEY];
  return typeof v === 'string' && v.trim() ? v : null;
}

/** Drawing no. as written on an order BOM row (raw spreadsheet columns "Drawing", "Drawing no", "Dwg no" …). */
export function drawingNoOfRaw(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^\s*(drawing|dwg|drg)\.?\s*(no\.?|number|ref\.?)?\s*$/i.test(k) && v !== null && v !== undefined && String(v).trim()) return String(v).trim();
  }
  return null;
}

export interface SalePieceIn {
  rowNo?: number | null;
  markNo: string | null;
  description: string | null;
  section?: string | null;
  lengthMm: number | null;
  totalQty: number | null;
  totalWtKg: number | null;
  raw?: unknown;
}

export interface SaleLine {
  rowNo: number | null;
  markNo: string | null;
  description: string | null;
  qty: number | null;
  unit: SaleUnit;
  reason: string;
}

/**
 * Order BOM rows before they are saved: a sale-item row keeps its values and gets the badge in raw,
 * its weight moves to raw and the structure weight (total_wt_kg) becomes 0. `drawingNo` = the
 * drawing of the whole BOM (drawing capture), else the row's own drawing column.
 */
export function tagSalePieces<T extends SalePieceIn>(pieces: T[], rules: SaleItemRules, drawingNo: string | null = null): { pieces: T[]; lines: SaleLine[] } {
  const hits = saleItemsInBom(pieces, (p) => ({ drawingNo: drawingNoOfRaw(p.raw) ?? drawingNo, description: p.description, lengthMm: p.lengthMm }), rules);
  const lines: SaleLine[] = [];
  const out = pieces.map((p, i) => {
    const h = hits.get(i);
    if (!h) return p;
    lines.push({ rowNo: p.rowNo ?? null, markNo: p.markNo, description: p.description, qty: p.totalQty, unit: h.unit, reason: h.reason });
    const base = p.raw && typeof p.raw === 'object' && !Array.isArray(p.raw) ? (p.raw as Record<string, unknown>) : {};
    return { ...p, totalWtKg: p.totalWtKg === null ? null : 0, raw: { ...base, [SALE_ITEM_RAW_KEY]: `${saleItemBadge(h.unit)} – ${h.reason}`, ...(p.totalWtKg ? { [SALE_ITEM_WT_KEY]: p.totalWtKg } : {}) } };
  });
  return { pieces: out, lines };
}

/** Mail text (subject + body) for the approver (Puja) – never the client, never the factory. */
export function saleItemMail(ref: string, lines: SaleLine[]): { subject: string; body: string } {
  const subject = `CEEBUILD : ${ref} – sale item(s) in the structure BOM – not part of fabricated structure`;
  const body = [
    'Dear Madam,',
    '',
    `The structure BOM of ${ref} has ${lines.length} per-piece sale item line(s) clubbed in it by the client.`,
    'They are NOT part of the fabricated structure: they are left out of the structure weight, costing (RM, VA, zinc, freight), indent, cutting plan and production.',
    'Please quote / supply them separately per set / nos.',
    '',
    ...lines.map((l, i) => `${i + 1}. Mark ${l.markNo ?? '–'} – ${l.description ?? '–'} – qty ${l.qty ?? '–'} ${unitWord(l.unit)} (${l.reason})`),
    '',
    '(Automatic mail from the Ceebuild app – sent once for this BOM.)',
  ].join('\n');
  return { subject, body };
}

export interface ItemBomLineSale {
  description: string | null;
  /** N&B size / bought-out name (Costing Master subject). */
  rateKey?: string | null;
  lengthMm: number | null;
  groupId: number | null;
}

/**
 * Sale items of a docket item BOM, by line index: the structure's drawing no. (group, else the BOM's
 * drawing), the description / bought-out name and the length. A BOM that is only the sale item is left alone.
 */
export function itemBomSaleItems(bom: { drawingRef?: string | null; quoteUnit?: string | null; lines: ItemBomLineSale[]; groups: { id: number; drawingNo: string | null }[] }, rules: SaleItemRules): Map<number, SaleItemHit> {
  const dwg = new Map(bom.groups.map((g) => [g.id, g.drawingNo]));
  return saleItemsInBom(bom.lines, (l) => ({ drawingNo: (l.groupId !== null ? dwg.get(l.groupId) : null) ?? bom.drawingRef ?? null, description: l.description, itemType: l.rateKey ?? null, lengthMm: l.lengthMm }), rules);
}

// ------------------------------------------------------------------ inspection / packing / dispatch (Puja 09-12-2026)
// One shared filter for every screen that lists the BOM marks of an order: the 'Sale item' tag on
// bom_pieces.raw (saleItemOfRaw). Sale-item marks are listed apart under SALE_ITEMS_HEADING, never in
// the structure kg totals, and are dispatched as their own lines (no fabrication / galvanising needed).

/** Heading of the separate list on inspection, packing and dispatch screens. */
export const SALE_ITEMS_HEADING = 'Sale items – supplied separately (per set / nos)';

/** Mark key: upper case, spaces dropped at the ends. */
const markKey = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

/** Unit of a stored sale-item tag ("Sale item – … (per set) – …"); NOS when the tag does not say set. */
export function saleUnitOfText(text: string | null | undefined): SaleUnit {
  return /\(per set\)/i.test(String(text ?? '')) ? 'SET' : 'NOS';
}

/** Sale-item marks of one BOM (latest upload): upper-case mark -> the stored tag text. */
export function saleMarkTags(pieces: { markNo: string | null; raw?: unknown }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of pieces) {
    const k = markKey(p.markNo);
    const t = saleItemOfRaw(p.raw);
    if (k && t && !out.has(k)) out.set(k, t);
  }
  return out;
}

/** Rows split into fabricated-structure rows and sale-item rows, order kept. */
export function splitSaleItems<T>(rows: T[], saleOf: (r: T) => string | boolean | null | undefined): { structure: T[]; saleItems: T[] } {
  const structure: T[] = [];
  const saleItems: T[] = [];
  for (const r of rows) (saleOf(r) ? saleItems : structure).push(r);
  return { structure, saleItems };
}

/** Kg of the structure rows only (sale-item rows never count in the structure weight). */
export function structureKg<T>(rows: T[], kgOf: (r: T) => number | null | undefined, saleOf: (r: T) => string | boolean | null | undefined): number {
  return Math.round(rows.reduce((s, r) => s + (saleOf(r) ? 0 : (kgOf(r) ?? 0)), 0) * 1000) / 1000;
}

/** Weight of one sale-item piece from the weight kept in raw (SALE_ITEM_WT_KEY) / qty; null when not known. */
export function saleItemUnitKg(raw: unknown, qty: number | null | undefined): number | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const kg = Number((raw as Record<string, unknown>)[SALE_ITEM_WT_KEY]);
  return Number.isFinite(kg) && kg > 0 && qty && qty > 0 ? Math.round((kg / qty) * 1000) / 1000 : null;
}

export interface SaleBomMark {
  markNo: string;
  qty: number;
  tag: string;
  section?: string | null;
  lengthMm?: number | null;
  unitWtKg?: number | null;
}

/**
 * Sale-item lines a DI / dispatch packing list adds on its own (never fabricated, galvanised or offered at a
 * stage inspection, so the "inspected pieces only" rule does not hold them back): BOM qty per mark less what
 * earlier DI / dispatch lists packed. Marks already in `have` (e.g. called and accepted) are left alone.
 */
export function saleItemsToPack(bom: SaleBomMark[], packed: { markNo: string; pieces: number }[], have: Set<string>) {
  const done = new Map<string, number>();
  for (const p of packed) done.set(markKey(p.markNo), (done.get(markKey(p.markNo)) ?? 0) + p.pieces);
  const by = new Map<string, { markNo: string; section: string | null; lengthMm: number | null; unitWtKg: number | null; pieces: number; saleItem: string }>();
  for (const b of bom) {
    const k = markKey(b.markNo);
    if (!k || have.has(k)) continue;
    const cur = by.get(k) ?? { markNo: b.markNo.trim(), section: b.section ?? null, lengthMm: b.lengthMm ?? null, unitWtKg: b.unitWtKg ?? null, pieces: 0, saleItem: b.tag };
    cur.pieces += Math.max(0, Math.round(b.qty));
    by.set(k, cur);
  }
  return [...by.entries()].map(([k, v]) => ({ ...v, pieces: Math.max(0, v.pieces - (done.get(k) ?? 0)) })).filter((v) => v.pieces > 0);
}
