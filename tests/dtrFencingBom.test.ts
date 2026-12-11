import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dtrFencingBom, dtrParamsFromCapture, dtrSectionsFromGtp, MissingParamError, type DtrParams } from '../src/lib/drawingCapture/dtrFencing';
import type { Captured } from '../src/lib/drawingCapture/types';

// Test input: the governing dimensions read by hand from the APDCL-approved GTP / drawing
// RDSS/ASSAM/22 Rev 00 (GTP_Laser_Fencing_Design_RDSS-ASSAM-22.pdf, sheet 3, rotated 90 deg):
//   Plan of DTR fencing: 3200 x 2150, gate 1200, 230 x 230 PCC at each post.
//   Elevation: 1200 + 300 above the wall top (mesh / gate panel 1500), brick wall 300 above GL
//   (client handwritten correction: "Brick masonry 300 mm above the FGL"), 600 below GL.
//   GTP: GI angle (post) 75x75x6, GI flat 75x6, MS 12 mm square bar @ 100 c/c.
const m = (value: number): Captured<number> => ({ value, confidence: 1, source: 'MANUAL' });
const ASSAM: DtrParams = {
  PLAN_LENGTH: m(3200),
  PLAN_WIDTH: m(2150),
  GATE_WIDTH: m(1200),
  PILLAR_SIZE: m(230),
  FENCE_HEIGHT: m(1500),
  WALL_ABOVE_GL: m(300),
  EMBED_BELOW_GL: m(600),
  BAR_PITCH: m(100),
};

// Expected: Assam_DTR_Fencing_BOM_Rev2_28-11-2026.xlsx, sheet BOM_REV2 (165 sets):
// mark, section, kg/m, length, qty/set, unit wt, wt/set, total qty
const REV2: [string, string, number, number | null, number, number, number, number][] = [
  ['A1', 'Angle 75x75x6', 6.8, 2340, 1, 15.912, 15.91, 165],
  ['A2', 'Angle 75x75x6', 6.8, 2340, 1, 15.912, 15.91, 165],
  ['A3', 'Angle 75x75x6', 6.8, 2340, 3, 15.912, 47.74, 495],
  ['B1', 'Flat 75x6', 3.5325, 2920, 2, 10.315, 20.63, 330],
  ['B2', 'Flat 75x6', 3.5325, 1870, 4, 6.606, 26.42, 660],
  ['B3', 'Flat 75x6', 3.5325, 1490, 2, 5.263, 10.53, 330],
  ['M1', 'Flat 75x6', 3.5325, 1450, 5, 5.122, 25.61, 825],
  ['M2', 'Flat 75x6', 3.5325, 1450, 2, 5.122, 10.24, 330],
  ['G-1', 'Flat 75x6', 3.5325, 995, 3, 3.515, 10.54, 495],
  ['G-1 KIT-2', 'Flat 75x6', 3.5325, 1800, 2, 6.359, 12.72, 330],
  ['G-1 KIT-3', 'SQ bar 12', 1.13, 1700, 9, 1.921, 17.29, 1485],
  ['L1', 'Round 16', 1.58, 450, 1, 0.711, 0.71, 165],
  ['L1 KIT-1', 'Flat 50x6', 2.355, 150, 1, 0.353, 0.35, 165],
  ['L1 KIT-2', 'Flat 50x6', 2.355, 50, 3, 0.118, 0.35, 495],
  ['A2 KIT', 'Pipe 20 NB (B)', 1.58, 60, 1, 0.095, 0.09, 165], // sheet 1.56 / 0.094 – IS 1239 Pt 1 medium 1.58 (Puja 11-12-2026)
  ['KABJA', 'Bought-out', 0.35, null, 2, 0.35, 0.7, 330],
  ['MW', 'Bought-out', 4.5, 8800, 1, 39.6, 39.6, 165],
];

test('DTR fencing template reproduces the Assam DTR Fencing BOM Rev 2 from the GTP dimensions', () => {
  const bom = dtrFencingBom({ params: ASSAM, sets: 165 });
  assert.deepEqual(
    bom.lines.map((l) => l.mark),
    REV2.map((r) => r[0]),
  );
  for (const [mark, section, kgm, len, qty, uw, wps, total] of REV2) {
    const l = bom.lines.find((x) => x.mark === mark)!;
    assert.equal(l.section, section, `${mark} section`);
    assert.equal(l.kgPerM, kgm, `${mark} kg/m`);
    assert.equal(l.lengthMm, len, `${mark} length`);
    assert.equal(l.qtyPerSet, qty, `${mark} qty/set`);
    assert.equal(l.unitWtKg, uw, `${mark} unit wt`);
    // The sheet shows wt/set to 2 decimals (10.5445 -> 10.54); ours is kept to 3.
    assert.ok(Math.abs(l.wtPerSetKg! - wps) <= 0.005 + 1e-9, `${mark} wt/set ${l.wtPerSetKg} vs ${wps}`);
    assert.equal(l.totalQty, total, `${mark} total qty`);
  }
  // Sheet totals: 255.4 kg per set, 42,134 kg for 165 sets; M1 + M2 = 5,916 kg.
  assert.equal(Math.round(bom.wtPerSetKg * 10) / 10, 255.4);
  assert.equal(Math.round(bom.totalWtKg), 42134);
  const added = bom.lines.filter((l) => l.mark === 'M1' || l.mark === 'M2').reduce((a, l) => a + l.totalWtKg!, 0);
  assert.equal(Math.round(added), 5916);
});

test('M1 / M2 (not drawn on the approved drawing) are flagged to confirm', () => {
  const bom = dtrFencingBom({ params: ASSAM, sets: 165 });
  for (const mk of ['M1', 'M2']) {
    const l = bom.lines.find((x) => x.mark === mk)!;
    assert.ok(l.confidence < 0.7);
    assert.ok(l.flags.some((f) => /CONFIRM/.test(f)));
  }
});

test('a missing or unclear dimension is never guessed', () => {
  const { GATE_WIDTH: _g, ...rest } = ASSAM;
  assert.throws(() => dtrFencingBom({ params: rest, sets: 10 }), (e) => e instanceof MissingParamError && /Gate opening/.test(e.message));
  const low = dtrFencingBom({ params: { ...ASSAM, PLAN_WIDTH: { value: 2150, confidence: 0.4, source: 'AI' } }, sets: 1 });
  assert.ok(low.lines.find((l) => l.mark === 'B2')!.flags[0].startsWith('Low-confidence'));
  assert.ok(!low.lines.find((l) => l.mark === 'A1')!.flags.some((f) => f.startsWith('Low-confidence')));
  assert.ok(low.openPoints.some((p) => /Plan width/.test(p)));
});

test('intermediate posts from the post spacing; captured dims and GTP sections map to the template', () => {
  const bom = dtrFencingBom({ params: { ...ASSAM, POST_SPACING: m(2500) }, sets: 1 });
  // 3200 -> 1 intermediate on the long side; 2150 sides none; gate-side panel 1770 none.
  assert.equal(bom.lines.find((l) => l.mark === 'A3')!.qtyPerSet, 4);
  const p = dtrParamsFromCapture([{ key: 'PLAN_LENGTH', valueMm: 3200, confidence: 0.9, note: null }, { key: 'GATE_WIDTH', valueMm: null, confidence: 0.2, note: 'stamp over dim' }]);
  assert.equal(p.PLAN_LENGTH?.value, 3200);
  assert.equal(p.GATE_WIDTH, undefined);
  const s = dtrSectionsFromGtp([
    { item: 'GI ANGLE (POST)', section: '75x75x6MM' },
    { item: 'GI FLAT', section: '75x6MM' },
    { item: 'MS SQUARE BAR', section: '12MM @ 100MM C/C' },
  ]);
  assert.equal(s.sections.post, 'Angle 75x75x6');
  assert.equal(s.sections.flat, 'Flat 75x6');
  assert.equal(s.sections.gateBar, 'SQ bar 12');
  assert.equal(s.notes.length, 0);
});
