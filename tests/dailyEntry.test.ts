import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bomCandidates, isEntrySource, machineDayTotals, markProgress, matchManual, normMarkNo, unitWeightKg, type BomLine } from '../src/lib/planning/dailyEntry';
import { autoSplit } from '../src/lib/planning/autoMap';
import { checkPieces, isBoughtOut } from '../src/lib/bom/checks';
import { can, canSeeNav, pathCapability, PRODUCTION_HOME, rolesWith } from '../src/lib/auth/permissions';

const line = (o: Partial<BomLine>): BomLine => ({
  id: 1,
  markNo: '4P-24',
  description: 'Equal angle 75 x 75 x 6 mm, 150 mm',
  sectionKey: 'ISA75X75X6',
  section: 'L 75x75x6',
  lengthMm: 150,
  qty: 20,
  kgPerM: 6.8,
  unitWtKg: 1.02,
  drawingNo: null,
  boughtOut: false,
  ...o,
});
const ORDER = { orderId: 5, poNumber: '42008150', client: 'LCC Engineering Pvt Ltd', projectRef: 'CHELLIGADA', state: 'Odisha', deliveryDue: null };

test('manual entry maps to the BOM mark (exact, or unique assembly-prefixed mark) at the same length', () => {
  const lines = [line({ id: 1, markNo: '4P-24' }), line({ id: 2, markNo: '4P-25', lengthMm: 200, qty: 12 }), line({ id: 3, markNo: '8P-18', lengthMm: 200, qty: 8 })];
  assert.equal(matchManual('4p-24', 150, lines).line?.id, 1);
  assert.equal(matchManual(' 25 ', 200, lines).line?.id, 2); // typed without the assembly prefix
  const wrongLen = matchManual('4P-24', 160, lines);
  assert.equal(wrongLen.line, null);
  assert.match(wrongLen.note, /BOM length 150/);
  assert.match(matchManual('99', 200, lines).note, /not in the BOM/);
  // Two BOM lines of the same suffix and length: never guessed.
  const amb = matchManual('18', 200, [...lines, line({ id: 4, markNo: '4P-18', lengthMm: 200 })]);
  assert.equal(amb.line, null);
  assert.match(amb.note, /matches 2 BOM lines/);
});

test('bought-out lines are never matched, planned or flagged for a missing section', () => {
  const bo = line({ id: 9, markNo: 'BO-1', sectionKey: null, section: null, lengthMm: null, qty: 114, boughtOut: true });
  assert.equal(matchManual('BO-1', 0, [bo]).line, null);
  assert.ok(isBoughtOut({ Category: 'BOUGHT-OUT' }));
  assert.ok(isBoughtOut({ category: 'Bought out' }));
  assert.ok(!isBoughtOut({ Category: 'FABRICATED' }));
  assert.ok(!isBoughtOut(null));
  const master = new Map([['ISA75X75X6', { kgPerM: 6.8, approved: true }]]);
  const base = { markNo: 'X', lengthMm: null, qtyPerSet: null, sets: null, totalQty: 10, kgPerM: null, unitWtKg: null };
  const [f1, f2] = checkPieces([{ ...base, sectionKey: null, raw: { Category: 'BOUGHT-OUT' } }, { ...base, markNo: 'Y', sectionKey: null }], master);
  assert.equal(f1.flagSection, false);
  assert.equal(f2.flagSection, true);
});

test('BOM candidates: one length, several marks -> split in BOM order, balance after entered pieces', () => {
  const lines = [
    line({ id: 11, markNo: '8P-18', lengthMm: 200, qty: 8 }),
    line({ id: 12, markNo: '8P-18A', lengthMm: 200, qty: 8 }),
    line({ id: 13, markNo: '8P-19', lengthMm: 200, qty: 8 }),
    line({ id: 14, markNo: '4P-24', lengthMm: 150, qty: 20 }),
  ];
  const cands = bomCandidates(lines, 'ISA75X75X6', 200, new Map([['8P-18', 6]]), ORDER);
  assert.deepEqual(cands.map((c) => [c.markNo, c.pending, c.jobLineId]), [['8P-18', 2, -11], ['8P-18A', 8, -12], ['8P-19', 8, -13]]);
  assert.equal(cands[0].client, 'LCC Engineering Pvt Ltd');
  const r = autoSplit(cands, 12);
  assert.deepEqual(r.split.map((s) => s.pieces), [2, 8, 2]);
  assert.equal(r.excess, 0);
  assert.equal(autoSplit(cands, 20).excess, 2);
});

test('weights, totals per machine per day, done vs pending per mark', () => {
  assert.equal(unitWeightKg(150, 6.8), 1.02);
  assert.equal(unitWeightKg(150, 6.8, 1.1), 1.1);
  assert.equal(unitWeightKg(150, null), null);
  const t = machineDayTotals([
    { date: '2026-11-30', machineCode: 'UP-1', pieces: 20, kg: 20.4 },
    { date: '2026-11-30', machineCode: 'UP-1', pieces: 12, kg: 16.32 },
    { date: '2026-11-30', machineCode: 'SH1', pieces: 4, kg: null },
    { date: '2026-11-29', machineCode: 'UP-1', pieces: 1, kg: 1 },
  ]);
  assert.deepEqual(t.map((x) => [x.date, x.machineCode, x.entries, x.pieces, x.mt, x.kgMissing]), [
    ['2026-11-30', 'SH1', 1, 4, 0, true],
    ['2026-11-30', 'UP-1', 2, 32, 0.037, false],
    ['2026-11-29', 'UP-1', 1, 1, 0.001, false],
  ]);
  const p = markProgress([line({ markNo: '4P-24', qty: 20 }), line({ id: 2, markNo: 'BO-1', boughtOut: true })], new Map([['4P-24', 12]]), new Map());
  assert.deepEqual(p.map((x) => [x.markNo, x.required, x.done, x.pending]), [['4P-24', 20, 12, 8]]);
  assert.equal(normMarkNo(' 4p - 24 '), '4P-24');
  assert.ok(isEntrySource('OLD_STOCK') && !isEntrySource('x'));
});

test('Satya (Production): daily entry, job cards, cutting plan, drawings, inspection call; no money', () => {
  assert.equal(PRODUCTION_HOME, '/receive'); // user 04-12-2026: material received first (was /plan)
  assert.equal(pathCapability('/receive'), 'receipt.edit'); // App Preview 03-12-2026 (was /factory/summary, template SAT-01)
  for (const p of ['/production/daily', '/production', '/planning/receipt', '/planning/store-stock', '/planning/production', '/admin/drawings', '/job-card/3', '/api/production/daily/export']) {
    const cap = pathCapability(p);
    assert.ok(!cap || can('Production', cap), p);
  }
  for (const k of ['production-daily', 'production', 'rm-receipt', 'store-stock', 'production-plan', 'drawings', 'part-codes']) assert.ok(canSeeNav('Production', k), k);
  for (const cap of ['production.edit', 'stock.edit', 'inspectionCall.raise'] as const) assert.ok(rolesWith(cap).includes('Production'), cap);
  for (const cap of ['money.view', 'costing.view', 'dockets.view', 'billing.view', 'po.view'] as const) assert.ok(!can('Production', cap), cap);
  for (const p of ['/costing/enquiries', '/admin/costing', '/billing', '/', '/dockets']) assert.ok(!can('Production', pathCapability(p)!), p);
});
