import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandFor, coatingFor, galvCostPerKgBlack, parseCoatingSpec, sectionSurface, zincPickup, type PickupContext } from '../src/lib/costing/zinc';
import { computeCosting, pickupContextOn, staleCurrentRates, zincStaleText, type CostInput, type RateRow } from '../src/lib/costing/calc';
import { checkFeed, feedDecision, parseFeedDate } from '../src/lib/costing/rateFeed';

// Item 26 (Puja 30-11-2026): zinc pick-up % by section = surface m²/kg x coating g/m² x efficiency.
const ISO = [
  { subject: 'DEFAULT', value: 610 },
  { subject: 'ISO1461|THK<1.5', value: 325 },
  { subject: 'ISO1461|THK<=3', value: 395 },
  { subject: 'ISO1461|THK<=6', value: 505 },
  { subject: 'ISO1461|THK>6', value: 610 },
];
const CTX: PickupContext = { coating: ISO, efficiency: 1, fallbackPct: 3.8, spec: null };

test("pick-up at 610 g/m² matches Puja's reference values (±0.15 pt)", () => {
  // Standard kg/m from the section master (flats = w x t x 0.00785, ISMC 100 = IS 808 9.56).
  const ref: [string, number, number][] = [
    ['FLAT25X3', 0.589, 5.8],
    ['FLAT30X3', 0.71, 5.7],
    ['FLAT40X5', 1.57, 3.5],
    ['FLAT50X6', 2.36, 2.9],
    ['ISMC100X50', 9.56, 2.6],
    ['FLAT50X8', 3.14, 2.2],
  ];
  for (const [key, kgm, want] of ref) {
    const p = zincPickup(key, kgm, CTX)!;
    assert.equal(p.source, 'THEORETICAL', key);
    assert.ok(Math.abs(p.pct - want) <= 0.15, `${key}: ${p.pct}% vs ${want}%`);
  }
});

test('3 mm flat: Rs 27.2/kg galvanising (zinc 390, labour 4.03, transport 0.50) vs Rs 19.3 at the flat 3.8%', () => {
  const p = zincPickup('FLAT25X3', 0.589, CTX)!;
  assert.ok(Math.abs(galvCostPerKgBlack({ pickupPct: p.pct, zincRate: 390, labour: 4.03, transport: 0.5 }) - 27.2) < 0.06);
  assert.ok(Math.abs(galvCostPerKgBlack({ pickupPct: 3.8, zincRate: 390, labour: 4.03, transport: 0.5 }) - 19.35) < 0.01);
});

test('surface area per metre from the section dimensions', () => {
  assert.equal(sectionSurface('FLAT50X6', 2.36)!.m2PerM, 0.112);
  assert.equal(sectionSurface('ISA50X50X6', 4.5)!.m2PerM, 0.2);
  assert.equal(sectionSurface('ISA50X50X6', 4.5)!.thicknessMm, 6);
  assert.equal(sectionSurface('ISMC100X50', 9.56)!.m2PerM, 0.4);
  // 40 NB medium pipe (OD 48.3, 3.56 kg/m -> wall ~3.2 mm): inside + outside.
  const pipe = sectionSurface('PIPE40NB', 3.56)!;
  assert.ok(Math.abs(pipe.thicknessMm! - 3.2) < 0.1, String(pipe.thicknessMm));
  assert.ok(Math.abs(pipe.m2PerM - Math.PI * (2 * 48.3 - 2 * pipe.thicknessMm!) / 1000) < 1e-3);
  assert.ok(Math.abs(sectionSurface('RB16', 1.58)!.m2PerM - 0.0503) < 1e-3);
  assert.equal(sectionSurface('HEXNUTM16', null), null);
  assert.equal(sectionSurface('PIPE40NB', null), null); // wall unknown without kg/m
});

test('coating mass: DEFAULT 610, ISO 1461 band by thickness, or the spec wording', () => {
  assert.deepEqual(parseCoatingSpec(null), { kind: 'DEFAULT' });
  assert.deepEqual(parseCoatingSpec('HDG as per ISO 1461'), { kind: 'ISO1461' });
  assert.equal((parseCoatingSpec('IS 2629, 610 g/m2') as { gsm: number }).gsm, 610);
  assert.equal((parseCoatingSpec('IS 4759, 86 micron') as { gsm: number }).gsm, 614);
  assert.equal(coatingFor({ kind: 'ISO1461' }, 3, ISO)!.gsm, 395);
  assert.equal(coatingFor({ kind: 'ISO1461' }, 5, ISO)!.gsm, 505);
  assert.equal(coatingFor({ kind: 'ISO1461' }, 8, ISO)!.gsm, 610);
  assert.equal(coatingFor({ kind: 'ISO1461' }, 1.2, ISO)!.gsm, 325);
  assert.equal(coatingFor({ kind: 'DEFAULT' }, 3, ISO)!.gsm, 610);
  assert.equal(bandFor(null, ISO, 'ISO1461|'), null);
  // ISO 1461 on a 3 mm flat: 395 g/m² -> 3.76%.
  const p = zincPickup('FLAT25X3', 0.589, { ...CTX, spec: 'ISO 1461' })!;
  assert.ok(Math.abs(p.pct - 3.76) < 0.02, String(p.pct));
});

test('galvaniser efficiency scales the pick-up; unmeasurable sections fall back to the flat %', () => {
  const p = zincPickup('FLAT50X6', 2.36, { ...CTX, efficiency: 1.5 })!;
  assert.ok(Math.abs(p.pct - 1.5 * 2.895) < 0.01);
  const f = zincPickup('ANCHORBOLTM20', null, CTX)!;
  assert.equal(f.source, 'FLAT');
  assert.equal(f.pct, 3.8);
  assert.equal(zincPickup('ANCHORBOLTM20', null, { ...CTX, fallbackPct: null }), null);
  // No coating master at all: flat % for every section (old behaviour).
  assert.equal(zincPickup('FLAT25X3', 0.589, { ...CTX, coating: [] })!.source, 'FLAT');
});

const R = (id: number, kind: string, value: number, unit: string, eff = '2026-11-01', subject = 'DEFAULT'): RateRow => ({ id, kind, subject, value, unit, effectiveFrom: eff });

test('costing: galvanised line uses the pick-up by section (labour + pick-up x zinc + transport)', () => {
  const rates: RateRow[] = [
    R(1, 'RM_RATE', 50, 'Rs/kg', '2026-11-01', 'FLAT25X3'),
    R(2, 'FAB_RATE', 2, 'Rs/kg', '2026-11-01', 'PLAIN_CUT'),
    R(3, 'GALV_RATE', 4.03, 'Rs/kg black'),
    R(4, 'ZINC_PCT', 3.8, '%'),
    R(5, 'ZINC_RATE', 390, 'Rs/kg', '2026-11-26'),
    R(6, 'GALV_TRANSPORT', 0.5, 'Rs/kg'),
    R(7, 'COATING_GSM', 610, 'g/m2'),
    R(8, 'INTEREST_PCT', 0, '%'),
    R(9, 'CREDIT_DAYS', 0, 'days'),
    R(10, 'VA_PCT', 12, '%'),
  ];
  const input: CostInput = {
    lines: [{ rowNo: 1, markNo: 'A', description: null, section: 'Flat 25x3', sectionKey: 'FLAT25X3', lengthMm: 1000, qtyPerSet: 1, kgPerM: null, unitWtKg: null, category: 'STRUCTURE', scope: 'IN_SCOPE', nonBillable: false, rateKey: null, sets: 1, group: null, fabCat: 'PLAIN_CUT' }],
    galvanised: true,
    billingBasis: 'GALV',
    destState: null,
    vaPct: null,
    quoteDate: '2026-12-01',
    sectionKgm: { FLAT25X3: 0.589 },
    purchaseItems: { FLAT25X3: 'Flat 25x3' },
    planWastagePct: { FLAT25X3: 0 },
    rates,
    zincMaxAgeDays: 15,
  };
  const r = computeCosting(input);
  const l = r.lines[0];
  assert.equal(l.status, 'COSTED');
  assert.ok(Math.abs(l.zincPct! - 5.8) < 0.05, String(l.zincPct));
  assert.ok(Math.abs(l.galv / 0.589 - 27.2) < 0.06, String(l.galv / 0.589));
  assert.ok(Math.abs(l.galvWtKg - 0.589 * 1.058) < 0.001);
  assert.ok(Math.abs(l.galvLabour! + l.galvZinc! + l.galvTransport! - l.galv) < 0.02);
  assert.ok(r.ratesUsed.some((u) => u.kind === 'COATING_GSM'));
  assert.ok(!r.ratesUsed.some((u) => u.kind === 'ZINC_PCT'));
  assert.ok(!r.checks.staleRates!.some((s) => s.startsWith('Zinc')), JSON.stringify(r.checks.staleRates)); // 5 days old
  // 20 days later the 26-11 zinc rate is older than 15 days: flagged.
  const later = computeCosting({ ...input, quoteDate: '2026-12-16' });
  assert.ok(later.checks.staleRates!.some((s) => s.startsWith(zincStaleText(15))), JSON.stringify(later.checks.staleRates));
});

test('zinc age flag: the latest ZINC_RATE older than the settings limit (15 days), RM still at 7', () => {
  const rates = [R(1, 'ZINC_RATE', 390, 'Rs/kg', '2026-11-26'), R(2, 'RM_RATE', 50, 'Rs/kg', '2026-11-26', 'FLAT')];
  assert.deepEqual(staleCurrentRates(rates, '2026-12-05', 15).map((r) => r.kind), ['RM_RATE']);
  assert.deepEqual(staleCurrentRates(rates, '2026-12-12', 15).map((r) => r.kind).sort(), ['RM_RATE', 'ZINC_RATE']);
  assert.equal(zincStaleText(15), 'Zinc rate older than 15 days');
});

test('pickupContextOn takes the coating rows and efficiency in force on the date', () => {
  const rates = [R(1, 'COATING_GSM', 610, 'g/m2', '2026-12-01'), R(2, 'GALV_EFFICIENCY', 1.0, 'x', '2026-12-01'), R(3, 'GALV_EFFICIENCY', 1.5, 'x', '2026-12-01', 'UNIQUE'), R(4, 'ZINC_PCT', 3.8, '%')];
  assert.deepEqual(pickupContextOn(rates, '2026-11-30', null, null).coating, []);
  const c = pickupContextOn(rates, '2026-12-01', 'UNIQUE', null);
  assert.equal(c.coating[0].value, 610);
  assert.equal(c.efficiency, 1.5);
  assert.equal(pickupContextOn(rates, '2026-12-01', null, null).efficiency, 1);
  assert.equal(c.fallbackPct, 3.8);
});

test('zinc rate feed (UIC RM RATE sheet via n8n): parsing and versioning is idempotent', () => {
  assert.equal(parseFeedDate('26-11-2026'), '2026-11-26');
  assert.equal(parseFeedDate('26/11/26'), '2026-11-26');
  assert.equal(parseFeedDate('2026-11-26'), '2026-11-26');
  assert.equal(parseFeedDate('26-Nov-2026'), '2026-11-26');
  assert.equal(parseFeedDate(46352), '2026-11-26');
  assert.equal(parseFeedDate('31-02-2026'), null);
  const ok = checkFeed({ item: 'ZINC', rate: '390', date: '26-11-2026', source: 'UIC RM RATE sheet, 26-11-2026' }, '2026-12-01');
  assert.ok(ok.ok && ok.value === 390 && ok.date === '2026-11-26' && ok.kind === 'ZINC_RATE');
  assert.equal(checkFeed({ item: 'HR COIL', rate: 50, date: '26-11-2026' }, '2026-12-01').ok, false);
  assert.equal(checkFeed({ item: 'ZINC', rate: 390000, date: '26-11-2026' }, '2026-12-01').ok, false); // per MT, refused
  assert.equal(checkFeed({ item: 'ZINC', rate: 390, date: '05-12-2026' }, '2026-12-01').ok, false); // future
  const hist = [
    { id: 1, value: 450, effectiveFrom: '2026-10-13' },
    { id: 2, value: 435, effectiveFrom: '2026-10-22' },
    { id: 3, value: 430, effectiveFrom: '2026-11-03' },
    { id: 4, value: 390, effectiveFrom: '2026-11-26' },
  ];
  assert.deepEqual(feedDecision(hist, 390, '2026-11-26'), { action: 'DUPLICATE', id: 4 });
  assert.deepEqual(feedDecision(hist, 390, '2026-11-29'), { action: 'CREATE' }); // same rate re-confirmed later: new version, age restarts
  assert.deepEqual(feedDecision(hist, 395, '2026-11-29'), { action: 'CREATE' });
  assert.deepEqual(feedDecision(hist, 392, '2026-11-26'), { action: 'CREATE' }); // same day, corrected value
  assert.deepEqual(feedDecision([], 390, '2026-11-26'), { action: 'CREATE' });
});
