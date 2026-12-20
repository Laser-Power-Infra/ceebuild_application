import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareWithRegister, dayPunches, parsePunchCsv } from '@/lib/attendance/biometric';

test('device CSV with one date-time column (dd-mm-yyyy)', () => {
  const r = parsePunchCsv('Emp Code,Name,Punch Time,Device\n0012,Ram,20-12-2026 08:58:10,Gate\n12,Ram,20-12-2026 18:05,Gate\nxx,,bad,\n');
  assert.equal(r.punches.length, 2);
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.punches[0], { userId: '12', at: '2026-12-20 08:58:10', device: 'Gate' });
});
test('separate date and time columns, 12-hour time', () => {
  const r = parsePunchCsv('UserID\tDate\tTime\nA7\t2026-12-20\t06:10 PM\n');
  assert.equal(r.punches[0].at, '2026-12-20 18:10:00');
});
test('register vs punches', () => {
  const p = dayPunches([{ userId: '12', at: '2026-12-20 18:05:00' }, { userId: '0012', at: '2026-12-20 08:58:10' }]).get('12')!;
  assert.deepEqual([p.firstIn, p.lastOut, p.count], ['08:58', '18:05', 2]);
  assert.deepEqual(compareWithRegister(p, { status: 'PRESENT', inTime: '09:00', outTime: '18:00' }, 15), []);
  assert.equal(compareWithRegister(p, { status: 'PRESENT', inTime: '08:00', outTime: '18:00' }, 15).length, 1);
  assert.deepEqual(compareWithRegister(null, { status: 'PRESENT', inTime: null, outTime: null }, 15), ['marked present – no biometric punch']);
  assert.match(compareWithRegister(p, { status: 'ABSENT', inTime: null, outTime: null }, 15)[0], /register says absent/);
});
