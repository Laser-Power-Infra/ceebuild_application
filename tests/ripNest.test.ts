import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barResult, barText, chooseOption, flatDims, flatKg, nestGroup, type NeedPiece, type StockBar } from '../src/lib/rm/ripNest';

const S = { kerfMm: 3, endAllowanceMm: 0, minOffcutMm: 300 };
const none = () => false;
const row = (rowId: number, widthMm: number, thkMm: number, lengthMm: number, bars: number, offcut = false): StockBar => ({ rowId, label: `${widthMm}x${thkMm} × ${lengthMm}`, widthMm, thkMm, lengthMm, bars, offcut });
const need = (markNo: string, widthMm: number, thkMm: number, lengthMm: number, pcs: number): NeedPiece => ({ key: markNo, markNo, widthMm, thkMm, lengthMm, pcs });

test('flat / plate sizes: smaller figure = thickness, plate by thickness only has no width', () => {
  assert.deepEqual(flatDims('Flat/plate 150x10'), { widthMm: 150, thkMm: 10 });
  assert.deepEqual(flatDims('FLAT10X150'), { widthMm: 150, thkMm: 10 });
  assert.deepEqual(flatDims('Flat 10 × 120 × 608'), { widthMm: 120, thkMm: 10 });
  assert.equal(flatDims('PL 10'), null);
  assert.equal(flatDims('ISA50X50X6'), null);
  assert.equal(flatKg(150, 10, 1000), 11.775);
});

test('4P-32 + 4P-26 on one 150x10 × 5700 bar: one rip segment, end left-over back to the store', () => {
  const n = nestGroup([row(7, 150, 10, 5700, 5)], [need('4P-32', 150, 10, 608, 3), need('4P-26', 120, 10, 608, 3)], S);
  assert.equal(n.bars.length, 1);
  assert.equal(n.unplaced.length, 0);
  const r = barResult(n.bars[0], S, none);
  assert.equal(r.segments.length, 2);
  assert.equal(r.segments[0].rip, false);
  assert.equal(r.segments[1].rip, true);
  assert.equal(r.segments[1].segLenMm, 3 * 608 + 2 * 3);
  assert.deepEqual({ w: r.segments[1].strip!.widthMm, l: r.segments[1].strip!.lengthMm, rem: r.segments[1].strip!.remnant }, { w: 27, l: 1830, rem: false });
  assert.equal(r.endLeftMm, 5700 - (6 * 608 + 5 * 3) - 3);
  assert.equal(r.endRemnant, true);
  // scrap = bar − pieces − end remnant (strip 27 wide is no section → scrap)
  assert.equal(r.scrapKg, Math.round((r.barKg - r.piecesKg - r.remnantKg) * 1000) / 1000);
  assert.ok(r.scrapPct > 5 && r.scrapPct < 8);
  assert.match(barText(r), /rip 150→120: 4P-26 608 ×3 \(strip 27 × 1830/);
});

test('a strip that is a section and long enough is a remnant, not scrap', () => {
  const n = nestGroup([row(1, 100, 6, 5000, 8)], [need('LS-20', 40, 6, 260, 2)], { ...S, minOffcutMm: 300 });
  const asScrap = barResult(n.bars[0], S, none);
  const asSection = barResult(n.bars[0], { ...S, minOffcutMm: 500 }, (w, t) => w === 57 && t === 6);
  assert.equal(asScrap.segments[0].strip!.widthMm, 57);
  assert.equal(asScrap.segments[0].strip!.remnant, false);
  // 523 mm strip >= 500 and Flat 57x6 is a section → remnant
  assert.equal(asSection.segments[0].strip!.remnant, true);
});

test('4P-42: 100x10 bar beats a second 150x10 bar (less scrap)', () => {
  const base = nestGroup([row(7, 150, 10, 5700, 5)], [need('4P-32', 150, 10, 608, 3), need('4P-26', 120, 10, 608, 3)], S);
  const items = [need('4P-42', 90, 10, 180, 16)];
  const { chosen, evals } = chooseOption(
    [
      { key: '150', label: '150x10', rows: [row(7, 150, 10, 5700, 5)], open: base.bars },
      { key: '100', label: '100x10', rows: [row(9, 100, 10, 5000, 1)] },
    ],
    items,
    S,
    none,
    base.taken,
  );
  assert.equal(chosen!.key, '100');
  assert.equal(chosen!.unplacedPcs, 0);
  assert.equal(chosen!.newBars, 1);
  const e150 = evals.find((e) => e.key === '150')!;
  assert.ok(e150.scrapKg > chosen!.scrapKg);
  const r = chosen!.results[0];
  assert.equal(r.segments[0].segLenMm, 16 * 180 + 15 * 3);
  assert.equal(r.segments[0].strip!.widthMm, 7);
});

test('rows never give more bars than they have; pieces that do not fit are unplaced', () => {
  const n = nestGroup([row(1, 100, 6, 600, 1)], [need('LS-20', 40, 6, 260, 3)], S);
  assert.equal(n.bars.length, 1);
  assert.equal(n.bars[0].placed.length, 2);
  assert.deepEqual(n.unplaced, [{ key: 'LS-20', markNo: 'LS-20', lengthMm: 260, pcs: 1 }]);
  // wrong thickness / narrower bar never used
  const t = nestGroup([row(2, 100, 8, 5000, 1), row(3, 30, 6, 5000, 1)], [need('LS-20', 40, 6, 260, 1)], S);
  assert.equal(t.bars.length, 0);
  assert.equal(t.unplaced[0].pcs, 1);
});

test('offcut preferred: the option list order breaks a tie', () => {
  const items = [need('LS-20', 40, 6, 260, 2)];
  const { chosen } = chooseOption([{ key: 'off', label: 'offcut 40x6 × 600', rows: [row(5, 40, 6, 600, 1, true)] }, { key: 'bar', label: '100x6', rows: [row(6, 100, 6, 5000, 8)] }], items, S, none);
  assert.equal(chosen!.key, 'off');
  assert.equal(chosen!.results[0].segments[0].rip, false);
});
