/**
 * Dispatch / invoice copies (user 05-12-2026): OCR result clean-up and backward mapping of dispatched sections to the
 * incoming supplier invoices (receipt lots) for order cost tracking. Pure.
 *
 * Backward mapping: per order and section, dispatched kg (black – galvanised dispatch weight / (1 + zinc %)) is taken
 * from the accepted receipt lots first-in-first-out (oldest receipt first, each lot used once across all dispatches
 * in date order). Rate = the supplier's invoice rate (actual); no invoice rate = "–" with the reason, never a guess.
 */
import { sectionKey } from '@/lib/bom/parse';

export interface DocExtract {
  challanNo?: string;
  direction?: string;
  party?: string;
  partyChallanNo?: string;
  blackWtKg?: number;
  galvWtKg?: number;
  invoiceNo?: string;
  invoiceDate?: string;
  ewayBillNo?: string;
  lrNo?: string;
  vehicleNo?: string;
  transporter?: string;
  consignee?: string;
  deliveryPlace?: string;
  deliveryState?: string;
  totalPieces?: number;
  totalWtKg?: number;
  taxableAmount?: number;
  totalAmount?: number;
  lines?: { description?: string; section?: string; markNo?: string; pcs?: number; wtKg?: number; rate?: number; amount?: number }[];
}

export interface SectionLine {
  sectionKey: string | null;
  sectionLabel: string | null;
  markNo: string | null;
  description: string | null;
  pcs: number | null;
  wtKg: number | null;
  rate: number | null;
  amount: number | null;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v.replace(/,/g, ''))) ? Number(v.replace(/,/g, '')) : null);
const txt = (v: unknown, n: number) => (String(v ?? '').trim() ? String(v).trim().slice(0, n) : null);

/** Section-wise lines from the OCR answer: section from the section column, else from the description. */
export function sectionLinesOf(ex: DocExtract): SectionLine[] {
  return (ex.lines ?? [])
    .map((l) => {
      const label = txt(l.section, 100) ?? null;
      const key = sectionKey(label) ?? sectionKey(guessSection(l.description ?? ''));
      return { sectionKey: key, sectionLabel: label ?? (key ? guessSection(l.description ?? '') : null), markNo: txt(l.markNo, 60), description: txt(l.description, 300), pcs: num(l.pcs), wtKg: num(l.wtKg), rate: num(l.rate), amount: num(l.amount) };
    })
    .filter((l) => l.description || l.sectionKey || l.wtKg);
}

/** "MS ANGLE 50X50X6 GALV" -> "ANGLE 50X50X6" (first section-like token), else ''. */
export function guessSection(d: string): string {
  const m = d.toUpperCase().match(/\b(ISA|ANGLE|ISMC|CHANNEL|MC|FLAT|FL|PLATE|PL|RB|ROUND|RD|SQ|PIPE)\s*[-.]?\s*(\d+(?:\.\d+)?(?:\s*[X*×]\s*\d+(?:\.\d+)?){0,2})/);
  return m ? `${m[1]} ${m[2].replace(/\s+/g, '')}` : '';
}

export interface ReceiptLotRow {
  lotId: number;
  receiptNo: string;
  receiptDate: string;
  supplier: string | null;
  invoiceNo: string | null;
  invoiceRate: number | null;
  sectionKey: string;
  kg: number;
}

export interface DispatchRow {
  ref: string;
  date: string;
  sectionKey: string | null;
  kg: number;
}

export interface TraceLine {
  ref: string;
  date: string;
  sectionKey: string | null;
  kg: number;
  from: { lotId: number; receiptNo: string; supplier: string | null; invoiceNo: string | null; rate: number | null; kg: number }[];
  /** kg not covered by any receipt lot (stock / old stock / not received in the app). */
  uncoveredKg: number;
  /** Rs of the covered kg at the supplier invoice rates; null when a lot used has no invoice rate. */
  cost: number | null;
  note: string | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Order execution map row (user 05-12-2026): one section through BOM → indent → received → produced → dispatched (kg). */
export interface ExecMapRow {
  sectionKey: string;
  bomKg: number;
  indentKg: number;
  receivedKg: number;
  producedKg: number;
  dispatchedKg: number;
  /** First gap in the chain, or null when every step covers the BOM. */
  gap: string | null;
}

/** Gap of one section: the first step short of the one before it (tolerance in %, from the caller's settings). */
export function execGap(r: Omit<ExecMapRow, 'gap'>, tolPct: number): string | null {
  const short = (a: number, b: number) => b > 0 && a < b * (1 - tolPct / 100);
  if (r.bomKg <= 0 && (r.indentKg > 0 || r.producedKg > 0 || r.dispatchedKg > 0)) return 'Not in the BOM';
  // Received without an indent (from stock / direct) still covers the BOM.
  if (short(r.indentKg, r.bomKg) && short(r.receivedKg, r.bomKg)) return 'Indent short of the BOM';
  if (short(r.receivedKg, r.indentKg)) return 'Material not yet received against the indent';
  if (short(r.producedKg, r.bomKg)) return 'Production short of the BOM';
  if (short(r.dispatchedKg, r.producedKg)) return 'Produced, not yet dispatched';
  return null;
}

/** FIFO backward mapping per section. Dispatch kg are black kg (convert galvanised weight before calling). */
export function traceBack(dispatches: DispatchRow[], lots: ReceiptLotRow[]): TraceLine[] {
  const pool = new Map<string, { lot: ReceiptLotRow; left: number }[]>();
  for (const l of [...lots].sort((a, b) => a.receiptDate.localeCompare(b.receiptDate) || a.lotId - b.lotId)) {
    const k = l.sectionKey.toUpperCase();
    pool.set(k, [...(pool.get(k) ?? []), { lot: l, left: l.kg }]);
  }
  return [...dispatches]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      if (!d.sectionKey) return { ref: d.ref, date: d.date, sectionKey: null, kg: d.kg, from: [], uncoveredKg: d.kg, cost: null, note: 'Section not read from the copy – cannot trace' };
      let need = d.kg;
      const from: TraceLine['from'] = [];
      for (const p of pool.get(d.sectionKey.toUpperCase()) ?? []) {
        if (need <= 1e-9) break;
        if (p.left <= 1e-9) continue;
        const take = Math.min(need, p.left);
        p.left -= take;
        need -= take;
        from.push({ lotId: p.lot.lotId, receiptNo: p.lot.receiptNo, supplier: p.lot.supplier, invoiceNo: p.lot.invoiceNo, rate: p.lot.invoiceRate, kg: r3(take) });
      }
      const noRate = from.some((f) => f.rate === null);
      const cost = noRate ? null : Math.round(from.reduce((s, f) => s + f.kg * (f.rate ?? 0), 0) * 100) / 100;
      const uncovered = r3(Math.max(0, need));
      const note = [noRate ? 'a supplier invoice has no rate in the app' : null, uncovered > 0 ? `${uncovered} kg not from a receipt of this order (store stock / old stock / not received in the app)` : null].filter(Boolean).join('; ') || null;
      return { ref: d.ref, date: d.date, sectionKey: d.sectionKey, kg: d.kg, from, uncoveredKg: uncovered, cost, note };
    });
}
