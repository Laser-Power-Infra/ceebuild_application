import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGrn, compareLine, dedupeLines, gapCatOf, rateOf, totalsByCat, unitOf, type OurCost } from '../src/lib/legacy/laserPriceGap';
import { TILE_INVENTORY } from '../src/lib/ui/tileInventory';

// Rule 63 (Puja 21-12-2026): Laser market purchases of target items vs our cost; GRN check of Ceebuild's Laser POs.
// Item names as in the Power BI snapshot 09-12-2026 (Bal MC vs contract).

test('target items from the Laser item names', () => {
  assert.equal(gapCatOf('STAY SET(1.8 M X16 MM)'), 'STAY');
  assert.equal(gapCatOf('STAY CLAMP'), 'STAY');
  assert.equal(gapCatOf('GI CHANNEL X-ARM INCLUDING CLAMPS AND BRACES'), 'XARM');
  assert.equal(gapCatOf('TRANSFORMER BED'), 'TFBED');
  assert.equal(gapCatOf('GANTRY STRUCTURES MADE OF LATTICE STRUCTURE'), 'GANTRY');
  assert.equal(gapCatOf('T/F FENCING 3X2.4 MTR. WITH GATE,LATCH, MS ANGLE(40X40X5), MS FLAT(50X6), 75MM GAPPING AS PER TS'), 'FENCING');
  assert.equal(gapCatOf('GI U-CLAMPS FOR SHACKLE INSULATORS'), null, 'insulator hardware is not ours');
  assert.equal(gapCatOf('DEAD END CLAMP(INSULATED) FOR EYE-HOOK'), null);
  assert.equal(gapCatOf('PG CLAMP'), null);
  assert.equal(gapCatOf('9.75 M PSC POLE'), null);
  assert.equal(gapCatOf('GALVANIZED FABRICATED STRUCTURAL MATERIALS'), null, 'not one of the six targets');
  assert.equal(gapCatOf('MS CLAMP FOR POLE'), 'CLAMP');
});

test('units and rates (ORDER VALUE in Rs crore)', () => {
  assert.deepEqual([unitOf('KG').kind, unitOf('KG').toKg, unitOf('MT').toKg, unitOf('SET').kind, unitOf('NOS').label, unitOf('').kind], ['KG', 1, 1000, 'PIECE', 'no.', 'OTHER']);
  assert.equal(rateOf(0.031104, 3840), 81); // GI channel X-arm: Rs 3,11,040 / 3,840 kg
  assert.equal(rateOf(null, 5), null);
  assert.equal(rateOf(0.1, 0), null);
});

const cost: OurCost = { cat: 'XARM', perKg: 70, perUnit: 2100, kgPerUnit: 30, source: 'docket CEE-1', quoteDate: '2026-12-01' };

test('market line against our cost; kg, MT, per set, no costing', () => {
  const kg = compareLine({ vrno: 'N625Y-00023', itemCode: 'MSS011515', itemName: 'GI CHANNEL X-ARM', uom: 'KG', qty: 3840, valueCr: 0.031104, orderId: null }, 'XARM', cost);
  assert.equal(kg.market, true);
  assert.equal(kg.ourRate, 70);
  assert.equal(Math.round(kg.gapPerUnit!), 11);
  assert.equal(Math.round(kg.gapRs!), 11 * 3840);
  const mt = compareLine({ vrno: 'X1', itemCode: null, itemName: 'X-ARM', uom: 'MT', qty: 2, valueCr: 0.016, orderId: 5 }, 'XARM', cost);
  assert.equal(mt.market, false);
  assert.equal(mt.ourRate, 70000);
  assert.equal(mt.ratePerKg, 80);
  const set = compareLine({ vrno: 'X2', itemCode: null, itemName: 'X-ARM SET', uom: 'SET', qty: 10, valueCr: 0.0025, orderId: null }, 'XARM', cost);
  assert.equal(set.ourRate, 2100);
  assert.equal(set.gapRs, 4000);
  const blank = compareLine({ vrno: 'X3', itemCode: null, itemName: 'X-ARM', uom: null, qty: 10, valueCr: 0.0025, orderId: null }, 'XARM', cost);
  assert.equal(blank.gapRs, null);
  assert.match(blank.why, /not comparable/);
  const noCost = compareLine({ vrno: 'X4', itemCode: null, itemName: 'GANTRY', uom: 'MT', qty: 10, valueCr: 0.08, orderId: null }, 'GANTRY', null);
  assert.match(noCost.why, /No Ceebuild costing/);
});

test('a PO line repeated with the unit blank is counted once (the row with the unit)', () => {
  const rows = [
    { vrno: 'A1', itemCode: 'I1', itemName: 'STAY SET', uom: '' },
    { vrno: 'A1', itemCode: 'I1', itemName: 'STAY SET', uom: 'SET' },
    { vrno: 'A1', itemCode: 'I2', itemName: 'STAY SET', uom: '' },
  ];
  const d = dedupeLines(rows);
  assert.equal(d.length, 2);
  assert.equal(d.find((r) => r.itemCode === 'I1')!.uom, 'SET');
});

test('totals per target: market vs Ceebuild, gap only on compared market lines', () => {
  const costs = new Map([['XARM' as const, cost]]);
  const lines = [
    compareLine({ vrno: 'M1', itemCode: null, itemName: 'X-ARM', uom: 'KG', qty: 1000, valueCr: 0.008, orderId: null }, 'XARM', cost),
    compareLine({ vrno: 'M2', itemCode: null, itemName: 'X-ARM', uom: '', qty: 1000, valueCr: 0.008, orderId: null }, 'XARM', cost),
    compareLine({ vrno: 'C1', itemCode: null, itemName: 'X-ARM', uom: 'KG', qty: 1000, valueCr: 0.0075, orderId: 9 }, 'XARM', cost),
  ];
  const t = totalsByCat(lines, costs).find((x) => x.cat === 'XARM')!;
  assert.equal(t.marketLines, 2);
  assert.equal(t.marketValueRs, 160000);
  assert.equal(t.marketKg, 1000);
  assert.equal(t.marketRatePerKg, 80);
  assert.equal(t.ceebuildRatePerKg, 75);
  assert.equal(t.compared, 1);
  assert.equal(t.gapRs, 10000);
});

test('GRN check: kg lines vs what we sent, tolerance from recon settings', () => {
  const base = { orderId: 1, po: 'N926Y-00023', tallyKg: null, appKg: null };
  const ok = checkGrn({ ...base, sentKg: 10000, lines: [{ vrno: 'N926Y-00023', itemName: 'X', uom: 'MT', netDi: 10, grnQty: 9.95, from: 'PO detail' }] }, 1);
  assert.equal(ok.verdict, 'OK');
  assert.equal(ok.grnKg, 9950);
  const short = checkGrn({ ...base, sentKg: 10000, lines: [{ vrno: 'N', itemName: 'X', uom: 'KG', netDi: 10000, grnQty: 6000, from: 'PO detail' }] }, 1);
  assert.equal(short.verdict, 'GRN_SHORT');
  assert.equal(short.diffKg, -4000);
  const excess = checkGrn({ ...base, sentKg: 2000, lines: [{ vrno: 'N', itemName: 'X', uom: 'KG', netDi: 5000, grnQty: 5000, from: 'Pending GRN vs DI' }] }, 1);
  assert.equal(excess.verdict, 'GRN_EXCESS');
  assert.equal(checkGrn({ ...base, sentKg: 0, lines: [{ vrno: 'N', itemName: 'X', uom: 'KG', netDi: 0, grnQty: 0, from: 'PO detail' }] }, 1).verdict, 'NOT_SENT');
  assert.equal(checkGrn({ ...base, sentKg: 500, lines: [{ vrno: 'N', itemName: 'X', uom: 'SET', netDi: 5, grnQty: 5, from: 'PO detail' }] }, 1).verdict, 'NOT_KG');
  assert.equal(checkGrn({ ...base, sentKg: 500, lines: [] }, 1).verdict, 'NO_GRN_DATA');
});

test('tile inventory lists the rule 63 tiles (filter on the same page)', () => {
  const t = TILE_INVENTORY.filter((x) => x.page === '/sales/laser-purchases' && /Price gap|GRN check/.test(x.tile));
  assert.ok(t.length >= 2);
  assert.ok(t.every((x) => x.drill === 'filter'));
});
