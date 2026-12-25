import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemText } from '@/lib/wa/outboxRules';
import { registerMessage, totalsOf } from '@/lib/factory/cutRegister';
import { sourceStop, waKey } from '@/lib/wa/preSendRules';

const now = new Date('2026-12-25T05:00:00Z');
const f = (refTable: string | null, status: string | null | undefined, o: { orderClosed?: boolean; h?: number } = {}) => sourceStop({ refTable, status, orderClosed: o.orderClosed, createdAt: new Date(now.getTime() - (o.h ?? 1) * 3600_000) }, now);

test('same message: date and "Reminder" head do not make it new, the hour does', () => {
  assert.equal(waKey('Approved drawings pending – 24-12-2026\nX: A'), waKey('Approved  drawings pending – 25-12-2026\nX: A'));
  assert.equal(waKey('Reminder – still open: #7 Stock check'), waKey('#7 Stock check'));
  assert.notEqual(waKey('hourly update 09:00–10:00'), waKey('hourly update 10:00–11:00'));
});

test('the record is read again before sending: closed = not sent', () => {
  assert.equal(f('approval_requests', 'PENDING'), null);
  assert.equal(f('approval_requests', 'APPROVED'), 'already approved');
  assert.equal(f('admin_tasks', 'CLOSED'), 'already closed');
  assert.equal(f('stock_allocations', 'WITHDRAWN'), 'already withdrawn');
  assert.equal(f('stock_allocations', 'APPROVED'), null);
  assert.equal(f('stock_allocations', 'APPROVED', { orderClosed: true }), 'order cancelled / closed');
  assert.equal(f('vendor_notices', null), 'the record is no longer there');
  assert.equal(f(null, undefined, { h: 40 }), null); // Saturday evening to Monday morning
  assert.match(f(null, undefined, { h: 80 })!, /80 h old/);
});

test('an open item already sent keeps its reminders; Tally loaded closes the Tally request', () => {
  assert.equal(sourceStop({ refTable: 'puja_msgs_2112', status: undefined, sentBefore: true, createdAt: new Date('2026-12-21T04:00:00Z') }, now), null);
  assert.equal(f('puja_msgs_2112', 'DONE'), 'already done');
});

test('information (AI alert) has no pending list and asks for no reply', () => {
  assert.equal(itemText({ id: 51, body: 'AI alert', toNumber: '919123835780', toName: null }, [{ id: 36, body: 'Tally' }], false, { info: true }), '#51\nAI alert');
});

test('cut register message: the work first, no dispatch figure when none is recorded', () => {
  const m = registerMessage({ day: '2026-12-25', names: ['Souren', 'Pandeyji'], lines: 141, toCheck: 36, totals: totalsOf([]) });
  assert.match(m, /25-12-2026\nSouren & Pandeyji: .*36 lines/);
  assert.doesNotMatch(m, /dispatch/);
});
