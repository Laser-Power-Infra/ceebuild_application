import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCosting, type CostInput, type CostLineInput, type RateRow } from '../src/lib/costing/calc';
import { baseRate, firmRate, isRegularSupplier, steelLot } from '../src/lib/costing/rmRate';

// Steel rate logic (Puja 06-12-2026): firm vs provisional, quantity slab, size extra.
let id = 1;
const rate = (kind: string, value: number, subject: string, effectiveFrom: string, extra: Partial<RateRow> = {}): RateRow => ({ id: id++, kind, subject, value, unit: 'Rs/kg', effectiveFrom, ...extra });
const O = { regulars: ['Aanchal Ispat', 'Sanjay Steel'], maxDays: 30 };
const D = '2026-12-06';

test('fresh PO wins; label shows the firm date', () => {
  const rs = [rate('RM_RATE', 52, 'ANGLE', '2026-11-20', { rateType: 'PO' }), rate('RM_RATE', 49, 'ANGLE', '2026-11-25', { rateType: 'ESTIMATE' })];
  const b = baseRate(rs, 'ISA65X65X6', D, O)!;
  assert.equal(b.basis, 'FIRM');
  assert.equal(b.value, 52);
  assert.equal(b.label, 'Firm (PO 20-11)');
  assert.equal(b.from, 'FAMILY');
});

test('31-day-old PO + index rise 0.90 -> provisional +0.90; no index -> amber old rate', () => {
  const po = rate('RM_RATE', 50, 'ANGLE', '2026-11-05', { rateType: 'PO' });
  const idx = [rate('RM_INDEX', 48.1, 'ANGLE', '2026-11-01'), rate('RM_INDEX', 49.0, 'ANGLE', '2026-12-01')];
  const p = baseRate([po, ...idx], 'ISA65X65X6', D, O)!;
  assert.equal(p.basis, 'PROVISIONAL');
  assert.equal(p.ageDays, 31);
  assert.equal(p.value, 50.9);
  assert.equal(p.tone, 'grey');
  const o = baseRate([po], 'ISA65X65X6', D, O)!;
  assert.equal(o.basis, 'OLD');
  assert.equal(o.value, 50);
  assert.equal(o.tone, 'amber');
  assert.equal(o.label, 'Old rate – enquiry pending');
});

test('QUOTE from a non-regular supplier is not firm; regular / Puja-approved is', () => {
  assert.equal(isRegularSupplier('AANCHAL ISPAT PVT LTD', O.regulars), true);
  assert.equal(isRegularSupplier('Aryan Steel', O.regulars), false);
  const other = rate('RM_RATE', 47, 'FLAT', '2026-12-01', { rateType: 'QUOTE', supplier: 'Aryan Steel' });
  const old = rate('RM_RATE', 51, 'FLAT', '2026-11-20', { rateType: 'PO' });
  assert.equal(firmRate([other, old], 'FLAT50X6', D, O)!.row.value, 51, 'Aryan quote ignored');
  const approved = { ...other, id: id++, source: 'Reply to CB-RATE-4 – approved by Puja' };
  assert.equal(firmRate([approved, old], 'FLAT50X6', D, O)!.row.value, 47);
  // No firm row at all: the estimate is used, amber.
  assert.equal(baseRate([rate('RM_RATE', 55, 'FLAT', '2026-12-01', { rateType: 'ESTIMATE' })], 'FLAT50X6', D, O)!.basis, 'ESTIMATE');
});

test('slab from the whole costing kg', () => {
  const kg = { TRUCK_10MT: 10000, PART_5MT: 5000, SMALL_1MT: 1000 };
  const x = { TRUCK_10MT: 0, PART_5MT: 1.5, SMALL_1MT: 3.5, LOOSE: 5 };
  assert.equal(steelLot(3200, kg, x).adder, 3.5);
  assert.equal(steelLot(3200, kg, x).text, 'Steel 3.2 MT → 1–5 MT slab +3.50/kg');
  assert.equal(steelLot(12000, kg, x).slab, 'TRUCK_10MT');
  assert.equal(steelLot(400, kg, x).adder, 5);
});

// ---- costing (calc.ts)
const masters = (): RateRow[] => [
  rate('RM_RATE', 55, 'ISMC100X50', '2026-12-01', { rateType: 'PO' }),
  rate('RM_RATE', 50, 'FLAT', '2026-12-01', { rateType: 'PO' }),
  rate('RM_SIZE_EXTRA', 5.5, 'FLAT30X3', '2026-12-06'),
  ...([['TRUCK_10MT', 0], ['PART_5MT', 1.5], ['SMALL_1MT', 3.5], ['LOOSE', 5], ['SHORT_CUT_LINE', 0.5]] as const).map(([s, v]) => rate('RM_LOT_EXTRA', v, s, '2026-12-06')),
  ...([['TRUCK_10MT', 10000], ['PART_5MT', 5000], ['SMALL_1MT', 1000]] as const).map(([s, v]) => rate('RM_LOT_SLAB_KG', v, s, '2026-12-06', { unit: 'kg' })),
  rate('FAB_RATE', 6, 'CH_ANG', '2026-01-01'),
  rate('FREIGHT_MT', 0, 'DEFAULT', '2026-01-01', { unit: 'Rs/MT' }),
  ...(['INTEREST_PCT', 'CREDIT_DAYS', 'LC_BG_PCT', 'INSPECTION', 'PACKING'] as const).map((k) => rate(k, 0, 'DEFAULT', '2026-01-01')),
  rate('MIN_VA_PCT', 10, 'DEFAULT', '2026-01-01', { unit: '%' }),
];
const ln = (o: Partial<CostLineInput>): CostLineInput => ({ rowNo: 1, markNo: 'A', description: null, section: 'ISMC 100x50', sectionKey: 'ISMC100X50', lengthMm: 6000, qtyPerSet: 1, kgPerM: null, unitWtKg: null, category: 'STRUCTURE', scope: 'IN_SCOPE', nonBillable: false, rateKey: null, sets: 1, group: null, fabCat: 'CH_ANG', ...o });
const inp = (lines: CostLineInput[], extra: RateRow[] = []): CostInput => ({
  lines,
  galvanised: false,
  billingBasis: 'BLACK',
  destState: null,
  vaPct: null,
  quoteDate: D,
  sectionKgm: { ISMC100X50: 10, FLAT30X3: 0.707 },
  purchaseItems: { ISMC100X50: 'ISMC 100x50', FLAT30X3: 'Flat 30x3' },
  planWastagePct: { ISMC100X50: 0, FLAT30X3: 0 },
  rates: [...masters(), ...extra],
  stdBarMm: 6000,
});

test('3.2 MT costing -> +3.50 on every line; 12 MT -> +0', () => {
  // 6000 mm × 10 kg/m = 60 kg a piece.
  const small = computeCosting(inp([ln({ rowNo: 1, sets: 30 }), ln({ rowNo: 2, markNo: 'B', sets: 24 })]));
  assert.equal(small.steelLot?.slab, 'SMALL_1MT');
  assert.deepEqual(small.lines.map((l) => l.rmRate), [58.5, 58.5]);
  assert.match(small.checks.messages[0], /^Steel 3\.2 MT → 1–5 MT slab \+3\.50\/kg/);
  const big = computeCosting(inp([ln({ sets: 200 })]));
  assert.equal(big.steelLot?.slab, 'TRUCK_10MT');
  assert.equal(big.lines[0].rmRate, 55);
  assert.equal(big.lines[0].rmParts?.label, 'Firm (PO 01-12)');
});

test('a 1.8 MT cut-length line in a 12 MT costing -> +0.50 on that line only', () => {
  const r = computeCosting(inp([ln({ rowNo: 1, sets: 170 }), ln({ rowNo: 2, markNo: 'C', lengthMm: 3000, qtyPerSet: 2, sets: 30 })]));
  assert.equal(r.steelLot?.totalKg, 12000);
  assert.equal(r.lines[0].rmRate, 55);
  assert.equal(r.lines[1].rmRate, 55.5);
  assert.equal(r.lines[1].rmParts?.shortCut, 0.5);
});

test('FLAT30X3 on the family rate -> +5.50 size extra (not with a size row)', () => {
  const f = computeCosting(inp([ln({ section: 'Flat 30x3', sectionKey: 'FLAT30X3', sets: 700 })]));
  assert.equal(f.lines[0].rmParts?.size, 5.5);
  assert.equal(f.lines[0].rmRate, 50 + 3.5 + 5.5);
  const own = computeCosting(inp([ln({ section: 'Flat 30x3', sectionKey: 'FLAT30X3', sets: 700 })], [rate('RM_RATE', 56, 'FLAT30X3', '2026-12-02', { rateType: 'PO' })]));
  assert.equal(own.lines[0].rmParts?.size, 0);
  assert.equal(own.lines[0].rmRate, 56 + 3.5);
});
