import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bareMark, compareQuotedApproved, pieceKg, type ApprovedPiece, type CompareInput, type QuotedLine } from '../src/lib/quotedVsApproved';
import { bomBasis, bomWtPerSet, isStructureItem, offerBomBlocker, QUOTED_WITHOUT_BOM } from '../src/lib/offerBom';

const q = (mark: string, sectionKey: string, lengthMm: number, qtyPerSet: number, extra: Partial<QuotedLine> = {}): QuotedLine => ({
  itemBomId: 1,
  structure: 'Type A',
  drawingNo: 'EPC-PD-2023-HT-011',
  markNo: mark,
  description: null,
  section: sectionKey,
  sectionKey,
  lengthMm,
  qtyPerSet,
  kgPerM: null,
  unitWtKg: null,
  sets: 10,
  ...extra,
});
let pid = 0;
const a = (mark: string, sectionKey: string, lengthMm: number, qtyPerSet: number, extra: Partial<ApprovedPiece> = {}): ApprovedPiece => ({
  id: ++pid,
  markNo: `EPC-PD-2023-HT-011/${mark}`,
  drawingHint: 'EPC-PD-2023-HT-011',
  description: null,
  section: sectionKey,
  sectionKey,
  lengthMm,
  qtyPerSet,
  sets: 10,
  totalQty: qtyPerSet * 10,
  kgPerM: null,
  unitWtKg: null,
  ...extra,
});
const KGM = { ISMC100X50: 9.56, ISA65X65X6: 5.8, ISA75X75X6: 6.8, FLAT50X8: 3.14 };
const base = (quoted: QuotedLine[], approved: ApprovedPiece[], extra: Partial<CompareInput> = {}): CompareInput => ({
  quoted,
  approved,
  sectionKgm: KGM,
  quotedRatePerKg: { 1: 90 },
  rmRate: { ISA65X65X6: 52, ISA75X75X6: 54, ISMC100X50: 55, FLAT50X8: 53 },
  ...extra,
});

test('marks are compared without the drawing / quotation prefix', () => {
  assert.equal(bareMark('EPC-PD-2023-HT-011/R01'), 'R01');
  assert.equal(bareMark('1.2-R01'), 'R01');
  assert.equal(bareMark('r09'), 'R09');
  assert.equal(pieceKg({ sectionKey: 'ISMC100X50', kgPerM: 9, lengthMm: 2000, unitWtKg: null }, KGM), 19.12);
  assert.equal(pieceKg({ sectionKey: null, kgPerM: null, lengthMm: null, unitWtKg: 0.5 }, KGM), 0.5);
});

test('identical BOMs: no scope or price difference', () => {
  const r = compareQuotedApproved(base([q('R01', 'ISMC100X50', 2200, 2), q('R19', 'FLAT50X8', 579, 8)], [a('R01', 'ISMC100X50', 2200, 2), a('R19', 'FLAT50X8', 579, 8)]));
  assert.equal(r.scopeDifference, false);
  assert.equal(r.priceDifference, false);
  assert.equal(r.counts.same, 2);
  assert.equal(r.deltaKg, 0);
  assert.equal(r.quotedWtPerSetKg, r.approvedWtPerSetKg);
});

test('added / missing marks, length and qty changes with weight x quoted rate', () => {
  const r = compareQuotedApproved(
    base(
      [q('R01', 'ISMC100X50', 2200, 2), q('R12', 'FLAT50X8', 264, 6), q('R19', 'FLAT50X8', 579, 8)],
      [a('R01', 'ISMC100X50', 2300, 2), a('R19', 'FLAT50X8', 579, 10), a('R30', 'FLAT50X8', 1000, 1)],
    ),
  );
  assert.equal(r.scopeDifference, true);
  assert.deepEqual(r.counts, { added: 1, missing: 1, section: 0, length: 1, qty: 1, same: 0 });
  const by = Object.fromEntries(r.rows.map((x) => [x.mark, x]));
  // R01 +100 mm x 9.56 kg/m x 2/set x 10 sets = +19.12 kg
  assert.deepEqual(by.R01.kinds, ['LENGTH']);
  assert.equal(by.R01.deltaKg, 19.12);
  assert.equal(by.R01.weightImpactRs, 1720.8);
  // R12 missing: -0.264 x 3.14 x 6 x 10 = -49.738 kg
  assert.deepEqual(by.R12.kinds, ['MISSING']);
  assert.equal(by.R12.deltaKg, -49.738);
  // R30 added: 1 m x 3.14 x 1 x 10 = 31.4 kg
  assert.deepEqual(by.R30.kinds, ['ADDED']);
  assert.equal(by.R30.deltaKg, 31.4);
  // R19 qty 8 -> 10: 0.579 x 3.14 x 2 x 10 = 36.361 kg
  assert.deepEqual(by.R19.kinds, ['QTY']);
  assert.equal(by.R19.deltaKg, 36.361);
  assert.equal(r.deltaKg, 37.144);
  assert.equal(r.weightImpactRs, 3342.93);
  assert.equal(r.priceDifference, true);
  // Differences listed first, then by drawing / mark.
  assert.deepEqual(r.rows.map((x) => x.kinds[0]), ['ADDED', 'MISSING', 'LENGTH', 'QTY']);
});

test('section change: weight at the quoted rate plus the RM rate difference from the cost master', () => {
  const r = compareQuotedApproved(base([q('R09', 'ISA65X65X6', 1832, 3)], [a('R09', 'ISA75X75X6', 1832, 3)]));
  const x = r.rows[0];
  assert.deepEqual(x.kinds, ['SECTION']);
  // weight/set 1.832 x 3 x (6.8 - 5.8) = 5.496 kg/set; x 10 sets = 54.96 kg
  assert.equal(x.deltaKg, 54.96);
  assert.equal(x.weightImpactRs, Math.round(54.96 * 90 * 100) / 100);
  // approved weight 1.832 x 6.8 x 3 x 10 = 373.728 kg x (54 - 52)
  assert.equal(x.sectionRateImpactRs, 747.46);
  assert.equal(r.priceImpactRs, Math.round((54.96 * 90 + 747.456) * 100) / 100);
  assert.equal(r.unpriced, 0);
});

test('no quoted rate or RM rate: the line is counted as not valued, never guessed', () => {
  const r = compareQuotedApproved(base([q('R09', 'ISA65X65X6', 1832, 3)], [a('R09', 'ISA75X75X6', 1832, 3)], { quotedRatePerKg: { 1: null }, rmRate: {} }));
  assert.equal(r.rows[0].weightImpactRs, null);
  assert.equal(r.rows[0].sectionRateImpactRs, null);
  assert.equal(r.unpriced, 2);
  assert.equal(r.priceImpactRs, 0);
  assert.equal(r.priceDifference, false);
  assert.equal(r.scopeDifference, true);
});

test('a quoted BOM without drawing no. still matches by a unique mark; same mark on several rows adds up', () => {
  const r = compareQuotedApproved(
    base([q('FCV-1', 'FLAT50X8', 2350, 26, { drawingNo: null })], [a('FCV-1', 'FLAT50X8', 2350, 20), a('FCV-1', 'FLAT50X8', 2350, 6)]),
  );
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.rows[0].kinds, ['SAME']);
  assert.equal(r.scopeDifference, false);
});

test('approved sets from total qty / qty per set when the sets column is blank', () => {
  const r = compareQuotedApproved(base([q('R01', 'ISMC100X50', 2200, 2)], [a('R01', 'ISMC100X50', 2200, 3, { sets: null, totalQty: 9 })]));
  // 1 extra piece per set x 2.2 m x 9.56 kg/m x 3 sets
  assert.equal(r.rows[0].deltaKg, 63.096);
});

test('a structure quoted for 0 sets is not part of the quoted scope (no "missing" marks)', () => {
  const r = compareQuotedApproved(base([q('R01', 'ISMC100X50', 2200, 2), q('911', 'FLAT50X8', 754, 1, { drawingNo: 'PSC-001', sets: 0 })], [a('R01', 'ISMC100X50', 2200, 2)]));
  assert.equal(r.scopeDifference, false);
  assert.equal(r.rows.length, 1);
});

test('offer stage: structure items need a BOM; bought-out do not', () => {
  assert.equal(isStructureItem({ itemNameParty: 'V cross arm 100x50 channel', ourItemName: null }), true);
  assert.equal(isStructureItem({ itemNameParty: 'DTR fencing structure', ourItemName: 'DTR FENCING' }), true);
  assert.equal(isStructureItem({ itemNameParty: 'Hex bolts and nuts M16x40', ourItemName: null }), false);
  assert.equal(isStructureItem({ itemNameParty: 'GI wire 8 SWG', ourItemName: null }), false);
  assert.equal(isStructureItem({ itemNameParty: 'Danger plate 11 kV', ourItemName: null }), false);
  assert.equal(isStructureItem({ itemNameParty: 'Channel 100x50', ourItemName: null, ourItemNot: 'TRADING' }), false);
  assert.equal(isStructureItem({ itemNameParty: 'Freight to KESCo (Kanpur) – special vehicle', ourItemName: null }), false);
  assert.equal(isStructureItem({ itemNameParty: 'Goat proof security GI fencing', ourItemName: null }), true);
  assert.equal(offerBomBlocker({ structure: true, price: '95.5', bomLines: null }), QUOTED_WITHOUT_BOM);
  assert.equal(offerBomBlocker({ structure: true, price: '95.5', bomLines: 0 }), QUOTED_WITHOUT_BOM);
  assert.equal(offerBomBlocker({ structure: true, price: '95.5', bomLines: 4 }), null);
  assert.equal(offerBomBlocker({ structure: true, price: null, bomLines: null }), null);
  assert.equal(offerBomBlocker({ structure: false, price: '12', bomLines: null }), null);
  assert.equal(bomBasis(null, false), 'NONE');
  assert.equal(bomBasis({ source: 'APPROVED_DRAWING', drawingId: 3 }, false), 'LIBRARY_DRAWING');
  assert.equal(bomBasis({ source: 'ENQUIRY_DRAWING', drawingId: null }, true), 'DRAWING_CAPTURE');
  assert.equal(bomBasis({ source: 'ENQUIRY_DRAWING', drawingId: null }, false), 'ENQUIRY_DRAWING');
  assert.equal(bomBasis({ source: 'MANUAL', drawingId: null }, false), 'MANUAL');
  const lines = [
    { category: 'STRUCTURE', scope: 'IN_SCOPE', sectionKey: 'ISMC100X50', kgPerM: 9, lengthMm: 2000, qtyPerSet: 2, unitWtKg: null },
    { category: 'STRUCTURE', scope: 'NOT_IN_SCOPE', sectionKey: 'ISMC100X50', kgPerM: 9, lengthMm: 2000, qtyPerSet: 2, unitWtKg: null },
    { category: 'NUTS_BOLTS', scope: 'IN_SCOPE', sectionKey: null, kgPerM: null, lengthMm: null, qtyPerSet: 8, unitWtKg: 0.2 },
  ];
  assert.equal(bomWtPerSet(lines, KGM), 38.24);
  assert.equal(bomWtPerSet(lines, {}), 36);
});
