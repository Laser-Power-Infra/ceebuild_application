import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entriesToBackfill, markStatus, purchaseFor } from '../src/lib/legacy/supplyBackfill';

test('production backfill: register minus app per operation; TBC never backfilled; app ahead = nothing', () => {
  const r = entriesToBackfill(
    { CUTTING: { nos: 120, kg: 400 }, PUNCHING: { nos: 100, kg: null }, BENDING: { nos: 'TBC', kg: null }, MARKING: { nos: 50, kg: null }, SALE: { nos: 120, kg: 400 } },
    new Map([['CROPPING', 20], ['PUNCHING', 150]]),
  );
  assert.deepEqual(r.entries.map((e) => [e.operation, e.pcs]).sort(), [['CROPPING', 100], ['NUMBERING', 50]]);
  assert.deepEqual(r.tbc, ['BENDING']);
});

const po = [
  { poNo: 'PO-1', indentNo: 'CIND/25/101', party: 'Aanchal', itemName: 'MS ANGLE 50X50X6', rate: 49.8, poQty: 2000, grnQty: 2000, orderDate: '2025-06-01' },
  { poNo: 'PO-2', indentNo: 'CIND/25/101', party: 'Aanchal', itemName: 'MS CHANNEL 100X50', rate: 51, poQty: 1000, grnQty: 900, orderDate: '2025-06-01' },
];

test('purchase in: indent + section, else indent only (flagged), else not found', () => {
  const a = purchaseFor('CIND/25/101', 'ISA50X50X6', po);
  assert.deepEqual(a.lines.map((l) => l.poNo), ['PO-1']);
  assert.equal(a.note, null);
  const b = purchaseFor('CIND/25/101', 'FLAT75X6', po);
  assert.equal(b.lines.length, 2);
  assert.match(b.note ?? '', /not found/);
  assert.match(purchaseFor('CIND/25/999', 'ISA50X50X6', po).note ?? '', /No ERP PO line/);
  assert.match(purchaseFor(null, 'ISA50X50X6', po).note ?? '', /No ERP indent/);
});

test('mark status lists every gap', () => {
  assert.deepEqual(markStatus({ hasOrder: true, bomPieceId: 5, indentKind: 'INDENT', indentNo: 'CIND/1', appIndent: true, purchaseLines: 1, backfill: 0 }), []);
  assert.deepEqual(markStatus({ hasOrder: false, bomPieceId: null, indentKind: 'INDENT', indentNo: 'CIND/1', appIndent: false, purchaseLines: 0, backfill: 2 }), ['No app order', 'BOM line missing', 'Purchase in not found', 'ERP indent not linked to an app indent', '2 production entries to backfill']);
});

test('absurd legacy figures are replaced by the rule figure (flagged), never guessed', async () => {
  const { sanityCorrect } = await import('../src/lib/legacy/supplyBackfill');
  const r = sanityCorrect({ CUTTING: { nos: 12000, kg: 50 }, PUNCHING: { nos: 100, kg: 520 }, SALE: { nos: -5, kg: null } }, 120, 5, 2);
  assert.deepEqual(r.fixed.CUTTING, { nos: 120, kg: 600 });
  assert.deepEqual(r.corrections.map((c) => c.field), ['CUTTING nos', 'CUTTING kg', 'PUNCHING kg', 'SALE nos']);
  assert.equal(r.fixed.PUNCHING.kg, 500);
  // no required nos / unit weight: nothing replaced, only flagged
  const n = sanityCorrect({ CUTTING: { nos: 12000, kg: 50 } }, null, null, 2);
  assert.equal(n.corrections.length, 0);
  assert.match(n.flags[0], /no unit weight/);
});

test('production date: the job actual return date when given, else held for Puja\'s fallback (never planning / dispatch / today)', async () => {
  const { productionDateOf } = await import('../src/lib/legacy/supplyBackfill');
  assert.deepEqual(productionDateOf({ jobActualReturnDate: '2025-08-14' }), { date: '2025-08-14', basis: 'JOB_ACTUAL_RETURN' });
  assert.deepEqual(productionDateOf({ jobActualReturnDate: '2025-08-14T00:00:00.000Z' }), { date: '2025-08-14', basis: 'JOB_ACTUAL_RETURN' });
  assert.deepEqual(productionDateOf({ jobActualReturnDate: null }), { date: null, basis: 'OLD_STOCK' });
  assert.deepEqual(productionDateOf({ jobActualReturnDate: '#N/A' }), { date: null, basis: 'OLD_STOCK' });
});

test('backward entry date (Puja 06-12-2026): job card return date, before job cards = first dispatch with LEGACY labour, else not dated', async () => {
  const { backfillDateOf } = await import('../src/lib/legacy/supplyBackfill');
  assert.deepEqual(backfillDateOf({ jobAllocatedDate: '2025-06-17', jobActualReturnDate: '2025-07-02', firstDispatch: '2025-08-01' }), { date: '2025-07-02', basis: 'JOB_ACTUAL_RETURN', labourBy: null });
  assert.deepEqual(backfillDateOf({ jobAllocatedDate: null, jobActualReturnDate: null, firstDispatch: '2024-03-05' }), { date: '2024-03-05', basis: 'BEFORE_JOB_CARDS', labourBy: 'LEGACY' });
  assert.deepEqual(backfillDateOf({ jobAllocatedDate: null, jobActualReturnDate: null, firstDispatch: null }), { date: null, basis: 'NOT_DATED', labourBy: null });
  assert.deepEqual(backfillDateOf({ jobAllocatedDate: '2025-06-17', jobActualReturnDate: '#N/A', firstDispatch: '2025-08-01' }), { date: null, basis: 'NOT_DATED', labourBy: null });
});
