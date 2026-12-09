import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SALE_ITEM_RAW_KEY, SALE_ITEM_WT_KEY, saleItemsToPack, saleItemUnitKg, saleMarkTags, saleUnitOfText, splitSaleItems, structureKg } from '../src/lib/bom/saleItems';
import { parseMaxLenMm, parseSaleCategoryInput, parseTerms, saleCategoryCode } from '../src/lib/bom/saleItemAdmin';
import { bomMarks, evaluateChecklist } from '../src/lib/inspection/core';
import { callTotals } from '../src/lib/inspection/callLetter';
import { buildPackingLines, packingTotals } from '../src/lib/packing';

const TAG = 'Sale item – not part of fabricated structure (per set) – "STAY SET" in the description (Stay set)';

test('sale-item marks from the BOM tag; unit from the tag text', () => {
  const m = saleMarkTags([
    { markNo: 'v1', raw: { Category: 'Fab' } },
    { markNo: ' ss-1 ', raw: { [SALE_ITEM_RAW_KEY]: TAG } },
    { markNo: null, raw: { [SALE_ITEM_RAW_KEY]: TAG } },
  ]);
  assert.deepEqual([...m.keys()], ['SS-1']);
  assert.equal(saleUnitOfText(TAG), 'SET');
  assert.equal(saleUnitOfText('Sale item – … (per nos) – x'), 'NOS');
  assert.equal(saleItemUnitKg({ [SALE_ITEM_WT_KEY]: 50 }, 4), 12.5);
  assert.equal(saleItemUnitKg({}, 4), null);
});

test('split and structure kg leave sale items out', () => {
  const rows = [{ m: 'A', kg: 10, s: null }, { m: 'SS', kg: 99, s: TAG }, { m: 'B', kg: 5, s: null }];
  const { structure, saleItems } = splitSaleItems(rows, (r) => r.s);
  assert.deepEqual(structure.map((r) => r.m), ['A', 'B']);
  assert.deepEqual(saleItems.map((r) => r.m), ['SS']);
  assert.equal(structureKg(rows, (r) => r.kg, (r) => r.s), 15);
});

test('inspection: sale-item mark keeps its tag, never in BOM kg; checklist skips it for stage / galvanising', () => {
  const bom = bomMarks([
    { markNo: 'v1', section: '50X6', sectionKey: '50X6', lengthMm: 500, totalQty: 10, unitWtKg: 1, kgPerM: null, totalWtKg: 10 },
    { markNo: 'ss-1', section: null, sectionKey: null, lengthMm: null, totalQty: 4, unitWtKg: null, kgPerM: null, totalWtKg: 0, raw: { [SALE_ITEM_RAW_KEY]: TAG, [SALE_ITEM_WT_KEY]: 48 } },
  ]);
  const ss = bom.find((b) => b.markNo === 'SS-1')!;
  assert.equal(ss.saleItem, TAG);
  assert.equal(ss.bomKg, 0);
  assert.equal(ss.unitWtKg, 12);
  assert.equal(bom.find((b) => b.markNo === 'V1')!.saleItem, undefined);

  const items = evaluateChecklist({
    lines: [
      { markNo: 'V1', inspQty: 10, drawingNo: 'D1', sectionKey: '50X6' },
      { markNo: 'SS-1', inspQty: 4, drawingNo: 'D1', sectionKey: null, saleItem: true },
    ],
    orderDrawingApproved: true,
    stageAccepted: new Map([['V1', 10]]),
    galvanised: new Map([['V1', 10]]),
    rmLots: [{ sectionKey: '50X6', heatNo: 'H1' }],
    checkQap: true,
    checkCalibration: true,
    calibrationValidTill: '2027-01-01',
    checkPacking: true,
    today: '2026-12-09',
  });
  for (const k of ['stage', 'heat', 'galv']) assert.equal(items.find((c) => c.key === k)!.ok, true, k);
  assert.match(items.find((c) => c.key === 'stage')!.detail, /SS-1 not checked here/);

  const t = callTotals([
    { drawingNo: null, drawingRev: null, markNo: 'V1', rmType: null, section: null, lengthMm: null, unitWtKg: 1, bomQty: 10, bomKg: 10, inspQty: 10, inspKg: 10 },
    { drawingNo: null, drawingRev: null, markNo: 'SS-1', rmType: null, section: null, lengthMm: null, unitWtKg: 12, bomQty: 4, bomKg: 0, inspQty: 4, inspKg: 48, saleItem: true },
  ]);
  assert.equal(t.inspKg, 10);
  assert.equal(t.inspQty, 14);
});

test('packing: sale items after the structure, no zinc, outside the structure kg', () => {
  const lines = buildPackingLines(
    [
      { markNo: 'SS-1', unitWtKg: 12, pieces: 4, saleItem: TAG },
      { markNo: 'V1', unitWtKg: 1, pieces: 10 },
    ],
    10,
  );
  assert.deepEqual(lines.map((l) => l.markNo), ['V1', 'SS-1']);
  assert.equal(lines[1].galvKg, null);
  assert.equal(lines[1].blackKg, 48);
  const t = packingTotals(lines);
  assert.equal(t.blackKg, 10);
  assert.equal(t.galvKg, 11);
  assert.equal(t.pieces, 14);
  assert.equal(t.saleItemLines, 1);
  assert.equal(t.saleItemPieces, 4);
  assert.equal(t.saleItemKg, 48);
  assert.equal(t.missingWeight, 0);
});

test('DI / dispatch list takes sale items at BOM qty less what was packed, without inspection', () => {
  const bom = [
    { markNo: 'SS-1', qty: 10, tag: TAG },
    { markNo: 'GP-1', qty: 3, tag: TAG },
    { markNo: 'DB-1', qty: 2, tag: TAG },
  ];
  const out = saleItemsToPack(bom, [{ markNo: 'ss-1', pieces: 4 }, { markNo: 'GP-1', pieces: 3 }], new Set(['DB-1']));
  assert.deepEqual(out.map((o) => [o.markNo, o.pieces]), [['SS-1', 6]]);
  assert.equal(out[0].saleItem, TAG);
});

test('admin form: terms, unit, code and length checks', () => {
  assert.deepEqual(parseTerms('gi pipe; G.I. pipe, GI  PIPE\nearthing pipe'), ['GI PIPE', 'EARTHING PIPE']);
  const ok = parseSaleCategoryInput({ label: ' Earthing  strip ', terms: 'earthing strip; earth strip', unit: 'nos' });
  assert.deepEqual(ok, { label: 'Earthing strip', terms: ['EARTHING STRIP', 'EARTH STRIP'], unit: 'NOS' });
  assert.ok('error' in parseSaleCategoryInput({ label: 'X', terms: 'a', unit: 'NOS' }));
  assert.ok('error' in parseSaleCategoryInput({ label: 'Strip', terms: ' ; ', unit: 'NOS' }));
  assert.ok('error' in parseSaleCategoryInput({ label: 'Strip', terms: 'STRIP', unit: 'KG' }));
  assert.equal(saleCategoryCode('Danger board / plate'), 'DANGER_BOARD_PLATE');
  assert.equal(parseMaxLenMm(''), 0);
  assert.equal(parseMaxLenMm('6000'), 6000);
  assert.ok(typeof parseMaxLenMm('-1') === 'object');
  assert.ok(typeof parseMaxLenMm('6.5') === 'object');
});
