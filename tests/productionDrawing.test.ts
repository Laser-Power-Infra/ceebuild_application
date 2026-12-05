import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureLabel, featureOps, markingSpot, type PartFeature } from '../src/lib/drawingmap/partLayout';
import { renderGeneratedDrawingPdf, type PartDrawingModel } from '../src/lib/fabdrawing/partAssembly';

test('production drawing: feature callouts and shop operations', () => {
  const slot: PartFeature = { kind: 'SLOT', positionMm: 50, sizeMm: 18, lengthMm: 40 };
  const notch: PartFeature = { kind: 'NOTCH', positionMm: 0, sizeMm: 20, lengthMm: 30, note: 'end A' };
  const weld: PartFeature = { kind: 'WELD', positionMm: null, sizeMm: 6, lengthMm: 50, weldType: 'FILLET', weldPitchMm: 150 };
  assert.equal(featureLabel(slot), 'SLOT 18 x 40');
  assert.equal(featureLabel(notch), 'NOTCH 20 x 30 – end A');
  assert.equal(featureLabel(weld), 'FILLET WELD 6 x 50 @ 150 c/c');
  assert.deepEqual(featureOps([slot, weld]), ['Punch / cut SLOT 18 x 40 at 50 mm from end A', 'Weld: FILLET WELD 6 x 50 @ 150 c/c']);
});

test('marking spot sits in the longest clear stretch', () => {
  assert.equal(markingSpot(1000, [50, 100, 950]), 525);
  assert.equal(markingSpot(1000, []), 500);
  assert.equal(markingSpot(null, [10]), null);
});

test('production drawing renders with holes, slots, notches, welds and marking', async () => {
  const model: PartDrawingModel = {
    kind: 'PART',
    ref: { drawingNo: 'CB/T/P-SC1', rev: 0, status: 'DRAFT' },
    ctx: { company: 'Ceebuild', poNumber: 'PO-1', client: null, projectRef: null, state: null, parent: { drawingNo: 'A-1', revision: '0', approvalRef: null }, finish: 'HDG', date: '2026-12-05', preparedBy: 'test' },
    mark: 'SC-1',
    member: 'Stay',
    item: 'Test item',
    section: 'ISA 50x50x6',
    lengthMm: 1200,
    qtyPerSet: 2,
    sets: 10,
    totalQty: 20,
    unitWtKg: 5.4,
    operations: ['Cut 1200'],
    basis: 'test',
    toConfirm: [],
    assemblyDrawingNo: 'AD-1',
    holes: [{ diaMm: 18, positionMm: 50 }, { diaMm: 18, positionMm: 1150 }],
    bends: [],
    features: [
      { kind: 'SLOT', positionMm: 600, sizeMm: 18, lengthMm: 40 },
      { kind: 'NOTCH', positionMm: 20, sizeMm: 10, lengthMm: 25 },
      { kind: 'WELD', positionMm: 300, sizeMm: 6, lengthMm: 50 },
    ],
    partCode: 'P-0231',
  } as PartDrawingModel;
  const pdf = await renderGeneratedDrawingPdf(model);
  assert.ok(pdf.length > 1000);
});
