import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanInHandSort, inHandSheets, sortInHand, type InHandRow } from '../src/lib/orders/inHand';

const row = (poNumber: string, due: string | null, d: Partial<InHandRow['dates']> = {}, stages: InHandRow['stages'] = []): InHandRow => ({
  orderId: poNumber.length,
  poNumber,
  client: `Client ${poNumber}`,
  deliveryDue: due,
  bomKg: 1000.04,
  fabKg: 900,
  dispatchedKg: 100,
  unexecKg: 800,
  boughtOut: { lines: 0, ready: null },
  stages,
  dates: { po: null, mc: null, mcFrom: null, indent: null, indentDraft: false, prodStart: null, ...d },
});

test('orders in hand: sort by the chosen date, blanks last, ties by PO no.', () => {
  const rows = [row('C', '2026-12-20', { mc: '2026-11-01' }), row('A', null, { mc: '2026-10-01' }), row('B', '2026-12-10'), row('D', '2026-12-10')];
  assert.deepEqual(sortInHand(rows, 'due', false).map((r) => r.poNumber), ['B', 'D', 'C', 'A']);
  assert.deepEqual(sortInHand(rows, 'due', true).map((r) => r.poNumber), ['C', 'B', 'D', 'A']);
  assert.deepEqual(sortInHand(rows, 'mc', false).map((r) => r.poNumber), ['A', 'C', 'B', 'D']);
  assert.equal(cleanInHandSort('prod'), 'prod');
  assert.equal(cleanInHandSort('x'), 'due');
  assert.equal(cleanInHandSort(undefined), 'due');
});

test('orders in hand Excel: dates dd-mm-yyyy, stage % columns in flow order, details sheet', () => {
  const rows = [
    row('P1', '2026-12-20', { po: '2026-10-05', mc: '2026-10-09', mcFrom: 'client mail', indent: '2026-10-12', indentDraft: true }, [{ label: 'BOM', pct: 100 }, { label: 'Cutting', pct: 40, text: '400 of 1000 kg' }]),
    row('P2', null, {}, [{ label: 'BOM', pct: -1 }, { label: 'Testing', pct: -2 }]),
  ];
  const { summary, details } = inHandSheets(rows, { asOf: '05-12-2026 10:00', sort: 'mc', desc: true });
  assert.match(String(summary[0][0]), /sorted by MC received \(latest first\)/);
  const head = summary[1];
  assert.deepEqual(head.slice(-3), ['BOM %', 'Cutting %', 'Testing %']);
  const p1 = summary[2];
  // Rule 241: works order no. (orderId 2 = WO-2), no PO no. / client column.
  assert.deepEqual(p1.slice(0, 8), ['WO-2', '05-10-2026', '09-10-2026', 'client mail', '12-10-2026', 'Draft', '', '20-12-2026']);
  assert.ok(!summary.flat().some((c) => /Client P|^P[12]$/.test(String(c))));
  assert.equal(p1[8], 1000);
  assert.deepEqual(p1.slice(-3), [100, 40, '']);
  assert.deepEqual(summary[3].slice(-3), ['–', '', '']);
  assert.deepEqual(details[2], ['WO-2', 'Cutting', 40, '400 of 1000 kg']);
  assert.equal(details.length, 5);
});
