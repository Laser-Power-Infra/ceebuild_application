import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bomFinishMismatch, bomFlagsFor, detectFinish, FINISH_NOT_SPECIFIED, matchEnquiryLine, offerLineBlockers, sizeDims, type OfferCheckInput } from '../src/lib/finish';
import { computeCosting, type CostInput, type RateRow } from '../src/lib/costing/calc';

test('finish is read from the enquiry wording', () => {
  assert.equal(detectFinish('MS ANGLE ISA 5050 SIZE 50MM X 50MM X 6MM'), 'MS_BLACK');
  assert.equal(detectFinish('M.S. Flats(50 X 10mm)'), 'MS_BLACK');
  assert.equal(detectFinish('Mild steel channel 100x50'), 'MS_BLACK');
  assert.equal(detectFinish('Black angle 50x50x6'), 'MS_BLACK');
  assert.equal(detectFinish('MS flat plain, not galvanised'), 'MS_BLACK');
  assert.equal(detectFinish('Angle 50x50x6 non-galvanized'), 'MS_BLACK');
  assert.equal(detectFinish('GI FLAT SIZE:25MM X 6MM'), 'HDG');
  assert.equal(detectFinish('G.I Flat 50x10 mm'), 'HDG');
  assert.equal(detectFinish('G.I.Angle 50x50x6mm'), 'HDG');
  assert.equal(detectFinish('Channel hot dip galvanised to IS 2629'), 'HDG');
  assert.equal(detectFinish('HDG cross arm'), 'HDG');
  assert.equal(detectFinish('Flat with minimum zinc deposition 610 g/m2'), 'HDG');
  assert.equal(detectFinish('DTR fencing painted with two coats'), 'PRIMER_PAINTED');
  assert.equal(detectFinish('MS bracket with red oxide primer'), 'PRIMER_PAINTED');
});

test('galvanising wins when both appear; GI never matched inside a word', () => {
  assert.equal(detectFinish('MS angle hot dip galvanised'), 'HDG');
  assert.equal(detectFinish('M.S. channel, galvanized'), 'HDG');
  assert.equal(detectFinish('GIRDER 100x50'), null);
  assert.equal(detectFinish('LOGIC panel bracket'), null);
  assert.equal(detectFinish('Plain washer M16'), null);
  assert.equal(detectFinish('Bentonite, charcoal, salt and black cotton soil'), null);
  assert.equal(detectFinish('Fasteners SetHDG Grade 8.8'), 'HDG');
});

test('no finish word = not specified (never galvanised by default)', () => {
  assert.equal(detectFinish('11 KV V cross arm 1100 mm'), null);
  assert.equal(detectFinish('ANGLE (LT CKT Angle) 50x50x6'), null);
  assert.equal(detectFinish(''), null);
  assert.equal(detectFinish(null), null);
});

test('BOM flags follow the finish: galvanised only for HDG, billed black unless HDG', () => {
  assert.deepEqual(bomFlagsFor('MS_BLACK'), { galvanised: false, painted: false, billingBasis: 'BLACK' });
  assert.deepEqual(bomFlagsFor('PRIMER_PAINTED'), { galvanised: false, painted: true, billingBasis: 'BLACK' });
  assert.deepEqual(bomFlagsFor('HDG'), { galvanised: true, painted: false, billingBasis: 'GALV' });
  assert.deepEqual(bomFlagsFor('OTHER'), { galvanised: false, painted: false, billingBasis: 'BLACK' });
  assert.match(bomFinishMismatch('MS_BLACK', { galvanised: true, painted: false, billingBasis: 'GALV' }) ?? '', /galvanised/);
  assert.match(bomFinishMismatch('MS_BLACK', { galvanised: false, painted: false, billingBasis: 'GALV' }) ?? '', /galvanised weight/);
  // Puja 30-11 item 25: galvanised items are priced on the galvanised weight.
  assert.match(bomFinishMismatch('HDG', { galvanised: true, painted: false, billingBasis: 'BLACK' }) ?? '', /galvanised weight/);
  assert.equal(bomFinishMismatch('HDG', { galvanised: true, painted: false, billingBasis: 'GALV' }), null);
  assert.deepEqual(bomFlagsFor('HDG', 'BLACK'), { galvanised: true, painted: false, billingBasis: 'GALV' });
  assert.equal(bomFinishMismatch(null, { galvanised: true, painted: false, billingBasis: 'GALV' }), null);
});

test('section size from text ignores inch sizes in brackets', () => {
  assert.equal(sizeDims('MS ANGLE ISA 5050 SIZE 50MM X 50MM X 6MM (2" X 2" X 1/4") MINIMUM WEIGHT 4.5 KG PER METRE'), '50X50X6');
  assert.equal(sizeDims('50MM X 50MM X 6MM (2" x 2" X 1/4")'), '50X50X6');
  assert.equal(sizeDims('MS FLAT SIZE 50 MM x 10 MM (2" X 3/8")'), '50X10');
  assert.equal(sizeDims('Fabricated Structures'), null);
});

test('enquiry line found by text (spacing / punctuation ignored)', () => {
  const lines = [{ description: 'GI FLAT SIZE:25MM X 6MM (1" x 1/4") MINIMUM ZINC', qty: '1500' }, { description: 'MS FLAT SIZE 50 MM x 10 MM', qty: '4000' }];
  assert.equal(matchEnquiryLine('GI FLAT SIZE:25MM X 6MM ( 1" x 1/4") MINIMUM ZINC', lines)?.qty, '1500');
  assert.equal(matchEnquiryLine('MS FLAT SIZE 50 MM x 10 MM â€“ ISI mark', lines)?.qty, '4000');
  assert.equal(matchEnquiryLine('MS CHANNEL ISMC 100', lines), null);
});

const base: OfferCheckInput = {
  enquiryText: 'MS FLAT SIZE 50 MM x 10 MM (2" X 3/8")',
  finish: 'MS_BLACK',
  finishSource: 'ENQUIRY',
  ourItemName: 'MS Sections',
  size: '50 MM x 10 MM (2" x 3/8")',
  qty: '5584',
  uom: 'KG',
  bom: null,
  enquiryLine: null,
  qtyRevision: null,
  unitMismatch: null,
};

test('offer line matching its enquiry passes', () => {
  assert.deepEqual(offerLineBlockers(base), []);
  assert.deepEqual(offerLineBlockers({ ...base, bom: { galvanised: false, painted: false, billingBasis: 'BLACK' } }), []);
});

test('CEE-000531: MS enquiry offered galvanised is blocked', () => {
  const b = offerLineBlockers({ ...base, finish: 'HDG' });
  assert.ok(b.some((x) => x.startsWith('Offer differs from enquiry: finish')));
  const bom = offerLineBlockers({ ...base, bom: { galvanised: true, painted: false, billingBasis: 'GALV' } });
  assert.ok(bom.some((x) => /Offer differs from enquiry: finish \(costing BOM/.test(x)));
  const desc = offerLineBlockers({ ...base, ourItemName: 'GI Flat' });
  assert.ok(desc.some((x) => x.startsWith('Offer differs from enquiry: material')));
});

test('finish not specified blocks until an Admin confirms', () => {
  const t = { ...base, enquiryText: '11 KV V cross arm 1100 mm', size: null, ourItemName: 'Fabricated Structures' };
  assert.deepEqual(offerLineBlockers({ ...t, finish: null, finishSource: null }), [FINISH_NOT_SPECIFIED]);
  assert.ok(offerLineBlockers({ ...t, finish: 'HDG', finishSource: 'MANUAL' })[0].startsWith(FINISH_NOT_SPECIFIED));
  assert.deepEqual(offerLineBlockers({ ...t, finish: 'HDG', finishSource: 'CONFIRMED' }), []);
  // An Admin-confirmed change from the enquiry wording (party said so by mail) is allowed.
  assert.deepEqual(offerLineBlockers({ ...base, finish: 'HDG', finishSource: 'CONFIRMED', ourItemName: null }), []);
});

test('section, unit and quantity differences block; a logged qty revision does not', () => {
  assert.ok(offerLineBlockers({ ...base, size: '50 x 6' }).some((x) => x.startsWith('Offer differs from enquiry: section')));
  assert.ok(offerLineBlockers({ ...base, unitMismatch: 'unit mismatch â€“ conversion missing' }).some((x) => x.startsWith('Offer differs from enquiry: unit')));
  // User 04-12: the enquiry mail's unit differing from the docket's is not a blocker (the docket unit is quoted).
  assert.ok(!offerLineBlockers({ ...base, enquiryLine: { qty: '4000', unit: 'NOS' } }).some((x) => x.startsWith('Offer differs from enquiry: unit')));
  const q = offerLineBlockers({ ...base, enquiryLine: { qty: '4000', unit: 'KG' } });
  assert.ok(q.some((x) => x.startsWith('Offer differs from enquiry: quantity')));
  assert.deepEqual(offerLineBlockers({ ...base, enquiryLine: { qty: '4000', unit: 'KG' }, qtyRevision: { to: '5584', by: 'TANMOY' } }), []);
  assert.ok(offerLineBlockers({ ...base, enquiryLine: { qty: '4000', unit: 'KG' }, qtyRevision: { to: '5000', by: 'X' } }).some((x) => x.includes('quantity')));
});

let rid = 1;
const R = (kind: string, subject: string | null, value: number, unit = 'Rs/kg'): RateRow => ({ id: rid++, kind, subject: subject ?? 'DEFAULT', value, unit, effectiveFrom: '2026-01-01' });

test('MS costing: no galvanising cost, no zinc weight addition, billed on black weight', () => {
  const rates: RateRow[] = [
    R('RM_RATE', 'FLAT', 55),
    R('FAB_RATE', 'CH_ANG', 4),
    R('GALV_RATE', null, 18, 'Rs/kg black'),
    R('ZINC_PCT', null, 6, '%'),
    R('ZINC_RATE', null, 300),
    R('GALV_TRANSPORT', null, 1),
    R('WASTAGE_PCT', null, 2, '%'),
    R('VA_PCT', null, 10, '%'),
  ];
  const input = (galvanised: boolean): CostInput => ({
    lines: [{ rowNo: 1, markNo: null, description: 'MS flat', section: 'FLAT50X10', sectionKey: 'FLAT50X10', lengthMm: 1000, qtyPerSet: 1, kgPerM: 3.925, unitWtKg: null, category: 'STRUCTURE', scope: 'IN_SCOPE', nonBillable: false, rateKey: null, sets: 100, group: null, fabCat: 'CH_ANG' }],
    galvanised,
    billingBasis: galvanised ? 'GALV' : 'BLACK',
    destState: null,
    vaPct: 10,
    quoteDate: '2026-11-30',
    sectionKgm: { FLAT50X10: 3.925 },
    purchaseItems: { FLAT50X10: 'FLAT' },
    planWastagePct: {},
    rates,
  });
  const ms = computeCosting(input(false));
  const gi = computeCosting(input(true));
  assert.equal(ms.lines[0].galvWtKg, ms.lines[0].blackWtKg);
  assert.equal(ms.structure.galvWtKg, ms.structure.blackWtKg);
  assert.ok(gi.structure.galvWtKg > gi.structure.blackWtKg);
  assert.equal(ms.lines[0].galv, 0);
  assert.ok(gi.lines[0].galv > 0);
  assert.ok(ms.structure.cost < gi.structure.cost);
});

test('assumed / records finish needs no Admin confirmation and prints the assumption (Puja 25-12-2026)', async () => {
  const f = await import('../src/lib/finish');
  assert.equal(f.finishSettled('ASSUMED'), true);
  assert.equal(f.finishSettled('RECORDS'), true);
  assert.equal(f.finishSettled('MANUAL'), false);
  assert.equal(f.offerFinishText('HDG', f.FINISH_ASSUMED_NOTE), f.FINISH_ASSUMED_TEXT);
});
