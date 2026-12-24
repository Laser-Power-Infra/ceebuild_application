import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dutyHours, labourPay, monthTime, parseSlabs, slabTax, staffPay, typedAsMinutes, workingDaysOf, type DayInput, type PayEmployee, type PaySettings } from '@/lib/payroll/calc';
import { codeForName, monthIn, parseAttendanceSheet, parseLabourSheet, parseStaffSheet } from '@/lib/payroll/hrFiles';
import { dayPunches, parsePunchCsv } from '@/lib/attendance/biometric';
import { readFileSync } from 'node:fs';

// Names, codes and rates here are made up; the formulas are HR's.
const S: PaySettings = { hoursPerDay: 8, otMultiplier: 1.5, otDaysDivisor: 30, tiffinHours: 0.5, pfPct: 12, esicPct: 0.75, esicCeiling: 21000, roundMin: 30, ptStaff: parseSlabs('0:0, 20001:100, 30001:140, 50001:170, 100001:208'), ptLabour: parseSlabs('0:0, 10001:110, 15001:130') };
const X = { additions: 0, deductions: 0, tds: null };
const emp = (o: Partial<PayEmployee>): PayEmployee => ({ empCode: '901', name: 'TEST ONE', payType: 'LABOUR', basic: 6000, hra: 0, otherAllow: 3600, pf: true, esic: true, tiffinPaid: true, tdsMonth: 0, conveyanceDay: 0, ...o });

test('labour: above the month hours = full rate + incentive', () => {
  // 24 days = 192 h; 9600 / 30 / 8 = 40 x 1.5 = 60 per extra hour
  const p = labourPay(emp({}), 212, 22, 24, X, S);
  assert.deepEqual([p.basic, p.other, p.incentive, p.gross], [6000, 3600, 1200, 10800]);
  assert.deepEqual([p.pf, p.esic, p.ptax, p.net], [720, 81, 110, 9889]);
});
test('labour: fewer hours = pro rata; tiffin cut only when not paid', () => {
  assert.equal(labourPay(emp({}), 96, 12, 24, X, S).gross, 4800);
  assert.equal(labourPay(emp({ tiffinPaid: false }), 102, 12, 24, X, S).gross, 4800);
});
test('staff: paid days of the month; ESIC only up to the ceiling', () => {
  const p = staffPay(emp({ payType: 'STAFF', basic: 15500, hra: 7750, otherAllow: 7750, pf: false }), 20, 31, 15, X, S);
  assert.deepEqual([p.basic, p.hra, p.other, p.gross, p.pf, p.esic, p.ptax, p.net], [10000, 5000, 5000, 20000, 0, 0, 0, 20000]);
  assert.equal(staffPay(emp({ payType: 'STAFF', tdsMonth: 500 }), 30, 30, 24, X, S).tds, 500);
});
test('slabs', () => {
  assert.equal(slabTax(20000, S.ptStaff), 0);
  assert.equal(slabTax(20001, S.ptStaff), 100);
  assert.throws(() => parseSlabs('100:5'));
  assert.throws(() => parseSlabs('0:0, abc'));
});
test('working days as HR: Oct 22, Nov 24', () => {
  assert.equal(workingDaysOf('2026-10', new Set(['2026-10-02', '2026-10-10', '2026-10-19', '2026-10-20', '2026-10-21'])), 22);
  assert.equal(workingDaysOf('2026-11', new Set(['2026-11-11'])), 24);
});
test('Savior PUNCH.TXT: valid punches only', () => {
  const r = parsePunchCsv(`
      Sr. No.      Card No.       Punch Date and Time   Reader Id
     Error Code & Desc : 00--Valid Punch
     000001       T901           22/12/2026 08:52:02   00014
     000002       T901           22/12/2026 19:04:49   00014
     Error Code & Desc : 09--Invalid Finger
     000001       ffffffff       22/12/2026 08:52:05   00014
`);
  assert.deepEqual([r.punches.length, r.skipped], [2, 1]);
  assert.deepEqual(r.punches[0], { userId: 'T901', at: '2026-12-22 08:52:02', device: 'Reader 00014' });
  const d = dayPunches(r.punches).get('T901')!;
  assert.equal(dutyHours(d.firstIn, d.lastOut!, 30), 10);
  assert.equal(Math.round(dutyHours(d.firstIn, d.lastOut!, 0) * 60), 612);
});
test('month: punch, leave, open day, holiday worked, one punch', () => {
  const day = (o: Partial<DayInput>): DayInput => ({ punch: null, register: null, sheet: null, ...o });
  const days = new Map<string, DayInput>([
    ['2026-12-01', day({ punch: { firstIn: '08:55', lastOut: '19:05' } })],
    ['2026-12-02', day({ register: { status: 'LEAVE', inTime: null, outTime: null } })],
    ['2026-12-04', day({ punch: { firstIn: '09:00', lastOut: '09:01' } })],
    ['2026-12-05', day({ sheet: { status: 'P', hours: 9.5 } })],
    ['2026-12-06', day({ punch: { firstIn: '09:00', lastOut: '17:00' } })],
  ]);
  const t = monthTime('2026-12', '2026-12-06', new Set(), days, 30);
  assert.equal(t.hours, 27.5);
  assert.equal(t.paidDays, 5);
  assert.deepEqual([t.openDays, t.singlePunch, t.offDayWork], [['2026-12-03'], ['2026-12-04'], ['2026-12-06']]);
});
test('not seen at all in the month = no paid Sundays', () => {
  assert.equal(monthTime('2026-12', '2026-12-31', new Set(), new Map(), 30).paidDays, 0);
});
test('HR hours typed as hours.minutes are recognised', () => {
  assert.ok(typedAsMinutes(218.4, 218 + 40 / 60));
  assert.ok(typedAsMinutes(218.45, 218.75));
  assert.ok(!typedAsMinutes(239, 239));
  assert.ok(!typedAsMinutes(218.5, 218.5));
});
test('HR files: labour, staff, attendance', () => {
  assert.deepEqual([monthIn('Labour Wages computation Ceebuild_Nov26.xls'), monthIn("ATTENDANCE OCT'26 (1).xlsx"), monthIn('01-NOV-26 to 30-NOV-26'), monthIn('November,2026'), monthIn('wages.xls')], ['2026-11', '2026-10', '2026-11', '2026-11', null]);
  const L = parseLabourSheet([[null, 'Working Day =', 24], ['ERP Code', 'Emp. Name', 'BASIC RATE', 'OTHR ALLOW RATE', 'Half Hours (Yes/No)', 'Conveyance  Rate Per Day', 'Total Hrs.', 'Rate', 'TOTAL SALARY', 'PF', 'ESIC', 'Total Deduction', 'Net Payable'], [901, 'TEST ONE', 6000, 3600, 'YES', 0, 212, 9600, 10800, 720, 81, 911, 9889]], 'x Nov26.xls')!;
  assert.deepEqual([L.kind, L.month, L.workingDays, L.employees[0].empCode, L.employees[0].otherAllow, L.figures[0].net], ['LABOUR', '2026-11', 24, '901', 3600, 9889]);
  const st = parseStaffSheet([['Employee Salary Sheet For the Period 01-NOV-26 to 30-NOV-26'], ['Emp Code', 'Employee Name', 'Total Pay Day', 'GROSS SALARY', 'BASIC', 'HRA', 'SPECIAL ALLOWANCE', 'BASIC', 'HRA', 'SPECIAL ALLOWANC', 'Earn Total', 'PF', 'ESIC', 'PT', 'TDS', 'Deduct Total', 'Net Total'], [902, 'TEST TWO', 30, 16000, 8000, 0, 8000, 8000, 0, 8000, 16000, 960, 120, 0, 0, 1080, 14920], [null, null, null, 16000]], 'a.xlsx', 21000)!;
  assert.deepEqual([st.month, st.employees.length, st.employees[0].basic, st.employees[0].esic, st.figures[0].units], ['2026-11', 1, 8000, true, 30]);
  const row = (f: string, v: unknown) => ['', 'TEST ONEE', 'LABOR', f, ...Array(30).fill(v)];
  const A = parseAttendanceSheet([['Attendance/Time Sheet for the Month of November,2026'], ['SL NO', 'NAME', 'DEPT', 'FORMAT', ...Array.from({ length: 30 }, (_, i) => i), 'TOTAL HRS'], row('IN', 0.375), row('OUT', 0.79), row('HRS', 10 / 24), row('STATUS', 'P')])!;
  assert.deepEqual([A.people.length, A.people[0].days[29]], [1, { day: '2026-11-30', status: 'P', hours: 10 }]);
  assert.equal(codeForName('TEST ONEE', [{ empCode: '901', name: 'TEST ONE' }, { empCode: '902', name: 'OTHER' }]), '901');
  assert.equal(codeForName('TEST ONX', [{ empCode: '1', name: 'TEST ONE' }, { empCode: '2', name: 'TEST ONA' }]), null);
});
test("salary: page and every action ask for Puja's own login; nothing of it in the audit log or the menus", () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  assert.match(src('src/app/(ops)/attendance/page.tsx'), /const pay = await isVaultOwner\(user\)/);
  const act = src('src/app/actions/payroll.ts');
  assert.match(act, /if \(!\(await isVaultOwner\(u\)\)\) throw/);
  assert.equal(act.match(/export async function/g)!.length, act.match(/await run\(fd,/g)!.length);
  assert.match(src('src/modules/payroll/server/payroll.ts'), /newValue: 'saved'/);
  assert.ok(!/tab=salary/.test(src('src/lib/ui/hubNav.ts')));
});
