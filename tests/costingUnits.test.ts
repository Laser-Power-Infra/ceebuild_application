import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manualVa, offerRate, parseWeightPer, quoteUnit, ratePerSet, setRateToSqm, setsForSqm, sqmRateToSet, unitCheck } from '../src/lib/costing/units';
import { computeCosting, nbLotRule, preferPurchaseRate, staleCurrentRates, type CostInput, type RateRow } from '../src/lib/costing/calc';

test('units are recognised', () => {
  assert.equal(quoteUnit('Kgs'), 'KG');
  assert.equal(quoteUnit('M.T.'), 'MT');
  assert.equal(quoteUnit('Sets'), 'SET');
  assert.equal(quoteUnit('Nos.'), 'NOS');
  assert.equal(quoteUnit('Mtr'), 'MTR');
  assert.equal(quoteUnit('LOT'), null);
  assert.deepEqual(parseWeightPer('6.12 KG/Mtr'), { kg: 6.12, per: 'MTR' });
  assert.deepEqual(parseWeightPer('35300.997'), { kg: 35300.997, per: null });
});

test('client asks per set, we price per kg: rate/kg x kg/set = rate/set, value in sets', () => {
  const c = unitCheck({ qty: 10, enquiryUom: 'SET', price: 85.9, quoteUom: 'KG', kgPerSet: 120 });
  assert.equal(c.same, false);
  assert.equal(c.ratePerKg, 85.9);
  assert.equal(c.rateInEnquiryUnit, 10308);
  assert.equal(c.offerValue, 103080);
  assert.equal(c.mismatch, null);
  assert.match(c.working ?? '', /x 120 kg\/set = Rs 10,308\/set/);
});

test('MT vs kg and metre via the unit weight', () => {
  assert.equal(unitCheck({ qty: 2.5, enquiryUom: 'MT', price: 80, quoteUom: 'KG' }).offerValue, 200000);
  const m = unitCheck({ qty: 100, enquiryUom: 'MTR', price: 96, quoteUom: 'KG', unitWeight: '2.36 KG/Mtr' });
  assert.equal(m.rateInEnquiryUnit, 226.56);
  assert.equal(m.offerValue, 22656);
  // Same unit: no conversion, value = qty x price.
  const s = unitCheck({ qty: 705, enquiryUom: 'KG', price: 96, quoteUom: 'KG' });
  assert.equal(s.offerValue, 67680);
  assert.equal(s.working, null);
});

test('no conversion factor: unit mismatch – conversion missing', () => {
  const c = unitCheck({ qty: 10, enquiryUom: 'SET', price: 85, quoteUom: 'KG' });
  assert.match(c.mismatch ?? '', /unit mismatch – conversion missing/);
  assert.equal(c.offerValue, null);
  assert.match(unitCheck({ qty: 1, enquiryUom: 'LOT', price: 5, quoteUom: 'KG' }).mismatch ?? '', /conversion missing/);
});

test('CEE-000533: enquiry in sets -> offer per set = Rs/kg x kg/set, value = qty x rate per set', () => {
  // Mixed BOM, 22 + 14 = 36 sets, 726.06 kg galvanised billable, Rs 91.22/kg.
  const o = offerRate({ qty: 36, enquiryUom: 'SET', ratePerKg: 91.22, billedWtKg: 726.06, sets: 36 });
  assert.equal(o.unit, 'SET');
  assert.equal(o.kgPerUnit, 20.168);
  assert.equal(o.rate, 1839.72);
  assert.equal(o.value, 66229.92);
  assert.equal(o.value, Math.round(36 * o.rate! * 100) / 100);
  assert.equal(o.mismatch, null);
  assert.match(o.working ?? '', /20\.168 kg\/set x Rs 91\.22\/kg = Rs 1,839\.72\/set; 36 set x Rs 1,839\.72 = Rs 66,229\.92/);
  assert.equal(ratePerSet(91.22, 726.06, 36), 1839.72);
  assert.equal(ratePerSet(91.22, 726.06, 0), 0);
});

test('offer rate in kg / MT / nos / metre, and blocked when no conversion', () => {
  assert.deepEqual([offerRate({ qty: 2550, enquiryUom: 'KG', ratePerKg: 85.904, billedWtKg: 2600, sets: 3 }).rate, offerRate({ qty: 2550, enquiryUom: 'KG', ratePerKg: 85.904, billedWtKg: 2600, sets: 3 }).working], [85.9, null]);
  assert.equal(offerRate({ qty: 2.5, enquiryUom: 'MT', ratePerKg: 80, billedWtKg: 2500, sets: 1 }).rate, 80000);
  assert.equal(offerRate({ qty: 4, enquiryUom: 'Nos', ratePerKg: 100, billedWtKg: 50, sets: 4 }).rate, 1250);
  const m = offerRate({ qty: 100, enquiryUom: 'MTR', ratePerKg: 96, billedWtKg: 236, sets: 100 });
  assert.equal(m.kgPerUnit, 2.36);
  assert.equal(m.rate, 226.56);
  // User 09-12-2026: conversion missing is a warning – rate = item total / enquiry qty.
  const w = offerRate({ qty: 36, enquiryUom: 'SET', ratePerKg: 91.22, billedWtKg: 726.06, sets: 0 });
  assert.equal(w.mismatch, null);
  assert.match(w.warning ?? '', /conversion missing/);
  assert.equal(w.rate, 1839.76);
  const lot = offerRate({ qty: 1, enquiryUom: 'LOT', ratePerKg: 91.22, billedWtKg: 726.06, sets: 1 });
  assert.match(lot.warning ?? '', /conversion missing/);
  assert.equal(lot.rate, 66231.19);
  assert.equal(offerRate({ qty: 1, enquiryUom: null, ratePerKg: 91.22, billedWtKg: 726.06, sets: 1 }).mismatch, null);
});

test('quoted in the enquiry unit (set): kg working still shown', () => {
  const c = unitCheck({ qty: 36, enquiryUom: 'SET', price: 1839.72, quoteUom: 'SET', kgPerSet: 20.168 });
  assert.equal(c.same, true);
  assert.equal(c.offerValue, 66229.92);
  assert.equal(c.ratePerKg, 91.22);
  assert.match(c.working ?? '', /20\.168 kg\/set x Rs 91\.22\/kg = Rs 1,839\.72\/set/);
});

test('VA % of a manual line and the minimum VA flag', () => {
  assert.deepEqual(manualVa(96, 80, 8), { vaPct: 20, belowMin: false });
  assert.deepEqual(manualVa(84, 80, 8), { vaPct: 5, belowMin: true });
  assert.deepEqual(manualVa(96, null, 8), { vaPct: null, belowMin: false });
});

const rate = (id: number, kind: string, subject: string, value: number, unit: string, effectiveFrom: string, rateType: string | null = null, source: string | null = null): RateRow => ({ id, kind, subject, value, unit, effectiveFrom, rateType, source });

test('C3: a newer PO / GRN family rate wins over an older size quote', () => {
  assert.equal(preferPurchaseRate({ effectiveFrom: '2026-11-25', rateType: 'QUOTE' }, { effectiveFrom: '2026-11-29', rateType: 'PO' }), true);
  assert.equal(preferPurchaseRate({ effectiveFrom: '2026-11-25', rateType: 'QUOTE' }, { effectiveFrom: '2026-11-20', rateType: 'PO' }), false);
  assert.equal(preferPurchaseRate({ effectiveFrom: '2026-11-25', rateType: 'GRN' }, { effectiveFrom: '2026-11-29', rateType: 'PO' }), false);
  const base: CostInput = {
    lines: [{ rowNo: 1, markNo: 'A1', description: null, section: 'ISA 75x75x6', sectionKey: 'ISA75X75X6', lengthMm: 1000, qtyPerSet: 1, kgPerM: null, unitWtKg: null, category: 'STRUCTURE', scope: 'IN_SCOPE', nonBillable: false, rateKey: null, sets: 1, group: null, fabCat: 'CH_ANG' }],
    galvanised: false,
    billingBasis: 'BLACK',
    destState: null,
    vaPct: 10,
    quoteDate: '2026-11-30',
    sectionKgm: { ISA75X75X6: 6.8 },
    purchaseItems: { ISA75X75X6: 'ISA 75x75x6' },
    planWastagePct: {},
    rates: [
      rate(1, 'RM_RATE', 'ISA75X75X6', 50, 'Rs/kg', '2026-11-25', 'QUOTE'),
      rate(2, 'RM_RATE', 'ANGLE', 48, 'Rs/kg', '2026-11-29', 'PO'),
      rate(3, 'FAB_RATE', 'CH_ANG', 1.6, 'Rs/kg', '2026-11-23'),
      rate(4, 'INTEREST_PCT', 'DEFAULT', 0, '%', '2026-11-01'),
      rate(5, 'CREDIT_DAYS', 'DEFAULT', 0, 'days', '2026-11-01'),
      rate(6, 'LC_BG_PCT', 'DEFAULT', 0.5, '%', '2026-11-28', 'ESTIMATE'),
    ],
  };
  const r = computeCosting(base);
  assert.equal(r.lines[0].rmRate, 48);
  assert.ok(r.checks.messages.some((m) => /purchase order \/ GRN rate/.test(m)));
  // C4: the ESTIMATE LC/BG default is used and flagged "default – confirm".
  assert.ok(r.checks.pendingMasters.some((m) => /LC \/ BG charges 0.5 % – default – confirm/.test(m)));
  // Without the PO row the size quote is used.
  assert.equal(computeCosting({ ...base, rates: base.rates.filter((x) => x.id !== 2) }).lines[0].rmRate, 50);
});

test('C2: zinc / steel rates in force older than 7 days are listed', () => {
  const rates = [
    rate(1, 'ZINC_RATE', 'DEFAULT', 379, 'Rs/kg', '2026-07-18'),
    rate(2, 'ZINC_RATE', 'DEFAULT', 389, 'Rs/kg', '2026-11-28'),
    rate(3, 'RM_RATE', 'ANGLE', 49, 'Rs/kg', '2026-11-27'),
    rate(4, 'RM_RATE', 'PIPE', 62.6, 'Rs/kg', '2026-05-14'),
  ];
  assert.deepEqual(staleCurrentRates(rates, '2026-11-30').map((r) => r.subject), ['PIPE']);
  assert.deepEqual(staleCurrentRates(rates, '2026-12-10').map((r) => `${r.kind}:${r.subject}`), ['RM_RATE:PIPE', 'RM_RATE:ANGLE', 'ZINC_RATE:DEFAULT']);
});

// --- M14b audit A (Puja 01-12-2026) -------------------------------------------------------------

test('nuts & bolts: total bolt kg under the threshold takes the SMALL_LOT rate, else size / DEFAULT', () => {
  assert.equal(nbLotRule(80, 100, 147).applied, 'SMALL_LOT');
  assert.equal(nbLotRule(100, 100, 147).applied, 'STANDARD');
  assert.equal(nbLotRule(80, 100, null).applied, 'STANDARD');
  assert.match(nbLotRule(80, 100, null).text, /no SMALL_LOT rate/);
  const nbLine = (qtyPerSet: number, sets: number) => ({ rowNo: 2, markNo: null, description: 'M16 bolt', section: null, sectionKey: null, lengthMm: null, qtyPerSet, kgPerM: null, unitWtKg: 0.2, category: 'NUTS_BOLTS', scope: 'IN_SCOPE', nonBillable: false, rateKey: 'M16X40', sets, group: null });
  const base = (qtyPerSet: number, sets: number, extra: RateRow[] = []): CostInput => ({
    lines: [nbLine(qtyPerSet, sets)],
    galvanised: false,
    billingBasis: 'BLACK',
    destState: null,
    vaPct: 0,
    quoteDate: '2026-12-01',
    sectionKgm: {},
    purchaseItems: {},
    planWastagePct: {},
    rates: [
      rate(1, 'NB_RATE', 'DEFAULT', 93.5, 'Rs/kg', '2026-07-22', 'PO'),
      rate(2, 'NB_RATE', 'SMALL_LOT', 147, 'Rs/kg', '2026-06-01', 'PO'),
      rate(4, 'INTEREST_PCT', 'DEFAULT', 0, '%', '2026-11-01'),
      ...extra,
    ],
  });
  // 10 bolts x 0.2 kg x 20 sets = 40 kg < 100 kg: small lot (Rs 147/kg).
  const small = computeCosting(base(10, 20));
  assert.equal(small.lines[0].rmRate, 147);
  assert.equal(small.nutsBolts.lot?.applied, 'SMALL_LOT');
  assert.equal(small.nutsBolts.lot?.totalKg, 40);
  assert.match(small.lines[0].note ?? '', /Small-lot rate/);
  // 10 x 0.2 x 60 = 120 kg: DEFAULT 93.50.
  const big = computeCosting(base(10, 60));
  assert.equal(big.lines[0].rmRate, 93.5);
  assert.equal(big.nutsBolts.lot?.applied, 'STANDARD');
  // Threshold from the master (NB_SMALL_LOT_KG = 150): 120 kg is now a small lot.
  assert.equal(computeCosting(base(10, 60, [rate(5, 'NB_SMALL_LOT_KG', 'DEFAULT', 150, 'kg', '2026-12-01')])).lines[0].rmRate, 147);
});

test('quote unit SQM: per set <-> per sqm via sqm per set (KESCo DTR fencing 28.8 sqm / enclosure)', () => {
  assert.equal(quoteUnit('Sqm'), 'SQM');
  assert.equal(quoteUnit('Sq.M'), 'SQM');
  assert.equal(quoteUnit('M2'), 'SQM');
  assert.equal(setsForSqm(7520, 28.8), 262);
  assert.equal(setsForSqm(2835.2, 28.8), 99);
  assert.equal(setRateToSqm(28540.8, 28.8), 991);
  assert.equal(sqmRateToSet(991, 28.8), 28540.8);
  assert.equal(setRateToSqm(1000, null), null);
  // Costing per kg -> per set -> per sqm.
  const o = offerRate({ qty: 7520, enquiryUom: 'SQM', ratePerKg: 100, billedWtKg: 262 * 288, sets: 262, sqmPerSet: 28.8 });
  assert.equal(o.mismatch, null);
  assert.equal(o.ratePerSet, 28800);
  assert.equal(o.rate, 1000);
  assert.equal(o.kgPerUnit, 10);
  assert.equal(o.value, 7520000);
  assert.match(o.working ?? '', /÷ 28.8 sqm\/set = Rs 1,000\/sqm/);
  // No sqm per set: blocked.
  assert.match(offerRate({ qty: 7520, enquiryUom: 'SQM', ratePerKg: 100, billedWtKg: 1000, sets: 262 }).warning ?? '', /sqm per set not set/);
  // Price per set, enquiry per sqm (and back).
  const c = unitCheck({ qty: 7520, enquiryUom: 'SQM', price: 28540.8, quoteUom: 'SET', sqmPerSet: 28.8 });
  assert.equal(c.rateInEnquiryUnit, 991);
  assert.equal(c.offerValue, 7452320);
  assert.equal(unitCheck({ qty: 262, enquiryUom: 'SET', price: 991, quoteUom: 'SQM', sqmPerSet: 28.8 }).rateInEnquiryUnit, 28540.8);
  assert.match(unitCheck({ qty: 7520, enquiryUom: 'SQM', price: 991, quoteUom: 'SET' }).mismatch ?? '', /sqm per set not set/);
  // Applied per sqm (KG/SQM weight written): same unit, the per-set working shown.
  const a = unitCheck({ qty: 7520, enquiryUom: 'SQM', price: 991, quoteUom: 'SQM', unitWeight: '10 KG/SQM', sqmPerSet: 28.8 });
  assert.equal(a.offerValue, 7452320);
  assert.match(a.working ?? '', /Rs 28,540.8\/set ÷ 28.8 sqm\/set = Rs 991\/sqm/);
});

test('CEE-000545: an item quoted per set carries its bolts / bought-out; a pure bought-out set is priced too', () => {
  // Anti-climbing: 202.806 kg steel for 18 sets at Rs 109.46/kg + barbed wire / bolts sell Rs 6,000.
  const a = offerRate({ qty: 18, enquiryUom: 'SET', ratePerKg: 109.46, billedWtKg: 202.806, sets: 18, otherSell: 6000 });
  assert.equal(a.kgPerUnit, 11.267);
  assert.equal(a.rate, 1566.62); // 1,233.29 steel + 333.33 bolts / bought-out
  assert.match(a.working ?? '', /11\.267 kg\/set x Rs 109\.46\/kg = Rs 1,233\.29 \+ Rs 333\.33 bolts \/ bought-out = Rs 1,566\.62\/set/);
  // Danger board: bought-out only, no steel -> no unit mismatch.
  const d = offerRate({ qty: 18, enquiryUom: 'Sets', ratePerKg: 0, billedWtKg: 0, sets: 18, otherSell: 6337.26 });
  assert.equal(d.mismatch, null);
  assert.equal(d.kgPerUnit, null);
  assert.equal(d.rate, 352.07);
  assert.equal(d.value, 6337.26);
  // kg / MT stay the structure rate.
  assert.equal(offerRate({ qty: 2.5, enquiryUom: 'MT', ratePerKg: 80, billedWtKg: 2500, sets: 1, otherSell: 9999 }).rate, 80000);
  // Nothing at all: a warning only (user 09-12-2026), no rate.
  const none = offerRate({ qty: 18, enquiryUom: 'SET', ratePerKg: 0, billedWtKg: 0, sets: 18, otherSell: 0 });
  assert.equal(none.mismatch, null);
  assert.match(none.warning ?? '', /conversion missing/);
  assert.equal(none.rate, null);
  // No kg per no. but the item has a total: rate = total / qty.
  const nos = offerRate({ qty: 426, enquiryUom: 'NOS', ratePerKg: 0, billedWtKg: 0, sets: 0, otherSell: 0, totalSell: 42600 });
  assert.equal(nos.mismatch, null);
  assert.equal(nos.rate, 100);
});

test('unitCheck: enquiry in no. quoted per set without a weight = 1:1 (CEE-000548 Stay Set Complete)', () => {
  const u = unitCheck({ qty: 68, enquiryUom: 'NOS', price: 2150, quoteUom: 'SET' });
  assert.equal(u.mismatch, null);
  assert.equal(u.rateInEnquiryUnit, 2150);
  assert.equal(u.offerValue, 146200);
  assert.match(unitCheck({ qty: 10, enquiryUom: 'KG', price: 2150, quoteUom: 'SET' }).mismatch ?? '', /conversion missing/);
});

test('bolts / bought-out already inside the applied rate are not added again (CEE-000550)', async () => {
  const { otherInRate } = await import('@/lib/costing/units');
  assert.equal(otherInRate({ rate: 206.12, qty: 8721, sellTotal: 1797573, other: 1797573 }), true); // bought-out only
  assert.equal(otherInRate({ rate: 1100, qty: 10, sellTotal: 11000, other: 1000 }), true); // complete rate since 07-12
  assert.equal(otherInRate({ rate: 1000, qty: 10, sellTotal: 11000, other: 1000 }), false); // older costing: structure rate only
  assert.equal(otherInRate({ rate: 1000, qty: null, sellTotal: 11000, other: 1000 }), false);
});
