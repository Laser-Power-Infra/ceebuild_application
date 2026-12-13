// HOLES_CAPTURE_1012 (Puja 10-12-2026): LCC PO 42008150's per-mark sheets (and the OZ26826-003 → ADV-33SETS copies)
// printed "Holes not captured" because the capture read only library-row sheets. Pure parts: the capture cache / merge
// (one read per file, nothing overwritten, unsure = to confirm) and the new-revision decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import {
  CAPTURED_LABEL,
  captureTodo,
  capturedGeometry,
  capturedNote,
  fileCacheOf,
  fileFeaturesToAdd,
  holesRemakeDecision,
  holesRemark,
  holesTaskText,
  holesTaskTitle,
  marksToAsk,
  mergeFileCache,
  mergeSheetFeatureMeta,
  parseHolesInput,
  recordedMarks,
  remadeModel,
  sheetFeatureMetaOf,
  sheetFeaturesByMark,
  withCapturedHoles,
  type HolesRemakeFacts,
} from '../src/lib/drawingmap/holesCapture';
import { keptTaskLines, perMarkDecision, perMarkModel, type PerMarkFacts } from '../src/lib/drawingmap/perMarkSheets';
import { sheetAnswerToFeatures } from '../src/lib/fabdrawing/sheetFeatures';
import { sourceText } from '../src/lib/fabdrawing/featureBasis';
import { renderGeneratedDrawingPdf, type DrawingContext } from '../src/lib/fabdrawing/partAssembly';
import type { FabFeature } from '../src/lib/fabdrawing/geometry';
import type { DrawingData } from '../src/lib/drawingValidation/data';

const hole = (over: Partial<FabFeature> = {}): FabFeature => ({ markNo: '4P-5', kind: 'HOLE', positionsMm: [50, 2750], diaMm: 18, offsetMm: 28, face: 'web', count: 2, bendAngle: null, bendRadius: null, weldType: null, weldSize: null, weldLength: null, weldPitch: null, source: 'DRAWING', toConfirm: false, note: 'read from the approved sheet (AI) – check', ...over });

// ------------------------------------------------------------------ capture: one read per file, nothing overwritten

test('file cache: a mark asked once is never asked again; cached answers are kept, new ones added', () => {
  const empty = fileCacheOf(null);
  assert.deepEqual(empty, { asked: [], marks: [] });
  assert.deepEqual(marksToAsk(empty, ['4p-5', '4P-6', '4P-5']), ['4P-5', '4P-6']);
  const c1 = mergeFileCache(empty, { marks: [{ markNo: '4P-5', features: [{ kind: 'HOLE', diaMm: 18, positionsMm: [50] }] }, { markNo: 'X-9' }] }, ['4P-5', '4P-6']);
  assert.deepEqual(c1.asked, ['4P-5', '4P-6']);
  assert.deepEqual(c1.marks.map((m) => m.markNo), ['4P-5'], 'a mark not asked (X-9) is never kept');
  // Second order with the same file (ADV-33SETS after OZ26826-003): only its new marks are asked.
  assert.deepEqual(marksToAsk(c1, ['4P-5', '4P-6', 'A1']), ['A1']);
  assert.deepEqual(marksToAsk(c1, ['4P-6']), [], 'asked before (even with no answer) = no new AI read');
  const c2 = mergeFileCache(c1, { marks: [{ markNo: '4P-5', features: [] }, { markNo: 'A1', features: [] }] }, ['A1', '4P-5']);
  assert.equal(c2.marks.filter((m) => m.markNo === '4P-5').length, 1);
  assert.equal(c2.marks.find((m) => m.markNo === '4P-5')!.features!.length, 1, 'the cached answer of 4P-5 is not replaced');
  assert.deepEqual(fileCacheOf(JSON.parse(JSON.stringify(c2))), c2);
});

test('feature merge on the client file: nothing overwritten, unsure file = every feature to confirm, none recorded', () => {
  const plan = sheetAnswerToFeatures(
    { marks: [{ markNo: '4P-5', features: [{ kind: 'HOLE', diaMm: 18, count: 2, positionsMm: [50, 2750], offsetMm: 28 }] }, { markNo: '4P-6', notShown: 'hole positions not dimensioned' }, { markNo: '4P-7', features: [{ kind: 'HOLE', diaMm: 22, positionsMm: [40], sure: false }] }] },
    [{ markNo: '4P-5', lengthMm: 2800 }, { markNo: '4P-6', lengthMm: 600 }, { markNo: '4P-7', lengthMm: 900 }, { markNo: '4P-8', lengthMm: 900 }],
  );
  const existing = sheetFeatureMetaOf({ toConfirm: { scope: 'ORDER' }, sheetFeatures: { marks: { '4P-8': { features: [hole({ markNo: '4P-8', diaMm: 14 })], missing: null, unsure: false, at: '2026-12-09', by: 'x' } } } });
  const m = mergeSheetFeatureMeta(existing, plan, { at: '2026-12-10', by: 'system:maint#90', unsure: false });
  assert.deepEqual(m.added, ['4P-5', '4P-6', '4P-7']);
  assert.deepEqual(m.kept, ['4P-8']);
  assert.equal(m.meta.marks['4P-8'].features[0].diaMm, 14, '4P-8 captured before – never overwritten');
  assert.deepEqual(m.found, ['4P-5', '4P-7']);
  assert.deepEqual(m.none, ['4P-6']);
  assert.equal(m.meta.marks['4P-6'].missing, 'hole positions not dimensioned');
  assert.deepEqual(m.toConfirm, ['4P-7'], 'sure = false → to confirm');
  assert.ok(m.meta.marks['4P-5'].features.every((f) => f.source === 'DRAWING' && !f.toConfirm));
  // A file still "to confirm" for the marks: every feature to confirm.
  const u = mergeSheetFeatureMeta({ marks: {} }, plan.slice(0, 1), { at: '2026-12-10', by: 'x', unsure: true });
  assert.deepEqual(u.toConfirm, ['4P-5']);
  assert.ok(u.meta.marks['4P-5'].unsure);
  // Recorded on any file = not read again; first file with features wins per mark.
  const files = [
    { id: 12, meta: { sheetFeatures: m.meta } },
    { id: 11, meta: { sheetFeatures: { marks: { '4P-5': { features: [hole({ diaMm: 20 })], missing: null, unsure: false, at: '', by: '' } } } } },
  ];
  assert.deepEqual(captureTodo(['4P-5', '4p-6', '4P-9'], recordedMarks(files)), ['4P-9']);
  assert.equal(sheetFeaturesByMark(files).get('4P-5')![0].diaMm, 20, 'lowest file id first');
  assert.equal(sheetFeaturesByMark(files).has('4P-6'), false, '"still none" gives no features');
});

test('approved-file features never over a library / typed feature of the same kind; count-only holes not drawn', () => {
  const slot = hole({ kind: 'SLOT', positionsMm: [300], diaMm: 18, weldLength: 40 });
  const countOnly = hole({ positionsMm: [], count: 4 });
  assert.deepEqual(fileFeaturesToAdd([{ kind: 'HOLE' }], [hole(), slot]).map((f) => f.kind), ['SLOT']);
  assert.deepEqual(fileFeaturesToAdd([], [countOnly, slot]).map((f) => f.kind), ['SLOT']);
  const g = capturedGeometry([hole(), slot, countOnly]);
  assert.deepEqual(g.holes!.map((h) => [h.diaMm, h.positionMm, h.gaugeMm, h.source]), [[18, 50, 28, 'DRAWING'], [18, 2750, 28, 'DRAWING']]);
  assert.equal(g.holes![0].note, CAPTURED_LABEL);
  assert.equal(g.bends, null);
  assert.equal(g.features.length, 1);
  assert.equal(capturedGeometry([countOnly]).holes, null, 'positions not dimensioned = not captured (never a guessed position)');
  assert.equal(capturedNote('read from the approved sheet (AI) – check', true), `${CAPTURED_LABEL} · to confirm`);
  assert.equal(sourceText('DRAWING', CAPTURED_LABEL), 'Approved sheet (captured)');
  assert.equal(sourceText('DRAWING', null), 'Approved drg (this order)');
});

// ------------------------------------------------------------------ new revision or not

const geo: DrawingData = { section: 'ISMC 100x50', lengthMm: 2800, holes: null, bends: null };
const cap = capturedGeometry([hole()]);
const facts = (over: Partial<HolesRemakeFacts> = {}): HolesRemakeFacts => ({
  mark: '4P-5',
  sheet: { ref: 'DF:401', drawingNo: 'CB/CEE-000523/PD/P-4P-5', revision: '0', perMark: true, data: geo, features: 0 },
  validation: { status: 'VALIDATED', data: geo },
  captured: { ...cap, from: CAPTURED_LABEL },
  openRequests: 0,
  ...over,
});

test('new revision: validated data without holes + captured holes = REMAKE, waits for validation', () => {
  const d = holesRemakeDecision(facts());
  assert.equal(d.action, 'REMAKE');
  assert.deepEqual(d.added, { holes: 2, bends: 0, features: 0 });
  assert.equal(d.data!.holes!.length, 2);
  assert.equal(d.data!.section, 'ISMC 100x50');
  assert.equal(d.data!.lengthMm, 2800);
  assert.match(d.reason, /holes captured – validate: 2 hole\(s\).*waits for validation \(no same-data carry-over\)/);
  // Validated "no holes" ([]) is still no holes on the sheet.
  assert.equal(holesRemakeDecision(facts({ validation: { status: 'VALIDATED', data: { ...geo, holes: [] } } })).action, 'REMAKE');
  // No validation: the sheet's own data decides.
  assert.equal(holesRemakeDecision(facts({ validation: null })).action, 'REMAKE');
  assert.match(holesRemark({ prev: 'CB/CEE-000523/PD/P-4P-5 r0', from: CAPTURED_LABEL, added: d.added }), /^Holes captured – validate: re-made from CB\/CEE-000523\/PD\/P-4P-5 r0 with 2 hole\(s\)/);
});

test('no new revision: nothing captured, holes already there, not a per-mark sheet, open request; slots only when none', () => {
  const none = holesRemakeDecision(facts({ captured: null }));
  assert.equal(none.action, 'KEEP');
  assert.match(none.reason, /still none/);
  assert.equal(holesRemakeDecision(facts({ captured: { holes: null, bends: null, features: [], from: CAPTURED_LABEL } })).action, 'KEEP');
  // Re-run after the re-make: the pending validation of the new revision carries the holes – nothing again.
  const again = holesRemakeDecision(facts({ validation: { status: 'PENDING', data: { ...geo, holes: cap.holes } } }));
  assert.equal(again.action, 'KEEP');
  assert.match(again.reason, /nothing overwritten/);
  // Holes validated by Satya (different from the sheet's capture): never replaced.
  assert.equal(holesRemakeDecision(facts({ validation: { status: 'VALIDATED', data: { ...geo, holes: [{ diaMm: 22, positionMm: 60 }] } } })).action, 'KEEP');
  assert.equal(holesRemakeDecision(facts({ sheet: null })).action, 'SKIP');
  // Rule 249: a page of a multi-mark batch is remade too (as the mark's own per-mark sheet).
  assert.equal(holesRemakeDecision(facts({ sheet: { ...facts().sheet!, perMark: false } })).action, 'REMAKE');
  assert.equal(holesRemakeDecision(facts({ openRequests: 1 })).action, 'SKIP');
  // Holes on the sheet but no slots: a captured slot alone makes a new revision; a sheet with its own slots keeps them.
  const slot = capturedGeometry([hole({ kind: 'SLOT', positionsMm: [300], weldLength: 40 })]);
  const withHoles: DrawingData = { ...geo, holes: cap.holes };
  const s1 = holesRemakeDecision(facts({ validation: { status: 'VALIDATED', data: withHoles }, captured: { holes: null, bends: null, features: slot.features, from: CAPTURED_LABEL } }));
  assert.equal(s1.action, 'REMAKE');
  assert.deepEqual(s1.added, { holes: 0, bends: 0, features: 1 });
  assert.deepEqual(s1.data!.holes, cap.holes, 'validated holes kept');
  const s2 = holesRemakeDecision(facts({ sheet: { ...facts().sheet!, features: 2 }, validation: { status: 'VALIDATED', data: withHoles }, captured: { holes: null, bends: null, features: slot.features, from: CAPTURED_LABEL } }));
  assert.equal(s2.action, 'KEEP');
  // Bends only where none.
  const b = withCapturedHoles({ ...geo, bends: [{ positionMm: 100, angleDeg: 90 }] }, { holes: null, bends: [{ positionMm: 200, angleDeg: 45 }] });
  assert.equal(b.bends, false);
  assert.deepEqual(b.data.bends, [{ positionMm: 100, angleDeg: 90 }]);
});

test('per-mark decision: validated on the combined drawing without holes + approved-sheet holes = no carry-over', () => {
  const pf: PerMarkFacts = {
    mark: '4P-5',
    bom: { section: 'ISMC 100x50', lengthMm: 2800 },
    combined: { ref: 'DF:169', drawingNo: 'CB/CEE-000523/PD', revision: '0' },
    validations: [{ drawingRef: 'DF:169', status: 'VALIDATED', by: 'Satya', at: '2026-12-08T10:00:00.000Z', data: geo }],
    captured: { holes: cap.holes, bends: null },
    sheet: { holes: cap.holes, bends: null },
    openRequests: 0,
    gate: null,
  };
  const d = perMarkDecision(pf);
  assert.equal(d.action, 'MAKE');
  assert.equal(d.carryOver, false);
  assert.equal(d.dataFrom, 'CAPTURED');
  assert.equal(d.data!.holes!.length, 2);
  assert.match(d.reason, /holes captured from the approved sheet/);
  // Without approved-sheet holes the validated data still carries over (unchanged behaviour).
  assert.equal(perMarkDecision({ ...pf, sheet: null }).carryOver, true);
});

// ------------------------------------------------------------------ the new revision's sheet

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
  return out.join(' ');
}

test('re-made model: new revision with the captured holes, "holes not captured" gone, source "approved sheet (captured)"', async () => {
  const ctx: DrawingContext = { company: 'Ceebuild Company Pvt. Ltd.', poNumber: '42008150', client: 'LCC', projectRef: null, state: 'Odisha', parent: { drawingNo: 'CIP Approved MSDSS Supporting Structures Drawings', revision: '0', approvalRef: null, available: true, sheet: true }, finish: 'Hot-dip galvanised', date: '2026-12-10', preparedBy: 'test' };
  const stored = perMarkModel({
    line: { mark: '4P-5', member: 'Cross arm', item: '4 pole', section: 'ISMC 100x50', lengthMm: 2800, qtyPerSet: 2, sets: 10, totalQty: 20, unitWtKg: 25.6, rowNo: 5 },
    data: geo,
    dataFrom: 'VALIDATED',
    features: [],
    ctx,
    ref: { drawingNo: 'CB/CEE-000523/PD/P-4P-5', rev: '0', status: 'DRAFT' },
    parentNo: 'CIP Approved MSDSS Supporting Structures Drawings',
    combined: { drawingNo: 'CB/CEE-000523/PD', revision: '0' },
  });
  assert.ok(stored.toConfirm.some((t) => /Holes not captured/.test(t)));
  const d = holesRemakeDecision(facts());
  const m = remadeModel(stored, { data: d.data!, features: d.features, ref: { drawingNo: 'CB/CEE-000523/PD/P-4P-5', rev: '1', status: 'DRAFT' }, date: '2026-12-11', preparedBy: 'system:maint#90', from: CAPTURED_LABEL });
  assert.equal(m.ref.rev, '1');
  assert.equal(m.holes!.length, 2);
  assert.ok(!m.toConfirm.some((t) => /Holes not captured/.test(t)));
  assert.ok(m.operations.some((o) => /Drill \/ punch 2 hole\(s\) Ø18 at 50 \(g 28\), 2750 \(g 28\)/.test(o)));
  assert.match(m.basis, /holes \/ bends from the approved sheet \(captured\) – HOLES_CAPTURE_1012$/);
  assert.equal(stored.ref.rev, '0', 'the stored (old) model is not changed');
  assert.equal(stored.holes, null);
  // Made twice: the basis note is not repeated.
  const m2 = remadeModel(m, { data: d.data!, features: null, ref: { drawingNo: 'x', rev: '2', status: 'DRAFT' }, date: '2026-12-12', preparedBy: 't', from: CAPTURED_LABEL });
  assert.equal(m2.basis.match(/approved sheet \(captured\)/g)!.length, 1);
  const text = pdfText(await renderGeneratedDrawingPdf(m));
  assert.ok(!/Holes not captured/.test(text), 'no red "holes not captured" on the new revision');
  assert.match(text, /Approved sheet \(captured\)/);
});

test('task line, kept on refresh; input box', () => {
  const line = holesTaskText(['4P-5', '4P-6']);
  assert.match(line, /^Holes captured – validate \(HOLES_CAPTURE_1012, Puja 10-12-2026\): 2 mark\(s\)/);
  assert.deepEqual(keptTaskLines(`Part drawings of 42008150 to validate: 4P-1\n${line}`), [line]);
  assert.equal(holesTaskTitle('42008150', 1), 'Validate part drawings of 42008150: 1 mark – holes captured, validate');
  assert.deepEqual(parseHolesInput({ po: '42008150|PO AWAITED – ADV-33SETS' }).pos, ['42008150', 'PO AWAITED – ADV-33SETS']);
  assert.deepEqual(parseHolesInput(null).pos, []);
});
