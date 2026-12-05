import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { boxArea, faceIndex, fitPartView, holeChain, labelRows, partPageLayout, scaleText, sectionFaces, PART_PAGE } from '../src/lib/drawingmap/partLayout';
import { sectionGeom } from '../src/lib/fabdrawing/standards';
import { renderGeneratedDrawingPdf, type PartDrawingModel } from '../src/lib/fabdrawing/partAssembly';

// Puja 05-12-2026: "each part no one drawing with 70 % of the page covering the dimensional view of the part".
// Synthetic parts only.

const inside = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x >= b.x - 1e-9 && a.y >= b.y - 1e-9 && a.x + a.w <= b.x + b.w + 1e-9 && a.y + a.h <= b.y + b.h + 1e-9;

test('the dimensional view is 65-80 % of the page (A3 and A4 landscape), the bands do not overlap it', () => {
  for (const page of [PART_PAGE, { w: 297, h: 210 }]) {
    const l = partPageLayout(page);
    assert.ok(l.viewRatio >= 0.65 && l.viewRatio <= 0.8, `view ratio ${l.viewRatio}`);
    assert.equal(l.viewRatio, boxArea(l.view) / (page.w * page.h));
    for (const b of [l.view, l.header, l.data, l.notes, l.title]) assert.ok(inside(b, l.frame));
    // Bottom band under the view, header above it.
    for (const b of [l.data, l.notes, l.title]) assert.ok(b.y + b.h <= l.view.y + 1e-9);
    assert.ok(l.header.y >= l.view.y + l.view.h - 1e-9);
    // The bottom band is split side by side without gaps.
    assert.ok(Math.abs(l.data.w + l.notes.w + l.title.w - l.frame.w) < 1e-9);
  }
});

test('slender member: length on true scale across the view, depth enlarged and NOT TO SCALE', () => {
  const l = partPageLayout();
  const fit = fitPartView(l.view, { lengthMm: 6000, faces: sectionFaces(sectionGeom('ISA 50x50x6')), section: true });
  assert.equal(fit.strips.length, 2);
  assert.ok(Math.abs(fit.lengthDrawn - fit.zone.w) < 1e-6, 'length fills the zone width');
  assert.ok(fit.lengthDrawn / l.view.w > 0.7);
  assert.ok(fit.notToScale);
  assert.ok(fit.exaggeration > 1 && fit.exaggeration <= 20 + 1e-9);
  assert.match(fit.scaleNote, /NOT TO SCALE.*true/);
  for (const st of fit.strips) assert.ok(inside(st.box, fit.zone), 'strip inside the view zone');
  // The faces are drawn large (not a hairline): together at least 30 % of the zone height.
  const drawnDepth = fit.strips.reduce((a, st) => a + st.box.h, 0);
  assert.ok(drawnDepth / fit.zone.h > 0.3, `depth ${drawnDepth} of ${fit.zone.h}`);
  assert.ok(inside(fit.sectionBox!, l.view));
});

test('short stubby part: true scale (enlarged), aspect kept, fits the view', () => {
  const l = partPageLayout();
  const fit = fitPartView(l.view, { lengthMm: 120, faces: sectionFaces(sectionGeom('FL 75x8')), section: true });
  assert.equal(fit.notToScale, false);
  assert.equal(fit.sx, fit.sy);
  assert.ok(fit.sx > 1, 'drawn larger than life');
  assert.match(fit.scaleNote, /^Scale \d/);
  for (const st of fit.strips) assert.ok(inside(st.box, fit.zone));
  // Limited by one direction: the part reaches the zone width or the free height.
  assert.ok(fit.lengthDrawn > fit.zone.w * 0.6);
});

test('unknown length or section: still a full view, marked NOT TO SCALE', () => {
  const l = partPageLayout();
  const a = fitPartView(l.view, { lengthMm: null, faces: sectionFaces(sectionGeom('ISA 65x65x6')), section: true });
  assert.ok(a.notToScale);
  assert.match(a.scaleNote, /cut length not known/);
  assert.ok(Math.abs(a.lengthDrawn - a.zone.w) < 1e-6);
  const b = fitPartView(l.view, { lengthMm: 900, faces: sectionFaces(sectionGeom('special bracket')), section: true });
  assert.ok(b.notToScale);
  assert.match(b.scaleNote, /section size not read/);
});

test('hole chain: edge – pitch – edge from end A, true values', () => {
  assert.deepEqual(
    holeChain(1000, [475, 50, 900, 475]).map((s) => [s.kind, s.label]),
    [
      ['EDGE', '50'],
      ['PITCH', '425'],
      ['PITCH', '425'],
      ['EDGE', '100'],
    ],
  );
  assert.deepEqual(holeChain(null, [30]).map((s) => s.label), ['30']);
  assert.deepEqual(holeChain(500, []), []);
});

test('crowded chain labels go to a second row', () => {
  assert.deepEqual(labelRows([{ center: 10, width: 6 }, { center: 14, width: 6 }, { center: 30, width: 6 }]), [0, 1, 0]);
});

test('faces and hole faces of a section', () => {
  assert.deepEqual(sectionFaces(sectionGeom('ISMC 100x50x5')).map((f) => f.depthMm), [100, 50]);
  assert.equal(sectionFaces(sectionGeom('RB 16')).length, 1);
  assert.equal(faceIndex('LEG B', 2), 1);
  assert.equal(faceIndex('LEG A', 2), 0);
  assert.equal(faceIndex('LEG B', 1), 0);
  assert.equal(faceIndex(1, 2), 1);
  assert.equal(scaleText(0.05), '1:20');
  assert.equal(scaleText(2), '2:1');
});

test('the rendered part drawing is ONE page (A3 landscape) with holes, old stored models still render', async () => {
  const model: PartDrawingModel = {
    kind: 'PART',
    ref: { drawingNo: 'CB/T1/PD/P-SC1', rev: 0, status: 'DRAFT' },
    ctx: { company: 'Test Co', poNumber: 'PO-1', client: 'Client', projectRef: null, state: 'Assam', parent: { drawingNo: 'APP-1', revision: 'R0', approvalRef: null, available: true }, finish: 'Hot-dip galvanised', date: '2026-12-05', preparedBy: 'test' },
    mark: 'SC-1',
    member: 'Stay clamp',
    item: 'Test item',
    section: 'ISA 50x50x6',
    lengthMm: 1000,
    qtyPerSet: 2,
    sets: 10,
    totalQty: 20,
    unitWtKg: 4.5,
    operations: ['Cut ISA 50x50x6 to 1000 mm'],
    basis: 'synthetic',
    toConfirm: [],
    assemblyDrawingNo: 'none',
    partCode: 'P-0001',
    holes: [
      { diaMm: 18, positionMm: 50, gaugeMm: 28, face: 0 },
      { diaMm: 18, positionMm: 950, gaugeMm: 28, face: 0 },
      { diaMm: 14, positionMm: 500, gaugeMm: 25, face: 'LEG B' },
    ],
    bends: [],
  };
  for (const m of [model, { ...model, holes: undefined, bends: undefined, partCode: undefined, lengthMm: null }]) {
    const pdf = await PDFDocument.load(await renderGeneratedDrawingPdf(m));
    assert.equal(pdf.getPageCount(), 1);
    const { width, height } = pdf.getPage(0).getSize();
    assert.ok(Math.abs(width / (72 / 25.4) - 420) < 0.5 && Math.abs(height / (72 / 25.4) - 297) < 0.5);
  }
});

test('part code features -> holes / bends for the part view', async () => {
  const { codeGeometry } = await import('../src/lib/planning/partCodes');
  const g = codeGeometry([
    { kind: 'HOLE', text: 'd=18;g=28;f=LEG A;x=50/475/900;p=425/425' },
    { kind: 'HOLE', text: 'd=?;g=28;f=LEG B;x=100;p=' },
    { kind: 'BEND', text: 'a=45;r=-;f=-;x=300' },
  ]);
  assert.deepEqual(g.holes?.map((h) => [h.diaMm, h.positionMm, h.gaugeMm, h.face]), [
    [18, 50, 28, 'LEG A'],
    [18, 475, 28, 'LEG A'],
    [18, 900, 28, 'LEG A'],
  ]);
  assert.deepEqual(g.bends, [{ positionMm: 300, angleDeg: 45 }]);
  assert.deepEqual(codeGeometry([]), { holes: null, bends: null });
});
