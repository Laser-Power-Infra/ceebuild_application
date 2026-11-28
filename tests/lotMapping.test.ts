import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barWaste, mapLots, type DemandPiece } from '../src/lib/planning/lotMapping';

const S = { kerfMm: 0, endAllowanceMm: 0, minOffcutMm: 300, scrapLimitPct: 3 };
const d = (markNo: string, lengthMm: number, qty: number): DemandPiece => ({ orderId: 2, poNumber: '112', markNo, lengthMm, qty });
const lot = (over: Partial<Parameters<typeof mapLots>[0][number]> = {}) => ({
  id: 1,
  sectionKey: 'ISA50X50X6',
  sectionLabel: 'Angle 50x50x6',
  orderedLengthMm: 5820,
  measuredLengthMm: 5790,
  nos: 15,
  kgPerM: 4.5,
  plannedCuts: [1940, 1940, 1940],
  ratePerKg: 49,
  ...over,
});

test('Puja REW example: 5790 x 15 short of 5820 is usable, 2 x 1940 + 1737, 173 mm scrap', () => {
  const r = mapLots([lot()], { ISA50X50X6: [d('909', 1940, 196), d('910', 1737, 478)] }, S);
  const m = r.lots[0];
  assert.equal(m.decision, 'ACCEPTED_REPLANNED');
  assert.equal(m.patterns.length, 1);
  assert.deepEqual(m.patterns[0].cuts.map((c) => c.lengthMm), [1940, 1940, 1737]);
  assert.equal(m.patterns[0].bars, 15);
  assert.equal(m.patterns[0].scrapMm, 173);
  assert.deepEqual(m.lostByLength, [{ lengthMm: 1940, pcs: 15 }]);
  assert.equal(m.piecesGained, 0);
  // debit: 30 mm x 15 x 4.5 kg/m = 2.025 kg
  assert.equal(m.debitKg, 2.025);
  assert.equal(m.debitAmount, 99.23);
});

test('2% limit: planned-first is 2.99% extra scrap, so the best fit over all marks is used', () => {
  const r = mapLots([lot()], { ISA50X50X6: [d('909', 1940, 196), d('910', 1737, 478), d('908', 2234, 196)] }, { ...S, scrapLimitPct: 2 });
  const m = r.lots[0];
  assert.equal(m.decision, 'ACCEPTED_REPLANNED');
  assert.equal(m.method, 'BEST_FIT');
  // 2234 + 1737 + 1737 = 5708 -> scrap 82 mm (1.4%)
  assert.deepEqual(m.patterns[0].cuts.map((c) => c.lengthMm), [2234, 1737, 1737]);
  assert.ok(m.scrapPct <= 2);
});

test('whole lot rejected when nothing fits within the limit, never per bar', () => {
  const r = mapLots([lot()], { ISA50X50X6: [d('909', 1940, 196), d('910', 1737, 478)] }, { ...S, scrapLimitPct: 2 });
  assert.equal(r.lots[0].decision, 'REJECTED');
  assert.equal(r.rejected.length, 1);
  assert.equal(r.rejected[0].nos, 15);
  assert.equal(r.debitNotes.length, 0);
  // Rejected lot takes nothing from the demand: everything is in the shortfall.
  assert.equal(r.shortfall.reduce((a, p) => a + p.qty, 0), 196 + 478);
});

test('no demand for the section -> rejected with the reason', () => {
  const r = mapLots([lot()], { ISA50X50X6: [] }, S);
  assert.equal(r.lots[0].decision, 'REJECTED');
  assert.match(r.lots[0].reason, /no open demand/);
});

test('lot at the ordered length is accepted as planned; admin override is kept', () => {
  const ok = mapLots([lot({ measuredLengthMm: 5830 })], { ISA50X50X6: [d('909', 1940, 45)] }, S);
  assert.equal(ok.lots[0].decision, 'ACCEPTED');
  assert.equal(ok.lots[0].debitKg, 0);
  const ov = mapLots([lot()], { ISA50X50X6: [d('909', 1940, 196), d('910', 1737, 478)] }, { ...S, scrapLimitPct: 2, }).lots[0];
  assert.equal(ov.decision, 'REJECTED');
  const forced = mapLots([lot({ overrideDecision: 'ACCEPTED_REPLANNED' })], { ISA50X50X6: [d('909', 1940, 196), d('910', 1737, 478)] }, { ...S, scrapLimitPct: 2 }).lots[0];
  assert.equal(forced.decision, 'ACCEPTED_REPLANNED');
  assert.equal(forced.autoDecision, 'REJECTED');
});

test('remnant >= 300 mm goes to store, not scrap', () => {
  const w = barWaste(6000, [2500, 2500], { kerfMm: 3, endAllowanceMm: 10, minOffcutMm: 300 });
  assert.equal(w.remnantMm, 6000 - 5003 - 10 - 3);
  assert.equal(w.scrapMm, 6000 - 5000 - w.remnantMm);
});
