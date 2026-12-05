import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateReceived, altWeight, annexureNo, autoCloseReason, comparative, enquiryNo, followUpDue, fyOf, groupOf, itemText, pendingState, plateDims, purchaseSection, recKey, targetPrice,
} from '@/lib/purchase/section';

test('three groups: standard 6 m nested, differential, bought-out', () => {
  assert.equal(groupOf({ src: 'RM', lineType: 'STANDARD', barLengthMm: 6000 }, 6000), 'STANDARD');
  assert.equal(groupOf({ src: 'RM', lineType: 'CUSTOM', barLengthMm: 6000 }, 6000), 'DIFFERENTIAL');
  assert.equal(groupOf({ src: 'RM', lineType: 'STANDARD', barLengthMm: 5500 }, 6000), 'DIFFERENTIAL');
  assert.equal(groupOf({ src: 'RM', lineType: 'OVERLENGTH', barLengthMm: 7800 }, 6000), 'DIFFERENTIAL');
  assert.equal(groupOf({ src: 'BO' }, 6000), 'BOUGHT_OUT');
});

test('plates / flats: thickness is the section, width and length are dimensions', () => {
  assert.deepEqual(plateDims('FLAT 75x6'), { kind: 'Flat', thicknessMm: 6, widthMm: 75 });
  assert.deepEqual(plateDims('PLATE 10 X 200'), { kind: 'Plate', thicknessMm: 10, widthMm: 200 });
  assert.equal(plateDims('ISA 50x50x5'), null);
  assert.equal(itemText('FLAT 75x6', 6000), 'Flat 6 mm thick x 75 mm wide x 6,000 mm long');
  assert.equal(itemText('ISA 50x50x5', 6000), 'ISA 50x50x5 x 6,000 mm');
  assert.equal(purchaseSection('Flat 75x6'), 'FLAT 6');
  assert.equal(purchaseSection('ISMC 100'), 'ISMC 100');
});

test('received kg spread over the order + section lines oldest first; excess stays on the last line', () => {
  const lines = [
    { id: 2, orderId: 1, sectionKey: 'ISA50X50X5', wtKg: 500 },
    { id: 1, orderId: 1, sectionKey: 'isa50x50x5', wtKg: 300 },
    { id: 3, orderId: 2, sectionKey: 'ISA50X50X5', wtKg: 100 },
  ];
  const got = allocateReceived(lines, new Map([[recKey(1, 'ISA50X50X5'), 900]]));
  assert.equal(got.get(1), 300);
  assert.equal(got.get(2), 600);
  assert.equal(got.get(3), 0);
  const part = allocateReceived(lines, new Map([[recKey(1, 'ISA50X50X5'), 200]]));
  assert.equal(part.get(1), 200);
  assert.equal(part.get(2), 0);
});

test('auto close within Puja rules: tolerance, cancelled, alternate; else Admin', () => {
  assert.match(autoCloseReason({ orderedQty: 1000, receivedQty: 985, tolPct: 2 })!, /within 2 %/);
  assert.equal(autoCloseReason({ orderedQty: 1000, receivedQty: 950, tolPct: 2 }), null);
  assert.equal(autoCloseReason({ orderedQty: 1000, receivedQty: 1010, tolPct: 2 }), 'Fully received');
  assert.equal(autoCloseReason({ orderedQty: 1000, receivedQty: 0, tolPct: 2, indentCancelled: true }), 'Indent cancelled');
  assert.match(autoCloseReason({ orderedQty: 1000, receivedQty: 0, tolPct: 2, altApproved: true })!, /alternate/);
  assert.equal(autoCloseReason({ orderedQty: 0, receivedQty: 0, tolPct: 2 }), null);
});

test('target price: last PO rate first, else Costing Master', () => {
  assert.deepEqual(targetPrice({ rate: 52.5, date: '2026-11-20', ref: 'PO/101' }, { rate: 50, from: '2026-12-01' }), { rate: 52.5, source: 'Last PO PO/101 2026-11-20' });
  assert.deepEqual(targetPrice(null, { rate: 50, from: '2026-12-01' }), { rate: 50, source: 'Costing Master from 2026-12-01' });
  assert.equal(targetPrice(null, null), null);
});

test('comparative: L1 first, value at qty, % against target', () => {
  const rows = comparative(
    [{ id: 1, item: 'ISA 50x50x5 x 6,000 mm', qtyKg: 1000, qtyNos: 50 }],
    [
      { enquiryLineId: 1, vendorId: 7, vendorName: 'B', rate: 51, rateUnit: 'KG', deliveryDays: 7, remarks: null },
      { enquiryLineId: 1, vendorId: 8, vendorName: 'A', rate: 49.8, rateUnit: 'KG', deliveryDays: 10, remarks: null },
    ],
    new Map([[1, { rate: 50, source: 'x' }]]),
  );
  assert.equal(rows[0].l1!.vendorName, 'A');
  assert.equal(rows[0].quotes[0].rank, 1);
  assert.equal(rows[0].quotes[0].value, 49800);
  assert.equal(rows[0].quotes[0].vsTargetPct, -0.4);
  assert.equal(rows[0].quotes[1].vsTargetPct, 2);
});

test('numbering per financial year', () => {
  assert.equal(fyOf('2026-04-01'), '26-27');
  assert.equal(fyOf('2027-03-31'), '26-27');
  assert.equal(fyOf('2026-03-31'), '25-26');
  assert.equal(annexureNo(7, '2026-12-05'), 'CB/PA/26-27/0007');
  assert.equal(enquiryNo(12, '2026-12-05'), 'CB/PE/26-27/0012');
});

test('pending state and follow-up due', () => {
  assert.equal(pendingState('2026-12-01', '2026-12-05', 2), 'OVERDUE');
  assert.equal(pendingState('2026-12-06', '2026-12-05', 2), 'DUE_SOON');
  assert.equal(pendingState('2026-12-20', '2026-12-05', 2), 'ON_TIME');
  assert.equal(pendingState(null, '2026-12-05', 2), 'NO_DATE');
  assert.equal(followUpDue({ poDate: '2026-12-01', deliveryDate: '2026-12-04', lastNoteOn: null, nextDate: null }, '2026-12-05', 2), true);
  assert.equal(followUpDue({ poDate: '2026-12-01', deliveryDate: '2026-12-04', lastNoteOn: '2026-12-05', nextDate: null }, '2026-12-05', 2), false);
  assert.equal(followUpDue({ poDate: '2026-12-01', deliveryDate: '2026-12-30', lastNoteOn: null, nextDate: null }, '2026-12-05', 2), false);
  assert.equal(followUpDue({ poDate: '2026-12-01', deliveryDate: '2026-12-30', lastNoteOn: null, nextDate: '2026-12-05' }, '2026-12-05', 2), true);
});

test('alternate size weight: same bars and length, new kg/m', () => {
  assert.equal(altWeight(10, 6000, 4.5), 270);
});
