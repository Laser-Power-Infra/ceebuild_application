// Puja 09-12-2026 (KESCo N926Y-00023, draft IND-26-1: 99.6 MT for an 83 MT BOM):
// A. pieces per bar on the ordered length + the plus supply allowance (nestPlusMm);
// B. store / offcut bars only when the pieces on them use >= stockMinYieldPct of the bar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barYieldPct, customOrderLength, ffd, planIndent, type CutSettings, type PlanPiece, type SectionInfo } from '../src/lib/planning/cutting';
import { buildSupplierIndentWorkbook, workbookText } from '../src/lib/planning/supplierCopy';
import { defaultIndentNotes } from '../src/lib/planning/indentExcel';

const BASE: CutSettings = { stdBarMm: 6000, maxCustomMm: 6000, endAllowanceMm: 0, kerfMm: 3, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5 };
const KESCO: CutSettings = { ...BASE, nestPlusMm: 20, stockMinYieldPct: 60 };
const SEC: Record<string, SectionInfo> = {
  FL50X6: { label: 'Flat 50x6', kgPerM: 2.355, maxBarMm: 6000 },
  FL50X8: { label: 'Flat 50x8', kgPerM: 3.14, maxBarMm: 6000 },
  ISMC: { label: 'ISMC 100x50', kgPerM: 9.56, maxBarMm: 6600 },
};
const pc = (markNo: string, sectionKey: string, lengthMm: number, qty: number): PlanPiece => ({ markNo, sectionKey, lengthMm, qty });
const piecesOf = (plan: ReturnType<typeof planIndent>, mark: string) =>
  plan.patterns.reduce((a, p) => a + p.count * p.cuts.filter((c) => c.markNo === mark).length, 0);

test('KESCo 1-FCH-1: 3000 mm on a 6000 bar, kerf 3 – 2 per bar with +20 allowance, 1 per bar with 0', () => {
  const pieces = [pc('1-FCH-1', 'FL50X6', 3000, 2358)];
  for (const strategy of ['MIXED', 'STANDARD'] as const) {
    const plus = planIndent(pieces, SEC, KESCO, strategy);
    assert.equal(plus.totals.bars, 1179, `${strategy}: 2358 pcs / 2 per bar`);
    assert.equal(piecesOf(plus, '1-FCH-1'), 2358);
    assert.ok(plus.patterns.every((p) => p.cuts.length === 2 && p.barLengthMm === 6000 && p.offcutMm === 0));
    assert.deepEqual(plus.plusRelied, { allowanceMm: 20, bars: 1179 });
    assert.ok(plus.warnings.some((w) => /\+ supply tolerance/.test(w) && /never a negative tolerance/.test(w)));
    // ~16.7 MT of pieces on ~16.7 MT of bars, not 33 MT.
    assert.ok(plus.totals.barWtKg < 16700, String(plus.totals.barWtKg));

    const old = planIndent(pieces, SEC, { ...KESCO, nestPlusMm: 0 }, strategy);
    assert.equal(old.totals.bars, 2358, `${strategy}: old behaviour = 1 per bar`);
    assert.equal(old.plusRelied, undefined);
  }
  // Unset = old behaviour too (stored settings of older indents).
  assert.equal(planIndent(pieces, SEC, BASE, 'STANDARD').totals.bars, 2358);
});

test('ffd: plus allowance only on new bars, never on store bars (measured)', () => {
  const bars = ffd([{ markNo: 'A', lengthMm: 3000, qty: 4 }], 6000, 0, 3, [6000], 20);
  assert.equal(bars[0].stock, true);
  assert.equal(bars[0].cuts.length, 1, 'store bar 6000: 3000 + 3 + 3000 does not fit');
  assert.equal(bars.slice(1).reduce((a, b) => a + b.cuts.length, 0), 3);
  assert.equal(bars[1].cuts.length, 2, 'new bar uses the +20');
});

test('custom bar: never ordered above the max; the need may exceed it by up to the allowance', () => {
  assert.equal(customOrderLength(5000, 6600, 20), 5000);
  assert.equal(customOrderLength(6606, 6600, 20), 6600);
  assert.equal(customOrderLength(6621, 6600, 20), null);
  // ISMC 2200 on a 6600 max bar, kerf 3: 3 x 2200 + 6 = 6606 -> 3 per 6600 bar with +20 (2 per 4403 bar without).
  const plan = planIndent([pc('SC-1', 'ISMC', 2200, 30)], SEC, KESCO, 'MIXED');
  const custom = plan.lines.find((l) => l.lineType === 'CUSTOM')!;
  assert.equal(custom.barLengthMm, 6600);
  assert.equal(custom.piecesPerBar, 3);
  assert.equal(custom.bars, 10);
  assert.equal(plan.plusRelied?.bars, 10);
  const old = planIndent([pc('SC-1', 'ISMC', 2200, 30)], SEC, { ...KESCO, nestPlusMm: 0 }, 'MIXED');
  const oldCustom = old.lines.find((l) => l.lineType === 'CUSTOM')!;
  assert.equal(oldCustom.piecesPerBar, 2);
  assert.equal(oldCustom.barLengthMm, 4403);
  // Rev 2 length rule takes the same allowance.
  const byLen = planIndent([pc('SC-1', 'ISMC', 2200, 300)], SEC, { ...KESCO, customMinMetres: 100 }, 'MIXED');
  const l = byLen.lines.find((x) => x.lineType === 'CUSTOM')!;
  assert.equal(l.barLengthMm, 6600);
  assert.equal(l.piecesPerBar, 3);
  // Every custom bar stays within the max bar.
  for (const p of [...plan.lines, ...byLen.lines]) assert.ok(p.barLengthMm <= 6600);
});

test('KESCo 1-FLP-1: 20 mm plates never take a whole 6000 store bar (60 % min yield)', () => {
  const stock = [{ sectionKey: 'FL50X8', lengthMm: 6000, nos: 4, note: 'store#7 (full bars)' }];
  const plan = planIndent([pc('1-FLP-1', 'FL50X8', 20, 3)], SEC, KESCO, 'STANDARD', stock);
  assert.equal(barYieldPct(6000, [20, 20, 20]), 1);
  assert.equal(plan.stock![0].barsUsed, 0, 'store bar stays free');
  assert.equal(plan.stock![0].pieces, 0);
  assert.ok(!plan.patterns.some((p) => p.lineType === 'STOCK'));
  assert.equal(plan.lines.find((l) => l.lineType === 'STANDARD')?.bars, 1, 'pieces on a new bar');
  assert.ok(plan.warnings.some((w) => /less than 60%/.test(w)));
  // 0 = old behaviour: the store bar takes them.
  const old = planIndent([pc('1-FLP-1', 'FL50X8', 20, 3)], SEC, { ...KESCO, stockMinYieldPct: 0 }, 'STANDARD', stock);
  assert.equal(old.stock![0].barsUsed, 1);
});

test('store bars: well-filled bars are used, the low-yield remainder goes to new bars, no bar counted twice', () => {
  // 130 mm pieces: 45 per 6000 store bar (97.5 %); 50 pieces -> bar 2 would get 5 (11 %), not taken.
  const stock = [{ sectionKey: 'FL50X8', lengthMm: 6000, nos: 10, note: 'store#9 (offcuts)' }];
  const plan = planIndent([pc('B-1', 'FL50X8', 130, 50)], SEC, KESCO, 'STANDARD', stock);
  assert.equal(plan.stock![0].barsUsed, 1);
  assert.equal(plan.stock![0].pieces, 45);
  assert.equal(plan.lines.find((l) => l.lineType === 'STANDARD')?.bars, 1);
  assert.equal(piecesOf(plan, 'B-1'), 50);
  // Mixed with a long piece: one store bar 3500 + 2 x 1200 (98 %) is taken.
  const mix = planIndent([pc('C-1', 'FL50X8', 3500, 1), pc('C-2', 'FL50X8', 1200, 2)], SEC, KESCO, 'STANDARD', [{ sectionKey: 'FL50X8', lengthMm: 6000, nos: 1 }]);
  assert.equal(mix.stock![0].barsUsed, 1);
  assert.equal(mix.lines.length, 0, 'nothing to order');
});

test('store lot for a piece length: below the min yield not used, a low-yield last bar left out', () => {
  // 3500 mm on 6000 = 58 % -> not used.
  const a = planIndent([pc('D-1', 'FL50X8', 3500, 4)], SEC, KESCO, 'STANDARD', [{ sectionKey: 'FL50X8', lengthMm: 6000, nos: 2, forLengthMm: 3500 }]);
  assert.equal(a.stock![0].barsUsed, 0);
  assert.ok(a.warnings.some((w) => /less than 60%/.test(w)));
  // 1900 mm: 3 per bar (95 %); 7 pieces = 2 full bars + 1 piece (32 %) -> 6 from store, 1 on a new bar.
  const b = planIndent([pc('D-2', 'FL50X8', 1900, 7)], SEC, KESCO, 'STANDARD', [{ sectionKey: 'FL50X8', lengthMm: 6000, nos: 5, forLengthMm: 1900 }]);
  assert.equal(b.stock![0].barsUsed, 2);
  assert.equal(b.stock![0].pieces, 6);
  assert.equal(b.lines.find((l) => l.lineType === 'STANDARD')?.bars, 1);
});

test('indent notes and supplier copy say the plan relies on the + supply tolerance (only when used)', () => {
  assert.ok(defaultIndentNotes(KESCO).some((n) => /ordered length \+ 20 mm/.test(n) && /Never a negative tolerance/.test(n)));
  assert.ok(!defaultIndentNotes(BASE).some((n) => /ordered length \+/.test(n)));
  const input = {
    ref: 'IND-26-1',
    date: '09-12-2026',
    lines: [{ sectionKey: 'FL50X6', sectionLabel: 'Flat 50x6', barLengthMm: 6000, lineType: 'STANDARD' as const, forMark: null, piecesPerBar: null, bars: 1179, bufferBars: 0, kgPerM: 2.355, wtKg: 16659 }],
    sections: SEC,
    rule: { stepMm: 10, maxBarMm: 7000 },
  };
  const withNote = workbookText(buildSupplierIndentWorkbook({ ...input, settings: { stdBarMm: 6000, tolPlusMm: 20, nestPlusMm: 20 } }));
  assert.match(withNote, /at least 20 mm over the ordered length/);
  const without = workbookText(buildSupplierIndentWorkbook({ ...input, settings: { stdBarMm: 6000, tolPlusMm: 20 } }));
  assert.doesNotMatch(without, /over the ordered length/);
});
