import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoMarks, isBoughtOut, isDtrFencing, normaliseCapture, takeoffBom } from '../src/lib/drawingCapture/capture';
import { dtrFencingBom } from '../src/lib/drawingCapture/dtrFencing';
import { buildAssemblyModel, buildPartModels, renderGeneratedDrawingPdf, partDrawingNo } from '../src/lib/fabdrawing/partAssembly';
import { computeMachinePlan, defaultRouting } from '../src/lib/planning/machines';

test('AI answer is cleaned: confidences clamped, bad dims dropped, header kept', () => {
  const c = normaliseCapture({
    header: { drawingNo: { value: 'RDSS/ASSAM/22', confidence: 0.95 }, revision: { value: '00', confidence: 90 }, title: { value: 'GA & component details of 250KVA transformer fencing formation', confidence: 0.9 } },
    productType: { value: 'DTR_FENCING', confidence: 0.9 },
    gtp: [{ item: 'GI ANGLE (POST)', section: '75x75x6MM', confidence: 0.9 }],
    dimensions: [
      { key: 'PLAN_LENGTH', label: 'plan', valueMm: '3200', confidence: 0.9 },
      { key: 'BOGUS', label: 'x', valueMm: 12, confidence: 0.5 },
      { key: 'GATE_WIDTH', label: 'gate', valueMm: -5, confidence: 0.9 },
    ],
    members: [{ name: '', confidence: 1 }, { name: 'GI post', section: 'ISA 75x75x6', confidence: 0.8 }],
    remarks: [{ text: 'Brick masonry 300 mm above the FGL', kind: 'HANDWRITTEN_CORRECTION', confidence: 0.8 }],
  });
  assert.equal(c.header.drawingNo.value, 'RDSS/ASSAM/22');
  assert.equal(c.header.revision.confidence, 0.9);
  assert.equal(c.header.scale.value, null);
  assert.equal(c.dimensions[0].valueMm, 3200);
  assert.equal(c.dimensions[1].key, 'OTHER');
  assert.equal(c.dimensions[2].valueMm, null);
  assert.equal(c.members.length, 1);
  assert.equal(c.remarks[0].kind, 'HANDWRITTEN_CORRECTION');
  assert.ok(isDtrFencing(c));
});

test('AI take-off: auto marks, never fills a missing length / qty', () => {
  assert.deepEqual(autoMarks([{ name: 'GI post', section: 'ISA 75x75x6' }, { name: 'Belting flat', section: 'Flat 75x6' }, { name: 'Gate frame', section: 'Flat 75x6' }, { name: 'Corner post', section: null }]), ['P1', 'F1', 'G1', 'P2']);
  const c = normaliseCapture({
    header: {},
    productType: { value: 'Cable tray', confidence: 0.9 },
    members: [
      { name: 'Side rail', section: 'Angle 50x50x6', lengthMm: 2500, qtyPerSet: 2, confidence: 0.9 },
      { name: 'Rung', section: 'Flat 50x6', lengthMm: null, qtyPerSet: 10, confidence: 0.5 },
    ],
  });
  const bom = takeoffBom(c, 4, (s) => (s.startsWith('Angle') ? 4.5 : 2.355));
  assert.equal(bom.lines[0].mark, 'A1');
  assert.equal(bom.lines[0].totalWtKg, 90);
  assert.equal(bom.lines[1].lengthMm, null);
  assert.equal(bom.lines[1].unitWtKg, null);
  assert.ok(bom.lines[1].flags.some((f) => /Cut length not on the drawing/.test(f)));
  assert.ok(bom.lines[1].flags.some((f) => /low confidence/.test(f)));
});

test('part + assembly drawings from the DTR BOM render to PDF', async () => {
  const m = (value: number) => ({ value, confidence: 1, source: 'MANUAL' as const });
  const params = { PLAN_LENGTH: m(3200), PLAN_WIDTH: m(2150), GATE_WIDTH: m(1200), PILLAR_SIZE: m(230), FENCE_HEIGHT: m(1500), WALL_ABOVE_GL: m(300), EMBED_BELOW_GL: m(600), BAR_PITCH: m(100) };
  const bom = dtrFencingBom({ params, sets: 165 });
  const ctx = { company: 'Ceebuild', poNumber: 'OZ26826-003', client: 'Laser Power & Infra Limited', projectRef: 'RDSS Assam – APDCL, DTR fencing', state: 'Assam', parent: { drawingNo: 'RDSS/ASSAM/22', revision: '00', approvalRef: 'APDCL/CGM (PP&D)/RDSS/GTP/LASER/64' }, finish: 'Primer + 2 coats enamel', date: '30-11-2026', preparedBy: 'test' };
  const base = 'CB/O1/DTRF';
  const parts = buildPartModels(bom, base, (mk) => ({ drawingNo: partDrawingNo(base, mk), rev: 0, status: 'DRAFT' }), ctx);
  assert.equal(parts.length, 15); // structure lines; hinge and mesh are bought-out
  assert.equal(parts.find((p) => p.mark === 'G-1 KIT-3')!.ref.drawingNo, 'CB/O1/DTRF/P-G-1KIT-3');
  assert.ok(parts.find((p) => p.mark === 'M1')!.toConfirm.length > 0);
  const assy = buildAssemblyModel(bom, base, { drawingNo: `${base}/ASSY`, rev: 0, status: 'DRAFT' }, ctx, { title: 'DTR fencing', dims: { PLAN_LENGTH: 3200, PLAN_WIDTH: 2150, GATE_WIDTH: 1200, FENCE_HEIGHT: 1500, WALL_ABOVE_GL: 300, EMBED_BELOW_GL: 600 } });
  assert.equal(assy.parts.find((p) => p.mark === 'MW')!.partDrawingNo, null);
  assert.equal(assy.parts.find((p) => p.mark === 'A1')!.partDrawingNo, 'CB/O1/DTRF/P-A1');
  for (const model of [parts[0], assy, { ...assy, ref: { ...assy.ref, status: 'SUPERSEDED' } }]) {
    const pdf = await renderGeneratedDrawingPdf(model);
    assert.ok(pdf.length > 1000);
    assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), '%PDF-');
  }
});

test('machine load marks carry PO, done / pending and hours', () => {
  const routing = defaultRouting('Flat 75x6');
  const machines = [{ id: 1, code: 'SHEAR', name: 'Shear', operation: 'SHEARING', units: 1, ratePerHour: 100, shiftsPerDay: 1, hoursPerShift: 8, utilisationPct: 50, active: true, rateConfirmed: true }];
  const po = { orderId: 7, poNumber: 'OZ26826-003', projectRef: 'RDSS Assam', state: 'Assam' };
  const plan = computeMachinePlan(
    [
      { markNo: 'M1', qty: 100, routing, po, done: { SHEARING: 40 } },
      { markNo: 'M2', qty: 10, routing, po, produced: { SHEARING: 10 } },
    ],
    machines,
  );
  const op = plan.operations.find((o) => o.operation === 'SHEARING')!;
  const m1 = op.marks.find((m) => m.markNo === 'M1')!;
  assert.equal(m1.status, 'PENDING');
  assert.equal(m1.done, 40);
  assert.equal(m1.po?.poNumber, 'OZ26826-003');
  assert.equal(m1.hours, (m1.units / 50));
  const m2 = op.marks.find((m) => m.markNo === 'M2')!;
  assert.equal(m2.status, 'DONE');
  assert.equal(m2.pieces, 0);
});

test('bought-out test reads what the member IS, not what it comes with (CEE-000549, Puja 23-12-2026)', () => {
  const bo = (name: string, mark: string | null = null, section: string | null = null) => isBoughtOut({ mark, name, section });
  // The earthing strip that is supplied with hardware is a strip (made here), never a bought-out.
  assert.equal(bo('GI EARTHING STRIP, HOT-DIP GALVANISED, INCL. HOT-DIPPED HARDWARE (PER METRE)'), false);
  assert.equal(bo('GI earthing strip with bolts and nuts'), false);
  assert.equal(bo('Earthing strip & hardware'), false);
  // Real bought-outs stay bought-out.
  assert.equal(bo('Hex bolt M16 x 50 with nut'), true);
  assert.equal(bo('Hardware for earthing strip'), true);
  assert.equal(bo('Foundation bolt rod'), true);
  assert.equal(bo('Junction box'), true);
  assert.equal(bo('Anything', 'BO-3'), true);
  assert.equal(bo('Stay rod with nut'), false);
});
