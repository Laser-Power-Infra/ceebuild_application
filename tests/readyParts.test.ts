import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FINISHED_TAG, HOLD_TAG, compareBomRows, cutPieceUse, findBomLine, holdReasonOf, markKey, planReadyLoad, type BomMarkLine } from '../src/lib/factory/readyParts';
import { matchOpenStock, type StockSource, type UncoveredNeed } from '../src/lib/satya/openStock';

const line = (p: Partial<BomMarkLine>): BomMarkLine => ({ bomPieceId: 1, mark: 'B1', section: 'Flat 75x6', sectionKey: 'FLAT75X6', lengthMm: 2920, totalQty: 66, kgPerM: 3.533, boughtOut: false, ...p });

test('cut piece tags: finished = same mark only, hold = never; reason read from the note', () => {
  assert.equal(cutPieceUse(null), 'ANY');
  assert.equal(cutPieceUse(`${FINISHED_TAG} finished part | src`), 'SAME_MARK');
  assert.equal(cutPieceUse(`${HOLD_TAG} cut 50 mm, BOM 65 mm | src`), 'HOLD');
  assert.equal(holdReasonOf(`${HOLD_TAG} cut 50 mm, BOM 65 mm | src`), 'cut 50 mm, BOM 65 mm');
  assert.equal(markKey('G-1 KIT-2'), 'G1KIT2');
});

test('mark found exactly, else by key when unique', () => {
  const ls = [line({ mark: 'A1-KIT', bomPieceId: 1 }), line({ mark: 'A1-KIT2', bomPieceId: 2 })];
  assert.equal(findBomLine('A1-KIT', ls)?.bomPieceId, 1);
  assert.equal(findBomLine('a1 kit2', ls)?.bomPieceId, 2);
  assert.equal(findBomLine('K1', ls), null);
});

test('allocated up to the open qty, rest free + flagged; free / hold / missing / zero rows', () => {
  const ls = [line({ bomPieceId: 1, mark: 'B1', totalQty: 66 }), line({ bomPieceId: 2, mark: 'L2', lengthMm: 65, sectionKey: 'FLAT50X6', kgPerM: 2.355, totalQty: 33 }), line({ bomPieceId: 3, mark: 'MW', sectionKey: null, lengthMm: null, boughtOut: true })];
  const p = planReadyLoad(
    [
      { mark: 'B1', pcs: 70 },
      { mark: 'B1', pcs: 14, free: true, note: 'kept free' },
      { mark: 'L2', pcs: 20, hold: true, actualLengthMm: 50, note: 'cut 50 mm' },
      { mark: 'MW', pcs: 25 },
      { mark: 'XX', pcs: 3 },
      { mark: 'K1', pcs: 0 },
    ],
    ls,
    new Map([['B1', 6]]),
  );
  const b1 = p.rows.filter((r) => r.mark === 'B1');
  assert.deepEqual(b1.map((r) => [r.status, r.pcs]), [['ALLOCATED', 60], ['FREE', 10], ['FREE', 14]]);
  assert.equal(b1[0].kg, Math.round(3.533 * 2920 * 60) / 1000);
  const l2 = p.rows.find((r) => r.mark === 'L2')!;
  assert.equal(l2.status, 'ON_HOLD');
  assert.equal(l2.lengthMm, 50);
  assert.equal(l2.kg, Math.round(2.355 * 50 * 20) / 1000);
  assert.equal(p.rows.find((r) => r.mark === 'MW')!.status, 'NOT_LOADED');
  assert.equal(p.rows.find((r) => r.mark === 'XX')!.status, 'NOT_LOADED');
  assert.equal(p.rows.find((r) => r.mark === 'K1')!.status, 'NOTHING');
  assert.ok(p.flags.some((f) => f.mark === 'B1' && /60 allocated, 10 loaded FREE/.test(f.flag)));
  assert.ok(p.flags.some((f) => f.mark === 'XX'));
  const o = p.open.find((x) => x.mark === 'B1')!;
  assert.deepEqual([o.bomQty, o.doneBefore, o.openBefore, o.allocated, o.openAfter], [66, 6, 60, 60, 0]);
  assert.equal(p.open.find((x) => x.mark === 'L2')!.allocated, 0);
});

test('sheet vs BOM: added, missing and changed fields; section compared by key', () => {
  const key = (s: string | null) => (s ? s.toUpperCase().replace(/[^A-Z0-9X]/g, '').replace('FLAT', 'FLAT') : null);
  const d = compareBomRows(
    [
      { mark: 'B1', member: 'Belting Flat', item: 'Belting – long side', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 2920, qtyPerSet: 2 },
      { mark: 'G-1', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 995, qtyPerSet: 3 },
    ],
    [
      { mark: 'B1', description: 'Belting Flat – Belting – long side', section: 'FLAT 75 X 6', sectionKey: 'FLAT75X6', lengthMm: 2900, qtyPerSet: 2, kgPerM: 3.6 },
      { mark: 'H1', description: 'Gate horizontal', section: 'Flat 75x6', sectionKey: 'FLAT75X6', lengthMm: 995, qtyPerSet: 3, kgPerM: 3.533 },
    ],
    key,
  );
  assert.deepEqual(
    d.map((x) => `${x.mark}:${x.change}:${x.field}`),
    ['B1:CHANGED:length mm', 'B1:CHANGED:kg/m', 'G-1:ADDED in sheet:whole line', 'H1:MISSING in sheet:whole line'],
  );
});

test('open stock match: finished parts only for the same mark + length, hold pieces never', () => {
  const need = (p: Partial<UncoveredNeed>): UncoveredNeed => ({ orderId: 1, poNumber: 'P', bomPieceId: 1, markNo: 'B2', sectionKey: 'FLAT75X6', grade: null, cutLengthMm: 1870, openPcs: 5, unitWtKg: 1, partCode: null, priorityRank: 2, due: null, ...p });
  const src = (p: Partial<StockSource>): StockSource => ({ kind: 'CUT_PIECE', id: 1, sectionKey: 'FLAT75X6', grade: null, lengthMm: 2920, nos: 14, markNo: 'B1', use: 'SAME_MARK', ...p });
  assert.equal(matchOpenStock([src({})], [need({})], { allowanceMm: 5, sameGrade: false }).length, 0, 'finished B1 never re-cut to B2');
  assert.equal(matchOpenStock([src({ use: 'ANY' })], [need({})], { allowanceMm: 5, sameGrade: false }).length, 1, 'plain cut piece may be re-cut');
  assert.equal(matchOpenStock([src({})], [need({ markNo: 'B1', cutLengthMm: 2920 })], { allowanceMm: 5, sameGrade: false })[0].pcs, 5);
  assert.equal(matchOpenStock([src({ use: 'HOLD', markNo: 'B1' })], [need({ markNo: 'B1', cutLengthMm: 2920 })], { allowanceMm: 5, sameGrade: false }).length, 0);
});
