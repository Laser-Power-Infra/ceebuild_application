// Enquiry annexure / BOQ (user 05-12-2026: "enquiry jo log hui h unke against items auto populate ni hua, attachment
// annexure ka provision ni arha h"). An Excel / CSV annexure is read here without AI (Gemini cannot read spreadsheets –
// the reason mailed Excel BOQs left enquiries without items); PDF / scans go to the AI reader on the server. Pure;
// tests in tests/enquiryAnnexure.test.ts.

import { headerField } from '@/modules/dockets/addItems';

export interface AnnexureItem {
  description: string;
  qty: string | null;
  unit: string | null;
  /** Size / specification column, else null. */
  note: string | null;
}

const cell = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const TOTAL = /^(sub[\s-]*)?(grand\s+)?total\b|^total\s+(amount|value|qty|quantity)|^amount\s+in\s+words/i;
const SERIAL = /^(s\.?\s*no\.?|sl\.?\s*no\.?|sr\.?\s*no\.?|item\s*no\.?)$/i;

/** Spreadsheet extensions read without AI. */
export const SHEET_EXT = /\.(xlsx|xlsm|xls|csv|ods)$/i;

/**
 * Item rows of one sheet (array of rows). The header row is the first of the top 25 rows that names a description
 * column and a qty or unit column; below it every row with a description is an item, totals and blank rows skipped.
 * No header found = no items (never guessed).
 */
export function itemsFromSheet(rows: unknown[][]): { items: AnnexureItem[]; headerRow: number | null; skipped: number } {
  let head = -1;
  let cols: Partial<Record<'desc' | 'qty' | 'unit' | 'size', number>> = {};
  for (let r = 0; r < Math.min(rows.length, 25) && head < 0; r++) {
    const c: typeof cols = {};
    (rows[r] ?? []).forEach((v, k) => {
      const t = cell(v);
      if (!t || SERIAL.test(t)) return;
      const f = headerField(t);
      if (f === 'itemNameParty' && c.desc === undefined) c.desc = k;
      else if (f === 'qty' && c.qty === undefined) c.qty = k;
      else if (f === 'uom' && c.unit === undefined) c.unit = k;
      else if (f === 'size' && c.size === undefined) c.size = k;
    });
    if (c.desc !== undefined && (c.qty !== undefined || c.unit !== undefined)) {
      head = r;
      cols = c;
    }
  }
  if (head < 0) return { items: [], headerRow: null, skipped: 0 };
  const items: AnnexureItem[] = [];
  let skipped = 0;
  for (let r = head + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const description = cell(row[cols.desc!]);
    if (!description) continue;
    if (TOTAL.test(description)) {
      skipped++;
      continue;
    }
    const qty = cols.qty !== undefined ? cell(row[cols.qty]) || null : null;
    const unit = cols.unit !== undefined ? cell(row[cols.unit]) || null : null;
    // A section heading ("A. 11 KV LINE MATERIAL") has no qty and no unit: not an item.
    if (!qty && !unit) {
      skipped++;
      continue;
    }
    items.push({ description: description.slice(0, 400), qty, unit: unit ? unit.slice(0, 30) : null, note: cols.size !== undefined ? cell(row[cols.size]).slice(0, 200) || null : null });
  }
  return { items, headerRow: head, skipped };
}

const qtyKey = (q: string | null) => {
  const n = parseFloat(String(q ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? String(n) : '';
};
const key = (i: { description: string; qty: string | null }) => `${i.description.toUpperCase().replace(/[^0-9A-Z]/g, '')}|${qtyKey(i.qty)}`;

/** Items not already on the docket (same description + qty), each once. */
export function newItemsOnly(found: AnnexureItem[], existing: { description: string; qty: string | null }[]): AnnexureItem[] {
  const seen = new Set(existing.map(key));
  const out: AnnexureItem[] = [];
  for (const i of found) {
    const k = key(i);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  return out;
}
