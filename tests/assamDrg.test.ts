import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASIS_NOTE,
  BOTTOM_FLAT_FROM_A,
  EARTH_HOLE_FROM_A,
  TOP_FLAT_FROM_A,
  a3Description,
  bomRevNo,
  fishTailFeature,
  isKabja,
  nextRev,
  postFeatureRows,
  postSchedule,
  scheduleText,
  scrubLowConfidence,
  weldCheck,
} from '../src/lib/orders/assamDrg';
import { featureLabel } from '../src/lib/drawingmap/partLayout';
import { stepsFromFeatures } from '../src/lib/planning/jobSteps';

test('post levels from end A: 540 embedded – hole 1140, bottom flat 890, top flat 2340', () => {
  assert.equal(EARTH_HOLE_FROM_A, 1140);
  assert.equal(BOTTOM_FLAT_FROM_A, 890);
  assert.equal(TOP_FLAT_FROM_A, 2340);
});

test('post schedule: exactly one Ø18 earthing hole at 1140, gauge 40, leg A', () => {
  const s = postSchedule(2340);
  assert.equal(s.holes.length, 1);
  assert.deepEqual({ d: s.holes[0].diaMm, p: s.holes[0].positionMm, g: s.holes[0].gaugeMm, f: s.holes[0].face }, { d: 18, p: 1140, g: 40, f: 0 });
  assert.deepEqual(s.toConfirm, []);
  assert.deepEqual(
    s.features.filter((f) => f.kind === 'WELD').map((f) => f.positionMm),
    [890, 2340],
  );
  assert.match(scheduleText(s.holes, s.features), /^1 × Ø18 @ 1140 g 40; FISHTAIL @ 0 \(slit 150, 15°\); WELD @ 890; WELD @ 2340$/);
});

test('post schedule flags a cut length other than 2340, top weld kept on the post', () => {
  const s = postSchedule(2300);
  assert.equal(s.toConfirm.length, 1);
  assert.match(s.toConfirm[0], /2300 mm differs from 2340/);
  assert.equal(s.features.filter((f) => f.kind === 'WELD').at(-1)!.positionMm, 2300);
});

test('fish-tail at end A: 150 slit along the root, legs 15° outward, Ceebuild standard size', () => {
  const f = fishTailFeature();
  assert.equal(f.kind, 'FISHTAIL');
  assert.equal(f.positionMm, 0);
  assert.equal(f.lengthMm, 150);
  assert.equal(f.angleDeg, 15);
  assert.match(f.note!, /detail as drawing symbol – size Ceebuild standard/);
  assert.equal(featureLabel(f), 'FISH-TAIL END A – slit 150 along the root, legs bent 15° outward');
});

test('feature rows of a post: hole + fish-tail + 2 welds; route = punching, notching, bending, welding', () => {
  const rows = postFeatureRows(2340);
  assert.deepEqual(rows.map((r) => r.kind), ['HOLE', 'FISHTAIL', 'WELD', 'WELD']);
  assert.deepEqual([rows[0].positions, rows[0].diaMm, rows[0].offsetMm], ['1140', 18, 40]);
  assert.deepEqual([rows[1].positions, rows[1].weldLength, rows[1].bendAngle], ['0', 150, 15]);
  const st = stepsFromFeatures('ISA75X75X6', true, rows.map((r) => ({ kind: r.kind, count: r.count, positions: r.positions, diaMm: r.diaMm, bendAngle: r.bendAngle, weldType: r.weldType, note: r.note })));
  assert.equal(st.hold, null);
  assert.deepEqual(st.steps.map((s) => s.op), ['CROPPING', 'PUNCHING', 'NOTCHING', 'BENDING', 'WELDING']);
  assert.equal(st.steps.find((s) => s.op === 'BENDING')!.perPiece, 2);
});

test('A3 description: intermediate / corner -> corner', () => {
  assert.equal(a3Description('GI Post – Post – intermediate / corner'), 'GI Post – Post – corner');
  assert.equal(a3Description('GI Post – Post – corner'), 'GI Post – Post – corner');
});

test('low-confidence flag replaced by the basis note', () => {
  const s = scrubLowConfidence({ basis: 'fence height 1500 - 50; one per post', flags: ['Low-confidence dimension behind this line – confirm against the drawing', 'Not drawn on the approved drawing'] }, 'Low-confidence – confirm; kg/m');
  assert.deepEqual(s.raw.flags, ['Not drawn on the approved drawing']);
  assert.equal(s.raw.basis, BASIS_NOTE);
  assert.equal(s.raw.basisBefore, 'fence height 1500 - 50; one per post');
  assert.equal(s.issues, 'kg/m');
  assert.equal(s.removed.length, 2);
});

test('revision numbers and KABJA', () => {
  assert.equal(bomRevNo('Rev 3 – hinge parts added (Satya planning 65)'), 3);
  assert.equal(bomRevNo('Drawing BOM – x.pdf'), null);
  assert.equal(nextRev(['0', '1', '2']), 3);
  assert.equal(nextRev(['R2']), 3);
  assert.equal(nextRev([]), 0);
  assert.ok(isKabja('KABJA', 'Hinge – Hinge 1x4 inch'));
  assert.ok(isKabja(null, 'Hinge 1 x 4 inch'));
  assert.ok(!isKabja('A1-KIT2', 'Hinge pin / welded rod'));
  // K1 hinge plate says "kabja" but is a fabricated Flat 50x6 mark – kept on the BOM.
  assert.ok(!isKabja('K1', 'Hinge plate (kabja) – welded with V1 / H1 (gate)', 'Flat 50x6'));
  assert.ok(isKabja('KABJA', '1X4INCH'));
});

test('weld check: approved levels vs the capture and the stored welds', () => {
  const rows = weldCheck({ postLengths: [{ mark: 'A1', lengthMm: 2340 }, { mark: 'A3', lengthMm: 2300 }], params: { FENCE_HEIGHT: 1500, WALL_ABOVE_GL: 300, EMBED_BELOW_GL: 600 }, postBottomClearMm: 60, stored: [{ where: 'B1', positionsMm: [890, 2300] }] });
  const r = (s: string) => rows.find((x) => x.check.startsWith(s))!;
  assert.equal(r('Post A1').result, 'SAME');
  assert.equal(r('Post A3').result, 'DIFFERS');
  assert.equal(r('Post embedded').result, 'SAME');
  assert.equal(r('Post top').result, 'SAME');
  assert.equal(r('Coping top').result, 'DIFFERS');
  assert.equal(r('Earthing hole').result, 'SAME');
  assert.equal(r('Stored weld').result, 'DIFFERS');
  assert.equal(r('Drawing generator').result, 'NOT IN DATA');
});

test('post sheet renders with the fish-tail, hole and welds (page 1 + stage page)', async () => {
  const { renderGeneratedDrawingPdf } = await import('../src/lib/fabdrawing/partAssembly');
  const { addA3, renderStagePage, fencingStages } = await import('../src/lib/fabdrawing/fencingSheets');
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const s = postSchedule(2340);
  const model = {
    kind: 'PART' as const,
    ref: { drawingNo: 'CB/CEE-000542/PD/P-A1', rev: 'R3', status: 'DRAFT' },
    ctx: { company: 'Ceebuild', poNumber: 'OZ26D08-001', client: null, projectRef: null, state: 'Assam', parent: { drawingNo: 'RDSS/ASSAM/22', revision: '00', approvalRef: null, available: true, sheet: true }, finish: 'HDG', date: '2026-12-14', preparedBy: 'test' },
    mark: 'A1', member: 'GI Post', item: 'DTR fencing', section: 'Angle 75x75x6', lengthMm: 2340, qtyPerSet: 1, sets: 33, totalQty: 33, unitWtKg: 15.912,
    operations: [], basis: 'test', toConfirm: [], assemblyDrawingNo: 'CB/CEE-000542/AG-1', holes: s.holes, bends: [], features: s.features, holesNeverAssumed: true,
  };
  const doc = await PDFDocument.load(await renderGeneratedDrawingPdf(model));
  const extras = { finish: 'GALV' as const, finishText: 'HDG', kgPerM: 6.8, lengthTol: null, weld: { joins: 'belting', size: null, wps: null }, bomLine: 'x', approvedRef: 'RDSS/ASSAM/22', stamp: null, statusText: 'DRAFT', openPoints: [] };
  renderStagePage(addA3(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)), model, extras);
  assert.equal(doc.getPageCount(), 2);
  const bend = fencingStages(model, extras).find((r) => r.stage === 'Bending / notching')!;
  assert.match(bend.todo, /Fish-tail end A: slit 150 along the root \(heel\), cold-bend each leg 15° outward/);
});
