import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreed, clearableFails, compareMarks, decideFile, decideItems, decideOfferCheck, marksInReading, offerReadersDiffer, type FileReading, type ItemReading, type OfferReading } from '../src/lib/ai/doubleValidate';

// Two AI readers, rules decide (Puja 23-12-2026).
const OUR = ['GI EARTHING STRIP', 'V CROSS ARM'];
const LIB = ['11 KV V CROSS ARM – 8M PSC'];
const lines = [{ itemId: 7, text: 'GI strip 25x3', unit: 'KG', qty: '500' }];
const it = (o: Partial<ItemReading['lines'][0]>): ItemReading => ({ lines: [{ itemId: 7, ourItem: 'GI Earthing Strip', libraryType: null, section: 'FLAT 25X3', ...o }] });

test('value: two agree, or the third settles it; three different values stay open', () => {
  const same = (a: number, b: number) => a === b;
  assert.equal(agreed(1, 1, undefined, same), 1);
  assert.equal(agreed(1, 2, undefined, same), undefined);
  assert.equal(agreed(1, 2, 2, same), 2);
  assert.equal(agreed(1, 2, 3, same), undefined);
});

test('enquiry item: both readers = PASS, a missing reader is never a pass, a name outside our list is ignored', () => {
  const ok = decideItems(lines, it({}), it({ section: '25x3 flat' }), null, OUR, LIB);
  assert.equal(ok.items[0].ourItem, 'GI EARTHING STRIP');
  assert.equal(decideItems(lines, it({}), null, null, OUR, LIB).result, 'NO_READ');
  const bad = decideItems(lines, it({}), it({ libraryType: LIB[0] }), null, OUR, LIB);
  assert.equal(bad.result, 'FAIL');
  assert.deepEqual(bad.items[0].open.includes('drawing type'), true);
  assert.equal(decideItems(lines, it({}), it({ libraryType: LIB[0] }), it({}), OUR, LIB).items[0].libraryType, null, 'third reader settles it');
  assert.equal(decideItems(lines, it({ ourItem: 'SOMETHING NEW' }), it({ ourItem: 'SOMETHING NEW' }), null, OUR, LIB).items[0].ourItem, null);
});

const of = (ok: boolean, c10 = true): OfferReading => ({ items: [{ itemId: 1, bomOk: ok, costOk: true, issues: ok ? [] : ['bracing missing'] }], checks: [{ code: 'C10', acceptable: c10, why: 'x' }] });
test('offer: passes only when both (or the third) find every item and every open check right', () => {
  assert.equal(decideOfferCheck([1], ['C10'], of(true), of(true), null).result, 'PASS');
  assert.equal(decideOfferCheck([1], ['C10'], of(false), of(false), of(true)).result, 'FAIL', 'both say wrong – the third is no vote');
  assert.equal(offerReadersDiffer([1], ['C10'], of(true), of(false)), true);
  assert.equal(decideOfferCheck([1], ['C10'], of(true), of(false), of(true)).result, 'PASS');
  assert.equal(decideOfferCheck([1], ['C10'], of(true), of(false), null).result, 'FAIL');
  assert.equal(decideOfferCheck([1], ['C10'], of(true), of(true, false), null).result, 'FAIL');
  assert.equal(decideOfferCheck([1, 2], [], of(true), of(true), null).result, 'FAIL', 'an item not answered is not right');
  assert.equal(decideOfferCheck([1], [], of(true), null, null).result, 'NO_READ');
});

test('AI never clears a hard fail, finish, unit, drawing match, minimum VA / rate band or a pending reading', () => {
  const r = (code: string, status = 'FAIL', hardFail = false) => ({ code, status, hardFail }) as Parameters<typeof clearableFails>[0][0];
  for (const c of ['C2', 'C3', 'C4', 'C12']) assert.ok('blocked' in clearableFails([r(c)]), c);
  assert.ok('blocked' in clearableFails([r('C6', 'FAIL', true)]));
  assert.ok('blocked' in clearableFails([r('C8', 'PENDING')]));
  assert.deepEqual(clearableFails([r('C10'), r('C1', 'PASS')]), { codes: ['C10'] });
});

const order = [
  { mark: 'EPC-PD-2023-HT-014/R08', sectionKey: 'FLAT50X6', lengthMm: 340, qtyPerSet: 2, unitWtKg: 0.8 },
  { mark: 'CL-1', sectionKey: 'FLAT50X6', lengthMm: 340, qtyPerSet: 4, unitWtKg: 0.8 },
];
const f = (o: Partial<FileReading> = {}): FileReading => ({ kind: 'STRUCTURE_DRAWING', madeByCeebuild: false, approvalSeen: true, drawingNo: 'DP-6', revision: 'Rev 0', marks: [{ mark: 'CL-1', section: 'Flat 50x6', lengthMm: 340, qty: 4, weightKg: null }], ...o });
const tol = { lenMm: 2, wtPct: 2 };
test('drawing file: mapped by mark, or by section + length with qty / weight – never by the section alone', () => {
  assert.deepEqual([...marksInReading(f(), order, tol)], ['CL-1']);
  assert.deepEqual([...marksInReading(f({ marks: [{ mark: '9', section: 'Flat 50x6', lengthMm: 341, qty: 2, weightKg: null }] }), order, tol)], ['EPC-PD-2023-HT-014/R08']);
  assert.equal(marksInReading(f({ marks: [{ mark: null, section: 'Flat 50x6', lengthMm: 340, qty: null, weightKg: null }] }), order, tol).size, 0);
  assert.equal(marksInReading(f({ marks: [{ mark: 'CL-1', section: 'Flat 50x6', lengthMm: 500, qty: 4, weightKg: null }] }), order, tol).size, 0, 'same mark, other length = not the same part');
});

test('drawing file: confirmed only with the same no., revision and approval from both; own drawing / QAP leaves the list', () => {
  const ok = decideFile(order, f(), f({ drawingNo: 'dp 6', revision: '0' }), null, tol);
  assert.equal(ok.action, 'CONFIRM');
  assert.deepEqual(ok.action === 'CONFIRM' && ok.marks, ['CL-1']);
  assert.equal(decideFile(order, f(), f({ drawingNo: 'DP-4' }), null, tol).action, 'KEEP');
  assert.equal(decideFile(order, f({ approvalSeen: false }), f({ approvalSeen: false }), null, tol).action, 'KEEP');
  assert.equal(decideFile(order, f({ kind: 'QAP' }), f({ kind: 'QAP' }), null, tol).action, 'NOT_DRAWING');
  const own = (approvalSeen: boolean) => f({ madeByCeebuild: true, approvalSeen });
  assert.equal(decideFile(order, own(false), own(false), null, tol).action, 'NOT_DRAWING');
  assert.equal(decideFile(order, own(true), own(true), null, tol).action, 'CONFIRM', 'our drawing approved by the client is the approved copy');
  assert.equal(decideFile(order, own(true), own(false), own(false), tol).action, 'KEEP', 'approval seen by one reader – never taken off');
  assert.equal(decideFile(order, f({ kind: 'QAP' }), f(), null, tol).action, 'KEEP');
  assert.equal(decideFile(order, f(), null, null, tol).action, 'KEEP');
});

test('BOM vs sheet: ok / differs only on values two readers give; the code after the drawing no. is the mark', () => {
  const r = (len: number | null, qty: number | null) => f({ marks: [{ mark: 'R08', section: null, lengthMm: len, qty, weightKg: null }] });
  const st = (...x: (FileReading | null)[]) => compareMarks([order[0]], x, tol)[0];
  assert.equal(st(r(341, 2), r(341, 2), null).state, 'OK');
  assert.equal(st(r(437, 2), r(437, 2), null).text, 'length BOM 340, sheet 437');
  assert.equal(st(r(437, 2), r(340, 2), null).state, 'NOT_AGREED');
  assert.equal(st(r(437, 2), r(340, 2), r(340, 2)).state, 'OK');
  assert.equal(st(r(340, 4), r(340, 4), null).state, 'DIFFERS');
  assert.equal(st(f(), f(), null).state, 'NOT_ON_SHEET');
  assert.deepEqual(compareMarks(order, [r(340, 2), null, null], tol), []);
});

test('offer held by the AI readers names their finding, not "check failed"', async () => {
  const { decideOffer } = await import('../src/lib/offer/autoSend');
  const d = decideOffer({ mode: 'AUTO', checkStatus: 'PENDING_PUJA', checkCurrent: true, globalOn: false, docketHold: null, partyHold: null, blockers: ['x'], aiFinding: 'price below the costing', to: ['a@b.in'], mailGuard: null });
  assert.equal(d.action, 'HELD');
  assert.match(d.reason, /price below the costing/);
});
