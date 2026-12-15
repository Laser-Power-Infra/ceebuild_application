import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGalvanisedFinish, partStages, type StagePartInput } from '../src/lib/fabdrawing/stageTable';

// Part drawing = all stages of the part on the same sheet (Puja 07-12-2026).

const base = (o: Partial<StagePartInput>): StagePartInput => ({ mark: 'A1', member: 'Post', item: 'Post', section: 'ISA 50x50x6', lengthMm: 1200, totalQty: 40, holes: [], bends: [], features: [], ctx: { finish: 'MS / black' }, ...o });
const keys = (p: StagePartInput, o = {}) => partStages(p, o).map((r) => r.key);

test('plain cut-only angle: cutting + marking only, no holes / bends / galvanising', () => {
  const rows = partStages(base({}), { kerfMm: 3 });
  assert.deepEqual(rows.map((r) => r.key), ['CUT', 'MARK']);
  assert.deepEqual(rows.map((r) => r.no), [1, 2]);
  assert.match(rows[0].todo, /ISA 50x50x6 to 1200 mm, 40 nos/);
  assert.match(rows[0].todo, /kerf 3 mm/);
  assert.match(rows[1].todo, /Hard-stamp A1/);
  // kerf not known: says where it comes from, never a constant
  assert.match(partStages(base({}))[0].todo, /kerf as per plan settings/);
});

test('punched + notched channel: holes grouped by dia with positions, notch ends', () => {
  const p = base({
    mark: 'C3',
    section: 'ISMC 100x50',
    lengthMm: 2000,
    holes: [
      { diaMm: 18, positionMm: 50, gaugeMm: 30 },
      { diaMm: 18, positionMm: 1950, gaugeMm: 30 },
      { diaMm: 14, positionMm: 1000 },
    ],
    features: [
      { kind: 'NOTCH', positionMm: 10, sizeMm: 20, lengthMm: 20 },
      { kind: 'NOTCH', positionMm: 1990, sizeMm: 20, lengthMm: 20 },
    ],
  });
  const rows = partStages(p);
  assert.deepEqual(rows.map((r) => r.key), ['CUT', 'HOLES', 'NOTCH', 'MARK']);
  const h = rows[1];
  assert.equal(h.stage, 'Punching / drilling');
  assert.match(h.todo, /2 × Ø18 @ 50 \/ 1950 from end A, gauge 30/);
  assert.match(h.todo, /1 × Ø14 @ 1000/);
  assert.match(h.check, /QAP 2\.4/);
  assert.match(rows[2].todo, /end A/);
  assert.match(rows[2].todo, /end B/);
  // route known: PUNCHING only -> label "Punching"; route stages in shop order
  const r = partStages(p, { route: ['CROPPING', 'NUMBERING', 'NOTCHING', 'PUNCHING'] });
  assert.equal(r[1].stage, 'Punching');
  assert.deepEqual(r.map((x) => x.source), ['ROUTE+GEOMETRY', 'ROUTE+GEOMETRY', 'ROUTE+GEOMETRY', 'ROUTE+GEOMETRY']);
  assert.ok(r.every((x) => !x.warn));
});

test('route known: route stage without geometry shows "as per route"; geometry stage off the route is flagged', () => {
  const p = base({ holes: [{ diaMm: 18, positionMm: 100 }] });
  const rows = partStages(p, { route: ['CROPPING', 'WELDING', 'NUMBERING'] });
  assert.deepEqual(rows.map((r) => r.key), ['CUT', 'HOLES', 'WELD', 'MARK']);
  const weld = rows.find((r) => r.key === 'WELD')!;
  assert.match(weld.todo, /As per route/);
  assert.equal(weld.source, 'ROUTE');
  const holes = rows.find((r) => r.key === 'HOLES')!;
  assert.equal(holes.warn, true);
  assert.match(holes.todo, /NOT ON THE MARK'S ROUTE/);
  // cutting-only route = not known: derived from the geometry, nothing flagged
  const d = partStages(p, { route: ['CROPPING'] });
  assert.deepEqual(d.map((r) => r.key), ['CUT', 'HOLES', 'MARK']);
  assert.ok(d.every((r) => !r.warn));
  // cutting + marking (every planned route ends with marking since 15-12-2026) is still "not known"
  const dm = partStages(p, { route: ['CROPPING', 'NUMBERING'] });
  assert.deepEqual(dm.map((r) => r.key), ['CUT', 'HOLES', 'MARK']);
  assert.ok(dm.every((r) => !r.warn));
});

test('bent flat with forming: bending lists angles + first-off sample; cutting says first-off blank only', () => {
  const p = base({ mark: 'CL-12', member: 'Clamp', item: 'Clamp strip', section: 'Flat 50x6', lengthMm: 640, bends: [{ positionMm: 120, angleDeg: 90 }, { positionMm: 520, angleDeg: 90 }] });
  const rows = partStages(p);
  assert.deepEqual(rows.map((r) => r.key), ['CUT', 'BEND', 'MARK']);
  assert.match(rows[1].todo, /90° @ 120, 90° @ 520 mm from end A/);
  assert.match(rows[1].todo, /first-off sample – verify blank length/);
  assert.match(rows[1].check, /first-off sample verified/);
  assert.match(rows[0].todo, /first-off blank/);
  // forming switched off on the mark: no sample note
  assert.doesNotMatch(partStages(p, { needsForming: false })[1].todo, /first-off/);
});

test('threaded rod: threading is outside job work (G.M. Dalui) with the thread size, after welding, before marking', () => {
  const p = base({ mark: 'SR-2', member: 'Stay rod', item: 'Stay rod M20 x 1800', section: 'RB 20', lengthMm: 1800 });
  const rows = partStages(p);
  assert.deepEqual(rows.map((r) => r.key), ['CUT', 'THREAD', 'MARK']);
  const t = rows[1];
  assert.equal(t.stage, 'Threading (outside)');
  assert.match(t.todo, /G\.M\. Dalui/);
  assert.match(t.todo, /M20 × 2\.5/);
  assert.match(t.check, /nut runs freely/);
  // a bought-out bolt kit is not threaded by us
  assert.deepEqual(keys(base({ mark: 'X1', member: 'Bolt kit', item: 'M16 bolt with nut and washers kit' })), ['CUT', 'MARK']);
});

test('galvanised vs black: galvanising (hold 4.1) only for a galvanised finish, last stage', () => {
  const g = partStages(base({ ctx: { finish: 'Hot-dip galvanised' } }));
  assert.deepEqual(g.map((r) => r.key), ['CUT', 'MARK', 'GALV']);
  assert.equal(g[2].hold, true);
  assert.match(g[2].check, /HOLD 4\.1/);
  assert.equal(g[2].source, 'FINISH');
  assert.deepEqual(keys(base({ ctx: { finish: 'MS / black' } })), ['CUT', 'MARK']);
  assert.deepEqual(keys(base({ ctx: { finish: 'Painted' } })), ['CUT', 'MARK']);
  // finish passed by the caller wins over the model's
  assert.deepEqual(keys(base({ ctx: { finish: 'MS / black' } }), { finish: 'HDG 610 g/m2' }), ['CUT', 'MARK', 'GALV']);
  assert.equal(isGalvanisedFinish('Non-galvanised'), false);
  assert.equal(isGalvanisedFinish('As per each mark / PO (part code covers geometry only)'), false);
});

test('holes not captured: punching from the operations is listed in red "take from the approved drawing"', () => {
  const rows = partStages(base({ holes: null, operations: ['Cut ISA to 1200 mm', 'Drill / punch 18 dia earthing hole (approved drawing)'] }));
  const h = rows.find((r) => r.key === 'HOLES')!;
  assert.ok(h.warn);
  assert.match(h.todo, /NOT CAPTURED/);
  // part code shown in front of the mark at marking
  assert.match(partStages(base({ partCode: 'P-0231', mark: 'SC-1' })).at(-1)!.todo, /P-0231 \/ SC-1/);
});

test('approved sheet not on file: stages without geometry say "Feature data missing – sheet needed" in red (Lanarsy 08-12-2026)', () => {
  const rows = partStages({ mark: 'EPC-PD-2023-HT-010/R14', member: 'DUMMY CLAMP', section: 'FL 50x8', lengthMm: 437, holes: null, bends: [], features: [], route: ['CROPPING', 'PUNCHING', 'BENDING'], ctx: { finish: 'HDG', parent: { drawingNo: 'EPC-PD-2023-HT-010', available: true, sheet: false } } });
  const holes = rows.find((r) => r.key === 'HOLES')!;
  const bend = rows.find((r) => r.key === 'BEND')!;
  assert.match(holes.todo, /Feature data missing – sheet needed \(approved drawing EPC-PD-2023-HT-010 not on file\)/);
  assert.equal(holes.warn, true);
  assert.match(bend.todo, /Feature data missing/);
  assert.equal(bend.warn, true);
  assert.doesNotMatch(holes.todo, /\d+ × Ø/);
});

test('approved sheet on file: captured holes are listed as the instruction', () => {
  const rows = partStages({ mark: 'R14', section: 'FL 50x8', lengthMm: 437, holes: [{ diaMm: 18, positionMm: 40 }, { diaMm: 18, positionMm: 397 }], bends: [], features: [], route: ['CROPPING', 'PUNCHING'], ctx: { parent: { drawingNo: 'X', available: true } } });
  assert.match(rows.find((r) => r.key === 'HOLES')!.todo, /2 × Ø18 @ 40 \/ 397 from end A/);
});
