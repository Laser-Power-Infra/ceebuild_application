// BOM validation (Puja 10-12-2026, "BOM shows validation but nothing can be validated", UPCL NC26Y-00008).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoMapHeaders, parsePieces } from '../src/lib/bom/parse';
import { checkPieces, type CheckPiece, type SectionStd } from '../src/lib/bom/checks';
import {
  acceptableItem,
  acceptancesFrom,
  confirmBomDecision,
  fractionalAcceptKey,
  groupFlags,
  isAcceptKind,
  markLengthAcceptKey,
  NO_ACCEPTANCES,
  sectionAcceptKey,
  type FlagPiece,
} from '../src/lib/bom/flagAccept';

const master = new Map<string, SectionStd>([
  ['ISMC100X50', { kgPerM: 9.56, approved: true }],
  ['ISA50X50X6', { kgPerM: 4.5, approved: true }],
  ['ISA45X45X5', { kgPerM: 3.4, approved: false }],
]);
const base: CheckPiece = { markNo: 'A', sectionKey: 'ISA50X50X6', lengthMm: 1000, qtyPerSet: 1, sets: 10, totalQty: 10, kgPerM: null, unitWtKg: null };

test('blank qty: Qty/set given with Sets and Total qty blank is flagged (UPCL TOP-CHNL-11KV)', () => {
  const [onlyQps, none, ok, onlySets] = checkPieces(
    [
      { ...base, markNo: 'TOP-CHNL-11KV', sectionKey: 'ISMC100X50', qtyPerSet: 1, sets: null, totalQty: null },
      { ...base, markNo: 'B', qtyPerSet: null, sets: null, totalQty: null },
      { ...base, markNo: 'C' },
      { ...base, markNo: 'D', qtyPerSet: null, sets: 4, totalQty: null },
    ],
    master,
  );
  assert.equal(onlyQps.flagBlankQty, true);
  assert.match(onlyQps.issues ?? '', /Qty\/set 1 given but Sets and Total qty are blank/);
  assert.equal(none.flagBlankQty, true);
  assert.match(none.issues ?? '', /Qty is blank/);
  assert.equal(ok.flagBlankQty, false);
  assert.equal(onlySets.flagBlankQty, true);
});

test('blank qty from the sheet: a mapped but empty Sets column leaves no quantity; no Sets column = qty is the total', () => {
  const withSets = [['Mark', 'Section', 'Length', 'Qty/Set', 'Sets'], ['BELTING-ANGLE', 'ISA 50x50x6', 1780, 1, '']];
  const p1 = parsePieces(withSets, 0, autoMapHeaders(withSets[0] as string[]));
  assert.equal(p1[0].totalQty, null);
  assert.equal(checkPieces([{ ...p1[0], sectionKey: 'ISA50X50X6' }], master)[0].flagBlankQty, true);

  const noSets = [['Mark', 'Section', 'Length', 'Qty/Set'], ['BELTING-ANGLE', 'ISA 50x50x6', 1780, 1]];
  const p2 = parsePieces(noSets, 0, autoMapHeaders(noSets[0] as string[]));
  assert.equal(p2[0].totalQty, 1);
  assert.equal(checkPieces([{ ...p2[0], sectionKey: 'ISA50X50X6' }], master)[0].flagBlankQty, false);
});

test('section accepted for the order clears the flag on every row of that section only', () => {
  const pieces = [
    { ...base, markNo: 'S1', sectionKey: 'ISA45X45X5' }, // in master, not approved
    { ...base, markNo: 'S2', sectionKey: 'ISA45X45X5' },
    { ...base, markNo: 'S3', sectionKey: 'ISA40X40X4' }, // not in master
    { ...base, markNo: 'S4', sectionKey: null }, // blank – never accepted
  ];
  const before = checkPieces(pieces, master);
  assert.deepEqual(before.map((f) => f.flagSection), [true, true, true, true]);
  const acc = acceptancesFrom([
    { kind: 'SECTION', itemKey: sectionAcceptKey('ISA45X45X5') },
    { kind: 'SECTION', itemKey: '' },
  ]);
  const after = checkPieces(pieces, master, acc);
  assert.deepEqual(after.map((f) => f.flagSection), [false, false, true, true]);
  assert.equal(after[0].issues, null);
  assert.match(after[3].issues ?? '', /Section is blank/);
});

test('mark lengths accepted as on purpose clear the flag; a new length flags again', () => {
  const two = [
    { ...base, markNo: 'BRACING-ANGLE', lengthMm: 2380 },
    { ...base, markNo: 'bracing-angle ', lengthMm: 2370 },
  ];
  assert.ok(checkPieces(two, master).every((f) => f.flagMarkLength));
  const acc = acceptancesFrom([{ kind: 'MARK_LENGTH', itemKey: markLengthAcceptKey('BRACING-ANGLE', [2380, 2370]) }]);
  assert.ok(checkPieces(two, master, acc).every((f) => !f.flagMarkLength && f.issues === null));
  const three = [...two, { ...base, markNo: 'BRACING-ANGLE', lengthMm: 2390 }];
  assert.ok(checkPieces(three, master, acc).every((f) => f.flagMarkLength), 'accepted for 2370 / 2380 only');
});

test('fractional sets accepted with a reason; any change to the numbers flags again', () => {
  const row = { ...base, markNo: 'C3', qtyPerSet: 4, sets: 2.5, totalQty: 10 };
  assert.equal(checkPieces([row], master)[0].flagFractionalSets, true);
  assert.match(checkPieces([row], master)[0].issues ?? '', /Sets 2\.5 is not a whole number – qty\/set 4 × sets 2\.5 = 10 pcs/);
  const acc = acceptancesFrom([{ kind: 'FRACTIONAL_SETS', itemKey: fractionalAcceptKey(row) }]);
  assert.equal(checkPieces([row], master, acc)[0].flagFractionalSets, false);
  assert.equal(checkPieces([{ ...row, sets: 3.5, totalQty: 14 }], master, acc)[0].flagFractionalSets, true);
  const t = checkPieces([{ ...base, qtyPerSet: 2, sets: null, totalQty: 5 }], master)[0];
  assert.match(t.issues ?? '', /Total qty 5 ÷ qty\/set 2 = 2\.5 sets/);
});

test('blank qty and kg/m can never be accepted', () => {
  assert.equal(isAcceptKind('BLANK_QTY'), false);
  assert.equal(isAcceptKind('KGM'), false);
  const acc = acceptancesFrom([{ kind: 'BLANK_QTY', itemKey: 'A' }, { kind: 'KGM', itemKey: 'ISA50X50X6' }]);
  const [f] = checkPieces([{ ...base, totalQty: null, sets: null, kgPerM: 6 }], master, acc);
  assert.equal(f.flagBlankQty, true);
  assert.equal(f.flagKgm, true);
});

test('checklist groups: open vs accepted; only open, non-blank items can be accepted', () => {
  const pieces: FlagPiece[] = [
    { ...base, id: 1, markNo: 'S1', sectionKey: 'ISA45X45X5', section: 'ISA 45x45x5' },
    { ...base, id: 2, markNo: 'S2', sectionKey: 'ISA40X40X4', section: 'ISA 40x40x4' },
    { ...base, id: 3, markNo: 'S3', sectionKey: null, section: null },
    { ...base, id: 4, markNo: 'M', lengthMm: 1200 },
    { ...base, id: 5, markNo: 'M', lengthMm: 1250 },
    { ...base, id: 6, markNo: 'Q', totalQty: null, sets: null },
  ];
  const acc = acceptancesFrom([{ kind: 'SECTION', itemKey: 'ISA45X45X5' }]);
  const raw = checkPieces(pieces, master);
  const eff = checkPieces(pieces, master, acc);
  const g = groupFlags(pieces, raw, eff);
  assert.deepEqual(
    g.sections.map((s) => [s.key, s.open, s.blank, s.ids]),
    [
      ['', true, true, [3]],
      ['ISA40X40X4', true, false, [2]],
      ['ISA45X45X5', false, false, [1]],
    ],
  );
  assert.equal(acceptableItem(g, 'SECTION', 'ISA45X45X5'), null, 'already accepted');
  assert.equal(acceptableItem(g, 'SECTION', ''), null, 'blank section');
  assert.match(acceptableItem(g, 'SECTION', 'ISA40X40X4')?.detail ?? '', /ISA 40x40x4 – 1 row/);
  const key = markLengthAcceptKey('M', [1200, 1250]);
  assert.deepEqual(g.markLengths.map((m) => [m.key, m.ids, m.open]), [[key, [4, 5], true]]);
  assert.ok(acceptableItem(g, 'MARK_LENGTH', key));
  assert.deepEqual(g.blankQty, [6]);
  assert.equal(groupFlags(pieces, raw, checkPieces(pieces, master, NO_ACCEPTANCES)).sections.find((s) => s.key === 'ISA45X45X5')?.open, true);
});

test('confirm rule: Satya confirms once everything is resolved; a blank qty blocks everyone; other flags need an Admin note', () => {
  assert.deepEqual(confirmBomDecision({ open: { rows: 0, blankQty: 0 }, admin: false, note: '' }), { ok: true, override: false });
  const blank = confirmBomDecision({ open: { rows: 3, blankQty: 3 }, admin: false, note: '' });
  assert.equal(blank.ok, false);
  assert.match(!blank.ok ? blank.error : '', /3 row\(s\) have no quantity/);
  assert.equal(confirmBomDecision({ open: { rows: 3, blankQty: 1 }, admin: true, note: 'client said so' }).ok, false, 'never overridden');
  const open = confirmBomDecision({ open: { rows: 2, blankQty: 0 }, admin: false, note: 'x' });
  assert.equal(open.ok, false);
  assert.match(!open.ok ? open.error : '', /accept them with a reason/);
  assert.equal(confirmBomDecision({ open: { rows: 2, blankQty: 0 }, admin: true, note: ' ' }).ok, false);
  assert.deepEqual(confirmBomDecision({ open: { rows: 2, blankQty: 0 }, admin: true, note: 'GTP rev 2' }), { ok: true, override: true });
});
