import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateZinc, autoRowsDiffer, defaultZincLine, liveZincLines, pickLotZincRatio, type ContractZincLine } from '../src/lib/registers/zincMap';
import { galvaniserBalances, lotFigures } from '../src/lib/registers/galvLots';
import { zincWithGalvaniser } from '../src/lib/stores/zincNorm';

// Zinc issued -> lots (Puja 09-12-2026): ratio pick per lot and FIFO allocation.

const L = (item: string, zincPct: number | null, effectiveFrom = '2026-12-01', spec: 'IS' | 'CS' | null = 'IS', validTo: string | null = null): ContractZincLine => ({ item, spec, zincPct, effectiveFrom, validTo });
const base = { date: '2026-12-05', decided: null, items: [], typedPct: null, master: null };

test('ratio: decided on the lot wins over the contract', () => {
  const r = pickLotZincRatio({ ...base, decided: { pct: 9, reason: 'trial lot, agreed with Sinha', by: 'Puja' }, lines: [L('Flat 5-10 mm', 6)] });
  assert.equal(r.pct, 9);
  assert.equal(r.source, 'LOT_DECIDED');
  assert.match(r.label, /trial lot/);
});

test('ratio: contract item line of the lot items, weighted by kg', () => {
  const lines = [L('Flat 5-10 mm', 6), L('Flat clamp 3 mm', 10), L('Pipe 40 NB', 12)];
  const one = pickLotZincRatio({ ...base, lines, items: [{ text: 'FLAT 50x6', kg: 1000 }] });
  assert.equal(one.pct, 6);
  assert.equal(one.source, 'CONTRACT_ITEM');
  const mixed = pickLotZincRatio({ ...base, lines, items: [{ text: 'FLAT 50x6', kg: 750 }, { text: 'FLAT 25x3', kg: 250 }] });
  assert.equal(mixed.pct, 7); // 6 × 0.75 + 10 × 0.25
  assert.match(mixed.label, /weighted by kg/);
});

test('ratio: default line when the lot items are not known or have no line', () => {
  const lines = [L('Flat 5-10 mm', 6), L('Flat clamp 3 mm', 10)];
  const unknown = pickLotZincRatio({ ...base, lines, items: [{ text: 'misc', kg: 10 }] });
  assert.equal(unknown.source, 'CONTRACT_DEFAULT');
  assert.equal(unknown.pct, 6); // structural line
  assert.match(String(unknown.note), /not known/);
  const pipe = pickLotZincRatio({ ...base, lines, items: [{ text: 'PIPE 40 NB', kg: 100 }] });
  assert.equal(pipe.source, 'CONTRACT_DEFAULT');
  const generic = pickLotZincRatio({ ...base, lines: [...lines, L('All items', 8)], items: [] });
  assert.equal(generic.pct, 8);
  assert.equal(defaultZincLine([L('Pipe', 12), L('Flat clamp 3 mm', 10)]).pct, null);
});

test('ratio: effective date on the OUT date, IS lines preferred, then stored % and Costing Master', () => {
  const lines = [L('Flat 5-10 mm', 6, '2026-11-01'), L('Flat 5-10 mm', 7, '2026-12-10'), L('Flat 5-10 mm', 4, '2026-11-01', 'CS')];
  assert.equal(pickLotZincRatio({ ...base, lines, items: [{ text: 'FLAT 50x6', kg: 1 }] }).pct, 6);
  assert.equal(pickLotZincRatio({ ...base, date: '2026-12-12', lines, items: [{ text: 'FLAT 50x6', kg: 1 }] }).pct, 7);
  assert.equal(liveZincLines(lines, '2026-12-05').length, 1);
  const expired = [L('Flat 5-10 mm', 6, '2026-11-01', 'IS', '2026-11-30')];
  const typed = pickLotZincRatio({ ...base, lines: expired, typedPct: 5.5 });
  assert.equal(typed.source, 'LOT_TYPED');
  assert.equal(typed.pct, 5.5);
  const master = pickLotZincRatio({ ...base, lines: [], master: { pct: 4, note: null } });
  assert.equal(master.source, 'MASTER');
  const none = pickLotZincRatio({ ...base, lines: [], master: { pct: null, note: 'Contract zinc % not in Costing Master (GALV_ZINC_PCT)' } });
  assert.equal(none.pct, null);
  assert.match(String(none.note), /not in Costing Master/);
});

test('FIFO: oldest OUT first, each lot up to required, rest = advance', () => {
  const r = allocateZinc(
    [
      { id: 1, date: '2026-12-01', kg: 100, lotId: null },
      { id: 2, date: '2026-12-03', kg: 50, lotId: null },
    ],
    [
      { id: 11, date: '2026-12-02', requiredKg: 60 },
      { id: 10, date: '2026-11-30', requiredKg: 40 },
      { id: 12, date: '2026-12-04', requiredKg: 30 },
    ],
  );
  assert.deepEqual(
    r.allocations.map((a) => [a.issueId, a.lotId, a.kg]),
    [
      [1, 10, 40],
      [1, 11, 60],
      [2, 12, 30],
    ],
  );
  assert.equal(r.advanceKg, 20);
  assert.equal(r.dueKg, 0);
  assert.equal(r.issues.get(2)!.advanceKg, 20);
  assert.equal(r.lots.get(12)!.shortKg, 0);
});

test('FIFO: a new lot takes the advance; short when not enough zinc', () => {
  const r = allocateZinc([{ id: 1, date: '2026-12-01', kg: 50, lotId: null }], [
    { id: 10, date: '2026-12-05', requiredKg: 30 },
    { id: 11, date: '2026-12-06', requiredKg: 40 },
  ]);
  assert.equal(r.lots.get(10)!.mappedKg, 30);
  assert.equal(r.lots.get(11)!.mappedKg, 20);
  assert.equal(r.lots.get(11)!.shortKg, 20);
  assert.equal(r.dueKg, 20);
  assert.equal(r.advanceKg, 0);
});

test('named lot first, MANUAL kept, lots without ratio skipped', () => {
  const r = allocateZinc(
    [
      { id: 1, date: '2026-12-01', kg: 100, lotId: null },
      { id: 2, date: '2026-12-02', kg: 30, lotId: 12 },
    ],
    [
      { id: 10, date: '2026-11-30', requiredKg: 50 },
      { id: 11, date: '2026-12-01', requiredKg: null },
      { id: 12, date: '2026-12-02', requiredKg: 40 },
    ],
    [{ issueId: 1, lotId: 12, kg: 5 }],
  );
  const get = (i: number, l: number, b: string) => r.allocations.find((a) => a.issueId === i && a.lotId === l && a.basis === b)?.kg;
  assert.equal(get(1, 12, 'MANUAL'), 5);
  assert.equal(get(2, 12, 'AUTO'), 30); // the lot the issue names
  assert.equal(get(1, 10, 'AUTO'), 50);
  assert.equal(get(1, 12, 'AUTO'), 5); // 40 − 5 manual − 30 named
  assert.equal(r.lots.get(11)!.mappedKg, 0);
  assert.equal(r.lotsWithoutRatio, 1);
  assert.equal(r.advanceKg, 40); // 100 − 5 − 50 − 5
});

test('zinc returned reduces the advance first', () => {
  const r = allocateZinc(
    [
      { id: 1, date: '2026-12-01', kg: 100, lotId: null },
      { id: 2, date: '2026-12-05', kg: -30, lotId: null },
    ],
    [{ id: 10, date: '2026-12-01', requiredKg: 60 }],
  );
  assert.equal(r.lots.get(10)!.mappedKg, 60);
  assert.equal(r.advanceKg, 10);
  assert.equal(r.issuedKg, 70);
  assert.equal(r.returnExcessKg, 0);
});

test('stored AUTO rows vs now; balances and zinc lying use the mapping', () => {
  const r = allocateZinc([{ id: 1, date: '2026-12-01', kg: 100, lotId: null }], [{ id: 10, date: '2026-12-01', requiredKg: 60 }]);
  assert.equal(autoRowsDiffer([{ issueId: 1, lotId: 10, kg: 60 }], r.allocations), false);
  assert.equal(autoRowsDiffer([{ issueId: 1, lotId: 10, kg: 50 }], r.allocations), true);
  const b = galvaniserBalances(
    [{ partyId: 1, party: 'Sinha', figures: lotFigures(1000, 6, []) }],
    [{ partyId: 1, kg: 100, rate: null }],
    new Map(),
    new Map([[1, { mappedKg: r.mappedKg, advanceKg: r.advanceKg, dueKg: r.dueKg }]]),
  )[0];
  assert.equal(b.zincRequiredKg, 60);
  assert.equal(b.zincMappedKg, 60);
  assert.equal(b.zincAdvanceKg, 40);
  assert.equal(b.zincDueKg, 0);
  assert.deepEqual(zincWithGalvaniser(b), { lyingKg: 40, dueKg: 0 });
});
