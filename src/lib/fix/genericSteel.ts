// Generic Tally steel items (Puja 06-12-2026): "MS FLAT", "MS Angle", "MS Channel" … carry no size. They map to a
// CATEGORY only ("Steel / RM – Flat"), never to one size; they count as steel bought (kg / MT) and steel stock, not
// consumables. The SIZE comes per voucher from backward mapping:
//   1. the factory GRN (material receipt) with the same supplier bill no. + supplier – split by its lines;
//   2. the GRN of the same supplier within the PO wait days with the kg within tolerance;
//   3. the old AD Report (gate inward, Souvik) purchase row: same supplier, date ±days, kg within tolerance;
//   4. the indent / our PO line with the voucher's order ref (one size, or split by the indent kg).
// Nothing found = "Steel – size pending" (still counted in steel MT), sent to Stores to fill the size from the GRN.
// Pure – the server side loads the rows.
import { cleanItem, isSteelItem } from '@/lib/stores/tallyIncoming';
import { sectionSig } from '@/lib/finance/reconcile';

export const CATEGORY_NAME: Record<string, string> = {
  FLAT: 'Flat',
  ISA: 'Angle',
  ISMC: 'Channel',
  ISMB: 'Beam',
  PLATE: 'Plate',
  PIPE: 'Pipe',
  ROUND: 'Round',
  SQUARE: 'Square',
};
export const categoryLabel = (family: string) => `Steel / RM – ${CATEGORY_NAME[family] ?? family.charAt(0) + family.slice(1).toLowerCase()}`;

/** Section family of a generic steel item name (no size in it), else null. "MS FLAT" -> FLAT, "MS Angle" -> ISA; "MS FLAT 50X6" -> null. */
export function genericFamily(itemName: string | null | undefined): string | null {
  const name = String(itemName ?? '');
  if (!name.trim() || !isSteelItem(name)) return null;
  const sig = sectionSig(cleanItem(name));
  return sig.family && sig.dims.length === 0 ? sig.family : null;
}

/** Family of a section key (FLAT50X6 -> FLAT, ISA50X50X6 -> ISA). */
export const familyOfSection = (sectionKey: string) => sectionSig(sectionKey).family;

export interface GenericVoucher {
  id: string;
  date: string;
  party: string | null;
  invoiceNo: string | null;
  orderRef: string | null;
  family: string;
  kg: number;
}

export interface SizeSourceLine {
  sectionKey: string;
  kg: number;
}
export interface SizeSource {
  kind: 'GRN' | 'AD_REPORT' | 'INDENT';
  ref: string;
  label: string;
  date: string | null;
  party: string | null;
  invoiceNo?: string | null;
  orderRef?: string | null;
  lines: SizeSourceLine[];
}

export interface SizeResult {
  status: 'FOUND' | 'PENDING';
  source: SizeSource['kind'] | null;
  ref: string | null;
  how: string;
  /** The voucher kg split over the sizes (sums to the voucher kg). */
  lines: SizeSourceLine[];
}

const normNo = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+/, '');
const daysApart = (a: string | null, b: string | null) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000 : Infinity);

/** Voucher kg split over the source lines of the voucher's family, in the source's proportion (rounded to 0.1 kg). */
export function splitKg(kg: number, lines: SizeSourceLine[]): SizeSourceLine[] {
  const by = new Map<string, number>();
  for (const l of lines) if (l.kg > 0) by.set(l.sectionKey, (by.get(l.sectionKey) ?? 0) + l.kg);
  const tot = [...by.values()].reduce((s, v) => s + v, 0);
  if (!tot) return [];
  const out = [...by.entries()].sort((a, b) => b[1] - a[1]).map(([sectionKey, v]) => ({ sectionKey, kg: Math.round(((kg * v) / tot) * 10) / 10 }));
  const diff = Math.round((kg - out.reduce((s, l) => s + l.kg, 0)) * 10) / 10;
  if (out.length && diff) out[0].kg = Math.round((out[0].kg + diff) * 10) / 10;
  return out;
}

export function resolveVoucherSize(
  v: GenericVoucher,
  sources: SizeSource[],
  o: { days: number; tolPct: number; sameParty: (a: string, b: string) => boolean },
): SizeResult {
  const fam = (s: SizeSource) => s.lines.filter((l) => familyOfSection(l.sectionKey) === v.family);
  const kgOf = (s: SizeSource) => fam(s).reduce((t, l) => t + l.kg, 0);
  const party = (s: SizeSource) => !!(v.party && s.party && o.sameParty(v.party, s.party));
  const within = (s: SizeSource) => v.kg > 0 && Math.abs(kgOf(s) - v.kg) / v.kg <= o.tolPct / 100;
  const found = (s: SizeSource, how: string): SizeResult => ({ status: 'FOUND', source: s.kind, ref: s.ref, how, lines: splitKg(v.kg, fam(s)) });

  const grn = sources.filter((s) => s.kind === 'GRN' && fam(s).length);
  const inv = normNo(v.invoiceNo);
  const byBill = inv ? grn.find((s) => normNo(s.invoiceNo) === inv && (party(s) || !s.party)) : undefined;
  if (byBill) return found(byBill, `${byBill.label}: same supplier bill no. ${v.invoiceNo}`);
  const near = grn.filter((s) => party(s) && daysApart(v.date, s.date) <= o.days && within(s)).sort((a, b) => daysApart(v.date, a.date) - daysApart(v.date, b.date));
  if (near.length === 1) return found(near[0], `${near[0].label}: same supplier, kg within ${o.tolPct} %`);
  const ad = sources
    .filter((s) => s.kind === 'AD_REPORT' && fam(s).length && party(s) && daysApart(v.date, s.date) <= o.days && within(s))
    .sort((a, b) => daysApart(v.date, a.date) - daysApart(v.date, b.date));
  if (ad.length === 1) return found(ad[0], `${ad[0].label}: gate inward, same supplier, kg within ${o.tolPct} %`);
  const ref = normNo(v.orderRef);
  const ind = ref ? sources.filter((s) => s.kind === 'INDENT' && fam(s).length && normNo(s.orderRef) === ref) : [];
  if (ind.length) {
    const lines = ind.flatMap((s) => fam(s));
    return { status: 'FOUND', source: 'INDENT', ref: ind[0].ref, how: `Indent / our PO ${v.orderRef}${new Set(lines.map((l) => l.sectionKey)).size > 1 ? ' (split by the indent kg)' : ''}`, lines: splitKg(v.kg, lines) };
  }
  const many = near.length > 1 || ad.length > 1;
  return { status: 'PENDING', source: null, ref: null, how: many ? 'More than one GRN / gate entry fits – Stores picks the right one' : 'No GRN / gate entry / indent found – Stores fills the size from the GRN', lines: [] };
}
