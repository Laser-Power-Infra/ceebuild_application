// Rule 216 (Puja 10-12-2026: "I want the part drawing like the Lanarsy part drawing, same for all company part
// drawings."): a combined / multi-mark production drawing is a reference only; every mark gets its own per-mark sheet;
// the validation carries over only when the sheet is drawn from exactly the validated data; holes are never invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { hasOwnPartSheet, isCombinedFor, referenceLabel, sheetFileFacts } from '../src/lib/drawingmap/sheetKind';
import {
  carryOverRemark,
  confirmSheetsText,
  keptTaskLines,
  parsePerMarkInput,
  perMarkDecision,
  perMarkDrawingNo,
  perMarkModel,
  perMarkOrderSort,
  perMarkTaskTitle,
  sameData,
  validateSheetsText,
  waitRemark,
  type PerMarkFacts,
} from '../src/lib/drawingmap/perMarkSheets';
import { buildMapping, type DrawingFileRef, type MapPiece, type MappingInput } from '../src/lib/drawingmap/mapping';
import { markAction, type MarkFacts } from '../src/lib/drawingmap/partDrawingsJob';
import { planAutoMarks } from '../src/lib/drawingmap/autoPartDrawings';
import { matchMark, type MarkSide } from '../src/lib/drawingmap/partDrawingCopy';
import { renderGeneratedDrawingPdf, HOLES_NOT_CAPTURED, type DrawingContext } from '../src/lib/fabdrawing/partAssembly';
import { standardHoles } from '../src/lib/fabdrawing/featureBasis';
import type { DrawingData } from '../src/lib/drawingValidation/data';

const LCC_MARKS = Array.from({ length: 109 }, (_, i) => `4P-${i + 1}`);
const combinedFile = { marks: LCC_MARKS.join(','), meta: null, source: 'GENERATED', drawingNo: 'CB/CEE-000523/PD' };

// ------------------------------------------------------------------ what counts as a part drawing

test('combined drawing (109 marks, one PDF, no page per mark) is a reference, never a part drawing', () => {
  const f = sheetFileFacts(combinedFile);
  assert.equal(f.marks.length, 109);
  assert.equal(isCombinedFor(f, '4P-5'), true);
  // Uploaded multi-mark sheet without a page map: combined too.
  assert.equal(isCombinedFor(sheetFileFacts({ marks: 'A1,A2', meta: null, source: 'UPLOAD' }), 'A1'), true);
  assert.equal(referenceLabel({ drawingNo: 'CB/CEE-000523/PD', revision: '0' }), 'Reference: combined drawing CB/CEE-000523/PD r0');
  assert.equal(hasOwnPartSheet({ combined: true }), false);
  assert.equal(hasOwnPartSheet(null), false);
  assert.equal(hasOwnPartSheet({ combined: false }), true);
});

test('per-mark sheets: Lanarsy annexure (page per mark), generator batch, one-mark file, part code drawing', () => {
  // Lanarsy PO 112 annexure upload: 58 pages = 58 marks.
  const lanarsy = sheetFileFacts({ marks: 'C1,C2,C3', meta: { pageMarks: ['C1', 'C2', 'C3'] }, source: 'UPLOAD' });
  assert.equal(isCombinedFor(lanarsy, 'C2'), false);
  // Generated batch with a page map: a BOM mark finds its page through the approved-drawing mark.
  const batch = sheetFileFacts({ marks: 'HT-015/C1-2800,C1', meta: { pageMarks: ['C1'] }, source: 'GENERATED' });
  assert.equal(isCombinedFor(batch, 'HT-015/C1-2800'), false);
  // One mark (per-mark revision / copy / the sheets made by this rule).
  assert.equal(isCombinedFor(sheetFileFacts({ marks: '4P-5', meta: { pageMarks: ['4P-5'] }, source: 'GENERATED' }), '4P-5'), false);
  // Common part code: one part for several marks.
  assert.equal(isCombinedFor(sheetFileFacts({ marks: 'SC-1,CL-12', meta: { partModel: { kind: 'PART' } }, source: 'GENERATED', drawingNo: 'CB/PC/P-0231' }), 'SC-1'), false);
  assert.equal(isCombinedFor(sheetFileFacts({ marks: 'SC-1,CL-12', meta: null, source: 'GENERATED', drawingNo: 'CB/PC/P-0231' }), 'CL-12'), false);
});

// ------------------------------------------------------------------ mapping (Drawings & mapping tab)

const piece = (over: Partial<MapPiece> = {}): MapPiece => ({
  id: 1, rowNo: 1, markNo: '4P-5', description: 'Cross arm', section: 'ISMC 100x50', sectionKey: 'ISMC100X50', lengthMm: 2800, qtyPerSet: 2, sets: 10, totalQty: 20, totalWtKg: 512,
  itemKey: 'dwg:X', itemLabel: '4 pole', drawingNo: null, drawingMark: '4P-5', itemBomId: null, ...over,
});
const prodFile = (over: Partial<DrawingFileRef> = {}): DrawingFileRef => ({
  id: 169, kind: 'PRODUCTION', orderId: 5, drawingNo: 'CB/CEE-000523/PD', basisDrawingNo: null, revision: '0', sheet: null, marks: LCC_MARKS, status: 'CURRENT', fileName: 'PD.pdf', createdAt: '2026-12-01T05:00:00.000Z', pageMarks: null, onePart: false, source: 'GENERATED', ...over,
});
const input = (files: DrawingFileRef[]): MappingInput => ({ orderId: 5, pieces: [piece()], library: [], files, fabSets: [], features: new Map(), indent: null, jobs: [], validations: new Map(), substitutions: [] });

test('mapping: the combined drawing is flagged combined and does not count as a part drawing of the item', () => {
  const m = buildMapping(input([prodFile()]));
  const r = m.rows[0];
  assert.ok(r.production);
  assert.equal(r.production!.combined, true);
  assert.equal(m.items[0].partDrawings, 0);
});

test('mapping: the per-mark sheet wins, the combined drawing rides along as the reference', () => {
  const own = prodFile({ id: 900, drawingNo: 'CB/CEE-000523/PD/P-4P-5', marks: ['4P-5'], pageMarks: ['4P-5'], createdAt: '2026-12-10T05:00:00.000Z' });
  const m = buildMapping(input([prodFile(), own]));
  const r = m.rows[0];
  assert.equal(r.production!.fileId, 900);
  assert.equal(r.production!.combined, undefined);
  assert.deepEqual(r.production!.reference, { fileId: 169, drawingNo: 'CB/CEE-000523/PD', rev: '0' });
  assert.equal(m.items[0].partDrawings, 1);
});

// ------------------------------------------------------------------ the generators' check

const mf = (over: Partial<MarkFacts> = {}): MarkFacts => ({ mark: '4P-5', section: 'ISMC 100x50', lengthMm: 2800, member: 'Cross arm', item: '4 pole', boughtOut: false, hasPartDrawing: false, holesCaptured: true, gate: null, ...over });

test('generators: a mark with only the combined drawing is not "has a part drawing" – its per-mark sheet is made', () => {
  assert.equal(markAction(mf({ combinedOnly: true })).action, 'PER_MARK');
  assert.equal(markAction(mf({ hasPartDrawing: true, combinedOnly: true })).action, 'HAS');
  const p = planAutoMarks([mf({ combinedOnly: true }), mf({ mark: 'A1', hasPartDrawing: true }), mf({ mark: 'A2' })]);
  assert.deepEqual(p.perMark, ['4P-5']);
  assert.deepEqual(p.has, ['A1']);
  assert.deepEqual(p.generate, ['A2']);
});

test('copy job: a validated combined drawing is not "own validated" – never protects the mark', () => {
  const side: MarkSide = { mark: 'M1', section: 'Flat 75x6', sectionKey: 'FLAT75X6', lengthMm: 1450, drawingNo: 'RDSS/ASSAM/22', lengths: [1450], sectionKeys: ['FLAT75X6'] };
  const verdict = { final: true, reason: 'validated', data: { section: 'Flat 75x6', lengthMm: 1450, holes: [], bends: null }, dataFrom: 'VALIDATION' as const, by: 'Satya', at: '2026-12-06' };
  const own = matchMark({ target: side, source: side, verdict, targetCurrent: { ref: 'DF:1', drawingNo: 'X', revision: '0', validated: true, foreignPo: null }, targetOpenRequests: 0, gate: null });
  assert.equal(own.action, 'OWN_VALIDATED');
  const comb = matchMark({ target: side, source: side, verdict, targetCurrent: { ref: 'DF:169', drawingNo: 'CB/CEE-000523/PD', revision: '0', validated: true, foreignPo: null, combined: true }, targetOpenRequests: 0, gate: null });
  assert.equal(comb.action, 'COPY');
  assert.match(comb.reason, /stays as the reference/);
});

// ------------------------------------------------------------------ data and carry-over

const holes = [{ diaMm: 18, positionMm: 50, gaugeMm: 28 }, { diaMm: 18, positionMm: 2750, gaugeMm: 28 }];
const validated: DrawingData = { section: 'ISMC 100x50', lengthMm: 2800, holes, bends: null };
const facts = (over: Partial<PerMarkFacts> = {}): PerMarkFacts => ({
  mark: '4P-5',
  bom: { section: 'ISMC 100x50', lengthMm: 2800 },
  combined: { ref: 'DF:169', drawingNo: 'CB/CEE-000523/PD', revision: '0' },
  validations: [{ drawingRef: 'DF:169', status: 'VALIDATED', by: 'Satya', at: '2026-12-08T10:00:00.000Z', data: validated }],
  captured: { holes: [{ diaMm: 22, positionMm: 40 }], bends: null },
  openRequests: 0,
  gate: null,
  ...over,
});

test('carry-over only when the sheet is drawn from exactly the validated data', () => {
  const d = perMarkDecision(facts());
  assert.equal(d.action, 'MAKE');
  assert.equal(d.carryOver, true);
  assert.equal(d.dataFrom, 'VALIDATED');
  assert.ok(sameData(d.data, validated), 'the sheet geometry = the validated geometry');
  assert.equal(d.by, 'Satya');
  assert.equal(carryOverRemark({ combinedNo: 'CB/CEE-000523/PD', combinedRev: '0', by: d.by, at: d.at }).split('.')[0], 'Validated via CB/CEE-000523/PD r0 (same data) – by Satya 2026-12-08');

  // BOM length changed after the validation: not the same data – waits, drawn from the captured features + BOM line.
  const changed = perMarkDecision(facts({ bom: { section: 'ISMC 100x50', lengthMm: 2850 } }));
  assert.equal(changed.carryOver, false);
  assert.equal(changed.action, 'MAKE');
  assert.equal(changed.dataFrom, 'CAPTURED');
  assert.equal(changed.data!.lengthMm, 2850);
  assert.match(changed.reason, /waits for validation – BOM line changed/);
  assert.equal(sameData(changed.data, validated), false);

  // Newest validation not VALIDATED / on another drawing / none / without data: never carried.
  assert.equal(perMarkDecision(facts({ validations: [{ drawingRef: 'DF:169', status: 'PENDING', by: null, at: null, data: validated }] })).carryOver, false);
  assert.equal(perMarkDecision(facts({ validations: [{ drawingRef: 'GD:7', status: 'VALIDATED', by: 'Satya', at: null, data: validated }] })).carryOver, false);
  assert.equal(perMarkDecision(facts({ validations: [] })).carryOver, false);
  assert.equal(perMarkDecision(facts({ validations: [{ drawingRef: 'DF:169', status: 'VALIDATED', by: 'Satya', at: null, data: null }] })).carryOver, false);
  // An older VALIDATED row under a newer change request: the newest row decides.
  assert.equal(perMarkDecision(facts({ validations: [{ drawingRef: 'DF:169', status: 'CHANGE_REQUESTED', by: null, at: null, data: validated }, ...facts().validations] })).carryOver, false);
});

test('cannot / waits: open change request, missing section or cut length, assembly drawing gate', () => {
  assert.equal(perMarkDecision(facts({ openRequests: 1 })).action, 'CANNOT');
  const noLen = perMarkDecision(facts({ validations: [], bom: { section: 'ISMC 100x50', lengthMm: null } }));
  assert.equal(noLen.action, 'CANNOT');
  assert.match(noLen.reason, /cut length missing/);
  assert.equal(perMarkDecision(facts({ gate: 'waits – AD not approved' })).action, 'WAIT');
});

test('no invented holes: nothing captured = holes null, the sheet prints "Holes not captured – see approved drawing" in red', async () => {
  const d = perMarkDecision(facts({ validations: [], captured: null, bom: { section: 'L50X50X6', lengthMm: 600 } }));
  assert.equal(d.action, 'MAKE');
  assert.equal(d.dataFrom, 'BOM');
  assert.equal(d.data!.holes, null);
  const ctx: DrawingContext = { company: 'Ceebuild Company Pvt. Ltd.', poNumber: '42008150', client: 'LCC', projectRef: null, state: 'West Bengal', parent: { drawingNo: 'LCC-4P-01', revision: '0', approvalRef: null, available: true, sheet: true }, finish: 'Hot-dip galvanised', date: '2026-12-10', preparedBy: 'test' };
  const model = perMarkModel({
    line: { mark: '4P-5', member: 'Back clamp', item: '4 pole', section: 'L50X50X6', lengthMm: 600, qtyPerSet: 2, sets: 10, totalQty: 20, unitWtKg: 2.7, rowNo: 5 },
    data: d.data!,
    dataFrom: d.dataFrom!,
    features: [],
    ctx,
    ref: { drawingNo: perMarkDrawingNo('CEE-000523', 5, '4P-5'), rev: '0', status: 'DRAFT' },
    parentNo: 'LCC-4P-01',
    combined: { drawingNo: 'CB/CEE-000523/PD', revision: '0' },
  });
  assert.equal(model.ref.drawingNo, 'CB/CEE-000523/PD/P-4P-5');
  assert.equal(model.holes, null);
  assert.equal(model.holesNeverAssumed, true);
  assert.equal(model.ctx.poNumber, '42008150');
  assert.ok(model.toConfirm.some((t) => /Holes not captured – see approved drawing LCC-4P-01/.test(t)));
  assert.match(model.basis, /combined drawing CB\/CEE-000523\/PD r0 = reference only/);
  // A bolted clamp would get standard IS end holes without the switch – the per-mark sheet never does.
  assert.ok(standardHoles({ ...model, holes: null }));
  const text = pdfText(await renderGeneratedDrawingPdf(model));
  assert.match(text, /Holes not captured/);
  assert.match(text, /see approved drawing LCC-4P-01/);
  assert.ok(!/IS \/ drawing standard/.test(text), 'no STANDARD-source holes on the sheet');
  assert.ok(HOLES_NOT_CAPTURED.startsWith('Holes not captured'));
  // Same part without the switch: the renderer draws the standard holes (FOR APPROVAL).
  const std = pdfText(await renderGeneratedDrawingPdf({ ...model, holesNeverAssumed: false }));
  assert.match(std, /FOR APPROVAL/);
});

test('validated data carried: the sheet shows the validated holes', async () => {
  const d = perMarkDecision(facts());
  const model = perMarkModel({
    line: { mark: '4P-5', member: 'Cross arm', item: '4 pole', section: 'ISMC 100x50', lengthMm: 2800, qtyPerSet: 2, sets: 10, totalQty: 20, unitWtKg: 25.6, rowNo: 5 },
    data: d.data!, dataFrom: d.dataFrom!, features: [], parentNo: null, combined: { drawingNo: 'CB/CEE-000523/PD', revision: '0' },
    ref: { drawingNo: 'CB/CEE-000523/PD/P-4P-5', rev: '0', status: 'DRAFT' },
    ctx: { company: 'C', poNumber: '42008150', client: null, projectRef: null, state: null, parent: { drawingNo: null, revision: null, approvalRef: null }, finish: 'HDG', date: '2026-12-10', preparedBy: 't' },
  });
  assert.deepEqual(model.holes, holes);
  assert.equal(model.lengthMm, 2800);
  assert.ok(!model.toConfirm.some((t) => /Holes not captured/.test(t)));
});

// ------------------------------------------------------------------ idempotent re-run

test('idempotent: after the run the mark\'s current drawing is its per-mark sheet – nothing is made again', () => {
  const made = sheetFileFacts({ marks: '4P-5', meta: { pageMarks: ['4P-5'], pageModels: [{}] }, source: 'GENERATED', drawingNo: 'CB/CEE-000523/PD/P-4P-5' });
  assert.equal(isCombinedFor(made, '4P-5'), false);
  const cur = { combined: isCombinedFor(made, '4P-5') };
  assert.equal(hasOwnPartSheet(cur), true);
  assert.equal(markAction(mf({ hasPartDrawing: hasOwnPartSheet(cur), combinedOnly: cur.combined })).action, 'HAS');
  const plan = planAutoMarks([mf({ hasPartDrawing: hasOwnPartSheet(cur), combinedOnly: cur.combined })]);
  assert.deepEqual(plan.perMark, []);
});

// ------------------------------------------------------------------ texts / input

test('task texts, input and LCC first', () => {
  assert.match(confirmSheetsText({ marks: ['4P-5', '4P-6'], combined: ['CB/CEE-000523/PD r0'] }), /^Confirm per-mark sheets \(PER_MARK_DRAWINGS_1012, Puja 10-12-2026\): 2 mark\(s\) validated via the combined drawing CB\/CEE-000523\/PD r0/);
  assert.match(validateSheetsText({ marks: ['4P-7'], combined: ['CB/CEE-000523/PD r0'] }), /^Validate per-mark sheets/);
  assert.equal(perMarkTaskTitle('42008150', 100, 9), 'Validate part drawings of 42008150: confirm 100 per-mark sheets + 9 marks to validate');
  assert.deepEqual(keptTaskLines('Part drawings of X to validate: A\nConfirm per-mark sheets (…): 2\nConfirm copies (…): 1'), ['Confirm per-mark sheets (…): 2', 'Confirm copies (…): 1']);
  assert.match(waitRemark({ combinedNo: 'CB/CEE-000523/PD', combinedRev: '0', reason: 'waits for validation – not validated on CB/CEE-000523/PD r0' }), /waits for validation: not validated/);
  assert.deepEqual(parsePerMarkInput({ po: '42008150|LIL/SBPDCL/112' }).pos, ['42008150', 'LIL/SBPDCL/112']);
  assert.deepEqual(parsePerMarkInput(null).pos, []);
  const sorted = perMarkOrderSort([{ id: 2, poNumber: 'OZ26826-003' }, { id: 5, poNumber: '42008150' }, { id: 1, poNumber: 'X' }]);
  assert.deepEqual(sorted.map((o) => o.id), [5, 1, 2]);
});

/** Text drawn on each page (pdf-lib writes Helvetica text as hex strings in Flate streams). */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const out: string[] = [];
  const re = /stream\r?\n([\s\S]*?)endstream/g;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const t of body.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) out.push(Buffer.from(t[1], 'hex').toString('latin1'));
  }
  return out.join('\n');
}
