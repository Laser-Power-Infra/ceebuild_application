// Draft tax invoice from a dispatch instruction (Puja 20-12-2026: "DI create hone par auto ACS group me chala jaega for
// bill creation, Kaushal tag, invoice validate with weight slips, attachment me draft tax invoice"). Pure, unit-tested.
// Each DI line takes HSN and rate from its PO line (the one PO line, else the line whose words match best); the rate is
// used only when the DI unit is the PO unit (MT <-> KG converted), else the line shows "rate to fill" – never guessed.
// GST % from acc_settings DRAFT_INVOICE_GST_PCT; same state (GSTIN first two digits) = CGST + SGST, else IGST.

export interface DiLineIn { description: string; uom: string | null; qty: number }
export interface PoLineIn { description: string; hsn: string | null; unit: string | null; unitRate: number | null }
export interface DraftLine { description: string; hsn: string | null; qty: number; unit: string | null; rate: number | null; amount: number | null; note: string | null; poLine: string | null }
export interface DraftInvoice { lines: DraftLine[]; taxable: number; cgst: number; sgst: number; igst: number; total: number; missingRates: number; intraState: boolean; gstPct: number }

const UNIT: Record<string, string> = { MT: 'MT', MTS: 'MT', TON: 'MT', TONS: 'MT', KG: 'KG', KGS: 'KG', NO: 'NOS', NOS: 'NOS', PC: 'NOS', PCS: 'NOS', SET: 'SET', SETS: 'SET', M: 'MTR', MTR: 'MTR', MTRS: 'MTR', RMT: 'MTR', KM: 'KM', SQM: 'SQM' };
export const unitKey = (u: string | null | undefined) => {
  const k = String(u ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  return UNIT[k] ?? (k || null);
};
const words = (s: string) => new Set(s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').split(' ').filter((w) => w.length > 1));

/** The PO line of a DI line: the only one, else the best word overlap (at least 2 common words), else none. */
export function matchPoLine(desc: string, po: PoLineIn[]): PoLineIn | null {
  if (po.length === 1) return po[0];
  const a = words(desc);
  let best: PoLineIn | null = null;
  let score = 1;
  for (const p of po) {
    const b = words(p.description);
    const common = [...a].filter((w) => b.has(w)).length;
    if (common > score) {
      score = common;
      best = p;
    }
  }
  return best;
}

/** Rate in the DI unit, or null when the units do not convert. */
export function rateInUnit(rate: number | null, poUnit: string | null, diUnit: string | null): number | null {
  if (rate == null) return null;
  const p = unitKey(poUnit);
  const d = unitKey(diUnit);
  if (p === d) return rate;
  if (p === 'MT' && d === 'KG') return rate / 1000;
  if (p === 'KG' && d === 'MT') return rate * 1000;
  return null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function buildDraftInvoice(di: DiLineIn[], po: PoLineIn[], o: { gstPct: number; sellerGstin: string | null; buyerGstin: string | null }): DraftInvoice {
  const intraState = !!o.sellerGstin && !!o.buyerGstin && o.sellerGstin.slice(0, 2) === o.buyerGstin.slice(0, 2);
  const lines: DraftLine[] = di.map((l) => {
    const p = matchPoLine(l.description, po);
    const rate = p ? rateInUnit(p.unitRate, p.unit, l.uom) : null;
    const note = !p ? 'PO line not matched – rate to fill' : p.unitRate == null ? 'No rate on the PO line – rate to fill' : rate == null ? `PO unit ${p.unit ?? '–'} ≠ DI unit ${l.uom ?? '–'} – rate to fill` : null;
    return { description: l.description, hsn: p?.hsn ?? null, qty: l.qty, unit: l.uom, rate: rate == null ? null : r2(rate * 1e4) / 1e4, amount: rate == null ? null : r2(rate * l.qty), note, poLine: p?.description ?? null };
  });
  const taxable = r2(lines.reduce((a, l) => a + (l.amount ?? 0), 0));
  const gst = r2((taxable * o.gstPct) / 100);
  const cgst = intraState ? r2(gst / 2) : 0;
  const sgst = intraState ? r2(gst - cgst) : 0;
  const igst = intraState ? 0 : gst;
  return { lines, taxable, cgst, sgst, igst, total: Math.round(taxable + cgst + sgst + igst), missingRates: lines.filter((l) => l.amount == null).length, intraState, gstPct: o.gstPct };
}
