// Admin › Masters › Sale items (Puja 09-12-2026): checks of the form values. Pure: tests/saleItemAdmin.test.ts.
import { words, type SaleUnit } from './saleItems';

export interface SaleCategoryInput {
  label: string;
  /** Match words / phrases, upper case, no duplicates. */
  terms: string[];
  unit: SaleUnit;
}

/** "GI pipe; G.I. pipe, gi pipe" -> ["GI PIPE", "G.I. PIPE"] (split on ; , or new line; same words once). */
export function parseTerms(text: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of String(text ?? '').split(/[;,\n\r]+/)) {
    const term = t.trim().replace(/\s+/g, ' ').toUpperCase();
    const key = words(term).join(' ');
    if (!term || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(term.slice(0, 80));
  }
  return out;
}

/** Form values -> a category, or the problem in plain words. */
export function parseSaleCategoryInput(input: Record<string, unknown>): SaleCategoryInput | { error: string } {
  const label = String(input.label ?? '').trim().replace(/\s+/g, ' ');
  if (label.length < 2) return { error: 'Give the category name (e.g. GI pipe).' };
  if (label.length > 80) return { error: 'Category name: 80 characters at most.' };
  const terms = parseTerms(input.terms);
  if (!terms.length) return { error: 'Give at least one match word / phrase (e.g. GI PIPE), separated by ; or ,' };
  if (terms.length > 20) return { error: 'At most 20 match phrases per category.' };
  const u = String(input.unit ?? '').trim().toUpperCase();
  if (u !== 'SET' && u !== 'NOS') return { error: 'Unit must be Set or Nos.' };
  return { label, terms, unit: u };
}

/** Code of a new category from its name: "Danger board / plate" -> "DANGER_BOARD_PLATE". */
export function saleCategoryCode(label: string): string {
  return words(label).join('_').slice(0, 40) || 'SALE_ITEM';
}

/** Max single-piece length in mm: whole number 0 (rule off) to 50000; blank = 0. */
export function parseMaxLenMm(value: unknown): number | { error: string } {
  const t = String(value ?? '').trim();
  if (t === '') return 0;
  const n = Number(t);
  if (!Number.isInteger(n) || n < 0 || n > 50000) return { error: 'Length must be a whole number of mm from 0 (rule off) to 50000.' };
  return n;
}
