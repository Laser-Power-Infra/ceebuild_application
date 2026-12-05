// Contractor bill validation, point 9 – old ready stock (pre-takeover finished / semi-finished), Puja 05-12-2026.
// Pure, tested in tests/readyStock.test.ts; data loading in src/modules/finance/server/readyStock.ts.
//
//  - Ready stock list (Admin → Company profile upload): mark, section, length, pcs, kg. Any GI-out / dispatch of a mark
//    matched to a ready-stock lot (FIFO against that mark / section) = "Supplied from ready stock – no labour due".
//  - Monthly mass balance per section from the takeover date: RM consumed = opening RM + purchases − closing RM − scrap
//    sold. Output (GI-out / dispatch kg) above RM consumed = "From ready stock", excluded from the payable quantity.
//    RM consumed in a month and not yet out carries to the next month (work in progress): the balance is cumulative from
//    the start, so last month's cutting going out this month is not taken as ready stock.
//  - Takeover date unknown (Puja 05-12-2026): provisional start 01-04-2025 (earliest Tally data), opening ready stock
//    unknown → ready-stock use from the mass balance only; every result marked PROVISIONAL until the takeover date and
//    the ready-stock list are filled in.

export const PROVISIONAL_NOTE = 'Provisional – takeover date and ready-stock list pending';
export const READY_LABEL = 'Supplied from ready stock – no labour due';

export type MbStatus = 'OK' | 'NO_OPENING' | 'NO_CLOSING';

export interface MbMonthIn {
  /** YYYY-MM */
  month: string;
  purchasesKg: number;
  /** Scrap sold this month (allocated to the bucket). */
  scrapKg: number;
  /** GI-out / dispatch kg (black) this month. */
  outputKg: number;
  /** Output already matched to the ready-stock list (FIFO) this month. */
  readyListKg?: number;
  /** RM stock at the month end (Tally T13); null = not loaded. */
  closingKg: number | null;
}
export interface MbMonthOut extends Required<MbMonthIn> {
  /** RM consumed in the window that closes at this month (null when this month has no closing stock). */
  consumedKg: number | null;
  /** Months the consumption covers (1 = this month only; more when earlier month ends had no stock). */
  windowMonths: number;
  /** Ready stock from the mass balance (output above cumulative consumption), spread over its window. */
  readyBalanceKg: number | null;
  /** Total from ready stock = list-matched + mass-balance share. */
  readyKg: number | null;
  /** Output on which labour is due = output − ready. */
  labourKg: number | null;
  status: MbStatus;
  note: string | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Mass balance of one bucket (a section, or TOTAL) month by month. `openingKg` = RM stock at the start date (null =
 * not loaded). Consumption is known only at month ends with a closing stock; the ready stock found at such a point
 * (cumulative output not covered by the list − cumulative consumption, never reversed) is spread over the months since
 * the previous known point in proportion to their output.
 */
export function massBalance(openingKg: number | null, months: MbMonthIn[]): MbMonthOut[] {
  const out: MbMonthOut[] = months.map((m) => ({ ...m, readyListKg: m.readyListKg ?? 0, consumedKg: null, windowMonths: 0, readyBalanceKg: null, readyKg: null, labourKg: null, status: 'NO_CLOSING' as MbStatus, note: null }));
  if (openingKg === null) {
    for (const m of out) {
      m.status = 'NO_OPENING';
      m.note = 'Opening RM stock at the start date not loaded (Tally T13) – mass balance not possible';
      m.readyKg = m.readyListKg || null;
      m.labourKg = m.readyListKg ? Math.max(0, m.outputKg - m.readyListKg) : null;
    }
    return out;
  }
  let cumPurch = 0;
  let cumScrap = 0;
  let cumOut = 0;
  let cumList = 0;
  let lastConsumed = 0;
  let lastReady = 0;
  let pending: number[] = [];
  out.forEach((m, i) => {
    cumPurch += m.purchasesKg;
    cumScrap += m.scrapKg;
    cumOut += m.outputKg;
    cumList += m.readyListKg;
    pending.push(i);
    if (m.closingKg === null) {
      m.note = `RM stock at the end of ${m.month} not loaded (Tally T13) – carried to the next month with a stock`;
      return;
    }
    const cumConsumed = openingKg + cumPurch - m.closingKg - cumScrap;
    const readyCum = Math.max(lastReady, Math.max(0, cumOut - cumList - cumConsumed));
    const delta = readyCum - lastReady;
    const base = pending.reduce((a, j) => a + Math.max(0, out[j].outputKg - out[j].readyListKg), 0);
    for (const j of pending) {
      const o = out[j];
      const own = Math.max(0, o.outputKg - o.readyListKg);
      o.readyBalanceKg = r1(base > 0 ? (delta * own) / base : delta / pending.length);
      o.readyKg = r1(o.readyListKg + o.readyBalanceKg);
      o.labourKg = r1(Math.max(0, o.outputKg - o.readyKg));
      o.status = 'OK';
    }
    m.consumedKg = r1(cumConsumed - lastConsumed);
    m.windowMonths = pending.length;
    if (pending.length > 1) m.note = `Consumption covers ${pending.length} months (no RM stock at the earlier month ends)`;
    lastConsumed = cumConsumed;
    lastReady = readyCum;
    pending = [];
  });
  return out;
}

// ------------------------------------------------------------------ ready-stock list, FIFO

export interface ReadyLot { id: number; markNo: string; sectionKey: string | null; kg: number; pcs: number | null }
export interface OutMove { date: string; markNo: string; sectionKey: string | null; kg: number; pcs: number | null; ref: string }
export interface ReadyMatch { ref: string; date: string; markNo: string; lotId: number; kg: number; pcs: number | null }

const markKey = (m: string) => m.toUpperCase().replace(/\s+/g, '');

/**
 * GI-out / dispatch moves matched to the ready-stock lots of the same mark (and section, when both carry one), oldest
 * move first, oldest lot first. Pieces when both sides have them, else kg.
 */
export function matchReadyStock(lots: ReadyLot[], moves: OutMove[]): ReadyMatch[] {
  const left = lots.map((l) => ({ ...l, kgLeft: l.kg, pcsLeft: l.pcs }));
  const out: ReadyMatch[] = [];
  for (const mv of [...moves].sort((a, b) => (a.date === b.date ? a.ref.localeCompare(b.ref) : a.date < b.date ? -1 : 1))) {
    let kgNeed = mv.kg;
    let pcsNeed = mv.pcs;
    const perPc = mv.pcs && mv.pcs > 0 ? mv.kg / mv.pcs : null;
    for (const l of left) {
      if (kgNeed <= 0.0001) break;
      if (markKey(l.markNo) !== markKey(mv.markNo)) continue;
      if (l.sectionKey && mv.sectionKey && l.sectionKey !== mv.sectionKey) continue;
      if (l.kgLeft <= 0.0001) continue;
      let kg: number;
      let pcs: number | null = null;
      if (pcsNeed !== null && l.pcsLeft !== null && perPc !== null) {
        pcs = Math.min(pcsNeed, l.pcsLeft);
        if (pcs <= 0) continue;
        kg = Math.min(l.kgLeft, pcs * perPc);
        l.pcsLeft -= pcs;
        pcsNeed -= pcs;
      } else kg = Math.min(l.kgLeft, kgNeed);
      l.kgLeft -= kg;
      kgNeed -= kg;
      out.push({ ref: mv.ref, date: mv.date, markNo: mv.markNo, lotId: l.id, kg: r1(kg), pcs });
    }
  }
  return out;
}

// ------------------------------------------------------------------ bill check: claimed vs payable

export interface BillLineIn { description: string; uom: string | null; qty: number | null; rate: number | null; amount: number | null }
export interface BillIn { billNo: string; partyName: string; periodFrom: string; periodTo: string; lines: BillLineIn[] }
export interface MonthReady { month: string; readyKg: number | null; outputKg: number }
export interface BillCheck {
  billNo: string;
  partyName: string;
  periodFrom: string;
  periodTo: string;
  claimedKg: number;
  claimedKgRs: number;
  otherRs: number;
  claimedRs: number;
  readyKg: number | null;
  excludedKg: number | null;
  excludedRs: number | null;
  payableKg: number | null;
  payableRs: number | null;
  note: string;
}

const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
const dayNo = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

/** Share of each month's ready kg that falls in the bill period (by days). */
export function readyInPeriod(months: MonthReady[], from: string, to: string): number | null {
  let sum = 0;
  let unknown = false;
  for (const m of months) {
    const a = `${m.month}-01`;
    const b = `${m.month}-${String(daysIn(m.month)).padStart(2, '0')}`;
    const lo = Math.max(dayNo(a), dayNo(from));
    const hi = Math.min(dayNo(b), dayNo(to));
    if (hi < lo) continue;
    if (m.readyKg === null) {
      unknown = true;
      continue;
    }
    sum += (m.readyKg * (hi - lo + 1)) / daysIn(m.month);
  }
  return unknown && sum === 0 ? null : r1(sum);
}

/**
 * Claimed vs payable for one contractor bill: the per-kg lines (labour on fabricated kg) lose the ready-stock kg of the
 * bill period (capped at the claimed kg), valued at the bill's own average Rs/kg; per-piece / other lines are not
 * touched (no kg to compare). Amounts are taxable values (before GST).
 */
export function checkBill(bill: BillIn, months: MonthReady[], provisional: boolean): BillCheck {
  const kgLines = bill.lines.filter((l) => String(l.uom ?? '').toUpperCase().replace(/[^A-Z]/g, '') === 'KG');
  const claimedKg = r1(kgLines.reduce((a, l) => a + (l.qty ?? 0), 0));
  const claimedKgRs = Math.round(kgLines.reduce((a, l) => a + (l.amount ?? (l.qty ?? 0) * (l.rate ?? 0)), 0) * 100) / 100;
  const otherRs = Math.round(bill.lines.filter((l) => !kgLines.includes(l)).reduce((a, l) => a + (l.amount ?? 0), 0) * 100) / 100;
  const readyKg = readyInPeriod(months, bill.periodFrom, bill.periodTo);
  const excludedKg = readyKg === null ? null : r1(Math.min(claimedKg, readyKg));
  const avg = claimedKg > 0 ? claimedKgRs / claimedKg : 0;
  const excludedRs = excludedKg === null ? null : Math.round(excludedKg * avg * 100) / 100;
  const notes = [
    readyKg === null ? 'Ready stock of the period not known (RM stock / output not loaded) – payable not computed' : null,
    excludedKg ? `${excludedKg} kg ${READY_LABEL.toLowerCase()} @ Rs ${avg.toFixed(2)}/kg (bill average)` : readyKg !== null ? 'No ready stock in the period' : null,
    otherRs ? 'Per-piece / other lines not adjusted (no kg)' : null,
    provisional ? PROVISIONAL_NOTE : null,
  ].filter(Boolean);
  return {
    billNo: bill.billNo,
    partyName: bill.partyName,
    periodFrom: bill.periodFrom,
    periodTo: bill.periodTo,
    claimedKg,
    claimedKgRs,
    otherRs,
    claimedRs: Math.round((claimedKgRs + otherRs) * 100) / 100,
    readyKg,
    excludedKg,
    excludedRs,
    payableKg: excludedKg === null ? null : r1(claimedKg - excludedKg),
    payableRs: excludedRs === null ? null : Math.round((claimedKgRs + otherRs - excludedRs) * 100) / 100,
    note: notes.join(' · '),
  };
}

/** Months YYYY-MM from `from` (date) to `to` (date), inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const end = to.slice(0, 7);
  for (let i = 0; i < 240; i++) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > end) break;
    out.push(k);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Bucket of a Tally / app item: steel section family + dimensions ("ISA 50x50x6"); null = not raw material. */
export function sectionBucket(sig: { family: string | null; dims: number[] }): string | null {
  if (!sig.family || !sig.dims.length) return null;
  return `${sig.family} ${sig.dims.join('x')}`;
}
