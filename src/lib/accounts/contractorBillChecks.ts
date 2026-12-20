// Contractor bill line checks (Puja 19-12-2026). Pure, rules only, unit-tested in tests/contractorBillChecks.test.ts.
//  1. Stock ("respective stock ghar pe cutting ke liye tha kya?"): the line's size must have come into the factory before
//     the line date – app RM receipts and Tally purchases of the same size (the larger of the two cumulative kg, never
//     added, so one lot is not counted twice). The contractor's billed kg of the size up to the line (all loaded bills)
//     above that = SHORT; nothing at all = NO_RM; an app receipt lot of the size whose measured length is the piece
//     length (BOM_CHECK LEN_TOL_MM) = DIRECT_CUT (came cut, no cutting by the contractor).
//  2. Rate ("party order ke client drawing ke hisaab se rate validate"): the mark's route on its order (edited route >
//     production card from the drawing > register route; none = cutting only) gives the work: welding = WELD, bending =
//     CLAMP (25x3 / 30x3 = THIN_CLAMP, radius clamp also accepted), else NORMAL. The rate is the contractor's rate
//     contract line of that work on the line date (vendor_rate_contracts), never a constant. Billed above = ABOVE with
//     the excess Rs; per-piece lines and Rs 0 lines are not judged by this rule.
import { sizeFits, sizeNums } from './contractorBillMap';

export type StockState = 'OK' | 'SHORT' | 'NO_RM' | 'DIRECT_CUT' | 'OUTSOURCED' | 'NOT_CHECKED' | 'BEFORE_RECORDS';
export type RateCat = 'NORMAL' | 'CLAMP' | 'THIN_CLAMP' | 'RADIUS' | 'WELD';
export type RateState = 'OK' | 'ABOVE' | 'NO_ORDER' | 'NO_ROUTE' | 'NO_CONTRACT' | 'PIECE' | 'NO_RATE';

export interface Inward { date: string; size: string; kg: number; source: 'APP' | 'TALLY' | 'GATE'; lengthMm: number | null; ref: string; outsourced?: boolean }
export interface CheckLine { key: number; date: string | null; size: string | null; lengthMm: number | null; nos: number | null; kg: number | null; rate: number | null; amount: number | null; orderId: number | null; ops: string[] | null; routeSource: string | null }
export interface ContractLine { item: string; process: string | null; rate: number; from: string; to: string | null }

export const RATE_CAT_LABEL: Record<RateCat, string> = { NORMAL: 'Normal fabrication (cutting / holes)', CLAMP: 'Clamp (bending)', THIN_CLAMP: '25x3 / 30x3 clamp', RADIUS: 'Radius clamp', WELD: 'Welding' };

/** Work category of a contract line, from its own text. */
export function contractCat(c: { item: string; process: string | null }): RateCat | null {
  const t = `${c.item} ${c.process ?? ''}`.toLowerCase();
  if (/weld/.test(t)) return 'WELD';
  if (/radi/.test(t)) return 'RADIUS';
  if (/(25|30)\s*x\s*3/.test(t)) return 'THIN_CLAMP';
  if (/clamp|bend/.test(t)) return 'CLAMP';
  if (/normal|plain|fabricat|cutting/.test(t)) return 'NORMAL';
  return null;
}

/** Flat sizes a contract line names ("(FB 40x6, FB 40x5)"); empty = any size. */
export function contractSizes(c: { item: string; process: string | null }): string[] {
  return [...`${c.item} ${c.process ?? ''}`.matchAll(/(\d+)\s*[xX×]\s*(\d+)/g)].map((m) => `${Number(m[1])}x${Number(m[2])}`);
}
const lineSize = (size: string | null) => sizeNums(size).slice(0, 2).join('x');

const thin = (size: string | null) => {
  const n = sizeNums(size);
  return n.length === 2 && (n[0] === 25 || n[0] === 30) && n[1] === 3;
};

/** Work the drawing / route asks for. */
export function expectedCats(size: string | null, ops: string[] | null): RateCat[] {
  const o = (ops ?? []).map((x) => x.toUpperCase());
  if (o.some((x) => x.includes('WELD'))) return ['WELD'];
  if (o.some((x) => x.includes('BEND') || x.includes('FORM'))) return thin(size) ? ['THIN_CLAMP', 'RADIUS', 'CLAMP'] : ['CLAMP', 'RADIUS'];
  return ['NORMAL'];
}

export interface StockResult { state: StockState; note: string }
export interface RateResult { state: RateState; cat: RateCat | null; expected: number | null; excess: number | null; note: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
const days = (a: string, b: string) => (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/** recordsFrom = acc_settings STEEL_STOCK_FROM: before it the inward records are not complete, so no line dated earlier is
 *  called short / not with us (BEFORE_RECORDS, the figures shown as information only). */
export function stockChecks(lines: CheckLine[], inward: Inward[], lenTolMm: number, recordsFrom: string | null = null, outsourcedDays = 60): Map<number, StockResult> {
  const out = new Map<number, StockResult>();
  const sorted = [...lines].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.key - b.key);
  const billed = new Map<string, number>(); // size key (numbers) -> billed kg so far
  for (const l of sorted) {
    if (!l.date || !l.size || !sizeNums(l.size).length || !l.kg) { out.set(l.key, { state: 'NOT_CHECKED', note: !l.kg ? 'no kg on the line' : 'no size / date' }); continue; }
    const k = sizeNums(l.size).join('x');
    const cum = (billed.get(k) ?? 0) + l.kg;
    billed.set(k, cum);
    const all = inward.filter((i) => i.date <= l.date! && sizeFits(l.size, i.size) && sizeFits(i.size, l.size));
    const mine = all.filter((i) => !i.outsourced);
    const app = mine.filter((i) => i.source === 'APP').reduce((a, i) => a + i.kg, 0);
    const tally = mine.filter((i) => i.source === 'TALLY').reduce((a, i) => a + i.kg, 0);
    const gate = mine.filter((i) => i.source === 'GATE').reduce((a, i) => a + i.kg, 0);
    const have = Math.max(app, tally, gate);
    const outs = all.filter((i) => i.outsourced && days(l.date!, i.date) <= outsourcedDays).sort((a, b) => b.date.localeCompare(a.date))[0];
    const cut = l.lengthMm ? mine.find((i) => i.source === 'APP' && i.lengthMm != null && Math.abs(i.lengthMm - l.lengthMm!) <= lenTolMm) : undefined;
    const early = !!recordsFrom && l.date < recordsFrom;
    if (outs) out.set(l.key, { state: 'OUTSOURCED', note: `Made pieces of ${l.size} came in from ${outs.ref} on ${outs.date} – outsourced, check before paying the contractor for it` });
    else if (early && !cut) out.set(l.key, { state: 'BEFORE_RECORDS', note: `Before ${recordsFrom} (steel records complete from then) – came in ${r2(have)} kg as recorded (app ${r2(app)}, Tally ${r2(tally)}), billed ${r2(cum)} kg; not judged` });
    else if (cut) out.set(l.key, { state: 'DIRECT_CUT', note: `Came cut to ${cut.lengthMm} mm (${cut.ref}, ${cut.date}) – no cutting by the contractor?` });
    else if (!have) out.set(l.key, { state: 'NO_RM', note: `No purchase / receipt of ${l.size} up to ${l.date} – outsourced or direct supply?` });
    else if (cum > have) out.set(l.key, { state: 'SHORT', note: `Billed ${r2(cum)} kg of ${l.size} up to ${l.date}, came in ${r2(have)} kg (app ${r2(app)}, Tally ${r2(tally)}, gate ${r2(gate)})` });
    else out.set(l.key, { state: 'OK', note: `In stock: ${r2(have)} kg came in up to ${l.date}, billed ${r2(cum)} kg` });
  }
  return out;
}

export function rateCheck(l: CheckLine, contract: ContractLine[]): RateResult {
  if (!l.rate || !l.kg) return { state: 'NO_RATE', cat: null, expected: null, excess: null, note: 'Rs 0 line (kit / loose part)' };
  if (l.amount != null && Math.abs(l.amount - l.kg * l.rate) > 1) return { state: 'PIECE', cat: null, expected: null, excess: null, note: 'Per-piece rate – check against the contract item rate' };
  if (!l.orderId) return { state: 'NO_ORDER', cat: null, expected: null, excess: null, note: 'Order not known yet – fix the order first' };
  if (!l.ops?.length) return { state: 'NO_ROUTE', cat: null, expected: null, excess: null, note: 'Drawing route of this mark not recorded on the order – work not known, not judged' };
  const want = expectedCats(l.size, l.ops);
  let live = contract.filter((c) => l.date && c.from <= l.date && (!c.to || c.to >= l.date));
  let assumed = '';
  if (!live.length && contract.length) {
    // No contract line was in force on the date: the earliest lines are applied back, marked "Assumed".
    const first = [...contract].sort((a, b) => a.from.localeCompare(b.from))[0].from;
    live = contract.filter((c) => c.from === first);
    assumed = `Assumed – contract rate effective ${first} applied back · `;
  }
  const fits = (c: ContractLine) => {
    const sz = contractSizes(c);
    return !sz.length || sz.includes(lineSize(l.size));
  };
  const rates = want.map((w) => ({ w, c: live.filter((c) => contractCat(c) === w && fits(c)).sort((a, b) => b.from.localeCompare(a.from) || a.rate - b.rate)[0] })).filter((x) => x.c);
  const why = `route (${l.routeSource ?? 'drawing'}): ${l.ops.join(' → ')}`;
  if (!rates.length) return { state: 'NO_CONTRACT', cat: want[0], expected: null, excess: null, note: `${assumed}${RATE_CAT_LABEL[want[0]]} not in the rate contract on ${l.date} – ${why}` };
  const best = rates.reduce((a, b) => (b.c!.rate > a.c!.rate ? b : a));
  const exp = best.c!.rate;
  if (l.rate > exp + 1e-9) return { state: 'ABOVE', cat: best.w, expected: exp, excess: r2((l.rate - exp) * l.kg), note: `${assumed}Billed Rs ${l.rate}/kg, drawing work = ${RATE_CAT_LABEL[best.w]} Rs ${exp}/kg – ${why}` };
  return { state: 'OK', cat: best.w, expected: exp, excess: 0, note: `${assumed}${RATE_CAT_LABEL[best.w]} Rs ${exp}/kg – ${why}` };
}
