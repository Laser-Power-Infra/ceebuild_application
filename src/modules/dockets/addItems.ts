// "Add Item" on the Dockets screen: rows typed or pasted from Excel, then saved to one docket
// through POST /api/items ({ docketNoQtnNo, items: [...] }). Pure functions (no I/O): the modal,
// the server and tests (tests/addItems.test.ts) share them.
//
// No price is taken here: new items stay unpriced and get the usual grey draft (autoPriceDocket).
// Finish is read from the party's wording (src/lib/finish.ts) and may be changed; never defaulted.

import { detectFinish, isFinish, type Finish } from '@/lib/finish';

export interface NewItemRow {
  itemNameParty: string;
  qty: string;
  uom: string;
  ourItemName: string;
  size: string;
  /** '' = not specified (the offer flags it). */
  finish: Finish | '';
  /** true once the user picked the finish by hand: the wording no longer overrides it. */
  finishTouched: boolean;
  hsn: string;
}

export const ITEM_ROW_FIELDS = ['itemNameParty', 'qty', 'uom', 'ourItemName', 'size', 'finish', 'hsn'] as const;
export type ItemRowField = (typeof ITEM_ROW_FIELDS)[number];

export const emptyItemRow = (): NewItemRow => ({
  itemNameParty: '',
  qty: '',
  uom: '',
  ourItemName: '',
  size: '',
  finish: '',
  finishTouched: false,
  hsn: '',
});

/** Finish typed in a sheet ("GI", "Galvanised", "MS", "Painted", "HDG") -> code, or null. */
export function parseFinishText(text: string | null | undefined): Finish | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const code = t.toUpperCase().replace(/[\s/-]+/g, '_');
  if (isFinish(code)) return code;
  if (/^other/i.test(t)) return 'OTHER';
  return detectFinish(t);
}

/** Sets one field of a row; a new party wording re-reads the finish unless it was set by hand. */
export function setRowField(row: NewItemRow, field: ItemRowField, value: string): NewItemRow {
  if (field === 'finish') return { ...row, finish: isFinish(value) ? value : '', finishTouched: true };
  const next = { ...row, [field]: value };
  if (field === 'itemNameParty' && !row.finishTouched) next.finish = detectFinish(value) ?? '';
  return next;
}

const norm = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Column a sheet header names, or null (same words the Add Docket paste understands). */
export function headerField(cell: string): ItemRowField | null {
  const h = norm(cell);
  if (!h) return null;
  if (h.includes('ouritem') || h.includes('category') || h.includes('standardname')) return 'ourItemName';
  if (h.includes('finish') || h === 'coating' || h === 'surface') return 'finish';
  if (h === 'hsn' || h.includes('hsncode') || h.includes('hsnsac')) return 'hsn';
  if (h.includes('itemname') || h.includes('partyitem') || h.includes('description') || h.includes('particulars') || h === 'item' || h === 'items' || h.includes('nameofitem') || h.includes('nameofmaterial') || h === 'material' || h === 'materials') return 'itemNameParty';
  if (h === 'uom' || h === 'unit' || h === 'units' || h.includes('unitof') || h === 'um' || h === 'uoms') return 'uom';
  if (h.startsWith('qty') || h.includes('quantity') || h === 'nos' || h === 'reqdqty' || h === 'requiredqty') return 'qty';
  if (h === 'size' || h.includes('spec') || h.includes('dimension')) return 'size';
  return null;
}

/**
 * Rows from text copied out of Excel (tab-separated, one row per line). With a header row in the
 * first line the columns follow it; otherwise they follow `startField` onward in the modal's order
 * (Item name, Qty, Unit, Our item name, Size, Finish, HSN), so pasting into the Qty box fills from Qty.
 * Our item names are matched to the list case-insensitively; anything else is left blank.
 */
export function parsePastedRows(text: string, ourItemNames: readonly string[] = [], startField: ItemRowField = 'itemNameParty'): NewItemRow[] {
  const matrix = splitSheetText(text).filter((cells) => cells.some((c) => c !== ''));
  if (!matrix.length) return [];

  let columns: Array<ItemRowField | null>;
  const header = matrix[0].map(headerField);
  if (header.filter(Boolean).length >= 2 && header.includes('itemNameParty')) {
    columns = header;
    matrix.shift();
  } else if (startField === 'itemNameParty') {
    columns = inferColumns(matrix);
  } else {
    const from = ITEM_ROW_FIELDS.indexOf(startField);
    columns = matrix[0].map((_, i) => ITEM_ROW_FIELDS[from + i] ?? null);
  }
  const width = Math.max(...matrix.map((r) => r.length));
  while (columns.length < width) columns.push(null);

  return matrix.map((cells) => {
    let row = emptyItemRow();
    cells.forEach((value, i) => {
      const field = columns[i];
      if (!field) return;
      if (field === 'finish') {
        const f = parseFinishText(value);
        if (f) row = { ...row, finish: f, finishTouched: true };
      } else if (field === 'ourItemName') {
        row.ourItemName = ourItemNames.find((o) => o.toLowerCase() === value.toLowerCase()) ?? '';
      } else if (field === 'qty') {
        // "10 Nos" in one cell: qty 10, unit Nos (when no unit column gave one).
        const m = splitQtyUnit(value);
        row.qty = m ? m.qty : value;
        if (m && !row.uom) row.uom = m.unit;
      } else if (field === 'uom' && !value && row.uom) {
        // keep the unit read from the qty cell
      } else {
        row = setRowField(row, field, value);
      }
    });
    return row;
  });
}

/**
 * Cells of text copied from Excel: tab between cells, new line between rows. A cell with a line
 * break / tab / quote inside comes "quoted" (inner quotes doubled): it stays one cell, its line
 * breaks become spaces (before, a two-line description split into two rows and shifted the columns).
 */
export function splitSheetText(text: string): string[][] {
  const t = String(text ?? '');
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  while (i <= t.length) {
    let cell = '';
    if (t[i] === '"') {
      let j = i + 1;
      let closed = false;
      let buf = '';
      while (j < t.length) {
        if (t[j] === '"') {
          if (t[j + 1] === '"') { buf += '"'; j += 2; continue; }
          closed = true;
          j++;
          break;
        }
        buf += t[j++];
      }
      // A quote that does not close before the cell end is a plain character (e.g. 12" pipe).
      if (closed && (j >= t.length || t[j] === '\t' || t[j] === '\n' || t[j] === '\r')) {
        cell = buf.replace(/\s*\r?\n\s*/g, ' ');
        i = j;
      }
    }
    if (i < t.length && t[i] !== '\t' && t[i] !== '\n' && t[i] !== '\r') {
      const start = i;
      while (i < t.length && t[i] !== '\t' && t[i] !== '\n' && t[i] !== '\r') i++;
      cell = t.slice(start, i);
    }
    row.push(cell.trim());
    if (i >= t.length) { rows.push(row); break; }
    if (t[i] === '\t') { i++; continue; }
    if (t[i] === '\r' && t[i + 1] === '\n') i++;
    i++;
    rows.push(row);
    row = [];
  }
  return rows;
}

const UNIT_WORD = /^(nos?|numbers?|pcs?|pieces?|sets?|kgs?|kilograms?|mts?|ton(ne)?s?|m|mtrs?|meters?|metres?|rmt?|r\s?m|sq\s?m|sqm|sq\s?mtrs?|lots?|ls|lump\s?sum|each|ea|pairs?|km|ltrs?|l|bags?|rolls?|coils?|jobs?|lengths?|bundles?|qtl|units?)$/i;
/** "Nos", "No.", "Set", "MT", "Mtr", "Kg" ... (a unit of measure, not a description). */
export function isUnitWord(v: string): boolean {
  return UNIT_WORD.test(String(v ?? '').trim().replace(/\.$/, '').replace(/\./g, ' ').trim());
}
const isNumber = (v: string) => /^[+-]?(\d{1,3}(,\d{2,3})+|\d+)?(\.\d+)?$/.test(v.trim()) && /\d/.test(v);
/** "10 Nos" / "2.5MT" -> { qty, unit }, else null. */
export function splitQtyUnit(v: string): { qty: string; unit: string } | null {
  const m = String(v ?? '').trim().match(/^([+-]?[\d,]*\.?\d+)\s*([A-Za-z][A-Za-z. ]*)$/);
  return m && isUnitWord(m[2]) ? { qty: m[1], unit: m[2].trim() } : null;
}

/**
 * Columns of a pasted block without a header, read from the values (enquiry sheets are often
 * "Sl No | Description | Unit | Qty"): a leading serial number column is skipped, the first text
 * column is the party's item name, the first number column the qty, a column of unit words the unit;
 * other columns follow the modal order (our item name, size, finish, HSN).
 */
function inferColumns(matrix: string[][]): Array<ItemRowField | null> {
  const width = Math.max(...matrix.map((r) => r.length));
  const kinds = Array.from({ length: width }, (_, c) => {
    const vals = matrix.map((r) => (r[c] ?? '').trim()).filter(Boolean);
    if (!vals.length) return 'empty';
    const share = (f: (v: string) => boolean) => vals.filter(f).length / vals.length;
    if (share(isNumber) >= 0.8) return 'num';
    if (share((v) => !!splitQtyUnit(v)) >= 0.6) return 'numunit';
    if (share(isUnitWord) >= 0.6) return 'unit';
    if (share((v) => /^[\d.()a-z]{1,4}[.)]?$/i.test(v) && /\d/.test(v)) >= 0.8) return 'serial';
    return 'text';
  });
  const columns: Array<ItemRowField | null> = Array(width).fill(null);
  const nameAt = kinds.indexOf('text');
  if (nameAt < 0) return matrix[0].map((_, i) => ITEM_ROW_FIELDS[i] ?? null);
  columns[nameAt] = 'itemNameParty';
  // A number column before the item name is the serial number, not the quantity.
  const qtyAt = kinds.findIndex((k, i) => i > nameAt && (k === 'num' || k === 'numunit'));
  if (qtyAt >= 0) columns[qtyAt] = 'qty';
  const unitAt = kinds.findIndex((k, i) => i > nameAt && k === 'unit');
  if (unitAt >= 0) columns[unitAt] = 'uom';
  const rest = (['ourItemName', 'size', 'finish', 'hsn'] as ItemRowField[]).slice();
  for (let i = nameAt + 1; i < width && rest.length; i++) {
    if (columns[i] || kinds[i] === 'empty') continue;
    // Rate / amount / serial columns are numbers: never taken as our item name / size by position.
    if (kinds[i] === 'num' || kinds[i] === 'unit' || kinds[i] === 'numunit') continue;
    columns[i] = rest.shift()!;
  }
  return columns;
}

/** Puts pasted rows in place from `index` on (overwriting the fields they carry), adding rows as needed. */
export function mergePastedRows(rows: NewItemRow[], index: number, pasted: NewItemRow[]): NewItemRow[] {
  const next = [...rows];
  pasted.forEach((p, k) => {
    const at = index + k;
    const base = next[at] ?? emptyItemRow();
    const merged: NewItemRow = { ...base };
    for (const f of ITEM_ROW_FIELDS) {
      if (f === 'finish') {
        if (p.finish) Object.assign(merged, { finish: p.finish, finishTouched: p.finishTouched });
      } else if (p[f]) merged[f] = p[f];
    }
    if (p.itemNameParty && !p.finishTouched && !base.finishTouched) merged.finish = p.finish;
    next[at] = merged;
  });
  return next;
}

export interface NewItemPayload {
  itemNameParty: string;
  qty: string | null;
  uom: string | null;
  ourItemName: string | null;
  size: string | null;
  finish: Finish | null;
  hsn: string | null;
}

const clean = (s: string | null | undefined) => {
  const t = String(s ?? '').trim();
  return t ? t : null;
};

/** The rows worth saving (blank lines dropped); an error for a filled row without an item name. */
export function toItemPayloads(rows: readonly Partial<NewItemRow>[]): { items: NewItemPayload[]; error: string | null } {
  const items: NewItemPayload[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const name = clean(r.itemNameParty);
    const rest = [r.qty, r.uom, r.ourItemName, r.size, r.hsn].some((v) => clean(v));
    if (!name) {
      if (rest) return { items: [], error: `Row ${i + 1}: the party's item name is required.` };
      continue;
    }
    items.push({
      itemNameParty: name,
      qty: clean(r.qty),
      uom: clean(r.uom),
      ourItemName: clean(r.ourItemName),
      size: clean(r.size),
      finish: isFinish(r.finish) ? r.finish : null,
      hsn: clean(r.hsn),
    });
  }
  if (!items.length) return { items, error: 'Add at least one item.' };
  return { items, error: null };
}
