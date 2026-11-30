import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manualVa, offerRate, parseWeightPer, quoteUnit, ratePerSet, unitCheck } from '../src/lib/costing/units';
import { computeCosting, preferPurchaseRate, staleCurrentRates, type CostInput, type RateRow } from '../src/lib/costing/calc';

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
  assert.match(offerRate({ qty: 36, enquiryUom: 'SET', ratePerKg: 91.22, billedWtKg: 726.06, sets: 0 }).mismatch ?? '', /conversion missing/);
  assert.match(offerRate({ qty: 1, enquiryUom: 'LOT', ratePerKg: 91.22, billedWtKg: 726.06, sets: 1 }).mismatch ?? '', /conversion missing/);
  assert.equal(offerRate({ qty: 1, enquiryUom: null, ratePerKg: 91.22, billedWtKg: 726.06, sets: 1 }).rate, null);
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
