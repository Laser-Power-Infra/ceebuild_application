import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsNeeded, decideStockAssign, fitPieces, type AutoCandidate, type StockAssignAutoIn } from '../src/lib/satya/stockAssignAuto';

const S = { maxScrapPct: 5, tiePct: 1 };
const cand = (p: Partial<AutoCandidate>): AutoCandidate => ({ orderId: 1, poNumber: 'PO-1', scrapPct: 3, piecesPerBar: 2, openPcs: 20, rank: 2, ...p });
const req = (p: Partial<StockAssignAutoIn> = {}): StockAssignAutoIn => ({
  requestId: 10,
  orderId: 1,
  bars: 5,
  scrapPct: 3,
  substitution: null,
  row: { active: true, qty: 7, reservedIndentNo: null, notToCut: null },
  fromIndent: null,
  order: { exists: true, cancelStatus: null, bomStatus: 'CORRECT', supplyHoldMarks: [] },
  candidates: [cand({})],
  otherPendingIds: [],
  kept: null,
  ...p,
});

test('clear case within 5 % -> auto', () => {
  const d = decideStockAssign(req({ scrapPct: 5, candidates: [cand({ scrapPct: 5 })] }), S);
  assert.equal(d.auto, true);
  assert.deepEqual(d.reasons, []);
  assert.match(d.rule, /Auto-approved/);
});

test('wastage 5.1 % -> Puja with the reason', () => {
  const d = decideStockAssign(req({ scrapPct: 5.1, candidates: [cand({ scrapPct: 5.1 })] }), S);
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r === 'Wastage 5.1 % > 5 %'));
});

test('another order within 1 pt at equal priority -> confusion -> Puja', () => {
  const d = decideStockAssign(req({ candidates: [cand({}), cand({ orderId: 2, poNumber: 'BD26Y-00023', scrapPct: 3.8 })] }), S);
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r.startsWith('Confusion: BD26Y-00023 also fits at 3.8 %')));
});

test('another order more than 1 pt worse, or lower priority, is no confusion', () => {
  assert.equal(decideStockAssign(req({ candidates: [cand({}), cand({ orderId: 2, scrapPct: 4.2 })] }), S).auto, true);
  assert.equal(decideStockAssign(req({ candidates: [cand({}), cand({ orderId: 2, scrapPct: 3, rank: 3 })] }), S).auto, true);
  // a higher-priority order at the same scrap is confusion
  assert.equal(decideStockAssign(req({ candidates: [cand({}), cand({ orderId: 2, scrapPct: 3, rank: 1 })] }), S).auto, false);
  // a rival with no open pieces left is no rival
  assert.equal(decideStockAssign(req({ candidates: [cand({}), cand({ orderId: 2, scrapPct: 3, openPcs: 0 })] }), S).auto, true);
});

test('over-assignment -> Puja', () => {
  // 7 open pcs at 2 per bar = 4 bars; 5 asked
  const d = decideStockAssign(req({ candidates: [cand({ openPcs: 7 })] }), S);
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r === 'Over-assignment: 5 bars asked, open pieces need 4'));
  // order no longer a candidate (nothing open that fits)
  assert.equal(decideStockAssign(req({ candidates: [] }), S).auto, false);
});

test('substitution -> Puja', () => {
  const d = decideStockAssign(req({ substitution: 'Flat 45x5 for Flat 40x5' }), S);
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r.startsWith('Substitution')));
});

test('substitution approved by Puja: not a reason; pieces asked within the open need; wastage still checked', () => {
  const base = { substitution: 'Flat 150x10 for FLAT120X10 (rip)', candidates: [] as AutoCandidate[], orderRank: 1 };
  const ok = decideStockAssign(req({ ...base, scrapPct: 4, substitutionApproved: { note: 'approved by Puja 09-12-2026', askedPcs: 6, openPcs: 6 } }), S);
  assert.equal(ok.auto, true);
  assert.match(ok.rule, /substitution approved/);
  const over = decideStockAssign(req({ ...base, scrapPct: 4, substitutionApproved: { note: 'x', askedPcs: 7, openPcs: 6 } }), S);
  assert.ok(over.reasons.some((r) => r.startsWith('Over-assignment: 7 pcs asked')));
  const waste = decideStockAssign(req({ ...base, scrapPct: 6.7, substitutionApproved: { note: 'x', askedPcs: 6, openPcs: 6 } }), S);
  assert.deepEqual(waste.reasons, ['Wastage 6.7 % > 5 %']);
  const notApproved = decideStockAssign(req({ ...base, scrapPct: 4 }), S);
  assert.ok(notApproved.reasons.some((r) => r.startsWith('Substitution:')));
  // another order needing the bar's own section at a higher priority than ours = confusion
  const rival = decideStockAssign(req({ ...base, orderRank: 2, scrapPct: 4, candidates: [cand({ orderId: 2, poNumber: 'X-2', scrapPct: 4.5, rank: 1 })], substitutionApproved: { note: 'x', askedPcs: 6, openPcs: 6 } }), S);
  assert.ok(rival.reasons.some((r) => r.startsWith('Confusion: X-2')));
});

test('kept row -> Puja', () => {
  const d = decideStockAssign(req({ kept: 'Kept for OZ26826-003 (M1 / M2) – never used elsewhere' }), S);
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r.startsWith('Kept row')));
});

test('request marked "Puja decides" (surplus of another order\'s reserved stock) -> never auto', () => {
  const d = decideStockAssign(req({ pujaOnly: "transfer from another order's reserved stock – Puja decides" }), S);
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r.startsWith('Puja decides: transfer from another order')));
});

test('another pending request on the same row -> Puja', () => {
  const d = decideStockAssign(req({ otherPendingIds: [44] }), S);
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r.includes('#44')));
});

test('row / order state: reassignment, not to be cut, draft BOM, cancelled, supply hold -> Puja', () => {
  assert.equal(decideStockAssign(req({ fromIndent: 'IND-5-STOCK', row: { active: true, qty: 7, reservedIndentNo: 'IND-5-STOCK', notToCut: null } }), S).auto, false);
  assert.equal(decideStockAssign(req({ row: { active: true, qty: 7, reservedIndentNo: 'IND-9-STOCK', notToCut: null } }), S).auto, false);
  assert.equal(decideStockAssign(req({ row: { active: true, qty: 7, reservedIndentNo: null, notToCut: 'wrong material' } }), S).auto, false);
  assert.equal(decideStockAssign(req({ row: null }), S).auto, false);
  assert.equal(decideStockAssign(req({ bars: 8, candidates: [cand({ openPcs: 100 })] }), S).auto, false);
  assert.equal(decideStockAssign(req({ order: { exists: true, cancelStatus: null, bomStatus: 'DRAFT', supplyHoldMarks: [] } }), S).auto, false);
  assert.equal(decideStockAssign(req({ order: { exists: true, cancelStatus: 'CANCELLED', bomStatus: 'CORRECT', supplyHoldMarks: [] } }), S).auto, false);
  assert.equal(decideStockAssign(req({ order: { exists: true, cancelStatus: null, bomStatus: 'CORRECT', supplyHoldMarks: ['SC-1'] } }), S).auto, false);
});

test('wastage taken from the candidate when the request has none; unknown -> Puja', () => {
  assert.equal(decideStockAssign(req({ scrapPct: null, candidates: [cand({ scrapPct: 4 })] }), S).auto, true);
  assert.equal(decideStockAssign(req({ scrapPct: null, candidates: [cand({ scrapPct: 6 })] }), S).auto, false);
});

test('settings decide the limits (no constants)', () => {
  assert.equal(decideStockAssign(req({ scrapPct: 7, candidates: [cand({ scrapPct: 7 })] }), { maxScrapPct: 8, tiePct: 1 }).auto, true);
  assert.equal(decideStockAssign(req({ candidates: [cand({}), cand({ orderId: 2, scrapPct: 4.2 })] }), { maxScrapPct: 5, tiePct: 2 }).auto, false);
});

test('helpers: bars needed and first-fit pieces', () => {
  assert.equal(barsNeeded(7, 2), 4);
  assert.equal(barsNeeded(0, 2), 0);
  assert.deepEqual(fitPieces(6000, [{ lengthMm: 2000, open: 10 }], 3), { pcs: 2, usedMm: 4003 });
});
