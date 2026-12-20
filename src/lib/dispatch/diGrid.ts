// Dispatch by DI (rule 277, Puja 20-12-2026): "DI no select krk table aa jae with item selection, uske against item as
// per DI balance visible ho, then entry … balance qty jo load hui kis vehicle m load hui, to multiple challans ek saath
// ban paenge". Pure rules: the DI line balance in the DI's own unit, the qty a number of pieces makes in that unit,
// and the mark a DI line most likely is.

export interface DiLineIn {
  lineNo: number;
  description: string;
  uom: string | null;
  qty: number;
}
export interface SentLine {
  diLineNo: number | null;
  clientQty: number | null;
}
export interface MarkLite {
  key: string;
  markNo: string;
  item: string;
  section: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
}

export type UomKind = 'NOS' | 'KG' | 'MT' | 'M' | 'KM' | 'OTHER';

export function uomKind(uom: string | null | undefined): UomKind {
  const u = String(uom ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!u || /^(NO|NOS|NUMBER|NUMBERS|PC|PCS|PIECE|PIECES|SET|SETS|EA|EACH)$/.test(u)) return 'NOS';
  if (/^(KG|KGS|KILOGRAM|KILOGRAMS)$/.test(u)) return 'KG';
  if (/^(MT|MTS|TON|TONS|TONNE|TONNES)$/.test(u)) return 'MT';
  if (/^(M|MTR|MTRS|METER|METERS|METRE|METRES|RMT|RM)$/.test(u)) return 'M';
  if (/^(KM|KMS|KILOMETER|KILOMETRE)$/.test(u)) return 'KM';
  return 'OTHER';
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Qty in the DI's unit made by `pieces` of a mark; null when the unit cannot be worked out from the mark (type it). */
export function clientQtyOf(pieces: number, uom: string | null, m: Pick<MarkLite, 'unitWtKg' | 'lengthMm'> | null): number | null {
  const k = uomKind(uom);
  if (k === 'NOS') return pieces;
  if (!m) return null;
  if (k === 'KG') return m.unitWtKg != null ? r3(pieces * m.unitWtKg) : null;
  if (k === 'MT') return m.unitWtKg != null ? r3((pieces * m.unitWtKg) / 1000) : null;
  if (k === 'M') return m.lengthMm != null ? r3((pieces * m.lengthMm) / 1000) : null;
  if (k === 'KM') return m.lengthMm != null ? r3((pieces * m.lengthMm) / 1_000_000) : null;
  return null;
}

/** DI qty, qty already sent against each DI line (dispatch lines carrying that DI line no.) and the balance. */
export function diBalances(lines: DiLineIn[], sent: SentLine[]): (DiLineIn & { sent: number; balance: number })[] {
  const s = new Map<number, number>();
  for (const l of sent) if (l.diLineNo != null && l.clientQty != null) s.set(l.diLineNo, (s.get(l.diLineNo) ?? 0) + l.clientQty);
  return lines.map((l) => {
    const done = r3(s.get(l.lineNo) ?? 0);
    return { ...l, sent: done, balance: r3(Math.max(0, l.qty - done)) };
  });
}

const words = (s: string) =>
  new Set(
    String(s)
      .toUpperCase()
      .replace(/(\d)\s*[X×*]\s*(\d)/g, '$1X$2')
      .split(/[^A-Z0-9]+/)
      .filter((w) => w.length > 1 && !/^(GI|MS|THE|AND|FOR|OF|WITH|MM|SIZE|AS|PER)$/.test(w)),
  );

/** The mark a DI line most likely is: one sent before on this DI line wins, else the best word / size match (or null). */
export function suggestMark(line: DiLineIn, marks: MarkLite[], usedBefore: string | null = null): string | null {
  if (usedBefore && marks.some((m) => m.key === usedBefore)) return usedBefore;
  const want = words(line.description);
  let best: { key: string; score: number } | null = null;
  let tie = false;
  for (const m of marks) {
    const have = words(`${m.item} ${m.markNo} ${m.section ?? ''}`);
    let score = 0;
    for (const w of want) if (have.has(w)) score += /\d/.test(w) ? 2 : 1;
    if (m.lengthMm && new RegExp(`\\b${m.lengthMm}\\b|\\b${(m.lengthMm / 1000).toString().replace('.', '\\.')}\\s*M`, 'i').test(line.description)) score += 2;
    if (!best || score > best.score) {
      best = { key: m.key, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  return best && best.score >= 2 && !tie ? best.key : null;
}

export interface TruckIn {
  vehicleNo: string;
  date: string;
  transporter?: string | null;
  lrNo?: string | null;
  driverMobile?: string | null;
  cells: { lineNo: number; markKey: string; pieces: number; clientQty: number | null }[];
}

/** Checks a whole sheet before anything is saved: vehicle on every truck, each DI line within its balance, one DI line per mark per truck. */
export function checkDiSheet(trucks: TruckIn[], balances: { lineNo: number; balance: number; uom: string | null; description: string }[]): string | null {
  const used = trucks.filter((t) => t.cells.some((c) => c.pieces > 0));
  if (!used.length) return 'Enter the pieces loaded on at least one vehicle.';
  const bal = new Map(balances.map((b) => [b.lineNo, b]));
  const total = new Map<number, number>();
  for (const [i, t] of used.entries()) {
    if (!t.vehicleNo.trim()) return `Vehicle ${i + 1}: enter the vehicle no.`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return `Vehicle ${t.vehicleNo}: enter the date.`;
    const markLine = new Map<string, number>();
    for (const c of t.cells) {
      if (!(c.pieces > 0)) continue;
      if (!Number.isInteger(c.pieces)) return `Vehicle ${t.vehicleNo}: pieces must be whole numbers.`;
      if (!c.markKey) return `DI line ${c.lineNo}: choose the mark.`;
      const prev = markLine.get(c.markKey);
      if (prev !== undefined && prev !== c.lineNo) return `Vehicle ${t.vehicleNo}: mark ${c.markKey} is on DI lines ${prev} and ${c.lineNo} – put it on one line.`;
      markLine.set(c.markKey, c.lineNo);
      if (c.clientQty != null) total.set(c.lineNo, (total.get(c.lineNo) ?? 0) + c.clientQty);
    }
  }
  for (const [lineNo, q] of total) {
    const b = bal.get(lineNo);
    if (!b) return `DI line ${lineNo} is not on this DI.`;
    if (q > b.balance + 1e-6) return `DI line ${lineNo} (${b.description.slice(0, 40)}): ${r3(q)} ${b.uom ?? ''} loaded is more than the DI balance ${b.balance} ${b.uom ?? ''}.`;
  }
  return null;
}
