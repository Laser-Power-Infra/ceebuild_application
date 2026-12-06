import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erpLineKey, fillPlan, isPbiFooter, pbiCellText, planErpOverlap, planProgressOverlap, progressKey, progressValues, type RegisterNow } from '../src/lib/legacy/pbiOverlap';

test('footer rows and cell text', () => {
  assert.equal(isPbiFooter('Total'), true);
  assert.equal(isPbiFooter('Applied filters:\nBOM Status is OK'), true);
  assert.equal(isPbiFooter('CIND100/25-26'), false);
  // Power BI dates arrive as IST midnight = 18:30 UTC the day before
  assert.equal(pbiCellText(new Date('2025-06-16T18:30:00.000Z')), '2025-06-17');
  assert.equal(pbiCellText(new Date('2025-05-30T06:23:55.000Z')), '2025-05-30 11:53:55');
  assert.equal(pbiCellText(null), '');
  assert.equal(pbiCellText(4513.3), '4513.3');
});

test('ERP rows: same row skipped, same line with other GRN reported, new line loaded', () => {
  const d = (grn: number, qty = 100) => ({ poNo: 'CB-PO/21/2025-26', itemName: 'MS FLAT', uom: 'kg', rate: 44.28, poQty: qty, orderDate: new Date('2025-06-03T00:00:00Z'), grnQty: grn, balToGrn: qty - grn });
  const old = d(50);
  const lines = new Map([[erpLineKey('PO', old), ['GRN 50, bal 50']]]);
  const p = planErpOverlap(
    'PO',
    [
      { row: 1, hash: 'h-same', d: old },
      { row: 2, hash: 'h-new-grn', d: d(80) },
      { row: 3, hash: 'h-other', d: d(10, 200) },
    ],
    new Set(['h-same']),
    lines,
  );
  assert.equal(p.same, 1);
  assert.equal(p.changed.length, 0, 'the line seen as "same" uses up the one existing line');
  assert.deepEqual(p.load.map((x) => x.row), [2, 3]);

  const q = planErpOverlap('PO', [{ row: 1, hash: 'h-new-grn', d: d(80) }], new Set(['h-same']), lines);
  assert.equal(q.changed.length, 1);
  assert.equal(q.changed[0].was, 'GRN 50, bal 50');
  assert.equal(q.load.length, 0);
});

test('Progress lines already in the register are skipped', () => {
  const reg = new Map([[progressKey('CPL0000002', '2', '8 SC-1'), new Set(['AJ24Y-00026'])]]);
  const p = planProgressOverlap(
    [
      { planning: 'CPL0000002', po: 'AJ24Y-00026', bomSl: 2, mark: '8 SC-1' },
      { planning: 'cpl0000002', po: 'X', bomSl: '2', mark: '8SC-1' },
      { planning: 'CPL0000099', po: 'AJ24Y-00026', bomSl: 1, mark: 'A-1' },
    ],
    reg,
  );
  assert.deepEqual(p.load, [2]);
  assert.deepEqual(p.inRegister.map((x) => x.poMatches), [true, false]);
});

test('register completed only where blank / TBC, never over a value', () => {
  const v = progressValues({
    'PLANING NO': 'CPL0000002', 'PARTY PO NO': 'AJ24Y-00026', 'BOM SLNO': 2, 'Drg Mark No': '8 SC-1', 'INDENT NO': 'CIND101/25-26',
    'RM ORDER QTY': 4513.3, 'RM RECEIVED QTY': 4513.3, JOB_ISSUE_DATE: new Date('2025-06-16T18:30:00.000Z'), 'JOB RET(NOS)': 3730, 'JOB RETURNED(KG)': 4513.3,
    'GAL_OUT_FINAL_(NOS)': 3000, 'GAL OUT FINAL QTY(KG)': 3630, 'SEG (NOS)': 3730, 'FINAL DRAWING ATTACH': 'https://x/y.jpg',
  });
  const now: RegisterNow = {
    rmOrderQty: 4500, rmOrderLengthMm: null, rmReceivedQty: null, jobAllocatedDate: null, jobActualReturnDate: null, drawingUrl: null, indentKind: 'NONE',
    processDone: { SEGREGATION: { nos: 3700, kg: null } }, jobWork: { GAL_OUT: { nos: 'TBC', kg: 'TBC' } },
  };
  const f = fillPlan(now, v);
  assert.equal(f.set.rmOrderQty, undefined);
  assert.deepEqual(f.differs.map((d) => d.field).sort(), ['processDone.SEGREGATION', 'rmOrderQty']);
  assert.equal(f.set.rmReceivedQty, 4513.3);
  assert.equal(f.set.jobAllocatedDate, '2025-06-17');
  assert.equal(f.set.indentRaw, 'CIND101/25-26');
  assert.deepEqual(f.set.jobWork?.GAL_OUT, { nos: 3000, kg: 3630 });
  assert.deepEqual(f.set.processDone?.JOB_RETURNED, { nos: 3730, kg: 4513.3 });
  assert.deepEqual(f.set.processDone?.SEGREGATION, { nos: 3700, kg: null }, 'kept');
  assert.equal(f.was.jobWork && JSON.stringify(f.was.jobWork), JSON.stringify({ GAL_OUT: { nos: 'TBC', kg: 'TBC' } }));
});
