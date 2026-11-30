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
  if (h.includes('itemname') || h.includes('partyitem') || h.includes('description') || h.includes('particulars') || h === 'item' || h === 'items') return 'itemNameParty';
  if (h === 'uom' || h === 'unit' || h === 'units' || h.includes('unitof')) return 'uom';
  if (h === 'qty' || h.includes('quantity') || h === 'nos') return 'qty';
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
  const matrix = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.split('\t').map((c) => c.replace(/^"+|"+$/g, '').trim()))
    .filter((cells) => cells.some((c) => c !== ''));
  if (!matrix.length) return [];

  let columns: Array<ItemRowField | null>;
  const header = matrix[0].map(headerField);
  if (header.filter(Boolean).length >= 2 && header.includes('itemNameParty')) {
    columns = header;
    matrix.shift();
  } else {
    const from = ITEM_ROW_FIELDS.indexOf(startField);
    columns = matrix[0].map((_, i) => ITEM_ROW_FIELDS[from + i] ?? null);
  }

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
      } else {
        row = setRowField(row, field, value);
      }
    });
    return row;
  });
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
