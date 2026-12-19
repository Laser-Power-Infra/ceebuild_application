import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asStrategy, commonLengthChoice, planIndent, planWithComparison, strategyLabel, type CutSettings, type PlanPiece, type SectionInfo } from '../src/lib/planning/cutting';

// Live plan settings (19-12-2026): 6 m standard, max custom 7 m, kerf 3, nesting +20, no end allowance.
const S: CutSettings = { stdBarMm: 6000, maxCustomMm: 7000, endAllowanceMm: 0, kerfMm: 3, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5, customMinMetres: 300, nestPlusMm: 20 };
const SEC: Record<string, SectionInfo> = {
  C125: { label: 'ISMC 125x65', kgPerM: 13.1, maxBarMm: null },
  C100: { label: 'ISMC 100x50', kgPerM: 9.56, maxBarMm: null },
  RD20: { label: 'Round bar 20 dia', kgPerM: 2.466, maxBarMm: null },
  F403: { label: 'Flat 40x3', kgPerM: 0.942, maxBarMm: null },
  F508: { label: 'Flat 50x8', kgPerM: 3.14, maxBarMm: null },
  F256: { label: 'Flat 25x6', kgPerM: 1.18, maxBarMm: null },
};
const pc = (markNo: string, sectionKey: string, lengthMm: number, qty: number): PlanPiece => ({ markNo, sectionKey, lengthMm, qty });
const band = { stdBarMm: 6000, maxBarMm: 7000, allowMm: 0, kerfMm: 3, plusMm: 20 };

test('common length: ISMC 125x65 3200 mm x 6 -> 3 bars of 6403 (2 per bar) instead of 6 x 6 m', () => {
  assert.deepEqual(commonLengthChoice(3200, 6, band), { k: 2, barLengthMm: 6403, bars: 3 });
});

test('common length: ISMC 100x50 2200 mm x 9 -> 3 bars of 6606 (3 per bar)', () => {
  assert.deepEqual(commonLengthChoice(2200, 9, band), { k: 3, barLengthMm: 6606, bars: 3 });
});

test('common length: Flat 40x3 300 mm x 751 -> 36 bars of 6360 (21 per bar, least metres in the 6–7 m band)', () => {
  assert.deepEqual(commonLengthChoice(300, 751, band), { k: 21, barLengthMm: 6360, bars: 36 });
});

test('common length: Flat 50x8 450 mm x 676 keeps 13 per bar (52 bars, exact)', () => {
  const c = commonLengthChoice(450, 676, band)!;
  assert.equal(c.k, 13);
  assert.equal(c.bars, 52);
});

test('common length: full 6 m pieces and tiny lots stay on 6 m bars', () => {
  assert.equal(commonLengthChoice(6000, 312, band), null);
  assert.equal(commonLengthChoice(140, 14, band), null); // one short bar only – no custom length
});

test('COMMON plan: every piece cut once, one bar length per piece length, less steel than Mixed / 6 m', () => {
  const pieces = [
    pc('AKS-4-4', 'C125', 6000, 23),
    pc('AKS-14-17', 'C125', 3200, 4),
    pc('AKS-15-18', 'C125', 3200, 2),
    pc('AKS-10-9', 'C100', 2200, 6),
    pc('AKS-12-13', 'C100', 2200, 3),
    pc('AKS-5-5', 'RD20', 2500, 751),
    pc('AKS-5-6', 'F403', 300, 751),
    pc('AKS-3-3', 'F508', 450, 676),
    pc('AKS-9-8', 'F256', 6000, 312),
  ];
  const { plan, comparison } = planWithComparison(pieces, SEC, S, 'COMMON');
  assert.equal(plan.strategy, 'COMMON');
  const cut = new Map<string, number>();
  for (const p of plan.patterns) {
    const used = p.cuts.reduce((a, c) => a + c.lengthMm, 0) + Math.max(0, p.cuts.length - 1) * S.kerfMm;
    assert.ok(used <= p.barLengthMm + 20, `bar ${p.barLengthMm} overfilled: ${used}`);
    for (const c of p.cuts) cut.set(c.markNo, (cut.get(c.markNo) ?? 0) + p.count);
  }
  for (const p of pieces) assert.equal(cut.get(p.markNo), p.qty, p.markNo);
  const line = (key: string, len: number) => plan.lines.find((l) => l.sectionKey === key && l.barLengthMm === len);
  assert.equal(line('C125', 6403)?.bars, 3);
  assert.equal(line('C100', 6606)?.bars, 3);
  assert.equal(line('RD20', 5003)?.bars, 376);
  const mixed = planIndent(pieces, SEC, S, 'MIXED');
  assert.ok(plan.totals.wtKg < mixed.totals.wtKg, `common ${plan.totals.wtKg} < mixed ${mixed.totals.wtKg}`);
  assert.ok(comparison.savingKg > 0);
});

test('strategy helpers', () => {
  assert.equal(asStrategy('COMMON'), 'COMMON');
  assert.equal(asStrategy('x'), 'MIXED');
  assert.equal(strategyLabel('COMMON'), 'Common lengths (6–7 m)');
});
