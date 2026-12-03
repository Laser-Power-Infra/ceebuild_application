import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocateReceipt, blackKgOf, decisionProblems, drillTree, leafKey, splitGalvKg, weighCheck, type DrillItem } from '../src/lib/stores/galvDrill';
import type { ZincNorm } from '../src/lib/stores/galv';

const it_ = (p: Partial<DrillItem>): DrillItem => ({ id: 1, sectionType: 'ANGLE', size: 'ISA 50x50x6', lengthMm: 1200, markNo: 'A1', pieces: 10, weightKg: 54, receivedPcs: 0, ...p });
const items = [
  it_({ id: 1, markNo: 'A1', pieces: 10, weightKg: 54, receivedPcs: 4 }),
  it_({ id: 2, markNo: 'A2', pieces: 6, weightKg: 32.4 }),
  it_({ id: 3, lengthMm: 900, markNo: 'A3', pieces: 5, weightKg: 20.25 }),
  it_({ id: 4, sectionType: 'FLAT', size: 'Flat 25x3', lengthMm: 600, markNo: 'F1', pieces: 20, weightKg: null }),
];
const norms: ZincNorm[] = [
  { thkFromMm: 0, thkToMm: 5, zincPct: 7, minDftUm: 70, effectiveFrom: '2026-01-01' },
  { thkFromMm: 5, thkToMm: null, zincPct: 6, minDftUm: 85, effectiveFrom: '2026-01-01' },
];
const L1200 = leafKey('ANGLE', 'ISA 50x50x6', 1200);

describe('galvanising receive drill – step 2 (type -> size -> length)', () => {
  it('builds the level tree with sent / received / balance and kg', () => {
    const t = drillTree(items);
    assert.deepEqual(t.map((x) => x.sectionType), ['ANGLE', 'FLAT']);
    const angle = t[0];
    assert.equal(angle.sentPcs, 21);
    assert.equal(angle.receivedPcs, 4);
    assert.equal(angle.balancePcs, 17);
    assert.equal(angle.sentKg, 106.65);
    assert.deepEqual(angle.sizes[0].lengths.map((l) => l.lengthMm), [900, 1200]);
    const l = angle.sizes[0].lengths[1];
    assert.equal(l.balancePcs, 12);
    assert.equal(t[1].sentKg, null, 'missing weight -> null kg');
  });
  it('allocates typed pcs over the marks of a length, oldest first', () => {
    const { alloc, errors } = allocateReceipt(drillTree(items), { [L1200]: 8 });
    assert.deepEqual(errors, []);
    assert.deepEqual(alloc.map((a) => [a.outItemId, a.pieces]), [[1, 6], [2, 2]]);
    assert.equal(alloc[0].blackKg, 32.4);
    assert.equal(alloc[1].blackKg, 10.8);
    assert.equal(blackKgOf(alloc), 43.2);
  });
  it('refuses more than the balance and lengths not on the lot', () => {
    const { alloc, errors } = allocateReceipt(drillTree(items), { [L1200]: 13, 'ANGLE|X|1': 1 });
    assert.equal(alloc.length, 0);
    assert.equal(errors.length, 2);
    assert.match(errors[0], /only 12 pcs/);
    assert.match(errors[1], /only what was sent/);
  });
  it('black kg is null when an OUT item has no weight', () => {
    const { alloc } = allocateReceipt(drillTree(items), { [leafKey('FLAT', 'Flat 25x3', 600)]: 5 });
    assert.equal(blackKgOf(alloc), null);
  });
});

describe('galvanising receive drill – step 3 (weigh)', () => {
  const base = { items, contractZincPct: null, norms, date: '2026-12-03', fallbackPct: null, bandPct: 1, tolPct: 0.5 };
  const { alloc } = allocateReceipt(drillTree(items), { [L1200]: 8 }); // 43.2 kg black, 6 mm -> 6 %
  it('pick-up inside the band and zinc vs norm within tolerance', () => {
    const w = weighCheck({ ...base, alloc, galvKg: 45.792 }); // +2.592 kg = 6 %
    assert.equal(w.pickupPct, 6);
    assert.equal(w.normPct, 6);
    assert.equal(w.normKg, 2.592);
    assert.equal(w.zincVsNorm.diffPct, 0);
    assert.equal(w.red, false);
  });
  it('red when zinc picked up is above the norm by more than the tolerance', () => {
    const w = weighCheck({ ...base, alloc, galvKg: 45.9 }); // zinc 2.7 kg vs 2.592 = +4.17 %, pick-up 6.25 % in band
    assert.equal(w.band.outside, false);
    assert.equal(w.zincVsNorm.red, true);
    assert.equal(w.red, true);
  });
  it('red when pick-up is outside the band; contract zinc % of the lot wins over the norm', () => {
    const w = weighCheck({ ...base, alloc, galvKg: 46.656, contractZincPct: 4 }); // pick-up 8 %, band 3-5 %
    assert.equal(w.normPct, 4);
    assert.equal(w.band.high, 5);
    assert.equal(w.band.outside, true);
    assert.equal(w.red, true);
  });
  it('galv below black is red with a note', () => {
    const w = weighCheck({ ...base, alloc, galvKg: 40 });
    assert.equal(w.red, true);
    assert.ok(w.notes.some((n) => /below the black/.test(n)));
  });
  it('splits galv kg pro rata, remainder on the last line', () => {
    const k = splitGalvKg(alloc, 45.792);
    assert.deepEqual(k, [34.344, 11.448]);
    assert.equal(Math.round(k.reduce((t, x) => t + (x ?? 0), 0) * 1000) / 1000, 45.792);
    assert.deepEqual(splitGalvKg(alloc, null), [null, null]);
  });
});

describe('galvanising receive drill – step 4 (decide)', () => {
  const ok = { receivedPcs: 10, lotBalancePcs: 10, red: false, reason: '', galvKg: 50 };
  it('accept when everything came back', () => assert.deepEqual(decisionProblems({ ...ok, decision: 'ACCEPT' }), []));
  it('accept with fewer pcs must be a short', () => assert.match(decisionProblems({ ...ok, decision: 'ACCEPT', receivedPcs: 8 }).join(' '), /use Short/));
  it('short and reject need a reason', () => {
    assert.match(decisionProblems({ ...ok, decision: 'SHORT', receivedPcs: 8 }).join(' '), /Short needs a reason/);
    assert.deepEqual(decisionProblems({ ...ok, decision: 'SHORT', receivedPcs: 8, reason: '2 pcs bent, kept back' }), []);
    assert.match(decisionProblems({ ...ok, decision: 'REJECT', galvKg: null }).join(' '), /Reject needs a reason/);
    assert.deepEqual(decisionProblems({ ...ok, decision: 'REJECT', galvKg: null, reason: 'bare spots' }), []);
  });
  it('red weight needs a reason; weighing is required to receive', () => {
    assert.match(decisionProblems({ ...ok, decision: 'ACCEPT', red: true }).join(' '), /flagged red/);
    assert.match(decisionProblems({ ...ok, decision: 'ACCEPT', galvKg: null }).join(' '), /Weigh/);
  });
});
