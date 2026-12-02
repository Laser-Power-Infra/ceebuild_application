import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erpItemKey, erpLineStatus, linkErpIndent } from '../src/lib/rm/erpLink';
import { allItemsDate, currentStep, stepDays } from '../src/lib/enquiry/tracker';
import { abnormalTrips, deriveLanes, tripKey, type FoRow } from '../src/lib/freight/lanes';
import { freightChanges, freightChangeText } from '../src/lib/freight/review';
import { truckLanesOn, type RateRow } from '../src/lib/costing/calc';

test('ERP indent link: family match, PO / GRN balances, status, overdue', () => {
  assert.equal(erpItemKey('MS FLAT'), 'FLAT');
  assert.equal(erpItemKey('M.S. ANGLE'), 'ANGLE');
  assert.equal(erpItemKey('Flat Cutting upper & Lower blade set'), 'FLATCUTTINGUPPER&LOWERBLADESET');
  assert.equal(erpLineStatus(100, 0, 0), 'PO_PENDING');
  assert.equal(erpLineStatus(100, 60, 0), 'PART_PO');
  assert.equal(erpLineStatus(100, 100, 0), 'GRN_PENDING');
  assert.equal(erpLineStatus(100, 100, 40), 'PART_GRN');
  assert.equal(erpLineStatus(100, 100, 100), 'RECEIVED');
  const rows = linkErpIndent(
    [
      { sectionKey: 'FLAT50X6', sectionLabel: 'Flat 50x6', wtKg: 1200 },
      { sectionKey: 'FLAT65X8', sectionLabel: 'Flat 65x8', wtKg: 800 },
      { sectionKey: 'ISA50X50X5', sectionLabel: 'Angle 50x50x5', wtKg: 500 },
    ],
    [
      { itemName: 'MS FLAT', uom: 'KG', indentQty: 2000, poQty: 2000, balToPo: 0, requireDate: '2026-11-20' },
      { itemName: 'MS ANGLE', uom: 'KG', indentQty: 500, poQty: 0, balToPo: 500, requireDate: '2026-12-10' },
    ],
    [{ poNo: 'CB-PO/1/2026-27', itemName: 'MS FLAT', poQty: 2000, grnQty: 1500 }],
    '2026-12-02',
  );
  assert.deepEqual(rows[0].sections, ['Flat 50x6', 'Flat 65x8']);
  assert.equal(rows[0].rmKg, 2000);
  assert.equal(rows[0].balToGrn, 500);
  assert.equal(rows[0].status, 'PART_GRN');
  assert.equal(rows[0].overdue, true);
  assert.equal(rows[1].status, 'PO_PENDING');
  assert.equal(rows[1].balToPo, 500);
  assert.equal(rows[1].overdue, false);
});

test('enquiry tracker: step reached when all items reached it; days in each step', () => {
  assert.equal(allItemsDate([1, 2], [{ itemId: 1, at: '2026-11-20' }, { itemId: 2, at: '2026-11-22' }, { itemId: 2, at: '2026-11-25' }]), '2026-11-22');
  assert.equal(allItemsDate([1, 2], [{ itemId: 1, at: '2026-11-20' }]), null);
  const d = { received: '2026-11-18', docket: '2026-11-19', bom: '2026-11-24', costed: null, approved: null, sent: null };
  const days = stepDays(d, '2026-12-02');
  assert.equal(days.received, 1);
  assert.equal(days.docket, 5);
  assert.equal(days.bom, 8);
  assert.equal(days.costed, null);
  assert.equal(currentStep(d), 'bom');
});

const fo = (foNo: string, date: string, rate: number, vehicleType = 'TRUCK 16 MT'): FoRow => ({ foNo, truckNo: 'WB01', fromLoc: 'DHULAGARH', toLoc: 'JAMUI', toPin: '811307', vehicleType, date, tripRate: rate });

test('abnormal freight: outliers listed; an approved trip is used in the lane rate again', () => {
  const rows = [fo('A', '2026-11-01', 30000), fo('B', '2026-10-01', 31000), fo('C', '2026-09-01', 29000), fo('D', '2026-11-20', 90000)];
  const ab = abnormalTrips(rows, '2026-12-01');
  assert.equal(ab.length, 1);
  assert.equal(ab[0].tripRate, 90000);
  assert.equal(ab[0].key, tripKey(rows[3]));
  assert.ok(ab[0].deviationPct > 100);
  const lane = deriveLanes(rows, '2026-12-01')[0];
  assert.equal(lane.tripRate, 31000);
  assert.equal(lane.outliers, 1);
  const kept = deriveLanes(rows, '2026-12-01', undefined, new Set([ab[0].key]))[0];
  assert.equal(kept.tripRate, 90000);
  assert.equal(kept.outliers, 0);
});

const rr = (id: number, subject: string, value: number, effectiveFrom: string, extra: Partial<RateRow> = {}): RateRow => ({ id, kind: 'FREIGHT_LANE', subject, value, unit: 'Rs/trip', effectiveFrom, ...extra });

test('Admin lane override wins while valid, then expires; changed rate flagged "re-cost?"', () => {
  const rates = [rr(1, 'BIHAR|16', 31000, '2026-11-01'), rr(2, 'BIHAR|16', 35000, '2026-11-25', { rateType: 'OVERRIDE', validTo: '2026-12-10' })];
  assert.equal(truckLanesOn(rates, 'Bihar', '2026-12-01')[0].value, 35000);
  assert.equal(truckLanesOn(rates, 'Bihar', '2026-12-11')[0].value, 31000);
  assert.equal(truckLanesOn(rates, 'Bihar', '2026-11-20')[0].value, 31000);
  const ch = freightChanges([{ kind: 'FREIGHT_LANE', subject: 'BIHAR|16', value: 31000, unit: 'Rs/trip' }], rates, '2026-12-01');
  assert.equal(ch.length, 1);
  assert.equal(ch[0].newRate, 35000);
  assert.match(freightChangeText(ch) ?? '', /Freight rate changed – re-cost\? BIHAR\|16: Rs 31,000 -> Rs 35,000/);
  assert.equal(freightChanges([{ kind: 'FREIGHT_LANE', subject: 'BIHAR|16', value: 31000, unit: 'Rs/trip' }], rates, '2026-12-11').length, 0);
});
