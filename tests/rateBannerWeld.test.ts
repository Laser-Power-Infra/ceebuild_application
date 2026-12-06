import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCosting, type CostInput, type RateRow } from '../src/lib/costing/calc';
import { RATE_AGE_FALLBACK, ageTone, rateAgeGate, rateAgeLimits, rateAgeReport } from '../src/lib/costing/rateAge';
import { bomWeldedPct, suggestWeldBasis, weldCostOf, weldOfferTerms, weldRatesOn, weldReprice, weldSlabOn } from '../src/lib/costing/weld';

const R = (id: number, kind: string, value: number, unit: string, eff = '2026-11-01', subject = 'DEFAULT', rateType: string | null = null): RateRow => ({ id, kind, subject, value, unit, effectiveFrom: eff, rateType });

// ---------------------------------------------------------------- rate banner

test('rate age limits come from the Costing Master (RATE_AGE_DAYS), fallback 7 / 30', () => {
  assert.deepEqual(rateAgeLimits([], '2026-12-06'), { ...RATE_AGE_FALLBACK });
  const rates = [R(1, 'RATE_AGE_DAYS', 10, 'days', '2026-12-01', 'OK_DAYS'), R(2, 'RATE_AGE_DAYS', 45, 'days', '2026-12-01', 'RED_DAYS')];
  assert.deepEqual(rateAgeLimits(rates, '2026-12-06'), { okDays: 10, redDays: 45 });
  const lim = { okDays: 7, redDays: 30 };
  assert.equal(ageTone(7, lim), null);
  assert.equal(ageTone(8, lim), 'amber');
  assert.equal(ageTone(30, lim), 'amber');
  assert.equal(ageTone(31, lim), 'red');
});

test('banner: only aged kinds of THIS costing, same rate grouped, oldest first', () => {
  const used = [
    { id: 1, kind: 'RM_RATE', subject: 'FLAT50X6', value: 50, unit: 'Rs/kg', effectiveFrom: '2026-11-27' },
    { id: 2, kind: 'RM_RATE', subject: 'FLAT50X8', value: 50, unit: 'Rs/kg', effectiveFrom: '2026-11-27' },
    { id: 3, kind: 'RM_RATE', subject: 'ISMC100X50', value: 52, unit: 'Rs/kg', effectiveFrom: '2026-10-20' },
    { id: 4, kind: 'ZINC_RATE', subject: 'DEFAULT', value: 390, unit: 'Rs/kg', effectiveFrom: '2026-12-04' },
    { id: 5, kind: 'VA_PCT', subject: 'DEFAULT', value: 12, unit: '%', effectiveFrom: '2025-01-01' }, // a setting: never aged
  ];
  const r = rateAgeReport(used, '2026-12-06', { okDays: 7, redDays: 30 });
  assert.equal(r.groups.length, 3);
  assert.deepEqual(r.groups.map((g) => [g.label, g.days, g.tone]), [
    ['Channels 100x50', 47, 'red'],
    ['Flats 50x6, 50x8', 9, 'amber'],
    ['Zinc rate', 2, null],
  ]);
  assert.equal(r.oldCount, 3);
  assert.equal(r.redCount, 1);
  assert.deepEqual(r.redIds, [3]);
  assert.equal(r.banner, '3 steel rates are old – this costing may be wrong. Update rates before sending the offer.');
  assert.equal(r.tone, 'red');
  assert.ok(!r.ids.includes(5));
});

test('offer gate: blocked by a red rate unless an Admin override covers every red rate', () => {
  const r = rateAgeReport([{ id: 3, kind: 'RM_RATE', subject: 'ISMC100X50', value: 52, unit: 'Rs/kg', effectiveFrom: '2026-10-20' }], '2026-12-06', { okDays: 7, redDays: 30 });
  assert.equal(rateAgeGate(r, null).ok, false);
  assert.match(rateAgeGate(r, null).reason!, /older than 30 days/);
  assert.deepEqual(rateAgeGate(r, { rateIds: [3] }), { ok: true, reason: null, overridden: true });
  assert.equal(rateAgeGate(r, { rateIds: [9] }).ok, false); // an override for other rates does not count
  const amber = rateAgeReport([{ id: 1, kind: 'RM_RATE', subject: 'FLAT50X6', value: 50, unit: 'Rs/kg', effectiveFrom: '2026-11-27' }], '2026-12-06', { okDays: 7, redDays: 30 });
  assert.equal(rateAgeGate(amber, null).ok, true); // amber never blocks
  assert.equal(rateAgeReport([], '2026-12-06', { okDays: 7, redDays: 30 }).banner, null);
});

// ---------------------------------------------------------------- welding

test('weld basis pre-fill: client memory > past orders (same client, else same state) > safe slab', () => {
  const slab = { weldedPct: 50, weldMPerMt: 60, jointsPerMt: 120, repriceTolPct: 5 };
  const mem = suggestWeldBasis({ clientMemory: { weldedPct: 30, weldMPerMt: null, jointsPerMt: 80, partyName: 'Universal MEP' }, history: [], slab })!;
  assert.equal(mem.source, 'CLIENT_MEMORY');
  assert.equal(mem.weldMPerMt, 60); // missing field from the slab
  const hist = suggestWeldBasis({
    history: [
      { weldedPct: 20, weldMPerMt: 40, sameClient: false },
      { weldedPct: 40, weldMPerMt: null, sameClient: true },
      { weldedPct: 30, weldMPerMt: 50, sameClient: true },
    ],
    slab,
  })!;
  assert.equal(hist.weldedPct, 35);
  assert.equal(hist.weldMPerMt, 50);
  assert.equal(hist.label, 'Assumed – from 2 past orders (same client)');
  const state = suggestWeldBasis({ history: [{ weldedPct: 20, weldMPerMt: 40, sameClient: false }], slab })!;
  assert.equal(state.label, 'Assumed – from 1 past order (same state)');
  const safe = suggestWeldBasis({ history: [], slab })!;
  assert.deepEqual([safe.source, safe.weldedPct, safe.label], ['SAFE_SLAB', 50, 'Assumed – safe slab (no past orders)']);
  assert.equal(suggestWeldBasis({ history: [], slab: { weldedPct: null, weldMPerMt: null, jointsPerMt: null, repriceTolPct: null } }), null);
});

test('slab and weld rates come from the Costing Master', () => {
  const rates = [R(1, 'WELD_BASIS', 50, '%', '2026-12-06', 'SAFE_WELDED_PCT'), R(2, 'WELD_BASIS', 5, '%', '2026-12-06', 'REPRICE_TOL_PCT'), R(3, 'WELD_COST', 18, 'Rs/m', '2026-12-06', 'LABOUR_PER_M')];
  const s = weldSlabOn(rates, '2026-12-06');
  assert.equal(s.weldedPct, 50);
  assert.equal(s.repriceTolPct, 5);
  assert.equal(s.weldMPerMt, null);
  const w = weldRatesOn(rates, '2026-12-06');
  assert.equal(w.labourPerM, 18);
  assert.equal(w.consumablePerM, null);
  assert.equal(w.rows.length, 1);
});

test('welded portion cost: weld-m x (labour + consumables + grinding) + extra zinc (galvanised only)', () => {
  const w = { labourPerM: 18, consumablePerM: 15, grindingPerM: 5, extraZincPct: 1.5, rows: [] };
  const c = weldCostOf(1000, { weldedPct: 40, weldMPerMt: 60 }, w, true, 300);
  assert.equal(c.weldedKg, 400);
  assert.equal(c.weldM, 24);
  assert.equal(Math.round(c.labour + c.consumable + c.grinding), 912);
  assert.equal(c.extraZinc, 400 * 0.015 * 300);
  assert.equal(weldCostOf(1000, { weldedPct: 40, weldMPerMt: 60 }, w, false, 300).extraZinc, 0);
});

test('computeCosting: welding cost only with a basis; rates listed as used', () => {
  const rates: RateRow[] = [
    R(1, 'RM_RATE', 50, 'Rs/kg', '2026-12-01', 'ISA50X50X6', 'PO'),
    R(2, 'FAB_RATE', 4, 'Rs/kg', '2026-11-01', 'WELDED'),
    R(8, 'INTEREST_PCT', 0, '%'),
    R(9, 'CREDIT_DAYS', 0, 'days'),
    R(10, 'VA_PCT', 0, '%'),
    R(11, 'WELD_COST', 18, 'Rs/m', '2026-12-06', 'LABOUR_PER_M', 'ESTIMATE'),
    R(12, 'WELD_COST', 15, 'Rs/m', '2026-12-06', 'CONSUMABLE_PER_M', 'ESTIMATE'),
    R(13, 'WELD_COST', 5, 'Rs/m', '2026-12-06', 'GRINDING_PER_M', 'ESTIMATE'),
  ];
  const input: CostInput = {
    lines: [{ rowNo: 1, markNo: 'A', description: 'welded frame', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 1000, qtyPerSet: 100, kgPerM: null, unitWtKg: null, category: 'STRUCTURE', scope: 'IN_SCOPE', nonBillable: false, rateKey: null, sets: 1, group: null, fabCat: 'WELDED' }],
    galvanised: false,
    billingBasis: 'BLACK',
    destState: null,
    vaPct: null,
    quoteDate: '2026-12-06',
    sectionKgm: { ISA50X50X6: 4.5 },
    purchaseItems: { ISA50X50X6: 'ISA 50x50x6' },
    planWastagePct: { ISA50X50X6: 0 },
    rates,
  };
  const plain = computeCosting(input);
  assert.equal(plain.weld, null);
  const welded = computeCosting({ ...input, weld: { weldedPct: 100, weldMPerMt: 60, label: 'Given by the client' } });
  // 450 kg black, all welded: 0.45 MT x 60 = 27 weld-m x Rs 38 = Rs 1026.
  assert.equal(welded.weld!.weldM, 27);
  assert.equal(welded.weld!.total, 1026);
  assert.ok(Math.abs(welded.costTotal - plain.costTotal - 1026) < 0.05);
  assert.ok(welded.ratesUsed.some((r) => r.kind === 'WELD_COST'));
  assert.ok(welded.checks.messages.some((m) => m.startsWith('Welding (Given by the client)')));
  assert.ok(welded.checks.messages.some((m) => /ESTIMATE defaults/.test(m)));
  // No long "RED FLAG – rate too old" text any more (banner instead).
  assert.ok(!welded.checks.messages.some((m) => m.startsWith('RED FLAG')));
});

test('BOM welded % and the re-price flag (over the tolerance only)', () => {
  assert.equal(bomWeldedPct([
    { category: 'STRUCTURE', fabCat: 'WELDED', blackKg: 300 },
    { category: 'STRUCTURE', fabCat: 'CH_ANG', blackKg: 700 },
    { category: 'NUTS_BOLTS', fabCat: null, blackKg: 50 },
  ]), 30);
  assert.equal(bomWeldedPct([]), null);
  assert.equal(weldReprice(30, 34, 5).flag, false);
  const f = weldReprice(30, 36, 5);
  assert.equal(f.flag, true);
  assert.match(f.text!, /^Re-price – welded content 36% in the BOM vs 30% priced/);
  assert.equal(weldReprice(null, 36, 5).flag, false);
});

test('offer terms: Assumptions clause + variation per extra weld-m', () => {
  const t = weldOfferTerms({ weldedPct: 35, weldMPerMt: 50, drawingRef: 'UMEP/GA/01' }, 42.56);
  assert.equal(t.length, 2);
  assert.equal(t[0].text, 'Price based on 35% welded content / 50 weld-m per MT and drawing ref UMEP/GA/01. Any change in welded content or design after BOQ / drawing approval will be re-priced.');
  assert.match(t[1].text, /Rs 42\.56 per weld-m/);
  assert.equal(weldOfferTerms({ weldedPct: 35, weldMPerMt: null, drawingRef: null }, null).length, 1);
});
