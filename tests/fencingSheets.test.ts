import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { addA3, fencingStages, guideSteps, partWeights, renderGuidePage, renderStagePage, sectionProfile, TO_CONFIRM } from '../src/lib/fabdrawing/fencingSheets';
import { guideDefs, mailOpenPoints, parseFencingInput, weldOf } from '../src/modules/maintenance/server/jobFencingPd';
import type { PartDrawingModel } from '../src/lib/fabdrawing/partAssembly';

const part = (o: Partial<PartDrawingModel> = {}): PartDrawingModel => ({
  kind: 'PART',
  ref: { drawingNo: 'CB/CEE-000538/PD/P-K1', rev: 'R1', status: 'ISSUED' },
  ctx: { company: 'Ceebuild', poNumber: 'OZ26826-003', client: null, projectRef: null, state: 'Assam', parent: { drawingNo: 'RDSS/ASSAM/22', revision: null, approvalRef: null }, finish: 'HDG', date: '2026-12-12', preparedBy: 'x' },
  mark: 'K1',
  member: 'Hinge plate',
  item: 'DTR fencing',
  section: 'Flat 50x6',
  lengthMm: 300,
  qtyPerSet: 2,
  sets: 100,
  totalQty: 200,
  unitWtKg: null,
  operations: [],
  basis: '',
  toConfirm: [],
  assemblyDrawingNo: 'AG-3',
  holes: null,
  ...o,
});
const extras = { finish: 'GALV' as const, finishText: 'Hot dip galvanised – IS 2629 / IS 4759', lengthTol: null, weld: { joins: 'gate frame', size: null, wps: null } };

test('stages: Puja list in shop order; unknown holes / tolerance / weld size are TO CONFIRM (red)', () => {
  const r = fencingStages(part(), extras);
  assert.deepEqual(
    r.map((x) => x.stage),
    ['RM issue', 'Cutting / cropping', 'Punching / drilling', 'Bending / notching', 'Welding', 'Deburring and cleaning', 'Hard stamping', 'Stage inspection before galvanising', 'Hot dip galvanising', 'Post-galvanising inspection', 'Bundling and tagging'],
  );
  assert.ok(r[1].red && r[1].check.includes(TO_CONFIRM));
  assert.ok(r[2].red && r[2].todo.includes(TO_CONFIRM));
  assert.ok(r[4].red);
  assert.equal(r.map((x) => x.no).join(), '1,2,3,4,5,6,7,8,9,10,11');
});

test('stages: known holes and tolerance are not red; painted finish has painting, no galvanising', () => {
  const r = fencingStages(part({ holes: [{ diaMm: 18, positionMm: 40 }, { diaMm: 18, positionMm: 260 }] }), { ...extras, finish: 'PAINT', finishText: 'Painted', lengthTol: '±2 mm (approved drawing)', weld: null });
  assert.equal(r[1].red, false);
  assert.equal(r[2].red, false);
  assert.match(r[2].todo, /2 × Ø18 @ 40, 260 from end A/);
  assert.ok(r.some((x) => x.stage === 'Painting'));
  assert.ok(!r.some((x) => /galvanis/i.test(x.stage)));
});

test('no "lot" word on stage rows or guide steps', () => {
  const words = [...fencingStages(part(), extras).flatMap((x) => [x.stage, x.todo, x.check]), ...guideSteps({ finish: 'GALV', trialFit: true, welded: true, parts: [] }).flatMap((x) => [x.step, x.check])].join(' ');
  assert.ok(!/\blots?\b/i.test(words));
});

test('guide steps: trial fit for gates, drain / vent holes only for galvanising, bolted = no weld steps', () => {
  const g = guideSteps({ finish: 'GALV', trialFit: true, welded: true, parts: [] }).map((s) => s.step).join(' | ');
  assert.match(g, /Trial fit of the gate/);
  assert.match(g, /vent holes open for galvanising/);
  const p = guideSteps({ finish: 'PAINT', trialFit: false, welded: true, parts: [] }).map((s) => s.step).join(' | ');
  assert.doesNotMatch(p, /galvanis/);
  const b = guideSteps({ finish: 'GALV', trialFit: false, welded: false, parts: [] }).map((s) => s.step).join(' | ');
  assert.doesNotMatch(b, /Tack weld|Full weld/);
});

test('section profiles and weights', () => {
  assert.equal(sectionProfile('Angle 75x75x6')?.pts.length, 6);
  assert.equal(sectionProfile('FLAT 50X6')?.h, 50);
  assert.equal(sectionProfile('SQ bar 12')?.w, 12);
  assert.equal(sectionProfile('Pipe 20 NB (B)')?.w, 26.9);
  assert.equal(sectionProfile('MS RD 20')?.round, true);
  assert.equal(sectionProfile('Something'), null);
  assert.deepEqual(partWeights({ lengthMm: 300, unitWtKg: null, totalQty: 200 }, 2.355), { unit: 0.707, total: 141.4 });
});

test('job rules: welds, mail open points, guides, input', () => {
  assert.equal(weldOf('ASSAM', 'M1'), null);
  assert.ok(weldOf('ASSAM', 'K1')?.joins.includes('gate'));
  assert.ok(weldOf('KESCO', '1-FCH-2'));
  assert.match(mailOpenPoints('ASSAM', 'K1')[0], /78–80/);
  assert.match(mailOpenPoints('ASSAM', 'M2')[0], /HOLD/);
  assert.match(mailOpenPoints('KESCO', '1-FCH-2')[0], /1940/);
  assert.deepEqual(mailOpenPoints('ASSAM', 'A3'), []);
  assert.equal(guideDefs('ASSAM').length, 5);
  assert.equal(guideDefs('KESCO').length, 3);
  assert.equal(guideDefs('ASSAM').find((g) => g.no === 5)?.welded, false);
  assert.deepEqual(parseFencingInput(null), { orders: [9, 29, 26], stamp: false });
  assert.deepEqual(parseFencingInput({ orders: '26', stamp: 'yes' }), { orders: [26], stamp: true });
});

test('pages render', async () => {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  renderStagePage(addA3(doc, f, b), part(), { ...extras, kgPerM: 2.355, bomLine: 'BOM 51 row 19', approvedRef: 'RDSS/ASSAM/22', stamp: 'ADVANCE – SUBJECT TO MC / RE-APPROVAL', statusText: 'R1', openPoints: ['K1 length'] });
  renderGuidePage(addA3(doc, f, b), { drawingNo: 'CB/X/AG-3', rev: 'R0', title: 'Gate', ctx: part().ctx, approvedRef: 'x', finish: 'GALV', sets: 100, parts: [{ mark: 'K1', member: 'Hinge', section: 'Flat 50x6', lengthMm: 300, qtyPerSet: 2, drawingNo: null }], notes: ['n'], toConfirm: ['t'], trialFit: true, welded: true, stamp: null, statusText: 'R0' });
  assert.equal(doc.getPageCount(), 2);
  assert.ok((await doc.save()).length > 5000);
});
