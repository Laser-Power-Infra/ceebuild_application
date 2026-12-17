// Bill matching beyond PO / GRN (Puja 01-12-2026 – mail 7B §6 and mail E). Pure; tolerances from acc_settings.
//   Galvaniser bill: three-way match challan (black sent) / received (lot links: black returned, galv received) /
//   bill (Tally T06 kg + amount); pick-up variance above norm + loss allowance and shortages are deducted.
//   Job-work bill (threading / annealing / other): challan out / in (pieces, kg) / bill.
//   Result: MATCHED, DIFFERENCE (debit-note task) or NO_RECEIPT.

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const within = (a: number, b: number, tolPct: number) => (b === 0 ? Math.abs(a) < 1e-9 : Math.abs(a - b) / Math.abs(b) <= tolPct / 100 + 1e-9);

export type BillMatchStatus = 'MATCHED' | 'DIFFERENCE' | 'NO_RECEIPT';
export const BILL_MATCH_LABEL: Record<BillMatchStatus, string> = {
  MATCHED: 'Matched – OK to pay',
  DIFFERENCE: 'Difference – raise debit note',
  NO_RECEIPT: 'No receipt against the bill',
};

export interface Deduction {
  code: 'PICKUP' | 'SHORTAGE' | 'QTY' | 'RATE' | 'REJECTED';
  label: string;
  kg: number | null;
  amount: number | null;
  note: string;
}

export interface GalvFigures {
  blackSentKg: number;
  blackReturnedKg: number;
  galvReceivedKg: number;
  /** Contract zinc % (lot, else galvaniser contract / Costing Master). */
  normPct: number | null;
  /** Allowed extra pick-up (acc_settings GALV_ZINC_LOSS_PCT; interim 0 %). */
  lossPct: number;
  /** All pieces of the lots back (no further returns expected). */
  lotsClosed: boolean;
}

/** Pick-up variance and shortages of the galvanising lots behind a bill. */
export function galvDeductions(f: GalvFigures, rate: number | null, shortageRatePerKg: number | null): Deduction[] {
  const out: Deduction[] = [];
  if (f.normPct !== null && f.blackReturnedKg > 0) {
    const allowed = f.blackReturnedKg * (1 + (f.normPct + f.lossPct) / 100);
    const excess = r3(f.galvReceivedKg - allowed);
    if (excess > 0.5) {
      const actualPct = r2(((f.galvReceivedKg - f.blackReturnedKg) / f.blackReturnedKg) * 100);
      out.push({ code: 'PICKUP', label: 'Zinc pick-up above norm', kg: excess, amount: rate === null ? null : r2(excess * rate), note: `pick-up ${actualPct} % vs norm ${f.normPct} % + ${f.lossPct} % allowance` });
    }
  }
  if (f.lotsClosed) {
    const short = r3(f.blackSentKg - f.blackReturnedKg);
    if (short > 0.5) out.push({ code: 'SHORTAGE', label: 'Shortage (black sent − returned)', kg: short, amount: shortageRatePerKg === null ? null : r2(short * shortageRatePerKg), note: shortageRatePerKg === null ? 'shortage value per kg not set (acc_settings GALV_SHORTAGE_RATE_PER_KG)' : `${short} kg × Rs ${shortageRatePerKg}/kg` });
  }
  return out;
}

export interface JobBillInput {
  /** Quantity the bill should be on (galv kg / black kg per the basis, or job-work pcs / kg returned OK). */
  receivedQty: number;
  sentQty: number | null;
  billedQty: number | null;
  billedAmount: number | null;
  contractRate: number | null;
  deductions: Deduction[];
  tol: { qtyPct: number; ratePct: number };
  /** Contract check from the GI master (Puja 06-12-2026): own tolerance (0 %) and label of the excess. */
  contract?: { tolPct: number; label: string; source: string } | null;
  /** Received = weighbridge weight: a bill for less than it is in our favour – noted, never a difference (Puja 17-12-2026). */
  kanta?: boolean;
}

/** Three-way: challan / received / bill. */
export function matchJobBill(x: JobBillInput): { status: BillMatchStatus; expectedAmount: number | null; billRate: number | null; deductions: Deduction[]; debitNote: number | null; notes: string[] } {
  const notes: string[] = [];
  const ded = [...x.deductions];
  // No qty in the Tally bill: the rate is the bill amount on the challan weight received, never amount ÷ 1.
  const onChallan = !x.billedQty && x.billedAmount !== null && x.receivedQty > 0;
  const billRate = x.billedQty && x.billedAmount !== null ? r2(x.billedAmount / x.billedQty) : onChallan ? r2(x.billedAmount! / x.receivedQty) : null;
  if (x.receivedQty <= 0) {
    const n = [x.billedQty ? 'Nothing received back against the challan(s) on the bill' : 'Nothing received back against the challan(s) on the bill; no qty in Tally bill – rate not checked'];
    // The rate is still checked against the contract when the bill has its own qty.
    if (x.contractRate !== null && billRate !== null && billRate > x.contractRate && !within(billRate, x.contractRate, x.contract ? x.contract.tolPct : x.tol.ratePct)) {
      n.push(`Bill rate ${billRate} vs contract ${x.contractRate}${x.contract ? ` (${x.contract.source})` : ''}`);
      ded.push({ code: 'RATE', label: x.contract?.label ?? 'Rate above contract', kg: null, amount: r2(x.billedQty! * (billRate - x.contractRate)), note: `${x.billedQty} × (${billRate} − ${x.contractRate})` });
    }
    return { status: 'NO_RECEIPT', expectedAmount: null, billRate, deductions: ded, debitNote: null, notes: n };
  }
  if (onChallan) notes.push(`No qty in Tally bill – rate on the challan weight ${x.receivedQty} kg`);
  const rateTol = x.contract ? x.contract.tolPct : x.tol.ratePct;
  const expectedAmount = x.contractRate === null ? null : r2(x.receivedQty * x.contractRate);
  if (x.contractRate === null) notes.push('No rate contract in force – rate not checked');
  if (x.billedQty !== null && !within(x.billedQty, x.receivedQty, x.tol.qtyPct)) {
    const diff = r3(x.billedQty - x.receivedQty);
    if (x.kanta && diff < 0) notes.push(`Bill is ${-diff} kg below the kanta weight – no debit note`);
    else notes.push(`Billed ${x.billedQty} vs received ${x.receivedQty}`);
    if (diff > 0) ded.push({ code: 'QTY', label: 'Billed more than received', kg: diff, amount: billRate === null ? null : r2(diff * billRate), note: `${diff} × bill rate ${billRate ?? '–'}` });
  }
  if (x.contractRate !== null && billRate !== null && !within(billRate, x.contractRate, rateTol)) {
    notes.push(`Bill rate ${billRate} vs contract ${x.contractRate}${x.contract ? ` (${x.contract.source}, tolerance ${rateTol} %)` : ''}`);
    if (billRate > x.contractRate) {
      const q = Math.min(x.billedQty ?? x.receivedQty, x.receivedQty);
      ded.push({ code: 'RATE', label: x.contract?.label ?? 'Rate above contract', kg: null, amount: r2(q * (billRate - x.contractRate)), note: `${q} × (${billRate} − ${x.contractRate})` });
    }
  }
  if (x.sentQty !== null && x.receivedQty > x.sentQty && !within(x.receivedQty, x.sentQty, x.tol.qtyPct)) notes.push(`Received ${x.receivedQty} more than sent ${x.sentQty} – check the challans`);
  const known = ded.filter((d) => d.amount !== null);
  const debitNote = known.length ? r2(known.reduce((a, d) => a + (d.amount ?? 0), 0)) : ded.length ? null : 0;
  const status: BillMatchStatus = ded.length || notes.some((n) => n.startsWith('Billed') || n.startsWith('Bill rate')) ? 'DIFFERENCE' : 'MATCHED';
  return { status, expectedAmount, billRate, deductions: ded, debitNote, notes };
}

/** Billing basis of the galvaniser (acc_settings GALV_BILL_BASIS: GALV = galvanised weight, BLACK = black weight). */
export const galvBasisQty = (basis: string | null | undefined, f: { blackReturnedKg: number; galvReceivedKg: number }) => (String(basis ?? 'GALV').toUpperCase() === 'BLACK' ? f.blackReturnedKg : f.galvReceivedKg);
