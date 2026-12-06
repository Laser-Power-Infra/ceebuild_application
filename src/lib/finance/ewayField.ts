// E-way bill no. from a Tally row (Puja 06-12-2026, fix list item 15: "all 707 invoices show without e-way
// bill no." while vehicle and IRN came through). Tally / the sync tool / n8n name the field in many ways –
// "E-Way Bill No", EWAYBILLNO, eWayBillNumber, EWB No, or inside a UDF / EWAYBILLDETAILS.LIST block as
// BILLNUMBER – so the no. is looked up by any of those names, also in nested objects and JSON strings.
// "Not loaded" (the field never came from Tally) is kept apart from "missing" (loaded, empty for this invoice).
// Pure, no '@/' imports (the sync CLI script imports it).

const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Field names (normalised) that hold the e-way bill no. directly. */
export const EWAY_NO_KEYS = new Set(
  ['eway_bill_no', 'e-way bill no', 'eway bill no', 'e way bill no', 'ewaybillno', 'eway bill number', 'e-way bill number', 'ewaybillnumber', 'eway bill num', 'ewaybill', 'e-way bill', 'ewb no', 'ewbno', 'ewb number', 'ewbnumber', 'eway no', 'e-way no', 'udf:ewaybillno', 'irnewaybillno', 'eway_bill_number'].map(norm),
);
/** Field names of the e-way bill date. */
export const EWAY_DATE_KEYS = new Set(['eway_bill_date', 'e-way bill date', 'eway bill date', 'ewaybilldate', 'ewb date', 'ewbdate', 'ewb_date', 'eway_date'].map(norm));
/** Blocks whose BILLNUMBER / DATE are the e-way bill's (Tally XML EWAYBILLDETAILS.LIST, UDF groups). */
const EWAY_BLOCK = /eway|ewb/;
const BLOCK_NO_KEYS = new Set(['billnumber', 'billno', 'number', 'no', 'ewaybillno']);
const BLOCK_DATE_KEYS = new Set(['billdate', 'date', 'ewaybilldate']);

/** A value that is really an e-way bill no. (not empty / 0 / NA). */
export function cleanEwayNo(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') return null;
  const s = String(v).replace(/\s+/g, '').trim();
  if (!s || /^(0+|-+|na|n\/a|nil|none|null|notapplicable)$/i.test(s)) return null;
  return s.slice(0, 40);
}

const asObject = (v: unknown): unknown => {
  if (typeof v === 'string' && /^\s*[[{]/.test(v)) {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  return v;
};

function walk(v: unknown, keys: Set<string>, blockKeys: Set<string>, inBlock: boolean, depth: number): string | null {
  v = asObject(v);
  if (depth > 5 || v === null || typeof v !== 'object') return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const r = walk(x, keys, blockKeys, inBlock, depth + 1);
      if (r) return r;
    }
    return null;
  }
  const entries = Object.entries(v as Record<string, unknown>);
  // Direct names first, then the block's own no. / date, then nested blocks.
  for (const [k, x] of entries) if (keys.has(norm(k))) {
    const s = cleanEwayNo(x);
    if (s) return s;
  }
  if (inBlock) for (const [k, x] of entries) if (blockKeys.has(norm(k))) {
    const s = cleanEwayNo(x);
    if (s) return s;
  }
  for (const [k, x] of entries) {
    const sub = asObject(x);
    if (sub && typeof sub === 'object') {
      const r = walk(sub, keys, blockKeys, inBlock || EWAY_BLOCK.test(norm(k)), depth + 1);
      if (r) return r;
    }
  }
  return null;
}

/** E-way bill no. of a row by any of Tally's names, also inside UDF / EWAYBILLDETAILS blocks. */
export const pickEwayNo = (row: unknown): string | null => walk(row, EWAY_NO_KEYS, BLOCK_NO_KEYS, false, 0);
/** E-way bill date (raw value, parsed by the importer). */
export const pickEwayDate = (row: unknown): string | null => walk(row, EWAY_DATE_KEYS, BLOCK_DATE_KEYS, false, 0);

/** The e-way related source fields of a sync row (kept in raw so a later check can read them). */
export function ewaySourceFields(row: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (/eway|ewb|udf/.test(norm(k)) && v !== null && v !== undefined && v !== '') out[k] = v;
  return Object.keys(out).length ? out : null;
}

export type EwayState = 'OK' | 'MISSING' | 'NOT_LOADED';
export interface EwayInvoice {
  guid: string;
  voucherNo: string | null;
}
export interface EwayRow {
  guid: string;
  voucherNo: string | null;
  ewayNo: string | null;
}

/**
 * E-way status of each sales invoice. The e-way field counts as loaded only when at least one T18 row has a
 * no. – while none has one (vehicle / IRN may still come through) every invoice is NOT_LOADED, never
 * "missing". An invoice without a T18 row is NOT_LOADED too; MISSING = T18 row loaded, no e-way no.
 */
export function ewayStatus(invoices: EwayInvoice[], eway: EwayRow[]) {
  const fieldLoaded = eway.some((e) => !!cleanEwayNo(e.ewayNo));
  const byGuid = new Map<string, EwayRow[]>();
  const byNo = new Map<string, EwayRow[]>();
  const key = (s: string | null) => String(s ?? '').toUpperCase().replace(/\s+/g, '');
  for (const e of eway) {
    byGuid.set(e.guid, [...(byGuid.get(e.guid) ?? []), e]);
    if (e.voucherNo) byNo.set(key(e.voucherNo), [...(byNo.get(key(e.voucherNo)) ?? []), e]);
  }
  const per = new Map<string, EwayState>();
  let ok = 0;
  let missing = 0;
  let notLoaded = 0;
  let noRow = 0;
  for (const inv of invoices) {
    const rows = byGuid.get(inv.guid) ?? (inv.voucherNo ? byNo.get(key(inv.voucherNo)) : undefined) ?? [];
    let st: EwayState;
    if (rows.some((r) => !!cleanEwayNo(r.ewayNo))) st = 'OK';
    else if (!fieldLoaded || rows.length === 0) st = 'NOT_LOADED';
    else st = 'MISSING';
    if (rows.length === 0) noRow++;
    per.set(inv.guid, st);
    if (st === 'OK') ok++;
    else if (st === 'MISSING') missing++;
    else notLoaded++;
  }
  return { fieldLoaded, invoices: invoices.length, ok, missing, notLoaded, noRow, per };
}
