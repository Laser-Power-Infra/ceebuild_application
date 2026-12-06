// Takeover date + ready-stock list (Puja 05-12-2026). Pure helpers (tests/takeover.test.ts): the uploaded ready-stock
// list (Excel / CSV rows) -> lots; kg of a Tally qty; month buckets. The mass balance and bill check rules live in
// ./readyStock.ts.
import { sectionSig } from './reconcile';
import { genericFamily } from '@/lib/fix/genericSteel';

export interface ReadyListLot {
  markNo: string;
  sectionLabel: string | null;
  lengthMm: number | null;
  pcs: number | null;
  kg: number;
  orderRef: string | null;
  remarks: string | null;
}

const HEAD: [keyof ReadyListLot, RegExp][] = [
  ['markNo', /^(mark|mark\s*no\.?|mark\s*number|item\s*mark)$/i],
  ['sectionLabel', /^(section|size|section\s*\/\s*size|item|description)$/i],
  ['lengthMm', /^(length|length\s*\(?mm\)?|len|cut\s*length)$/i],
  ['pcs', /^(pcs|nos|qty|quantity|pieces|no\.?\s*of\s*pcs)$/i],
  ['kg', /^(kg|kgs|weight|wt|weight\s*\(?kg\)?|wt\s*\(?kg\)?|total\s*kg)$/i],
  ['orderRef', /^(po|po\s*no\.?|order|order\s*ref|client\s*po)$/i],
  ['remarks', /^(remarks?|note)$/i],
];

const num = (v: unknown) => {
  const t = String(v ?? '').replace(/,/g, '').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/**
 * Rows of the uploaded list -> lots. The header row is the first row naming a mark and a kg column (within the first 15
 * rows). Rows without a mark, or without a positive kg, are skipped and reported; a TOTAL row is ignored.
 */
export function parseReadyList(rows: unknown[][]): { lots: ReadyListLot[]; skipped: string[] } {
  let hi = -1;
  let map: Partial<Record<keyof ReadyListLot, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const m: Partial<Record<keyof ReadyListLot, number>> = {};
    (rows[i] ?? []).forEach((c, j) => {
      const t = String(c ?? '').replace(/\s+/g, ' ').trim();
      for (const [k, re] of HEAD) if (m[k] === undefined && re.test(t)) m[k] = j;
    });
    if (m.markNo !== undefined && m.kg !== undefined) {
      hi = i;
      map = m;
      break;
    }
  }
  if (hi < 0) throw new Error('Header row not found – the list needs at least the columns "Mark" and "kg" (also: Section, Length, Pcs, PO).');
  const lots: ReadyListLot[] = [];
  const skipped: string[] = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const get = (k: keyof ReadyListLot) => (map[k] === undefined ? null : r[map[k]!]);
    const mark = String(get('markNo') ?? '').trim();
    const kg = num(get('kg'));
    if (!mark && kg === null) continue;
    if (/^(total|grand total|sub ?total)/i.test(mark)) continue;
    if (!mark) {
      skipped.push(`Row ${i + 1}: no mark`);
      continue;
    }
    if (kg === null || kg <= 0) {
      skipped.push(`Row ${i + 1} (${mark}): kg missing`);
      continue;
    }
    const pcs = num(get('pcs'));
    const len = num(get('lengthMm'));
    lots.push({
      markNo: mark.toUpperCase().slice(0, 40),
      sectionLabel: String(get('sectionLabel') ?? '').trim().slice(0, 80) || null,
      lengthMm: len !== null && len > 0 ? Math.round(len) : null,
      pcs: pcs !== null && pcs > 0 ? Math.round(pcs) : null,
      kg: Math.round(kg * 1000) / 1000,
      orderRef: String(get('orderRef') ?? '').trim().slice(0, 60) || null,
      remarks: String(get('remarks') ?? '').trim().slice(0, 200) || null,
    });
  }
  return { lots, skipped };
}

/** kg of a Tally qty: KG / KGS as is, MT / TON / TONNE × 1000; any other unit (NOS, PCS …) = null (not weighable). */
export function kgOfQty(qty: number | null | undefined, uom: string | null | undefined): number | null {
  if (qty === null || qty === undefined || !Number.isFinite(qty)) return null;
  const u = String(uom ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (u === 'KG' || u === 'KGS' || u === 'KILOGRAM' || u === 'KILOGRAMS') return qty;
  if (u === 'MT' || u === 'TON' || u === 'TONS' || u === 'TONNE' || u === 'TONNES' || u === 'MTS') return qty * 1000;
  return null;
}

/**
 * A Tally item is steel raw material when its name carries a section family + size, or when it is a generic steel
 * item with a family and no size ("MS FLAT", "MS Angle" – Puja 06-12-2026: category "Steel / RM – Flat", counted as
 * steel bought and stock; the size comes per voucher from the GRN).
 */
export const isRmItem = (name: string | null | undefined) => {
  const s = sectionSig(name);
  return (!!s.family && s.dims.length > 0) || !!genericFamily(name);
};

export const monthOf = (ymd: string) => ymd.slice(0, 7);
