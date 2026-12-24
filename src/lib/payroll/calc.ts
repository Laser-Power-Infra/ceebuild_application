// Ceebuild salary / wages (Puja 24-12-2026, rule 308). Pure module (tests/payroll.test.ts). Same formulas as HR's two sheets:
// - LABOUR ("Labour Wages computation", tab Labours): monthly rate for working days × 8 h. Hours below that = pro rata,
//   hours above = full rate + production incentive (rate / 30 / 8 × 1.5 × extra hours).
// - STAFF ("Employee Salary Sheet"): each head × paid days / days of the month.
// - PF 12 % of the earned basic, ESIC 0.75 % rounded up, P.Tax by slab. Every rate comes from payroll_settings (dated).

export interface PaySettings { hoursPerDay: number; otMultiplier: number; otDaysDivisor: number; tiffinHours: number; pfPct: number; esicPct: number; esicCeiling: number; roundMin: number; ptStaff: [number, number][]; ptLabour: [number, number][] }
export interface PayEmployee { empCode: string; name: string; payType: 'STAFF' | 'LABOUR'; basic: number; hra: number; otherAllow: number; pf: boolean; esic: boolean; tiffinPaid: boolean; tdsMonth: number; conveyanceDay: number }
export interface PayExtras { additions: number; deductions: number; tds: number | null }
export interface PayResult { basic: number; hra: number; other: number; incentive: number; additions: number; conveyance: number; gross: number; pf: number; esic: number; ptax: number; tds: number; otherDed: number; totalDed: number; net: number }

/** Excel ROUND (half away from zero), safe for 0.1 + 0.2 noise. */
export const xlRound = (n: number) => Math.sign(n) * Math.floor(Math.abs(n) + 0.5 + 1e-7);
const roundUp = (n: number) => Math.ceil(n - 1e-7);

/** "0:0, 20001:100" -> [[0,0],[20001,100]] (from amount : tax). Throws on a wrong text, never a silent 0. */
export function parseSlabs(text: string): [number, number][] {
  const out = text.split(',').map((p) => p.trim()).filter(Boolean).map((p): [number, number] => {
    const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(p);
    if (!m) throw new Error(`P.Tax slab "${p}" is not "from amount:tax".`);
    return [Number(m[1]), Number(m[2])];
  }).sort((a, b) => a[0] - b[0]);
  if (!out.length || out[0][0] !== 0) throw new Error('P.Tax slabs must start with 0:…');
  return out;
}
export const slabTax = (amount: number, slabs: [number, number][]) => slabs.reduce((t, [from, tax]) => (amount >= from ? tax : t), 0);

function finish(e: PayEmployee, heads: { basic: number; hra: number; other: number; incentive: number }, conveyance: number, x: PayExtras, s: PaySettings): PayResult {
  const earned = heads.basic + heads.hra + heads.other + heads.incentive + x.additions;
  const gross = earned + conveyance;
  const pf = e.pf ? xlRound((heads.basic * s.pfPct) / 100) : 0;
  const esic = e.esic && e.basic + e.hra + e.otherAllow <= s.esicCeiling ? roundUp((earned * s.esicPct) / 100) : 0;
  const ptax = slabTax(gross, e.payType === 'STAFF' ? s.ptStaff : s.ptLabour);
  const tds = x.tds ?? (gross > 0 ? e.tdsMonth : 0);
  const totalDed = pf + esic + ptax + tds + x.deductions;
  return { ...heads, additions: x.additions, conveyance, gross, pf, esic, ptax, tds, otherDed: x.deductions, totalDed, net: gross - totalDed };
}

export function labourPay(e: PayEmployee, hours: number, presentDays: number, workingDays: number, x: PayExtras, s: PaySettings): PayResult {
  const full = workingDays * s.hoursPerDay;
  const duty = e.tiffinPaid ? hours : Math.max(0, hours - presentDays * s.tiffinHours);
  const rate = e.basic + e.hra + e.otherAllow;
  const part = (v: number) => (full <= 0 ? 0 : duty > full ? v : xlRound((v / full) * duty));
  const normal = part(rate);
  const basic = part(e.basic);
  const hra = part(e.hra);
  const incentive = duty > full ? xlRound((rate / s.otDaysDivisor / s.hoursPerDay) * s.otMultiplier * (duty - full)) : 0;
  // The sheet pays the rounded total of the rate; the last head takes the 1-rupee rounding.
  return finish(e, { basic, hra, other: normal - basic - hra, incentive }, presentDays * e.conveyanceDay, x, s);
}

export function staffPay(e: PayEmployee, paidDays: number, monthDays: number, presentDays: number, x: PayExtras, s: PaySettings): PayResult {
  const part = (v: number) => xlRound((v * paidDays) / monthDays);
  return finish(e, { basic: part(e.basic), hra: part(e.hra), other: part(e.otherAllow), incentive: 0 }, presentDays * e.conveyanceDay, x, s);
}

// ---------------------------------------------------------------- month, days
export const isMonth = (m: string | undefined | null): m is string => !!m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
export function monthDates(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}
export const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;
/** HR: working days = days of the month − Sundays − company holidays. */
export const workingDaysOf = (month: string, holidays: Set<string>) => monthDates(month).filter((d) => !isSunday(d) && !holidays.has(d)).length;

const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
/** Hours between in and out, each rounded to the nearest `roundMin` (HR books 08:52–19:04 as 09:00–19:00). 0 = exact. */
export function dutyHours(inHm: string, outHm: string, roundMin: number): number {
  const r = (v: number) => (roundMin > 0 ? Math.round(v / roundMin) * roundMin : v);
  return Math.max(0, r(toMin(outHm)) - r(toMin(inHm))) / 60;
}

export interface DayInput { punch: { firstIn: string; lastOut: string | null } | null; register: { status: string | null; inTime: string | null; outTime: string | null } | null; sheet: { status: string | null; hours: number } | null }
export interface MonthTime { hours: number; presentDays: number; paidDays: number; openDays: string[]; singlePunch: string[]; offDayWork: string[]; from: { punch: number; register: number; sheet: number } }

/**
 * The month of one person up to `upto` (last day with data). Per day: biometric punch > manual register > HR's day sheet.
 * A working day without any of them is an open day: not paid until it is marked leave (register) or HR sets the paid days.
 */
export function monthTime(month: string, upto: string, holidays: Set<string>, days: Map<string, DayInput>, roundMin: number): MonthTime {
  const t: MonthTime = { hours: 0, presentDays: 0, paidDays: 0, openDays: [], singlePunch: [], offDayWork: [], from: { punch: 0, register: 0, sheet: 0 } };
  for (const day of monthDates(month)) {
    if (day > upto) break;
    const off = isSunday(day) || holidays.has(day);
    const d = days.get(day);
    const reg = d?.register?.status ?? null;
    let present = 0;
    let hours = 0;
    if (d?.punch) {
      present = 1;
      t.from.punch++;
      // One missing punch: the register's time completes the pair; else no hours, listed for HR.
      // Two punches within 30 minutes are the same punch given twice, not in and out.
      const last = d.punch.lastOut && toMin(d.punch.lastOut) - toMin(d.punch.firstIn) >= 30 ? d.punch.lastOut : null;
      const out = last ?? d.register?.outTime ?? null;
      if (out) hours = dutyHours(d.punch.firstIn, out, roundMin);
      else t.singlePunch.push(day);
    } else if (reg === 'PRESENT' || reg === 'HALF_DAY') {
      present = 1;
      t.from.register++;
      if (d!.register!.inTime && d!.register!.outTime) hours = dutyHours(d!.register!.inTime, d!.register!.outTime, roundMin);
      else t.singlePunch.push(day);
    } else if (d?.sheet && !reg) {
      t.from.sheet++;
      present = d.sheet.status === 'P' || d.sheet.status === 'HP' || d.sheet.status === 'SP' ? 1 : 0;
      hours = d.sheet.hours;
    }
    t.hours += hours;
    t.presentDays += present;
    if (off) {
      t.paidDays += 1;
      if (present) t.offDayWork.push(day);
    } else if (reg === 'HALF_DAY') t.paidDays += 0.5;
    else if (present || reg === 'LEAVE') t.paidDays += 1;
    else if (reg !== 'ABSENT') t.openDays.push(day);
  }
  // Nobody seen the whole month (left, or does not punch): Sundays / holidays alone are not paid.
  if (!t.presentDays && ![...days].some(([d, x]) => d <= upto && x.register?.status === 'LEAVE')) t.paidDays = 0;
  t.hours = Math.round(t.hours * 1000) / 1000;
  return t;
}

/** HR typed 218:40 as 218.40: true when the sheet's figure read as hours.minutes equals the app's hours. */
export function typedAsMinutes(hrUnits: number, appHours: number): boolean {
  const h = Math.floor(hrUnits + 1e-9);
  const mm = Math.round((hrUnits - h) * 100);
  return mm > 0 && mm < 60 && Math.abs(hrUnits - appHours) > 0.02 && Math.abs(h + mm / 60 - appHours) <= 0.04;
}
