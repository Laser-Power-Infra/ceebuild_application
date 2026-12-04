// Chemical / mechanical test lots (user 05-12-2026). Pure and client-safe.
//  - Weekly production lots per order + section: the week's cut pieces (production entries, cutting) by ISO week,
//    closed at Monday 00:00; the running week is the "Current lot – as on <date>", open for tests at once. Being a
//    pure function of the entries, past weeks (backward traceability) come out the same way – no job needed.
//  - Samples: QAP rule, else default – chemical 1 per heat per section (a heat already tested is not repeated),
//    mechanical 1 per heat per section per lot.
//  - Result per parameter: within the specified limit = "Pass (within limit)"; beyond it but within the IS permitted
//    product-analysis tolerance = "Pass (within tolerance)"; else "Fail". Never prefilled; a blank stays blank.

export type TestKind = 'CHEM' | 'MECH';
export const KIND_PREFIX: Record<TestKind, string> = { CHEM: 'CL', MECH: 'ML' };
export const PARAMS: Record<TestKind, string[]> = { CHEM: ['C', 'Mn', 'S', 'P', 'Si', 'CE'], MECH: ['YS', 'UTS', 'EL', 'BEND'] };

/** ISO week (Monday start) of a yyyy-mm-dd date. */
export function isoWeek(ymd: string): { year: number; week: number; monday: string; sunday: string } {
  const d = new Date(`${ymd}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7; // Mon = 0
  const mon = new Date(d);
  mon.setUTCDate(d.getUTCDate() - day);
  const thu = new Date(mon);
  thu.setUTCDate(mon.getUTCDate() + 3);
  const year = thu.getUTCFullYear();
  // Week 1 = the week with 4 January; count Mondays from its Monday.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const w1 = new Date(jan4);
  w1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const week = 1 + Math.round((mon.getTime() - w1.getTime()) / (7 * 86_400_000));
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  return { year, week, monday: mon.toISOString().slice(0, 10), sunday: sun.toISOString().slice(0, 10) };
}

const keyPart = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '');
export const lotNo = (kind: TestKind, year: number, week: number, orderId: number, sectionKey: string) => `${KIND_PREFIX[kind]}-${year}-W${String(week).padStart(2, '0')}-${orderId}-${keyPart(sectionKey)}`;

export interface ProdEntry { orderId: number; poNumber: string; markNo: string; sectionKey: string; sectionLabel: string; date: string; pcs: number; kg: number | null }
export interface WeekLot {
  key: string; // year-week-order-section (kind-free)
  year: number;
  week: number;
  from: string;
  to: string;
  current: boolean;
  orderId: number;
  poNumber: string;
  sectionKey: string;
  sectionLabel: string;
  marks: { markNo: string; pcs: number; kg: number | null }[];
  pcs: number;
  kg: number | null;
}

/** Weekly lots per order + section; the week containing `today` is the current (running) lot. */
export function weeklyLots(entries: ProdEntry[], today: string): WeekLot[] {
  const cur = isoWeek(today);
  const m = new Map<string, WeekLot>();
  for (const e of entries) {
    if (!e.sectionKey || e.pcs <= 0) continue;
    const w = isoWeek(e.date);
    const key = `${w.year}-${w.week}-${e.orderId}-${keyPart(e.sectionKey)}`;
    const lot = m.get(key) ?? { key, year: w.year, week: w.week, from: w.monday, to: w.sunday, current: w.year === cur.year && w.week === cur.week, orderId: e.orderId, poNumber: e.poNumber, sectionKey: e.sectionKey, sectionLabel: e.sectionLabel, marks: [], pcs: 0, kg: 0 };
    const mk = lot.marks.find((x) => x.markNo === e.markNo);
    if (mk) {
      mk.pcs += e.pcs;
      mk.kg = mk.kg === null || e.kg === null ? null : Math.round((mk.kg + e.kg) * 1000) / 1000;
    } else lot.marks.push({ markNo: e.markNo, pcs: e.pcs, kg: e.kg });
    lot.pcs += e.pcs;
    lot.kg = lot.kg === null || e.kg === null ? null : Math.round((lot.kg + e.kg) * 1000) / 1000;
    m.set(key, lot);
  }
  return [...m.values()].sort((a, b) => a.year - b.year || a.week - b.week || a.poNumber.localeCompare(b.poNumber) || a.sectionLabel.localeCompare(b.sectionLabel));
}

export interface SampleRow { sampleNo: string; markNo: string | null; heatNo: string | null }

/**
 * Samples of a lot (default rule): chemical – one per heat not yet tested for this order + section in an earlier lot;
 * mechanical – one per heat of the lot. Unknown heat = one sample "heat not recorded".
 */
export function lotSamples(kind: TestKind, lot: WeekLot, heats: string[], testedChemHeats: Set<string>): SampleRow[] {
  const hs = heats.length ? heats : [null];
  const need = kind === 'CHEM' ? hs.filter((h) => h === null || !testedChemHeats.has(h.toUpperCase())) : hs;
  const mark = [...lot.marks].sort((a, b) => b.pcs - a.pcs)[0]?.markNo ?? null;
  return need.map((h, i) => ({ sampleNo: `S${i + 1}`, markNo: mark, heatNo: h }));
}

export interface ParamLimit { param: string; unit: string | null; min: number | null; max: number | null; tolPlus: number | null; tolMinus: number | null; isNo: string | null; clause: string | null; status: string }
export type ParamResult = 'PASS_LIMIT' | 'PASS_TOL' | 'FAIL' | 'NO_LIMIT';
export const RESULT_LABEL: Record<ParamResult, string> = { PASS_LIMIT: 'Pass (within limit)', PASS_TOL: 'Pass (within tolerance)', FAIL: 'Fail', NO_LIMIT: 'Recorded – limit not approved' };

/** Measured value against the approved limit + IS permitted tolerance. */
export function judge(value: number, l: ParamLimit | null): ParamResult {
  if (!l || l.status !== 'APPROVED' || (l.min === null && l.max === null)) return 'NO_LIMIT';
  const lo = l.min, hi = l.max;
  if ((lo === null || value >= lo) && (hi === null || value <= hi)) return 'PASS_LIMIT';
  const loT = lo === null ? null : lo - (l.tolMinus ?? 0);
  const hiT = hi === null ? null : hi + (l.tolPlus ?? 0);
  if ((loT === null || value >= loT) && (hiT === null || value <= hiT)) return 'PASS_TOL';
  return 'FAIL';
}

/** Grey remark under an entry box: specified limit and permitted tolerance with the IS reference. */
export function limitRemark(l: ParamLimit | null): string {
  if (!l) return 'No limit in the test parameter master';
  const u = l.unit ? (l.unit === '%' ? '%' : ` ${l.unit}`) : '';
  const spec = l.min !== null && l.max !== null ? `${l.min}–${l.max}${u}` : l.max !== null ? `${l.param} ≤ ${l.max}${u}` : l.min !== null ? `${l.param} ≥ ${l.min}${u}` : '–';
  const tol = l.tolPlus || l.tolMinus ? ` · tolerance ${l.tolPlus ? `+${l.tolPlus}` : ''}${l.tolPlus && l.tolMinus ? ' / ' : ''}${l.tolMinus ? `−${l.tolMinus}` : ''}${u}` : '';
  const ref = l.isNo ? ` – ${l.isNo}${l.clause ? `, ${l.clause}` : ''}` : '';
  return `${spec}${tol}${ref}${l.status !== 'APPROVED' ? ' (pending approval – not applied)' : ''}`;
}

/** Sample / lot overall: any Fail = FAIL; all measured params recorded = PASS; else PENDING. */
export function overall(results: ParamResult[], required: number): 'PASS' | 'FAIL' | 'PENDING' {
  if (results.includes('FAIL')) return 'FAIL';
  return results.length >= required && required > 0 ? 'PASS' : 'PENDING';
}
