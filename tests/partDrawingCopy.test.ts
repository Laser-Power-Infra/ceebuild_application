import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  confirmCopiesText,
  copyDrawingNo,
  copyPartModel,
  copyRemark,
  fileFullyReplaced,
  markSide,
  matchMark,
  modelGeometry,
  modelNamesPo,
  nextCopyRevision,
  parseCopyInput,
  sourceVerdict,
  storedPartModel,
  titleBlockCheck,
  type MarkSide,
  type SourceFacts,
  type SourceVerdict,
} from '../src/lib/drawingmap/partDrawingCopy';
import type { DrawingContext } from '../src/lib/fabdrawing/partAssembly';
import { parseJobInput } from '../src/lib/maintenance/jobInput';

const SRC = 'OZ26826-003';
const TGT = 'PO AWAITED – ADV-33SETS';
const data = (lengthMm = 1450, holes: { diaMm: number; positionMm: number }[] | null = [{ diaMm: 18, positionMm: 50 }, { diaMm: 18, positionMm: 1400 }]) => ({ section: 'Flat 75x6', lengthMm, holes, bends: null });
const side = (o: Partial<MarkSide> = {}): MarkSide => ({ mark: 'M1', section: 'Flat 75x6', sectionKey: 'FLAT75X6', lengthMm: 1450, drawingNo: 'RDSS/ASSAM/22', lengths: [1450], sectionKeys: ['FLAT75X6'], ...o });
const facts = (o: Partial<SourceFacts> = {}): SourceFacts => ({
  current: { ref: 'DF:20', drawingNo: 'CB/CEE-000538/PD/P-M1', revision: '0', createdAt: '2026-12-05T10:00:00Z' },
  validations: [{ drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: '2026-12-06T11:00:00Z', data: data() }],
  modelData: null,
  openRequests: 0,
  bom: { sectionKey: 'FLAT75X6', lengthMm: 1450 },
  targetBomDate: '2026-12-09T12:00:00Z',
  ...o,
});
const finalV: SourceVerdict = sourceVerdict(facts());

test('input: defaults are OZ26826-003 → PO AWAITED – ADV-33SETS; from / to typed in the box', () => {
  assert.deepEqual(parseCopyInput(null), { from: SRC, to: TGT });
  const p = parseJobInput('from=OZ26826-001; to=PO AWAITED – ADV-33SETS');
  assert.equal(p.error, null);
  assert.deepEqual(parseCopyInput(p.value), { from: 'OZ26826-001', to: TGT });
});

test('mark side: lines of a mark folded, several lengths kept apart', () => {
  const s = markSide('m1', [
    { section: 'Flat 75x6', sectionKey: 'FLAT75X6', lengthMm: 1450, drawingNo: null },
    { section: 'FL 75X6', sectionKey: null, lengthMm: 1450, drawingNo: 'RDSS/ASSAM/22' },
  ]);
  assert.equal(s.mark, 'M1');
  assert.deepEqual(s.lengths, [1450]);
  assert.deepEqual(s.sectionKeys, ['FLAT75X6']);
  assert.equal(s.drawingNo, 'RDSS/ASSAM/22');
  assert.deepEqual(markSide('M1', [{ section: 'Flat 75x6', sectionKey: 'FLAT75X6', lengthMm: 1150, drawingNo: null }, { section: 'Flat 75x6', sectionKey: 'FLAT75X6', lengthMm: 1450, drawingNo: null }]).lengths, [1150, 1450]);
});

test('source: the current drawing validated on it is final, with the validated data', () => {
  assert.equal(finalV.final, true);
  assert.equal(finalV.dataFrom, 'VALIDATION');
  assert.equal(finalV.by, 'Satya');
  assert.equal(finalV.data?.holes?.length, 2);
  // No validation data: the validated sheet's stored model.
  const m = sourceVerdict(facts({ validations: [{ drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: null, data: null }], modelData: data() }));
  assert.equal(m.final, true);
  assert.equal(m.dataFrom, 'MODEL');
});

test('source not final: not validated, superseded after the target BOM date, open query, older BOM length, no data', () => {
  assert.match(sourceVerdict(facts({ current: null })).reason, /no part drawing/);
  assert.match(sourceVerdict(facts({ validations: [{ drawingRef: 'DF:20', status: 'PENDING', by: null, at: null, data: null }] })).reason, /not validated \(pending factory validation\)/);
  assert.match(sourceVerdict(facts({ validations: [] })).reason, /not validated$/);
  // Validated drawing superseded by a newer revision (DF:31, 10-12) that is not validated yet.
  const sup = sourceVerdict(
    facts({
      current: { ref: 'DF:31', drawingNo: 'CB/CEE-000538/PD/P-M1', revision: 'A', createdAt: '2026-12-10T09:00:00Z' },
      validations: [{ drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: '2026-12-06T11:00:00Z', data: data() }],
    }),
  );
  assert.equal(sup.final, false);
  assert.match(sup.reason, /superseded on 2026-12-10 – after the target BOM date 2026-12-09/);
  // Newest validation row is not on the current drawing although an older row on it says VALIDATED: not final (gate rule).
  assert.equal(sourceVerdict(facts({ validations: [{ drawingRef: 'DF:19', status: 'PENDING', by: null, at: null, data: null }, { drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: null, data: data() }] })).final, false);
  assert.match(sourceVerdict(facts({ openRequests: 1 })).reason, /change request \/ client query open/);
  // M1 validated at Rev 1 length 1150 while the source BOM (Rev 2) says 1450.
  const old = sourceVerdict(facts({ validations: [{ drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: null, data: data(1150) }] }));
  assert.equal(old.final, false);
  assert.match(old.reason, /validated cut length 1150 ≠ source BOM length 1450 – drawing not updated to the latest BOM/);
  assert.match(sourceVerdict(facts({ validations: [{ drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: null, data: { ...data(), section: 'ISA 50x50x6' } }] })).reason, /validated section/);
  assert.match(sourceVerdict(facts({ validations: [{ drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: null, data: null }], modelData: null })).reason, /no drawing data/);
});

test('match: same mark / section / length / drawing no. and a final source = COPY', () => {
  const m = matchMark({ target: side(), source: side(), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: null });
  assert.equal(m.action, 'COPY');
  // A target draft is superseded (kept).
  const d = matchMark({ target: side(), source: side(), verdict: finalV, targetCurrent: { ref: 'DF:40', drawingNo: 'CB/CEE-000542/PD', revision: '0', validated: false, foreignPo: null }, targetOpenRequests: 0, gate: null });
  assert.equal(d.action, 'COPY');
  assert.match(d.reason, /supersedes the draft CB\/CEE-000542\/PD rev 0/);
  // Drawing no. on one side only: copied (the approved drawing no. is linked).
  assert.equal(matchMark({ target: side({ drawingNo: null }), source: side(), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: null }).action, 'COPY');
});

test('match: length / section / drawing no. differ = not copied with both values', () => {
  const len = matchMark({ target: side({ lengthMm: 1450, lengths: [1450] }), source: side({ lengthMm: 1150, lengths: [1150] }), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: null });
  assert.equal(len.action, 'NOT_COPIED');
  assert.equal(len.reason, 'length differs: source 1150 / target 1450');
  const sec = matchMark({ target: side(), source: side({ sectionKey: 'FLAT50X6', sectionKeys: ['FLAT50X6'] }), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: null });
  assert.equal(sec.action, 'NOT_COPIED');
  assert.equal(sec.reason, 'section differs: source FLAT50X6 / target FLAT75X6');
  const dn = matchMark({ target: side({ drawingNo: 'RDSS/ASSAM/21' }), source: side(), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: null });
  assert.match(dn.reason, /drawing no\. differs: source RDSS\/ASSAM\/22 \/ target RDSS\/ASSAM\/21/);
  // Same drawing no. in another spelling is the same.
  assert.equal(matchMark({ target: side({ drawingNo: 'RDSS ASSAM 22' }), source: side(), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: null }).action, 'COPY');
  assert.match(matchMark({ target: side({ lengths: [1150, 1450] }), source: side(), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: null }).reason, /several cut lengths/);
});

test('match: source superseded / not final is listed, never copied', () => {
  const v = sourceVerdict(facts({ current: { ref: 'DF:31', drawingNo: 'X', revision: 'A', createdAt: '2026-12-10' }, validations: [{ drawingRef: 'DF:20', status: 'VALIDATED', by: 'Satya', at: null, data: data() }] }));
  const m = matchMark({ target: side(), source: side(), verdict: v, targetCurrent: null, targetOpenRequests: 0, gate: null });
  assert.equal(m.action, 'SOURCE_NOT_FINAL');
  assert.match(m.reason, /superseded/);
});

test('match: a target mark with its own validated drawing is never overwritten; a validated sheet of another PO is replaced', () => {
  const own = matchMark({ target: side(), source: side(), verdict: finalV, targetCurrent: { ref: 'DF:41', drawingNo: 'CB/CEE-000542/PD/P-M1', revision: 'A', validated: true, foreignPo: null }, targetOpenRequests: 0, gate: null });
  assert.equal(own.action, 'OWN_VALIDATED');
  assert.match(own.reason, /never overwritten/);
  // Own validated drawing and no source: still nothing to do (not in "no source").
  assert.equal(matchMark({ target: side(), source: null, verdict: null, targetCurrent: { ref: 'DF:41', drawingNo: 'X', revision: '0', validated: true, foreignPo: null }, targetOpenRequests: 0, gate: null }).action, 'OWN_VALIDATED');
  const linked = matchMark({ target: side(), source: side(), verdict: finalV, targetCurrent: { ref: 'DF:42', drawingNo: 'CB/CEE-000538/PD', revision: '0', validated: true, foreignPo: SRC }, targetOpenRequests: 0, gate: null });
  assert.equal(linked.action, 'COPY');
  assert.match(linked.reason, /replaces CB\/CEE-000538\/PD rev 0 \(sheet of PO OZ26826-003, validated/);
});

test('match: no source, open query on the target, assembly-drawing gate', () => {
  const ns = matchMark({ target: side({ mark: 'K1' }), source: null, verdict: null, targetCurrent: null, targetOpenRequests: 0, gate: null });
  assert.equal(ns.action, 'NO_SOURCE');
  assert.equal(ns.reason, 'no source – generate / capture holes');
  assert.match(matchMark({ target: side(), source: side(), verdict: finalV, targetCurrent: null, targetOpenRequests: 2, gate: null }).reason, /client query open on the target/);
  assert.equal(matchMark({ target: side(), source: side(), verdict: finalV, targetCurrent: null, targetOpenRequests: 0, gate: 'waits – AD' }).action, 'NOT_COPIED');
});

const ctx = (o: Partial<DrawingContext> = {}): DrawingContext => ({
  company: 'Ceebuild Company Pvt. Ltd.',
  poNumber: TGT,
  client: 'Laser Power & Infra Limited',
  projectRef: 'Assam – Badarpur',
  state: 'Assam',
  parent: { drawingNo: 'RDSS/ASSAM/22', revision: '0', approvalRef: null, available: true, sheet: true },
  finish: 'Hot-dip galvanised',
  date: '2026-12-10',
  preparedBy: 'system:maint#80 part-drg-copy (Puja)',
  ...o,
});
const line = { mark: 'M1', member: 'Mesh clamp strip', item: 'DTR fencing', section: 'Flat 75x6', lengthMm: 1450, qtyPerSet: 5, sets: 33, totalQty: 165, unitWtKg: 5.12, rowNo: 12 };

test('copy model: target title block, source geometry and features; title-block PO check', () => {
  const m = copyPartModel({
    line,
    data: data(),
    features: [{ kind: 'SLOT', positionMm: 700, sizeMm: 18, lengthMm: 40 }],
    ctx: ctx(),
    ref: { drawingNo: copyDrawingNo('CEE-000542', 61, 'M1'), rev: '0', status: 'DRAFT' },
    parentNo: 'RDSS/ASSAM/22',
    sourceToConfirm: ['Bolt holes to match posts – dia and pitch', 'Finish to confirm'],
  });
  assert.equal(m.ref.drawingNo, 'CB/CEE-000542/PD/P-M1');
  assert.equal(m.ctx.poNumber, TGT);
  assert.equal(m.lengthMm, 1450);
  assert.equal(m.holes?.length, 2);
  assert.equal(m.features?.length, 1);
  assert.equal(m.totalQty, 165);
  assert.ok(m.operations.some((o) => /2 hole\(s\) Ø18 at 50, 1400/.test(o)));
  assert.ok(m.operations.some((o) => /SLOT/.test(o)));
  // Hole items "to confirm" drop once the holes are on record; others stay.
  assert.deepEqual(m.toConfirm, ['Finish to confirm']);
  assert.deepEqual(titleBlockCheck(m, TGT, SRC), { ok: true, problem: null });
  assert.deepEqual(modelNamesPo(m, SRC), []);
  // A sheet that still names the source PO is never filed.
  const bad = { ...m, ctx: { ...m.ctx, projectRef: 'split from OZ26826-003' } };
  assert.equal(titleBlockCheck(bad, TGT, SRC).ok, false);
  assert.match(String(titleBlockCheck(bad, TGT, SRC).problem), /names OZ26826-003 \(ctx\.projectRef\)/);
  assert.match(String(titleBlockCheck({ ...m, ctx: { ...m.ctx, poNumber: SRC } }, TGT, SRC).problem), /title block PO is OZ26826-003/);
  // PO spelling does not matter ("OZ 26826 003").
  assert.equal(modelNamesPo({ a: 'see OZ 26826 003' }, SRC).length, 1);
});

test('copy model: holes not captured stay "not captured" (null), never invented', () => {
  const m = copyPartModel({ line, data: data(1450, null), features: [], ctx: ctx(), ref: { drawingNo: 'X', rev: '0', status: 'DRAFT' }, parentNo: null });
  assert.equal(m.holes, null);
  assert.ok(m.toConfirm.some((t) => /hole/i.test(t)));
});

test('revision, remark, task text, superseded file, stored model', () => {
  assert.equal(nextCopyRevision([]), '0');
  assert.equal(nextCopyRevision(['0']), '1');
  assert.equal(nextCopyRevision(['0', 'A']), 'B');
  assert.equal(nextCopyRevision(['B', 'A']), 'C');
  assert.equal(
    copyRemark({ sourcePo: SRC, drawingNo: 'CB/CEE-000538/PD/P-M1', revision: '0', by: 'Satya', at: '2026-12-06T11:00:00Z' }).split('. Copied')[0],
    'Validated via OZ26826-003 CB/CEE-000538/PD/P-M1 rev 0 (copy) – by Satya 2026-12-06',
  );
  assert.match(confirmCopiesText({ sourcePo: SRC, marks: ['A1', 'M1'] }), /^Confirm copies \(PART_DRG_COPY_1012.*2 part drawing\(s\) copied from OZ26826-003.*A1, M1/);
  assert.equal(fileFullyReplaced(['M1', 'M2'], new Set(['M1'])), false);
  assert.equal(fileFullyReplaced(['m1', 'M2'], new Set(['M1', 'M2'])), true);
  assert.equal(fileFullyReplaced([], new Set(['M1'])), false);
  const model = copyPartModel({ line, data: data(), features: [], ctx: ctx(), ref: { drawingNo: 'X', rev: '0', status: 'DRAFT' }, parentNo: null });
  assert.equal(storedPartModel({ pageMarks: ['M1'], pageModels: [model] }, null)?.mark, 'M1');
  assert.equal(storedPartModel({ pageModels: [model, model] }, null), null);
  assert.equal(storedPartModel({ partModel: model }, null)?.lengthMm, 1450);
  assert.equal(storedPartModel(null, 0), null);
  assert.deepEqual(modelGeometry(model)?.holes?.map((h) => h.diaMm), [18, 18]);
});
