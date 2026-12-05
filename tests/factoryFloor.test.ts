import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkResult, codeRowFor, readingOk, samplePlan, samplePositions, sampleOk, type SamplingRow } from '../src/lib/factory/sampling';
import { buildHourlyCheck, dueSlots, istClock, missedSlots, shiftSlots, slotToCheck, toolLifeUsed, toolStatus, type ShiftConfig } from '../src/lib/factory/hourly';
import { calibratedOn, calibrationTrigger, nextDueDate, parseSpecFields, validateCertificate } from '../src/lib/factory/instruments';
import { bandFor, efficiency, nextTicketNo, parseSection, pmDueLines } from '../src/lib/factory/maintenance';
import { payloadProblem, requestSummary, isRequestType } from '../src/lib/approvalRequests';
import { NAV_GROUPS } from '../src/lib/navigation';
import { canSeeNav } from '../src/lib/auth/permissions';

// IS 2500 Pt 1 level II (same rows as the migration seed).
const IS2500: SamplingRow[] = [
  [2, 8, 'A', 2], [9, 15, 'B', 3], [16, 25, 'C', 5], [26, 50, 'D', 8], [51, 90, 'E', 13], [91, 150, 'F', 20], [151, 280, 'G', 32],
  [281, 500, 'H', 50], [501, 1200, 'J', 80], [1201, 3200, 'K', 125], [3201, 10000, 'L', 200], [10001, 35000, 'M', 315],
  [35001, 150000, 'N', 500], [150001, 500000, 'P', 800], [500001, null, 'Q', 1250],
].map(([f, t, c, s]) => ({ lotFrom: f as number, lotTo: t as number | null, codeLetter: c as string, sampleSize: s as number }));

test('IS 2500 level II code letters and sample sizes', () => {
  assert.equal(codeRowFor(8, IS2500)?.codeLetter, 'A');
  assert.equal(codeRowFor(500, IS2500)?.codeLetter, 'H');
  assert.equal(codeRowFor(600000, IS2500)?.codeLetter, 'Q');
  const p = samplePlan(400, IS2500);
  assert.deepEqual([p.sampleSize, p.basis, p.codeLetter], [50, 'IS2500', 'H']);
  assert.equal(samplePlan(1000, IS2500).sampleSize, 80);
});

test('small lots are checked 100 %, QAP quantum overrides IS 2500', () => {
  assert.deepEqual([samplePlan(1, IS2500).sampleSize, samplePlan(1, IS2500).basis], [1, 'ALL']);
  assert.equal(samplePlan(2, IS2500).basis, 'ALL');
  assert.deepEqual([samplePlan(400, IS2500, { sampleQty: 10 }).sampleSize, samplePlan(400, IS2500, { sampleQty: 10 }).basis], [10, 'QAP_QTY']);
  assert.deepEqual([samplePlan(400, IS2500, { perPcs: 100 }).sampleSize, samplePlan(400, IS2500, { perPcs: 100 }).basis], [4, 'QAP_PER']);
  assert.equal(samplePlan(5, IS2500, { sampleQty: 10 }).sampleSize, 5);
  assert.equal(samplePlan(0, IS2500).sampleSize, 0);
});

test('sample positions spread over the lot, one per sample', () => {
  const pos = samplePositions(400, 50, 7);
  assert.equal(pos.length, 50);
  assert.ok(pos.every((x) => x >= 1 && x <= 400));
  assert.equal(new Set(pos).size, 50);
  assert.ok(pos[0] <= 8 && pos[49] > 392);
  assert.deepEqual(samplePositions(3, 5), [1, 2, 3]);
});

test('readings: no negative tolerance by default, result per check', () => {
  assert.equal(readingOk({ param: 'L', nominal: 1000, plusTol: 2, minusTol: 0, actual: 1001.5 }), true);
  assert.equal(readingOk({ param: 'L', nominal: 1000, plusTol: 2, minusTol: 0, actual: 999.5 }), false);
  assert.equal(readingOk({ param: 'L', nominal: 1000, plusTol: 2, minusTol: null, actual: null }), null);
  assert.equal(sampleOk([{ param: 'L', nominal: 10, plusTol: 1, minusTol: 0, actual: 10 }]), true);
  assert.equal(checkResult([{ ok: true, dotMarked: true }, { ok: false, dotMarked: true }], 2), 'NOT_OK');
  assert.equal(checkResult([{ ok: true, dotMarked: true }], 2), 'PENDING');
  assert.equal(checkResult([{ ok: true, dotMarked: true }, { ok: true, dotMarked: true }], 2), 'OK');
});

const CFG: ShiftConfig = { shiftStartHour: 8, shiftEndHour: 20, skipHours: [13], offWeekdays: [0], graceMinutes: 15 };

test('shift slots, due slots and the slot to check (IST)', () => {
  assert.equal(shiftSlots(CFG).length, 11);
  assert.ok(!shiftSlots(CFG).includes(13));
  // 2026-12-02 is a Wednesday. 10:20 IST = 04:50 UTC -> slots 8 and 9 are due.
  const now = istClock(new Date('2026-12-02T04:50:00Z'));
  assert.deepEqual([now.date, now.hour, now.minute], ['2026-12-02', 10, 20]);
  assert.deepEqual(dueSlots('2026-12-02', CFG, now), [8, 9]);
  assert.equal(slotToCheck(CFG, now), 9);
  assert.deepEqual(dueSlots('2026-12-06', CFG, now), []); // Sunday off
  assert.equal(dueSlots('2026-12-01', CFG, now).length, 11);
  assert.equal(slotToCheck(CFG, istClock(new Date('2026-12-02T02:00:00Z'))), null); // 07:30 IST
});

test('hourly check: "No ongoing production", reasons, missing, escalation', () => {
  const machines = [{ id: 1, code: 'CR-1', name: 'Cropping' }, { id: 2, code: 'UP-1', name: 'Punch' }, { id: 3, code: 'BD-1', name: 'Bend', breakdown: 'motor burnt' }];
  const entries = [
    { machineId: 1, date: '2026-12-02', hourSlot: 8, status: 'IDLE', idleReason: 'NO_MATERIAL' },
    { machineId: 1, date: '2026-12-02', hourSlot: 9, status: 'IDLE', idleReason: 'NO_MATERIAL', reasonText: 'ISA 50 not received' },
    { machineId: 2, date: '2026-12-02', hourSlot: 8, status: 'RUNNING', pieces: 40 },
  ];
  const c = buildHourlyCheck({ date: '2026-12-02', hourSlot: 9, machines, entries, slots: shiftSlots(CFG), escalateAfter: 2, reasonLabels: { NO_MATERIAL: 'Material not available' } });
  assert.equal(c.noProduction, true);
  assert.ok(c.message.includes('No ongoing production'));
  assert.ok(c.message.includes('CR-1 (Material not available – ISA 50 not received)'));
  assert.deepEqual(c.missing, ['UP-1']);
  assert.deepEqual(c.idle.map((i) => i.code), ['CR-1', 'BD-1']);
  // CR-1 idle 2 slots, BD-1 2 slots without entry (breakdown) -> escalated; UP-1 ran at 8 -> 1 slot only.
  assert.deepEqual(c.escalate.map((x) => x.code), ['CR-1', 'BD-1']);
  assert.ok(c.escalationMessage?.includes('ESCALATION'));
  const ok = buildHourlyCheck({ date: '2026-12-02', hourSlot: 8, machines: machines.slice(1, 2), entries, slots: shiftSlots(CFG), escalateAfter: 2, reasonLabels: {} });
  assert.equal(ok.noProduction, false);
  assert.equal(ok.escalationMessage, null);
});

test('missed hourly entries (Users usage report)', () => {
  const now = istClock(new Date('2026-12-02T04:50:00Z'));
  const rows = missedSlots([1, 2], [{ machineId: 1, date: '2026-12-02', hourSlot: 8, status: 'RUNNING' }, { machineId: 2, date: '2026-12-02', hourSlot: 8, status: 'IDLE' }], ['2026-12-02'], CFG, now);
  assert.deepEqual(rows, [{ date: '2026-12-02', hourSlot: 9, machineIds: [1, 2] }]);
});

test('tool life from hourly entries', () => {
  const e = [
    { machineId: 2, date: '2026-12-01', hourSlot: 8, status: 'RUNNING', pieces: 400 },
    { machineId: 2, date: '2026-12-02', hourSlot: 8, status: 'RUNNING', pieces: 500 },
    { machineId: 2, date: '2026-11-20', hourSlot: 8, status: 'RUNNING', pieces: 999 },
    { machineId: 2, date: '2026-12-02', hourSlot: 9, status: 'IDLE', pieces: 50 },
  ];
  const pcs = toolLifeUsed({ machineId: 2, lifeQty: 1000, lifeUnit: 'PCS', fittedOn: '2026-12-01', removedOn: null }, e);
  assert.deepEqual([pcs.used, pcs.pct, pcs.left], [900, 90, 100]);
  assert.equal(toolStatus(pcs.pct, 90), 'DUE');
  assert.equal(toolLifeUsed({ machineId: 2, lifeQty: 10, lifeUnit: 'HOURS', fittedOn: '2026-12-01', removedOn: null }, e).used, 2);
});

test('calibration certificate checked against the type specs', () => {
  const fields = parseSpecFields([{ key: 'rangeMm', label: 'Range', unit: 'mm', rule: 'MIN' }, { key: 'leastCountMm', label: 'Least count', unit: 'mm', rule: 'MAX' }, { key: 'cls', label: 'Class', rule: 'EQ' }]);
  assert.equal(validateCertificate(fields, { rangeMm: '150', leastCountMm: '0.02' }, { rangeMm: '300', leastCountMm: '0.02' }).status, 'OK');
  const bad = validateCertificate(fields, { rangeMm: '300', leastCountMm: '0.02', cls: 'II' }, { rangeMm: '150', leastCountMm: '0.05', cls: 'II' });
  assert.equal(bad.status, 'MISMATCH');
  assert.equal(bad.notes.length, 2);
  assert.equal(validateCertificate(fields, { rangeMm: '150' }, {}).status, 'INCOMPLETE');
});

test('due-date trigger with lead time', () => {
  assert.equal(calibrationTrigger('2026-12-20', 15, '2026-12-02').state, 'OK');
  assert.equal(calibrationTrigger('2026-12-15', 15, '2026-12-02').state, 'DUE_SOON');
  assert.equal(calibrationTrigger('2026-12-01', 15, '2026-12-02').state, 'OVERDUE');
  assert.equal(calibrationTrigger(null, 15, '2026-12-02').state, 'NO_DATE');
  assert.equal(nextDueDate('2026-01-31', 12), '2027-01-31');
  const list = calibratedOn([{ active: true, approvalStatus: 'APPROVED', dueDate: '2026-12-31' }, { active: true, approvalStatus: 'PENDING', dueDate: '2026-12-31' }, { active: true, approvalStatus: 'APPROVED', dueDate: '2026-11-30' }], '2026-12-02');
  assert.equal(list.length, 1);
});

test('PM due lines, efficiency, ticket numbers', () => {
  const machines = [{ id: 1, code: 'CR-1', operation: 'CROPPING' }, { id: 2, code: 'UP-1', operation: 'PUNCHING' }];
  const tpl = [{ id: 1, machineType: 'ALL', task: 'Clean', frequencyDays: 1, stdMinutes: 10 }, { id: 2, machineType: 'PUNCHING', task: 'Punch wear', frequencyDays: 7, stdMinutes: 10 }];
  const due = pmDueLines(machines, tpl, new Map([['2|2', '2026-11-30']]), '2026-12-02');
  assert.deepEqual(due.map((d) => `${d.machineId}|${d.templateId}`), ['1|1', '2|1']);
  assert.equal(pmDueLines(machines, tpl, new Map([['2|2', '2026-11-25']]), '2026-12-02').length, 3);
  assert.deepEqual(efficiency([{ done: true, stdMinutes: 10, actualMinutes: 20 }, { done: false, stdMinutes: 10, actualMinutes: null }]), { stdMinutes: 10, actualMinutes: 20, pct: 50 });
  assert.equal(nextTicketNo(['BD-2026-007', 'BD-2025-100', null], 2026), 'BD-2026-008');
});

test('capacity band matching by section', () => {
  assert.deepEqual(parseSection('ISA 50x50x6'), { family: 'ISA', sizeMm: 50, thicknessMm: 6 });
  const bands = [
    { id: 1, machineId: 1, sectionFamily: 'ISA', sizeFromMm: 25, sizeToMm: 65, thicknessMaxMm: 8, capacityQty: 4000, capacityUnit: 'kg/shift', status: 'ACTIVE' },
    { id: 2, machineId: 1, sectionFamily: 'ISA', sizeFromMm: 66, sizeToMm: 100, thicknessMaxMm: null, capacityQty: 6000, capacityUnit: 'kg/shift', status: 'PROPOSED' },
  ];
  assert.equal(bandFor(bands, 1, 'ISA 50x50x6')?.id, 1);
  assert.equal(bandFor(bands, 1, 'ISA 75x75x6'), null); // only proposed
  assert.equal(bandFor(bands, 1, 'ISA 50x50x10'), null);
});

test('approval requests: machine capacity and instrument add need no order', () => {
  assert.ok(isRequestType('MACHINE_CAPACITY') && isRequestType('INSTRUMENT_ADD'));
  assert.equal(payloadProblem('MACHINE_CAPACITY', { bandId: 3 }, null), null);
  assert.ok(payloadProblem('INSTRUMENT_ADD', {}, null));
  assert.ok(requestSummary('MACHINE_CAPACITY', { machine: 'CR-1', band: 'ISA 25–65 mm', capacity: '4000 kg/shift' }).includes('CR-1'));
});

test('factory floor pages sit in the Production section (settings under Admin, Admin only)', () => {
  const f = NAV_GROUPS.find((g) => g.key === 'production')!;
  assert.ok(NAV_GROUPS.find((g) => g.key === 'admin')!.items.some((i) => i.key === 'factory-settings'));
  for (const k of ['factory-hourly', 'factory-capacity', 'factory-dimension', 'factory-maintenance', 'factory-lab', 'factory-manual']) assert.ok(f.items.some((i) => i.key === k), k);
  assert.ok(canSeeNav('Production', 'factory-hourly'));
  assert.ok(!canSeeNav('Production', 'factory-settings'));
});
