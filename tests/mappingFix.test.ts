import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocked, lengthFits, lotProgress, matchEntry, mentionsShortage, needsFix, type Candidate } from '../src/lib/planning/mappingFix';
import { checkIndent, cutsFromPatterns } from '../src/lib/rm/indentCheck';

const base = { id: 1, mapStatus: null, orderId: 5, manualMarkNo: 'M1', remark: null, cardLineId: null };

test('which entries need fixing', () => {
  assert.equal(needsFix({ ...base, mapStatus: 'MANUAL' }), 'To be mapped');
  assert.equal(needsFix({ ...base, orderId: null, manualMarkNo: null }), 'Order / mark empty');
  assert.equal(needsFix({ ...base, remark: 'Other (not planned): cut for Assam' }), 'Other (not planned)');
  assert.equal(needsFix({ ...base, remark: '75x6 1450 – verbal instruction of puja mam' }), 'Instruction in the remark');
  assert.equal(needsFix({ ...base, mapStatus: 'MAPPED', remark: 'verbal instruction' }), null);
  assert.equal(needsFix({ ...base, cardLineId: 9 }), null);
});

test('02-12 locked lines are never re-mapped', () => {
  assert.equal(isLocked('Old stock already cut 01-12-2026 (Satya mail …) – locked, never re-mapped'), true);
  assert.equal(needsFix({ ...base, mapStatus: 'MANUAL', remark: 'Old stock already cut 01-12-2026 (x)' }), null);
});

test('length: +0 / +20 mm, never shorter', () => {
  assert.equal(lengthFits(1450, 1450), true);
  assert.equal(lengthFits(1470, 1450), true);
  assert.equal(lengthFits(1471, 1450), false);
  assert.equal(lengthFits(1449, 1450), false);
});

const c = (o: Partial<Candidate>): Candidate => ({ source: 'a', orderId: 1, poNumber: 'P1', markNo: 'M1', sectionKey: 'FLAT75X6', lengthMm: 1450, pending: 100, due: '2026-12-20', ref: 'x', ...o });

test('match: one, several (earliest due), none, source order', () => {
  const e = { sectionKey: 'FLAT75X6', lengthMm: 1450, pcs: 28 };
  assert.equal(matchEntry(e, [c({})]).kind, 'ONE');
  const many = matchEntry(e, [c({ orderId: 2, due: '2026-12-30' }), c({ orderId: 3, due: '2026-12-10' })]);
  assert.equal(many.kind, 'MANY');
  assert.equal(many.chosen?.orderId, 3);
  assert.equal(many.others.length, 1);
  assert.equal(matchEntry(e, [c({ pending: 10 })]).kind, 'NONE');
  // a beats b even when b is earlier
  const ab = matchEntry(e, [c({ source: 'b', orderId: 9, due: '2026-12-01' }), c({ source: 'a', orderId: 4 })]);
  assert.equal(ab.chosen?.orderId, 4);
  // falls through to the short-supply lot (d) when no BOM line has room
  assert.equal(matchEntry(e, [c({ pending: 0 }), c({ source: 'd', orderId: 7 })]).chosen?.orderId, 7);
  assert.equal(matchEntry({ sectionKey: null, lengthMm: 1450, pcs: 1 }, [c({})]).kind, 'NONE');
});

test('shortage words in mails', () => {
  assert.equal(mentionsShortage('Material found short at Rangia store'), true);
  assert.equal(mentionsShortage('Short supply of GI flats – invoice CB/165/2026'), true);
  assert.equal(mentionsShortage('Dispatch plan for next week'), false);
});

test('Assam lot: 28 of 315 done', () => {
  const p = lotProgress([{ qtyShort: 225, done: 28 }, { qtyShort: 90, done: 0 }]);
  assert.deepEqual([p.short, p.done], [315, 28]);
});

test('R96: indent with one mark removed is blocked; full indent passes', () => {
  const bom = [
    { markNo: 'M1', sectionKey: 'FLAT75X6', lengthMm: 1450, qtyPerSet: 1, sets: 225, totalQty: 225 },
    { markNo: 'M2', sectionKey: 'FLAT75X6', lengthMm: 1450, qtyPerSet: 1, sets: 90, totalQty: 90 },
  ];
  const full = cutsFromPatterns([{ sectionKey: 'FLAT75X6', count: 79, cuts: [{ markNo: 'M1', lengthMm: 1450 }, { markNo: 'M1', lengthMm: 1450 }, { markNo: 'M1', lengthMm: 1450 }, { markNo: 'M2', lengthMm: 1450 }] }]);
  // 79 bars × 3 M1 = 237 ≥ 225; 79 × 1 M2 = 79 < 90 → still short on M2
  assert.equal(checkIndent(bom, full, ['M1', 'M2']).misses.some((m) => m.markNo === 'M2' && m.kind === 'QTY'), true);
  const ok = cutsFromPatterns([
    { sectionKey: 'FLAT75X6', count: 75, cuts: [{ markNo: 'M1', lengthMm: 1450 }, { markNo: 'M1', lengthMm: 1450 }, { markNo: 'M1', lengthMm: 1450 }, { markNo: 'M2', lengthMm: 1450 }] },
    { sectionKey: 'FLAT75X6', count: 15, cuts: [{ markNo: 'M2', lengthMm: 1450 }] },
  ]);
  assert.deepEqual(checkIndent(bom, ok, ['M1', 'M2']).misses, []);
  const removed = ok.filter((x) => x.markNo !== 'M2');
  const r = checkIndent(bom, removed, ['M1', 'M2']);
  assert.equal(r.misses.length, 1);
  assert.equal(r.misses[0].kind, 'NOT_IN_INDENT');
  // drawing mark without a BOM line
  assert.equal(checkIndent(bom, ok, ['M1', 'M2', 'M3']).misses[0].kind, 'NOT_IN_BOM');
  // no drawing captured: note, not a block
  assert.equal(checkIndent(bom, ok, null).notes.length, 1);
  // stock covers part of the need
  assert.deepEqual(checkIndent(bom, removed, null, new Map([['M2', 90]])).misses, []);
  // wrong length beyond +20
  const long = cutsFromPatterns([{ sectionKey: 'FLAT75X6', count: 400, cuts: [{ markNo: 'M1', lengthMm: 1480 }, { markNo: 'M2', lengthMm: 1450 }] }]);
  assert.equal(checkIndent(bom, long, null).misses[0].kind, 'LENGTH');
});
