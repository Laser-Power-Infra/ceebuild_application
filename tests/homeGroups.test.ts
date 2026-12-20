import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionAmount, actionGroup, actionOwner, groupActions, homeActions } from '../src/lib/cockpit/homeGroups';
import { asOfInfo, weekStart } from '../src/lib/ui/asOf';
import type { ActionItem } from '../src/modules/cockpit/types';

const a = (over: Partial<ActionItem>): ActionItem => ({
  key: 'k', orderId: 1, order: 'PO1', client: null, action: 'Send drawings for client approval', detail: '', due: '2026-12-01', daysOverdue: 5, tone: 'red', href: '/', button: 'Open', source: 'Drawings', ...over,
});

test('groups: Approve / Collect / Decide / Fix from the verb', () => {
  assert.equal(actionGroup(a({ action: 'Approve manual price(s)', source: 'Manual price' })), 'Approve');
  assert.equal(actionGroup(a({ action: 'Collect overdue receivable', button: 'Collect', source: 'Receivables' })), 'Collect');
  assert.equal(actionGroup(a({ action: 'Decide short RM lot', button: 'Decide' })), 'Decide');
  assert.equal(actionGroup(a({})), 'Fix');
});

test('owner: action plan owner text, else by source, else by group', () => {
  assert.equal(actionOwner(a({ detail: 'Action plan · owner Satya · target 2026-12-09', source: 'Action plan' })), 'Satya');
  assert.equal(actionOwner(a({ source: 'Production card' })), 'Arpan'); // Puja 20-12-2026
  assert.equal(actionOwner(a({ action: 'Approve held offer', source: 'Offer' })), 'Puja');
  assert.equal(actionOwner(a({ action: 'Collect overdue receivable', source: 'Receivables' })), 'Accounts');
});

test('amount from the text', () => {
  assert.equal(actionAmount(a({ detail: '3 bill(s), Rs 1,23,456, up to 40 d overdue' })), 123456);
  assert.equal(actionAmount(a({ detail: 'no money' })), null);
});

test('hold pauses the due date; ended holds push it; held rows sort last', () => {
  const items = [a({ key: 'x', due: '2026-12-01' }), a({ key: 'y', due: '2026-12-01', detail: 'Rs 500' }), a({ key: 'z', due: '2026-12-01', detail: 'Rs 900' })];
  const holds = [
    { actionKey: 'x', reason: 'client away', heldByName: 'Puja', heldAt: '2026-12-02T05:00:00Z', releasedAt: null },
    { actionKey: 'y', reason: 'wait', heldByName: 'Puja', heldAt: '2026-11-25T05:00:00Z', releasedAt: '2026-11-29T05:00:00Z' },
  ];
  const r = homeActions(items, holds, '2026-12-06', 2);
  const x = r.find((i) => i.key === 'x')!;
  assert.equal(x.hold?.reason, 'client away');
  assert.equal(x.tone, 'grey');
  assert.equal(x.due, '2026-12-05'); // 4 held days so far
  const y = r.find((i) => i.key === 'y')!;
  assert.equal(y.heldDays, 4);
  assert.equal(y.due, '2026-12-05');
  assert.equal(y.daysOverdue, 1);
  const g = groupActions(r);
  assert.deepEqual(g[0].items.map((i) => i.key), ['z', 'y', 'x']); // biggest amount first, held last
});

test('as of: amber after the stale days', () => {
  assert.deepEqual(asOfInfo('2026-12-05', '2026-12-06', 2), { text: 'as of 05 Dec', age: 1, stale: false });
  assert.equal(asOfInfo('2026-12-01', '2026-12-06', 2)?.stale, true);
  assert.equal(asOfInfo(null, '2026-12-06', 2), null);
  assert.equal(weekStart('2026-12-06'), '2026-11-30');
});
