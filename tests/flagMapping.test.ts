import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_RULE_NOTE, checkSplit, freePieces, matchesQuery, ruleFor, suggest, type CandidateLine } from '../src/lib/planning/flagMapping';

const line = (o: Partial<CandidateLine>): CandidateLine => ({ orderId: 1, poNumber: 'PO-1', client: 'APDCL', state: 'Assam', shortSupply: false, bomPieceId: 1, markNo: 'B1', sectionKey: 'FLAT75X6', lengthMm: 1450, totalQty: 100, cut: 40, ...o });
const flag = { sectionKey: 'FLAT 75x6', lengthMm: 1450, pieces: 30 };

test('suggestions: same size + balance on a short-supply order first', () => {
  const s = suggest(flag, [line({ bomPieceId: 1, poNumber: 'PO-A', shortSupply: false }), line({ bomPieceId: 2, poNumber: 'RW-1', shortSupply: true }), line({ bomPieceId: 3, sectionKey: 'ISA50X50X6' }), line({ bomPieceId: 4, lengthMm: 1200 }), line({ bomPieceId: 5, cut: 100 })]);
  assert.deepEqual(s.map((x) => x.bomPieceId), [2, 1, 4, 5, 3]);
});

test('Puja rules: same size, same length, within balance = auto; else waits for Admin', () => {
  assert.deepEqual(ruleFor(flag, line({}), 30), { auto: true, reason: AUTO_RULE_NOTE });
  assert.ok(!ruleFor(flag, line({}), 61).auto); // balance 60
  assert.ok(!ruleFor(flag, line({ lengthMm: 1460 }), 5).auto);
  assert.ok(!ruleFor(flag, line({ sectionKey: 'FLAT65X6' }), 5).auto);
});

test('split, free pieces and search', () => {
  assert.equal(freePieces(30, [{ pieces: 10, status: 'AUTO' }, { pieces: 5, status: 'REJECTED' }, { pieces: 8, status: 'PENDING_ADMIN' }]), 12);
  assert.equal(checkSplit(12, [{ pieces: 5 }, { pieces: 7 }]), null);
  assert.match(checkSplit(12, [{ pieces: 13 }]) ?? '', /Only 12 pcs/);
  assert.match(checkSplit(12, [{ pieces: 1.5 }]) ?? '', /whole/);
  assert.ok(matchesQuery(line({}), 'assam'));
  assert.ok(!matchesQuery(line({}), 'bihar'));
  // Rule 241: the factory types the works order no.; WO-1 is order 1 only (not WO-12).
  assert.ok(matchesQuery(line({ orderId: 29 }), 'WO-29'));
  assert.ok(matchesQuery(line({ orderId: 29 }), 'wo 29'));
  assert.ok(!matchesQuery(line({ orderId: 290 }), 'WO-29'));
  assert.ok(matchesQuery(line({ orderId: 29 }), 'PO-1')); // a PO typed still finds the line (only WO-29 is shown)
});
