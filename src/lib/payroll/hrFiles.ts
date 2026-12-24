// Reads HR's own files (Puja 24-12-2026, rule 308). Pure: works on sheet rows, columns found by their heading, never by
// position. Bank account, IFSC, ESIC and UAN numbers in the files are not read.
import type { PayEmployee } from './calc';

type Cell = unknown;
export type Rows = Cell[][];
const norm = (v: Cell) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const num = (v: Cell) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, '').trim() || 0);
  return Number.isFinite(n) ? n : 0;
};
const codeOf = (v: Cell) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');

export interface HrFigure { empCode: string; units: number; gross: number; deductions: number; net: number }
export interface HrSheet { kind: 'STAFF' | 'LABOUR'; month: string | null; employees: PayEmployee[]; figures: HrFigure[]; workingDays: number | null }

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "Nov26", "OCT'26", "November,2026", "01-NOV-26" -> yyyy-mm. */
export function monthIn(text: string): string | null {
  const m = /(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s,'’_-]*(20\d{2}|\d{2})(?!\d)/i.exec(text);
  if (!m) return null;
  return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(MON.indexOf(m[1].toUpperCase()) + 1).padStart(2, '0')}`;
}

export function parseLabourSheet(rows: Rows, fileName: string): HrSheet | null {
  const h = rows.findIndex((r) => r.some((c) => norm(c) === 'ERPCODE') && r.some((c) => norm(c) === 'BASICRATE'));
  if (h < 0) return null;
  const head = rows[h].map(norm);
  const at = (n: string) => {
    const i = head.indexOf(n);
    if (i < 0) throw new Error(`Labour wages sheet: column "${n}" not found.`);
    return i;
  };
  const c = { code: at('ERPCODE'), name: at('EMPNAME'), basic: at('BASICRATE'), other: at('OTHRALLOWRATE'), rate: at('RATE'), half: at('HALFHOURSYESNO'), conv: at('CONVEYANCERATEPERDAY'), hrs: at('TOTALHRS'), gross: at('TOTALSALARY'), pf: at('PF'), esic: at('ESIC'), ded: at('TOTALDEDUCTION'), net: at('NETPAYABLE') };
  const wd = rows.slice(0, h).map((r) => { const i = r.findIndex((x) => norm(x) === 'WORKINGDAY'); return i < 0 ? 0 : num(r.slice(i + 1).find((x) => num(x) > 0)); }).find((n) => n > 0) ?? null;
  const out: HrSheet = { kind: 'LABOUR', month: monthIn(fileName), employees: [], figures: [], workingDays: wd };
  for (const r of rows.slice(h + 1)) {
    const empCode = codeOf(r[c.code]);
    const name = String(r[c.name] ?? '').trim();
    if (!empCode || !name || !num(r[c.rate])) continue;
    if (Math.abs(num(r[c.basic]) + num(r[c.other]) - num(r[c.rate])) > 0.5) throw new Error(`${empCode} ${name}: basic + other allowance is not equal to the rate.`);
    out.employees.push({ empCode, name, payType: 'LABOUR', basic: num(r[c.basic]), hra: 0, otherAllow: num(r[c.other]), pf: num(r[c.pf]) > 0, esic: num(r[c.esic]) > 0, tiffinPaid: norm(r[c.half]) === 'YES', tdsMonth: 0, conveyanceDay: num(r[c.conv]) });
    out.figures.push({ empCode, units: num(r[c.hrs]), gross: num(r[c.gross]), deductions: num(r[c.ded]), net: num(r[c.net]) });
  }
  return out.employees.length ? out : null;
}

export function parseStaffSheet(rows: Rows, fileName: string, esicCeiling: number): HrSheet | null {
  const h = rows.findIndex((r) => r.some((c) => norm(c) === 'EMPCODE') && r.some((c) => norm(c) === 'TOTALPAYDAY'));
  if (h < 0) return null;
  const head = rows[h].map(norm);
  const at = (n: string) => {
    const i = head.indexOf(n);
    if (i < 0) throw new Error(`Salary sheet: column "${n}" not found.`);
    return i;
  };
  const gs = at('GROSSSALARY');
  // After GROSS SALARY: BASIC / HRA / SPECIAL ALLOWANCE = the monthly rate; the second set = earned.
  if (head[gs + 1] !== 'BASIC' || head[gs + 2] !== 'HRA' || !head[gs + 3].startsWith('SPECIALALLOW')) throw new Error('Salary sheet: BASIC / HRA / SPECIAL ALLOWANCE not found after GROSS SALARY.');
  const c = { code: at('EMPCODE'), name: at('EMPLOYEENAME'), days: at('TOTALPAYDAY'), earn: at('EARNTOTAL'), pf: at('PF'), esic: at('ESIC'), tds: at('TDS'), ded: at('DEDUCTTOTAL'), net: at('NETTOTAL') };
  const title = rows.slice(0, h).flat().map((x) => String(x ?? '')).find((x) => /for the period/i.test(x)) ?? '';
  const out: HrSheet = { kind: 'STAFF', month: monthIn(title.replace(/^.*period/i, '')) ?? monthIn(fileName), employees: [], figures: [], workingDays: null };
  for (const r of rows.slice(h + 1)) {
    const empCode = codeOf(r[c.code]);
    const name = String(r[c.name] ?? '').trim();
    if (!empCode || !name) continue;
    const gross = num(r[gs]);
    out.employees.push({ empCode, name, payType: 'STAFF', basic: num(r[gs + 1]), hra: num(r[gs + 2]), otherAllow: num(r[gs + 3]), pf: num(r[c.pf]) > 0, esic: gross <= esicCeiling, tiffinPaid: true, tdsMonth: num(r[c.tds]), conveyanceDay: 0 });
    out.figures.push({ empCode, units: num(r[c.days]), gross: num(r[c.earn]), deductions: num(r[c.ded]), net: num(r[c.net]) });
  }
  return out.employees.length ? out : null;
}

/** Excel time cell -> hours (day fraction; "10:30" text also read). */
const hoursOf = (v: Cell): number => {
  if (typeof v === 'number') return v * 24;
  const m = /^(\d{1,3}):(\d{2})/.exec(String(v ?? '').trim());
  return m ? Number(m[1]) + Number(m[2]) / 60 : 0;
};

export interface AttSheet { month: string; people: { name: string; days: { day: string; status: string | null; hours: number }[] }[] }
/** "Attendance/Time Sheet for the Month of …": 4 rows per person (IN / OUT / HRS / STATUS), one column per day. */
export function parseAttendanceSheet(rows: Rows): AttSheet | null {
  const title = rows.slice(0, 6).flat().map((x) => String(x ?? '')).find((x) => /time sheet for the month/i.test(x));
  const month = title ? monthIn(title.replace(/^.*month of/i, '')) : null;
  const h = rows.findIndex((r) => r.some((c) => norm(c) === 'NAME') && r.some((c) => norm(c) === 'FORMAT'));
  if (!month || h < 0) return null;
  const head = rows[h].map(norm);
  const iName = head.indexOf('NAME');
  const iFmt = head.indexOf('FORMAT');
  const iTot = head.indexOf('TOTALHRS');
  const [y, m] = month.split('-').map(Number);
  const nDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (iTot - iFmt - 1 !== nDays) throw new Error(`Attendance sheet: ${iTot - iFmt - 1} day columns, ${month} has ${nDays} days.`);
  const people: AttSheet['people'] = [];
  for (let i = h + 1; i + 3 < rows.length; i++) {
    const name = String(rows[i][iName] ?? '').trim();
    if (!name || norm(rows[i][iFmt]) !== 'IN' || norm(rows[i + 2][iFmt]) !== 'HRS' || norm(rows[i + 3][iFmt]) !== 'STATUS') continue;
    people.push({ name, days: Array.from({ length: nDays }, (_, d) => ({ day: `${month}-${String(d + 1).padStart(2, '0')}`, status: norm(rows[i + 3][iFmt + 1 + d]) || null, hours: Math.round(hoursOf(rows[i + 2][iFmt + 1 + d]) * 1000) / 1000 })) });
    i += 3;
  }
  return { month, people };
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** The attendance file has names only: the one employee whose name differs by at most 2 letters; none or several = null. */
export function codeForName(name: string, employees: { empCode: string; name: string }[]): string | null {
  const n = norm(name);
  const hit = employees.map((e) => ({ code: e.empCode, d: distance(n, norm(e.name)) })).filter((x) => x.d <= 2).sort((a, b) => a.d - b.d);
  if (!hit.length || (hit[1] && hit[1].d === hit[0].d)) return null;
  return hit[0].code;
}
