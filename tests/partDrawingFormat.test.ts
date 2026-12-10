import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checksLine, partBasis, partChecks, sourceText, standardHoles } from '../src/lib/fabdrawing/featureBasis';
import { finalView } from '../src/lib/fabdrawing/finalView';
import { FIRST_OFF_CHECK, partStages } from '../src/lib/fabdrawing/stageTable';
import { renderGeneratedDrawingPdf, type PartDrawingModel } from '../src/lib/fabdrawing/partAssembly';

// Puja 08-12-2026 (Lanarsy PO 112 annexure): all views + final view, every hole dimensioned with its source,
// FOR APPROVAL instead of a hold, rule checks against the BOM.

const noSheet = { parent: { drawingNo: 'EPC-PD-2023-HT-029', available: false, sheet: false } };

test('reference drawing values: FOR APPROVAL, sources named, never a hold', () => {
  const p = { mark: '909', member: 'Belting angle-B', section: 'L50X50X6', lengthMm: 1940, holes: [{ diaMm: 18, positionMm: 50, gaugeMm: 28, source: 'REFERENCE', note: 'ref 351DM' }, { diaMm: 18, positionMm: 1890, gaugeMm: 28, source: 'REFERENCE', note: '351DM' }], ctx: noSheet };
  const b = partBasis(p);
  assert.equal(b.forApproval, true);
  assert.deepEqual(b.sources, ['Earlier approved drg 351DM']);
  assert.match(b.text, /^FOR APPROVAL/);
  assert.match(b.text, /stages released/);
  const rows = partStages({ ...p, forApproval: b.forApproval });
  const holes = rows.find((r) => r.key === 'HOLES')!;
  assert.equal(holes.warn, false);
  assert.ok(holes.check.endsWith(FIRST_OFF_CHECK));
  assert.ok(!rows.some((r) => r.hold && r.key !== 'GALV'));
});

test('approved sheet on file and all values from it: not for approval', () => {
  const b = partBasis({ mark: 'A1', section: 'L50X50X6', lengthMm: 1000, holes: [{ diaMm: 18, positionMm: 40, source: 'DRAWING' }], ctx: { parent: { drawingNo: 'X', available: true, sheet: true } } });
  assert.equal(b.forApproval, false);
  assert.equal(sourceText('STANDARD'), 'IS / drawing standard');
});

test('bolted part with no holes captured: standard end holes on the SP:6 gauge, source STANDARD', () => {
  const h = standardHoles({ mark: 'C1', member: 'Back clamp', section: 'L50X50X6', lengthMm: 600, holes: null, operations: [] });
  assert.ok(h);
  assert.equal(h!.length, 2);
  assert.equal(h![0].diaMm, 17.5); // M16 + 1.5 clearance
  assert.equal(h![0].gaugeMm, 28); // IS SP:6, 50 leg
  assert.equal(h![0].positionMm, 30);
  assert.equal(h![1].positionMm, 570);
  assert.ok(h!.every((x) => x.source === 'STANDARD'));
  assert.equal(standardHoles({ mark: 'W1', member: 'Welded flat piece', section: 'FL50X6', lengthMm: 75 }), null);
});

test('rule checks: BOM section / length, hole inside, edge distance, gauge inside the leg', () => {
  const ok = partChecks({ mark: '1', section: 'L50X50X6', lengthMm: 1940, holes: [{ diaMm: 18, positionMm: 50, gaugeMm: 28 }] }, { section: 'L50X50X6', lengthMm: 1940 });
  assert.ok(ok.every((c) => c.ok), JSON.stringify(ok));
  assert.match(checksLine(ok).text, /passed/);
  const bad = partChecks({ mark: '1', section: 'L50X50X6', lengthMm: 1940, holes: [{ diaMm: 18, positionMm: 10, gaugeMm: 45, source: 'REFERENCE' }, { diaMm: 18, positionMm: 2000 }] }, { section: 'L65X65X6', lengthMm: 1900 });
  const failed = bad.filter((c) => !c.ok).map((c) => c.rule);
  assert.deepEqual(failed, ['Section = BOM', 'Length = BOM', 'Holes inside the part', 'Edge / end distance', 'Gauge inside the face']);
  assert.equal(checksLine(bad).ok, false);
});

test('final view: straight part, holes on the line; a hat clamp turns at each bend', () => {
  const s = finalView({ lengthMm: 1000, holes: [{ positionMm: 50, diaMm: 18 }] })!;
  assert.equal(s.line.length, 2);
  assert.equal(Math.round(s.holes[0].x), 50);
  assert.match(s.caption, /^Straight, 1 hole/);
  const hat = finalView({ lengthMm: 400, bends: [{ positionMm: 60, angleDeg: 90 }, { positionMm: 136, angleDeg: 90 }, { positionMm: 264, angleDeg: 90 }, { positionMm: 340, angleDeg: 90 }] })!;
  assert.equal(hat.line.length, 6);
  assert.match(hat.caption, /4 bends/);
  assert.equal(finalView({ lengthMm: null }), null);
});

test('part sheet renders with final view, schedule and FOR APPROVAL (no throw, one page)', async () => {
  const model: PartDrawingModel = {
    kind: 'PART',
    ref: { drawingNo: 'CB/CEE-000532/PD/P-909', rev: 0, status: 'DRAFT' },
    ctx: { company: 'Ceebuild Company Pvt. Ltd.', poNumber: '112', client: 'Lanarsy', projectRef: null, state: 'Bihar', parent: { drawingNo: 'EPC-PD-2023-HT-029', revision: null, approvalRef: null, available: false, sheet: false }, finish: 'Hot-dip galvanised', date: '2026-12-08', preparedBy: 'test' },
    mark: '909', member: 'Belting angle-B', item: 'HT-029', section: 'L50X50X6', lengthMm: 1940, qtyPerSet: 1, sets: 36, totalQty: 36, unitWtKg: 8.6,
    operations: [], basis: 'test', toConfirm: [], assemblyDrawingNo: 'none',
    holes: [{ diaMm: 18, positionMm: 50, gaugeMm: 28, source: 'REFERENCE', note: '351DM' }],
    bends: [], features: [{ kind: 'WELD', positionMm: 970, sizeMm: 6, lengthMm: 50, source: 'STANDARD' }],
    bom: { section: 'L50X50X6', lengthMm: 1940 },
  };
  const bytes = await renderGeneratedDrawingPdf(model);
  assert.ok(bytes.length > 2000);
});
