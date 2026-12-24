import 'server-only';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { dayPunches, userKey } from '@/lib/attendance/biometric';
import { isMonth, isSunday, labourPay, monthDates, monthTime, parseSlabs, staffPay, typedAsMinutes, workingDaysOf, type DayInput, type MonthTime, type PayEmployee, type PayResult, type PaySettings } from '@/lib/payroll/calc';
import { codeForName, parseAttendanceSheet, parseLabourSheet, parseStaffSheet, type Rows } from '@/lib/payroll/hrFiles';

// Salary / wages of the Ceebuild factory (Puja 24-12-2026, rule 307): biometric punches -> hours / paid days -> HR's
// formulas (src/lib/payroll/calc.ts). Only Admin / Management / Accounts read it. Rates are dated rows and never written
// into edit_logs (the log says who changed what, not the amount); bank / ESIC / UAN numbers are not stored.

const q = Prisma.sql;
const by = (u: AuthUser) => u.name ?? u.username;
const first = (month: string) => `${month}-01`;
const log = (u: AuthUser, tableName: string, fieldName: string, newValue: string) => prisma.editLog.create({ data: { tableName, recordId: 0, fieldName, oldValue: null, newValue: newValue.slice(0, 2000), ...auditUser(u) } });

export const SETTING_LABEL: Record<string, string> = {
  HOURS_PER_DAY: 'Duty hours per day', OT_MULTIPLIER: 'Extra hours paid at (times)', OT_DAYS_DIVISOR: 'Extra-hour rate = monthly rate ÷ days', TIFFIN_HOURS: 'Tiffin hours per day (cut only when "Half hours" = No)',
  PF_PCT: 'PF % of earned basic', ESIC_PCT: 'ESIC % (rounded up)', ESIC_CEILING: 'ESIC up to monthly rate Rs', PUNCH_ROUND_MIN: 'Punch in / out rounded to nearest minutes (0 = exact)', PT_SLABS_STAFF: 'P.Tax slabs – staff (from amount:tax)', PT_SLABS_LABOUR: 'P.Tax slabs – labour (from amount:tax)',
};

export async function settingRows(): Promise<{ key: string; from: string; value: string; by: string | null }[]> {
  return prisma.$queryRaw(q`SELECT key, to_char(effective_from,'YYYY-MM-DD') AS "from", value, created_by AS by FROM payroll_settings ORDER BY key, effective_from DESC`);
}
async function settingsFor(month: string): Promise<PaySettings> {
  const rows = await settingRows();
  const end = monthDates(month).at(-1)!;
  // Before the first dated row the earliest one is used.
  const v = (k: string) => {
    const list = rows.filter((r) => r.key === k);
    const r = list.find((x) => x.from <= end) ?? list.at(-1);
    if (!r) throw new UserError(`Salary setting ${k} is missing.`);
    return r.value;
  };
  return { hoursPerDay: +v('HOURS_PER_DAY'), otMultiplier: +v('OT_MULTIPLIER'), otDaysDivisor: +v('OT_DAYS_DIVISOR'), tiffinHours: +v('TIFFIN_HOURS'), pfPct: +v('PF_PCT'), esicPct: +v('ESIC_PCT'), esicCeiling: +v('ESIC_CEILING'), roundMin: +v('PUNCH_ROUND_MIN'), ptStaff: parseSlabs(v('PT_SLABS_STAFF')), ptLabour: parseSlabs(v('PT_SLABS_LABOUR')) };
}

export interface EmployeeRow extends PayEmployee { effectiveFrom: string; active: boolean; source: string | null }
/** The rate line of each person valid in `month` (latest effective date; a person whose first line is later uses that one). */
export async function employeesFor(month: string): Promise<EmployeeRow[]> {
  const end = monthDates(month).at(-1)!;
  const rows = await prisma.$queryRaw<EmployeeRow[]>(q`
    SELECT DISTINCT ON (emp_code) emp_code AS "empCode", name, pay_type AS "payType", basic::float AS basic, hra::float AS hra, other_allow::float AS "otherAllow", pf_applicable AS pf, esic_applicable AS esic,
      tiffin_paid AS "tiffinPaid", tds_month::float AS "tdsMonth", conveyance_day::float AS "conveyanceDay", active, source, to_char(effective_from,'YYYY-MM-DD') AS "effectiveFrom"
    FROM payroll_employees ORDER BY emp_code, (effective_from <= ${end}::date) DESC, CASE WHEN effective_from <= ${end}::date THEN effective_from END DESC, effective_from ASC`);
  return rows.sort((a, b) => a.payType.localeCompare(b.payType) || a.name.localeCompare(b.name));
}

export interface Adjust { hours: number | null; paidDays: number | null; extraHours: number; additions: number; deductions: number; tds: number | null; remark: string | null }
export interface SalaryRow { emp: PayEmployee; time: MonthTime; units: number; unitsFrom: string; pay: PayResult; adjust: Adjust | null; notes: string[]; open: boolean }
export interface HrCheckRow { empCode: string; name: string; payType: string; hrUnits: number; appUnits: number | null; hrGross: number; appGross: number | null; hrDed: number; appDed: number | null; hrNet: number; appNet: number | null; reason: string }
export interface SalaryMonth {
  month: string; workingDays: number; monthDays: number; upto: string | null; complete: boolean; holidays: { day: string; name: string }[]; rows: SalaryRow[];
  unknownCards: { code: string; days: number }[]; missingDays: string[]; locked: { by: string; at: string; remark: string | null } | null; settings: PaySettings;
}

export async function salaryMonth(month: string, opt: { live?: boolean } = {}): Promise<SalaryMonth> {
  if (!isMonth(month)) throw new UserError('Pick a month.');
  const from = first(month);
  const [settings, employees, holidays, punches, sheet, register, adjust, lock] = await Promise.all([
    settingsFor(month),
    employeesFor(month),
    prisma.$queryRaw<{ day: string; name: string }[]>(q`SELECT to_char(day,'YYYY-MM-DD') AS day, name FROM payroll_holidays WHERE day >= ${from}::date AND day < ${from}::date + interval '1 month' ORDER BY day`),
    prisma.$queryRaw<{ userId: string; at: string }[]>(q`SELECT device_user_id AS "userId", to_char(punched_at,'YYYY-MM-DD HH24:MI:SS') AS at FROM biometric_punches WHERE punched_at >= ${from}::date AND punched_at < ${from}::date + interval '1 month'`),
    prisma.$queryRaw<{ code: string; day: string; status: string | null; hours: number }[]>(q`SELECT emp_code AS code, to_char(day,'YYYY-MM-DD') AS day, status, hours::float AS hours FROM payroll_sheet_days WHERE day >= ${from}::date AND day < ${from}::date + interval '1 month'`),
    prisma.$queryRaw<{ code: string; day: string; status: string; inTime: string | null; outTime: string | null }[]>(q`SELECT p.emp_code AS code, to_char(a.day,'YYYY-MM-DD') AS day, a.status, to_char(a.in_time,'HH24:MI') AS "inTime", to_char(a.out_time,'HH24:MI') AS "outTime" FROM attendance_days a JOIN people p ON p.id = a.person_id WHERE p.emp_code IS NOT NULL AND a.day >= ${from}::date AND a.day < ${from}::date + interval '1 month'`),
    prisma.$queryRaw<(Adjust & { code: string })[]>(q`SELECT emp_code AS code, hours::float AS hours, paid_days::float AS "paidDays", extra_hours::float AS "extraHours", additions::float AS additions, deductions::float AS deductions, tds::float AS tds, remark FROM payroll_adjust WHERE month = ${from}::date`),
    prisma.$queryRaw<{ rows: SalaryMonth; by: string; at: string; remark: string | null }[]>(q`SELECT rows, locked_by AS by, to_char(locked_at AT TIME ZONE 'Asia/Kolkata','DD-MM-YYYY HH24:MI') AS at, remark FROM payroll_months WHERE month = ${from}::date`),
  ]);
  // A closed month shows the figures as they were closed, whatever is uploaded or changed later.
  if (lock[0] && !opt.live) return { ...lock[0].rows, locked: { by: lock[0].by, at: lock[0].at, remark: lock[0].remark } };

  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const holi = new Set(holidays.map((h) => h.day));
  const byDay = new Map<string, { userId: string; at: string }[]>();
  for (const p of punches) byDay.set(p.at.slice(0, 10), [...(byDay.get(p.at.slice(0, 10)) ?? []), p]);
  const punchDays = new Map([...byDay].map(([d, list]) => [d, dayPunches(list)]));
  const known = new Set(employees.map((e) => userKey(e.empCode)));
  const unknown = new Map<string, number>();
  for (const m of punchDays.values()) for (const k of m.keys()) if (!known.has(k)) unknown.set(k, (unknown.get(k) ?? 0) + 1);

  const all = monthDates(month);
  // Today is still running: its out punches are not in yet, so it counts only from tomorrow.
  const last = [...punchDays.keys(), ...sheet.map((s) => s.day), ...register.map((r) => r.day)].filter((d) => d < today).sort().at(-1) ?? null;
  const monthOver = all.at(-1)! < today;
  // Trailing Sundays / holidays need no punch.
  let upto = last;
  if (upto) for (const d of all) if (d > upto && d < today && (isSunday(d) || holi.has(d)) && all.slice(all.indexOf(upto) + 1, all.indexOf(d)).every((x) => isSunday(x) || holi.has(x))) upto = d;
  const complete = monthOver && upto === all.at(-1);
  const has = new Set([...punchDays.keys(), ...sheet.map((s) => s.day), ...register.map((r) => r.day)]);
  const missingDays = all.filter((d) => d < today && !isSunday(d) && !holi.has(d) && !has.has(d));

  const S = new Map(sheet.map((s) => [`${userKey(s.code)}|${s.day}`, s]));
  const R = new Map(register.map((r) => [`${userKey(r.code)}|${r.day}`, r]));
  const A = new Map(adjust.map((a) => [userKey(a.code), a]));
  const workingDays = workingDaysOf(month, holi);
  const rows = employees.filter((e) => e.active).map((e): SalaryRow => {
    const k = userKey(e.empCode);
    const days = new Map<string, DayInput>(all.map((d) => [d, { punch: punchDays.get(d)?.get(k) ?? null, register: R.get(`${k}|${d}`) ?? null, sheet: S.get(`${k}|${d}`) ?? null }]));
    const time = monthTime(month, upto ?? '', holi, days, settings.roundMin);
    const a = A.get(k) ?? null;
    const x = { additions: a?.additions ?? 0, deductions: a?.deductions ?? 0, tds: a?.tds ?? null };
    const labour = e.payType === 'LABOUR';
    const typed = labour ? a?.hours : a?.paidDays;
    const units = (typed ?? (labour ? time.hours : time.paidDays)) + (labour ? a?.extraHours ?? 0 : 0);
    const pay = labour ? labourPay(e, units, time.presentDays, workingDays, x, settings) : staffPay(e, units, all.length, time.presentDays, x, settings);
    const notes: string[] = [];
    // Days without any punch file are said once above the table, not on every person.
    const own = time.openDays.filter((d) => !missingDays.includes(d));
    if (typed == null && own.length) notes.push(`${own.length} working day(s) without punch: ${short(own)}${labour ? '' : ' – not paid until marked leave'}`);
    if (typed == null && time.singlePunch.length) notes.push(`one punch only on ${short(time.singlePunch)}${labour ? ' – no hours counted' : ''}`);
    if (time.offDayWork.length) notes.push(`worked on Sunday / holiday ${short(time.offDayWork)}`);
    if (a?.remark) notes.push(a.remark);
    const src = [time.from.punch && 'biometric', time.from.register && 'register', time.from.sheet && "HR's sheet"].filter(Boolean).join(' + ');
    return { emp: e, time, units, unitsFrom: typed != null ? 'typed' : src || 'no data', pay, adjust: a, notes, open: typed == null && (time.singlePunch.length > 0 && labour || time.openDays.length > 0) };
  });
  return { month, workingDays, monthDays: all.length, upto, complete, holidays, rows, unknownCards: [...unknown].map(([code, days]) => ({ code, days })).sort((a, b) => b.days - a.days), missingDays, locked: null, settings };
}
const short = (days: string[]) => days.slice(0, 6).map((d) => `${d.slice(8)}-${d.slice(5, 7)}`).join(', ') + (days.length > 6 ? ` +${days.length - 6}` : '');

/** HR's own result of the month next to the app's. */
export async function hrCheck(m: SalaryMonth): Promise<HrCheckRow[]> {
  const hr = await prisma.$queryRaw<{ code: string; units: number; gross: number; ded: number; net: number }[]>(q`SELECT emp_code AS code, units::float AS units, gross::float AS gross, deductions::float AS ded, net::float AS net FROM payroll_hr_figures WHERE month = ${first(m.month)}::date ORDER BY emp_code`);
  return hr.map((h) => {
    const r = m.rows.find((x) => userKey(x.emp.empCode) === userKey(h.code));
    const base = { empCode: h.code, name: r?.emp.name ?? '', payType: r?.emp.payType ?? '', hrUnits: h.units, hrGross: h.gross, hrDed: h.ded, hrNet: h.net };
    if (!r) return { ...base, appUnits: null, appGross: null, appDed: null, appNet: null, reason: 'not in the employee master / inactive' };
    const why: string[] = [];
    if (r.emp.payType === 'LABOUR' && typedAsMinutes(h.units, r.units)) why.push(`HR typed ${h.units} – that is ${Math.floor(h.units)} h ${Math.round((h.units % 1) * 100)} min = ${r.units.toFixed(2)} h`);
    else if (Math.abs(h.units - r.units) > 0.02) why.push(r.emp.payType === 'LABOUR' ? 'hours differ' : 'paid days differ (leave / comp-off given by HR)');
    if (!why.length && Math.abs(h.gross - r.pay.gross) > 1) why.push('gross differs – check the rate');
    if (!why.length && Math.abs(h.ded - r.pay.totalDed) > 1) why.push('deductions differ');
    return { ...base, appUnits: r.units, appGross: r.pay.gross, appDed: r.pay.totalDed, appNet: r.pay.net, reason: why.join('; ') || 'matches' };
  });
}

// ---------------------------------------------------------------- writes
async function assertOpen(month: string) {
  const l = await prisma.$queryRaw<unknown[]>(q`SELECT 1 FROM payroll_months WHERE month = ${first(month)}::date`);
  if (l.length) throw new UserError(`${month} is closed – re-open it first.`);
}
const optNum = (v: unknown, label: string): number | null => {
  const t = String(v ?? '').replace(/,/g, '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) throw new UserError(`${label}: ${t} is not a number.`);
  return n;
};
const need = (v: unknown, label: string) => optNum(v, label) ?? 0;

/** HR's files: labour wages (.xls), salary sheet, factory attendance. The kind is found from the headings. */
export async function importHrFile(file: File | null, user: AuthUser): Promise<string> {
  if (!file || !file.size) throw new UserError("Choose HR's Excel file.");
  if (file.size > 10 * 1024 * 1024) throw new UserError('File above 10 MB.');
  const wb = XLSX.read(Buffer.from(await file.arrayBuffer()), { type: 'buffer', cellDates: false });
  const msgs: string[] = [];
  for (const sheetName of wb.SheetNames) {
    // Hidden tabs of the wages file are old years' working – never read.
    if (wb.Workbook?.Sheets?.find((s) => s.name === sheetName)?.Hidden) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, raw: true, blankrows: true, defval: null }) as Rows;
    let sal;
    let att;
    try {
      sal = parseLabourSheet(rows, file.name) ?? parseStaffSheet(rows, file.name, 21000);
      att = sal ? null : parseAttendanceSheet(rows);
    } catch (e) {
      throw new UserError(`${file.name}: ${(e as Error).message}`);
    }
    if (sal) {
      if (!sal.month) throw new UserError(`${file.name}: the month is not in the file – put it in the file name, e.g. "… Nov26.xls".`);
      const month = sal.month;
      if (sal.kind === 'STAFF') {
        const ceiling = (await settingsFor(month)).esicCeiling;
        for (const e of sal.employees) e.esic = e.basic + e.hra + e.otherAllow <= ceiling;
      }
      await assertOpen(month);
      const have = await prisma.$queryRaw<{ code: string }[]>(q`SELECT DISTINCT emp_code AS code FROM payroll_employees`);
      const now = new Map((have.length ? await employeesFor(month) : []).map((e) => [userKey(e.empCode), e]));
      const changed: string[] = [];
      await prisma.$transaction(async (tx) => {
        for (const e of sal.employees) {
          const o = now.get(userKey(e.empCode));
          const same = o && o.effectiveFrom <= first(month) && (['name', 'payType', 'basic', 'hra', 'otherAllow', 'pf', 'esic', 'tiffinPaid', 'tdsMonth', 'conveyanceDay'] as const).every((k) => o[k] === e[k]);
          if (same) continue;
          changed.push(e.empCode);
          await tx.$executeRaw(q`INSERT INTO payroll_employees (emp_code, effective_from, name, pay_type, basic, hra, other_allow, pf_applicable, esic_applicable, tiffin_paid, tds_month, conveyance_day, source, created_by)
            VALUES (${e.empCode}, ${first(month)}::date, ${e.name}, ${e.payType}, ${e.basic}, ${e.hra}, ${e.otherAllow}, ${e.pf}, ${e.esic}, ${e.tiffinPaid}, ${e.tdsMonth}, ${e.conveyanceDay}, ${file.name}, ${by(user)})
            ON CONFLICT (emp_code, effective_from) DO UPDATE SET name = EXCLUDED.name, pay_type = EXCLUDED.pay_type, basic = EXCLUDED.basic, hra = EXCLUDED.hra, other_allow = EXCLUDED.other_allow, pf_applicable = EXCLUDED.pf_applicable, esic_applicable = EXCLUDED.esic_applicable, tiffin_paid = EXCLUDED.tiffin_paid, tds_month = EXCLUDED.tds_month, conveyance_day = EXCLUDED.conveyance_day, source = EXCLUDED.source, created_by = EXCLUDED.created_by`);
        }
        for (const f of sal.figures) {
          await tx.$executeRaw(q`INSERT INTO payroll_hr_figures (month, emp_code, units, gross, deductions, net, file_name) VALUES (${first(month)}::date, ${f.empCode}, ${f.units}, ${f.gross}, ${f.deductions}, ${f.net}, ${file.name})
            ON CONFLICT (month, emp_code) DO UPDATE SET units = EXCLUDED.units, gross = EXCLUDED.gross, deductions = EXCLUDED.deductions, net = EXCLUDED.net, file_name = EXCLUDED.file_name`);
          // Staff leave / comp-off is decided by HR: its paid days are taken for that month unless already typed here.
          if (sal.kind === 'STAFF') await tx.$executeRaw(q`INSERT INTO payroll_adjust (month, emp_code, paid_days, remark, updated_by) VALUES (${first(month)}::date, ${f.empCode}, ${f.units}, 'paid days from the HR salary sheet', ${by(user)}) ON CONFLICT (month, emp_code) DO UPDATE SET paid_days = COALESCE(payroll_adjust.paid_days, EXCLUDED.paid_days)`);
        }
      });
      const gone = [...now.values()].filter((e) => e.active && e.payType === sal.kind && e.effectiveFrom <= first(month) && !sal.employees.some((x) => userKey(x.empCode) === userKey(e.empCode)));
      const holidays = await prisma.$queryRaw<{ day: string }[]>(q`SELECT to_char(day,'YYYY-MM-DD') AS day FROM payroll_holidays`);
      const wd = workingDaysOf(month, new Set(holidays.map((h) => h.day)));
      msgs.push(`${sal.kind === 'STAFF' ? 'Salary sheet' : 'Labour wages'} ${month}: ${sal.employees.length} people, ${changed.length} new / changed in the master${gone.length ? `. In the master but not in this file: ${gone.map((e) => `${e.name} (${e.empCode})`).join(', ')} – make inactive if left` : ''}${sal.workingDays && sal.workingDays !== wd ? `. Working days: HR ${sal.workingDays}, app ${wd} – check the holidays` : ''}`);
    } else if (att?.people.length) {
      await assertOpen(att.month);
      const emps = await employeesFor(att.month);
      if (!emps.length) throw new UserError("Upload HR's salary / wages file first – the attendance file has names only, no employee codes.");
      const lost: string[] = [];
      let n = 0;
      for (const p of att.people) {
        const code = codeForName(p.name, emps);
        if (!code) {
          lost.push(p.name);
          continue;
        }
        const days = p.days.filter((d) => d.status || d.hours);
        if (!days.length) continue;
        n++;
        await prisma.$executeRaw(q`INSERT INTO payroll_sheet_days (emp_code, day, status, hours) VALUES ${Prisma.join(days.map((d) => q`(${code}, ${d.day}::date, ${d.status}, ${d.hours})`))} ON CONFLICT (emp_code, day) DO UPDATE SET status = EXCLUDED.status, hours = EXCLUDED.hours`);
      }
      msgs.push(`Attendance ${att.month} (${sheetName}): ${n} people${lost.length ? `, not in the master: ${lost.join(', ')}` : ''}`);
    }
  }
  if (!msgs.length) throw new UserError(`${file.name}: not one of HR's three files (Labour Wages computation, Salary sheet, Factory attendance).`);
  await log(user, 'payroll_employees', 'hr file', `${file.name}: ${msgs.join(' · ')}`);
  return `${msgs.join(' · ')}.`;
}

export async function saveEmployee(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const code = userKey(String(i.empCode ?? ''));
  const name = String(i.name ?? '').trim().slice(0, 120);
  const from = String(i.effectiveFrom ?? '');
  if (!code || !name) throw new UserError('Employee code and name are needed.');
  if (!/^\d{4}-\d{2}-01$/.test(from)) throw new UserError('A rate starts on the 1st of a month.');
  await assertOpen(from.slice(0, 7));
  const type = i.payType === 'STAFF' ? 'STAFF' : 'LABOUR';
  const basic = need(i.basic, 'Basic');
  const hra = need(i.hra, 'HRA');
  const other = need(i.otherAllow, 'Other allowance');
  if (basic + hra + other <= 0) throw new UserError('Enter the monthly rate.');
  const on = (k: string) => i[k] === 'on';
  await prisma.$executeRaw(q`INSERT INTO payroll_employees (emp_code, effective_from, name, pay_type, basic, hra, other_allow, pf_applicable, esic_applicable, tiffin_paid, tds_month, conveyance_day, active, source, created_by)
    VALUES (${code}, ${from}::date, ${name}, ${type}, ${basic}, ${hra}, ${other}, ${on('pf')}, ${on('esic')}, ${on('tiffinPaid')}, ${need(i.tdsMonth, 'TDS')}, ${need(i.conveyanceDay, 'Conveyance')}, ${on('active')}, 'typed', ${by(user)})
    ON CONFLICT (emp_code, effective_from) DO UPDATE SET name = EXCLUDED.name, pay_type = EXCLUDED.pay_type, basic = EXCLUDED.basic, hra = EXCLUDED.hra, other_allow = EXCLUDED.other_allow, pf_applicable = EXCLUDED.pf_applicable, esic_applicable = EXCLUDED.esic_applicable, tiffin_paid = EXCLUDED.tiffin_paid, tds_month = EXCLUDED.tds_month, conveyance_day = EXCLUDED.conveyance_day, active = EXCLUDED.active, source = EXCLUDED.source, created_by = EXCLUDED.created_by`);
  await log(user, 'payroll_employees', code, `${name}: master line from ${from} saved`);
  return `${name} (${code}) saved from ${from.slice(5, 7)}-${from.slice(0, 4)}.`;
}

export async function saveAdjust(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const month = String(i.month ?? '');
  const code = userKey(String(i.empCode ?? ''));
  if (!isMonth(month) || !code) throw new UserError('Month and employee are needed.');
  await assertOpen(month);
  const emp = (await employeesFor(month)).find((e) => userKey(e.empCode) === code);
  if (!emp) throw new UserError(`${code} is not in the employee master.`);
  const remark = String(i.remark ?? '').trim().slice(0, 300);
  if (!remark) throw new UserError('Write the reason in Remark.');
  const hours = optNum(i.hours, 'Hours');
  const days = optNum(i.paidDays, 'Paid days');
  if (days !== null && days > monthDates(month).length) throw new UserError('Paid days are more than the days of the month.');
  await prisma.$executeRaw(q`INSERT INTO payroll_adjust (month, emp_code, hours, paid_days, extra_hours, additions, deductions, tds, remark, updated_by)
    VALUES (${first(month)}::date, ${emp.empCode}, ${hours}, ${days}, ${need(i.extraHours, 'Extra hours')}, ${need(i.additions, 'Additions')}, ${need(i.deductions, 'Deductions')}, ${optNum(i.tds, 'TDS')}, ${remark}, ${by(user)})
    ON CONFLICT (month, emp_code) DO UPDATE SET hours = EXCLUDED.hours, paid_days = EXCLUDED.paid_days, extra_hours = EXCLUDED.extra_hours, additions = EXCLUDED.additions, deductions = EXCLUDED.deductions, tds = EXCLUDED.tds, remark = EXCLUDED.remark, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  await log(user, 'payroll_adjust', `${month} ${code}`, `hours ${hours ?? 'auto'}, paid days ${days ?? 'auto'} · ${remark}`);
  return `${emp.name}: correction saved for ${month}.`;
}

export async function saveHoliday(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const day = String(i.day ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new UserError('Pick the date.');
  await assertOpen(day.slice(0, 7));
  if (i.remove) await prisma.$executeRaw(q`DELETE FROM payroll_holidays WHERE day = ${day}::date`);
  else {
    const name = String(i.name ?? '').trim().slice(0, 80);
    if (!name) throw new UserError('Write the holiday name.');
    await prisma.$executeRaw(q`INSERT INTO payroll_holidays (day, name, created_by) VALUES (${day}::date, ${name}, ${by(user)}) ON CONFLICT (day) DO UPDATE SET name = EXCLUDED.name, created_by = EXCLUDED.created_by`);
  }
  await log(user, 'payroll_holidays', day, i.remove ? 'removed' : String(i.name));
  return `Holiday ${day} ${i.remove ? 'removed' : 'saved'}.`;
}

export async function saveSetting(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const key = String(i.key ?? '');
  const from = String(i.from ?? '');
  const value = String(i.value ?? '').trim();
  if (!(key in SETTING_LABEL)) throw new UserError('Unknown setting.');
  if (!/^\d{4}-\d{2}-01$/.test(from)) throw new UserError('A setting starts on the 1st of a month.');
  await assertOpen(from.slice(0, 7));
  if (key.startsWith('PT_SLABS')) {
    try {
      parseSlabs(value);
    } catch (e) {
      throw new UserError((e as Error).message);
    }
  } else if (!value || !(Number(value) >= 0) || (['HOURS_PER_DAY', 'OT_DAYS_DIVISOR'].includes(key) && Number(value) <= 0)) throw new UserError('Enter a number.');
  await prisma.$executeRaw(q`INSERT INTO payroll_settings (key, effective_from, value, created_by) VALUES (${key}, ${from}::date, ${value}, ${by(user)}) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, created_by = EXCLUDED.created_by`);
  await log(user, 'payroll_settings', key, `${value} from ${from}`);
  return `${SETTING_LABEL[key]}: ${value} from ${from}.`;
}

export async function closeMonth(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const month = String(i.month ?? '');
  if (!isMonth(month)) throw new UserError('Pick a month.');
  if (i.reopen) {
    const reason = String(i.remark ?? '').trim();
    if (!reason) throw new UserError('Write why it is re-opened.');
    await prisma.$executeRaw(q`DELETE FROM payroll_months WHERE month = ${first(month)}::date`);
    await log(user, 'payroll_months', month, `re-opened · ${reason}`);
    return `${month} re-opened.`;
  }
  await assertOpen(month);
  const m = await salaryMonth(month);
  if (!m.rows.length) throw new UserError('No people in the employee master.');
  if (!m.complete) throw new UserError(`${month} is not complete – data is there up to ${m.upto ?? 'no day'}.`);
  const open = m.rows.filter((r) => r.open);
  const remark = String(i.remark ?? '').trim().slice(0, 300) || null;
  if ((open.length || m.missingDays.length) && !remark) throw new UserError(`${open.length} people have open days${m.missingDays.length ? ` and ${m.missingDays.length} day(s) have no data` : ''} – settle them or write a remark.`);
  await prisma.$executeRaw(q`INSERT INTO payroll_months (month, rows, remark, locked_by) VALUES (${first(month)}::date, ${JSON.stringify(m)}::jsonb, ${remark}, ${by(user)})`);
  await log(user, 'payroll_months', month, `closed: ${m.rows.length} people${remark ? ` · ${remark}` : ''}`);
  return `${month} closed – ${m.rows.length} people.`;
}
