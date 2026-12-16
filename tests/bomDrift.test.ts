import test from 'node:test';
import assert from 'node:assert/strict';
import { bomDrift, type DriftPiece } from '../src/lib/rm/bomDrift';

const p = (markNo: string, sectionKey: string, lengthMm: number | null, qty: number | null, kgPerM: number | null): DriftPiece => ({ markNo, sectionKey, lengthMm, qty, kgPerM });

// KESCo N926Y-00023: IND-26-2 (12-12-2026) against the BOM corrected on 15-12-2026.
const indentBom = [p('1-FCA-1', 'ISA40X40X5', 2800, 1310, 3), p('1-FCV-1', 'FLAT40X5', 2350, 6812, 1.57), p('1-FCV-2', 'FLAT40X5', 2200, 786, 1.57), p('1-FCH-2', 'FLAT50X6', 2000, 786, 2.36), p('3-FCV-1', 'FLAT40X5', 2350, 3840, 1.57)];
const latest = [p('1-FCA-1', 'ISA 40X40X5', 2800, 2096, 3), p('1-FCV-1', 'FLAT40X5', 2350, 4716, 1.57), p('1-FCH-2', 'FLAT50X6', 1940, 786, 2.36), p('1-FHP-1', 'RD16', 168, 524, 1.58), p('3-FCV-1', 'FLAT40X5', 2350, 3840, 1.57)];

test('issued indent against a corrected BOM: short, excess, removed, added and changed marks', () => {
  const by = new Map(bomDrift(indentBom, latest).map((l) => [l.markNo, l]));
  assert.deepEqual([...by.keys()].sort(), ['1-FCA-1', '1-FCH-2', '1-FCV-1', '1-FCV-2', '1-FHP-1']);
  assert.equal(by.get('1-FCA-1')!.kind, 'SHORT');
  assert.equal(by.get('1-FCA-1')!.diffKg, 6602.4);
  assert.equal(by.get('1-FCV-1')!.kind, 'EXCESS');
  assert.equal(by.get('1-FCV-2')!.now, null);
  assert.equal(by.get('1-FHP-1')!.was, null);
  assert.equal(by.get('1-FCH-2')!.kind, 'CHANGED');
});

test('same pieces in another order, case or spacing = no difference', () => {
  assert.deepEqual(bomDrift(indentBom, [...indentBom].reverse().map((x) => ({ ...x, markNo: ` ${x.markNo!.toLowerCase()} ` }))), []);
});

test('a missing length or kg/m gives no kg, never 0', () => {
  assert.equal(bomDrift([p('A', 'X', null, 1, 2)], [p('A', 'X', 100, 2, 2)])[0].diffKg, null);
});

test('biggest weight difference first', () => {
  const d = bomDrift(indentBom, latest);
  assert.equal(d[0].markNo, '1-FCV-1');
});
