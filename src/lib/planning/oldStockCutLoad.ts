/**
 * One-time "as on date" load of old stock already cut (R102, Puja mail 04-12-2026: Satya's
 * "Required Part Drawings" mail of 02-12-2026, production date 01-12-2026).
 * Pure parsing of the JSON lines: which order, section, cut length and pieces each line books,
 * and what is left of each bar (offcut to store / scrap). The loader is scripts/load_oldstock_cut_0112.ts.
 */
import { sectionKey } from '@/lib/bom/parse';

export interface OldStockLine {
  stock_line: number;
  section: string;
  stock_length_mm: number | string;
  order: string;
  item: string;
  piece_length_mm: number | string;
  cutting_pattern?: string;
  bars_used: number;
  pieces: number | string;
  weight_kg: number | null;
  remnant: string | null;
  status: string;
}

/** One booking: pieces of one cut length for one order label (or a group of labels to split). */
export interface CutGroup {
  /** Order labels as written in the sheet ("Lanarsy", "UPCL-AKS"); > 1 = split by BOM balance. */
  orders: string[];
  sectionKey: string | null;
  sectionLabel: string;
  lengthMm: number;
  pieces: number;
}

export interface ParsedLine {
  idx: number;
  stockLine: number;
  sectionKey: string | null;
  sectionLabel: string;
  stockLengthMm: number | null;
  bars: number;
  groups: CutGroup[];
  remnant: Remnant;
  /** Set = the line cannot be booked as written (reason). */
  problem: string | null;
}

export interface Remnant {
  /** Length per bar going back to the store as offcut. */
  offcutMm: number | null;
  /** Length per bar going to scrap. */
  scrapMm: number | null;
  text: string;
}

/** Short names used in the sheet's piece lists ("AKS 2372×2"). */
const PREFIX: Record<string, string> = { AKS: 'UPCL-AKS', 'UPCL-LASER': 'UPCL-Laser', LANARSY: 'Lanarsy', LCC: 'LCC' };

export function orderLabels(order: string): string[] {
  return order
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** "rem ~397 mm/bar → store" / "rem 100 mm = scrap" / "62 mm scrap" / "none" / null. */
export function parseRemnant(t: string | null | undefined): Remnant {
  const text = (t ?? '').trim();
  if (!text || /^none$/i.test(text)) return { offcutMm: null, scrapMm: null, text: text || '–' };
  const n = text.match(/(\d+(?:\.\d+)?)\s*(?:mm)?/);
  const mm = n ? Math.round(Number(n[1])) : null;
  if (/store/i.test(text) && mm) return { offcutMm: mm, scrapMm: null, text };
  if (/scrap/i.test(text) && mm && !/kg/i.test(text)) return { offcutMm: null, scrapMm: mm, text };
  if (/^rem\s*\d+\s*mm$/i.test(text) && mm) return { offcutMm: null, scrapMm: mm, text };
  return { offcutMm: null, scrapMm: null, text };
}

/** Piece list "AKS 2372×2, Lanarsy 1737×8 (+ note)" -> groups; a token without a prefix is the line's order. */
export function parsePieceList(list: string, lineOrders: string[]): { groups: { order: string | null; lengthMm: number; pieces: number }[]; bad: string[] } {
  const clean = list.replace(/\([^)]*\)/g, '');
  const groups: { order: string | null; lengthMm: number; pieces: number }[] = [];
  const bad: string[] = [];
  for (const tok of clean.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = tok.match(/^(?:([A-Za-z][A-Za-z-]*)\s+)?(\d+)\s*[×xX*]\s*(\d+)$/);
    if (!m) {
      bad.push(tok);
      continue;
    }
    const pre = m[1] ? PREFIX[m[1].toUpperCase()] ?? m[1] : null;
    groups.push({ order: pre ?? (lineOrders.length === 1 ? lineOrders[0] : null), lengthMm: Number(m[2]), pieces: Number(m[3]) });
  }
  return { groups, bad };
}

export function parseLine(l: OldStockLine, idx: number): ParsedLine {
  const key = sectionKey(l.section);
  const orders = orderLabels(l.order);
  const stockLengthMm = typeof l.stock_length_mm === 'number' ? l.stock_length_mm : Number.isFinite(Number(l.stock_length_mm)) ? Number(l.stock_length_mm) : null;
  const base = { idx, stockLine: l.stock_line, sectionKey: key, sectionLabel: l.section, stockLengthMm, bars: Number(l.bars_used) || 0, remnant: parseRemnant(l.remnant) };
  if (!key) return { ...base, groups: [], problem: `Section "${l.section}" not recognised` };
  if (typeof l.pieces === 'number' && typeof l.piece_length_mm === 'number') {
    return { ...base, groups: [{ orders, sectionKey: key, sectionLabel: l.section, lengthMm: l.piece_length_mm, pieces: l.pieces }], problem: null };
  }
  if (typeof l.pieces === 'number') {
    return { ...base, groups: [], problem: `Cut lengths not given per piece ("${l.piece_length_mm}", ${l.pieces} pcs) – enter per length on Production Entry` };
  }
  const { groups, bad } = parsePieceList(String(l.pieces), orders);
  if (bad.length) return { ...base, groups: [], problem: `Piece list not readable: ${bad.join('; ')}` };
  const noOrder = groups.find((g) => !g.order);
  if (noOrder) return { ...base, groups: [], problem: `Order not given for ${noOrder.lengthMm} × ${noOrder.pieces}` };
  // Same order + length on one line -> one booking.
  const merged = new Map<string, CutGroup>();
  for (const g of groups) {
    const k = `${g.order}|${g.lengthMm}`;
    const cur = merged.get(k);
    if (cur) cur.pieces += g.pieces;
    else merged.set(k, { orders: [g.order!], sectionKey: key, sectionLabel: l.section, lengthMm: g.lengthMm, pieces: g.pieces });
  }
  return { ...base, groups: [...merged.values()], problem: null };
}

/** Split pieces over several orders: each takes up to its open BOM balance in the order given, the rest stays on the last. */
export function splitByBalance(pieces: number, balances: number[]): number[] {
  const out = balances.map(() => 0);
  let left = pieces;
  balances.forEach((b, i) => {
    const take = Math.min(left, Math.max(0, b));
    out[i] = take;
    left -= take;
  });
  if (left > 0 && out.length) out[out.length - 1] += left;
  return out;
}
