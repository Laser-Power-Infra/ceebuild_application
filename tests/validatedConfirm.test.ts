import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardLineRef, releasedBeforeRule, releasedLineRef, validationConfirms, withValidationConfirm, type ConfirmFileRow, type ValidationRow } from '../src/lib/drawingmap/validatedConfirm';
import { isApprovedForProduction } from '../src/lib/drawingmap/approvedRef';
import { toConfirmForMark, validationConfirmLabel, type ToConfirmFile } from '../src/lib/drawingmap/toConfirm';
import { jobCardApproved } from '../src/lib/drawingmap/jobCardApproved';
import { approvedLabel } from '../src/lib/drawingmap/partDrawingsJob';

// Grandfather of rule 210 (fix 10-12-2026, LCC PO 42008150): the 109 fabricated marks were validated against the client
// sheet "CIP Approved MSDSS Supporting Structures Drawings.pdf" – after rule 210 every mark showed "Approved drawing (to
// confirm)" and new cards would have been held.

const CIP: ConfirmFileRow = { id: 10, kind: 'APPROVED', drawingNo: 'CIP Approved MSDSS Supporting Structures Drawings', revision: '0', fileName: 'CIP Approved MSDSS Supporting Structures Drawings.pdf' };
const UPCL: ConfirmFileRow = { id: 20, kind: 'APPROVED', drawingNo: 'CEEBUILD APPROVED DRAWING', revision: '0', fileName: 'CEEBUILD APPROVED DRAWING.pdf' };
const CLEAR: ConfirmFileRow = { id: 11, kind: 'APPROVED', drawingNo: 'RDSS/ASSAM/22', revision: '1', fileName: 'RDSS_ASSAM_22_R1.pdf' };

let nextId = 100;
const val = (over: Partial<ValidationRow>): ValidationRow => ({
  id: nextId++,
  markNo: 'M1',
  drawingRef: 'GD:1',
  status: 'VALIDATED',
  approvedDrawingNo: CIP.drawingNo,
  approvedFileId: CIP.id,
  validatedById: 5,
  validatedByName: 'Satya',
  validatedAt: new Date('2026-12-09T06:30:00Z'),
  remarks: null,
  ...over,
});

// ---------------------------------------------------------------- validated against the file -> approved

test('validated against the client file: confirmed for that mark, approved for production (label as validated)', () => {
  const vals = [val({ markNo: 'M1', drawingRef: 'GD:1' }), val({ markNo: 'M2', drawingRef: 'GD:2', approvedFileId: null })];
  const conf = validationConfirms([CIP], vals, new Map([['M1', 'GD:1'], ['M2', 'GD:2']]));
  // M2 recorded only the approved drawing no. (the file's stored name): matched by name.
  assert.deepEqual([...conf.keys()].sort(), ['M1', 'M2']);
  const c = conf.get('M1')!;
  assert.equal(c.fileId, 10);
  assert.equal(c.by, 'Satya');
  assert.equal(c.at, '2026-12-09');
  // The mark has no client drawing no. on its BOM line (ref null): the validated file is its approved drawing.
  const ref = withValidationConfirm(null, c);
  assert.equal(ref?.state, 'AVAILABLE');
  assert.equal(ref?.href, '/api/drawings/open?id=10');
  assert.equal(isApprovedForProduction(ref), true);
  assert.equal(ref?.confirmed, 'confirmed by validation: Satya 09-12-2026');
  assert.equal(validationConfirmLabel(c), 'Approved drawing – CIP Approved MSDSS Supporting Structures Drawings r0 (confirmed by validation: Satya 09-12-2026)');
  // Release gate of a NEW (draft) card line of the mark: not held.
  const draft = { approvedDrawingNo: null, cardNo: 'PC-261211-01', plan: { status: 'DRAFT', releasedAt: null } };
  assert.equal(isApprovedForProduction(cardLineRef(draft, null, c, [CIP])), true);
  // An approved drawing by the normal rules (sheet / letter) is kept as it is.
  const sheet = { drawingNo: 'X-1', revision: '2', client: null, letterNo: null, letterDate: null, href: '/api/drawings/open?id=3', fileId: 3, state: 'AVAILABLE' as const };
  assert.equal(withValidationConfirm(sheet, c), sheet);
  // No amber "to confirm" for the validated marks; the others keep it.
  const files: ToConfirmFile[] = [{ fileId: 10, fileName: CIP.fileName, href: '/api/drawings/open?id=10', scope: 'ORDER', marks: [], why: 'drawing no. not clear from the file name', hint: null, confirmedMarks: ['M1', 'M2'] }];
  assert.deepEqual(toConfirmForMark(files, 'm1'), []);
  assert.deepEqual(toConfirmForMark(files, 'M3').map((f) => f.fileId), [10]);
});

test('job card and PART_DRAWINGS_1012 say the same: approved, confirmed by validation', () => {
  const c = validationConfirms([CIP], [val({})], new Map([['M1', 'GD:1']])).get('M1')!;
  const jc = jobCardApproved({ drawingNo: null, ref: withValidationConfirm(null, c), toConfirm: [] });
  assert.equal(jc?.state, 'AVAILABLE');
  assert.equal(jc?.label, 'Approved drawing – CIP Approved MSDSS Supporting Structures Drawings r0 (confirmed by validation: Satya 09-12-2026)');
  const available = { state: 'AVAILABLE', drawingNo: CIP.drawingNo, revision: '0' };
  const ok = approvedLabel(CIP.drawingNo, available, { confirmed: c, toConfirm: { fileName: CIP.fileName, why: 'drawing no. not clear from the file name' } });
  assert.deepEqual(ok, { ok: true, text: validationConfirmLabel(c) });
  // The same sheet, mark not validated against it: to confirm (APPROVED_DRG_1012 says "drawing no. unclear").
  const tc = approvedLabel(CIP.drawingNo, available, { confirmed: null, toConfirm: { fileName: CIP.fileName, why: 'drawing no. not clear from the file name' } });
  assert.equal(tc.ok, false);
  assert.match(tc.text, /^Approved drawing \(to confirm\) – CIP Approved MSDSS Supporting Structures Drawings\.pdf/);
  // A clear library sheet: as before.
  assert.equal(approvedLabel('RDSS/ASSAM/22', { state: 'AVAILABLE', drawingNo: 'RDSS/ASSAM/22', revision: '1' }).ok, true);
});

test('auto-approval counts only when its basis is a person\'s validation of the same order against the same file', () => {
  const basis = val({ markNo: 'M1', drawingRef: 'GD:1' });
  const auto = val({ markNo: 'M7', drawingRef: 'GD:7', validatedById: null, validatedByName: 'Auto (validated before)', remarks: `Auto-approved: same approved drawing ${CIP.drawingNo} and same geometry as validated by Satya on 2026-12-09 (order #42, mark M1, validation #${basis.id}).` });
  const other = val({ markNo: 'M8', drawingRef: 'GD:8', validatedById: null, validatedByName: 'Auto (validated before)', remarks: `Auto-approved: same approved drawing ${CIP.drawingNo} and same geometry as validated by X (order #7, mark A1, validation #99999).` });
  const conf = validationConfirms([CIP], [basis, auto, other], new Map([['M1', 'GD:1'], ['M7', 'GD:7'], ['M8', 'GD:8']]));
  assert.equal(conf.get('M7')?.by, 'Auto (validated before)');
  // Basis on another order (a different file of the same name): not a confirmation.
  assert.equal(conf.has('M8'), false);
});

// ---------------------------------------------------------------- not validated -> still to confirm

test('no validation against the file: still to confirm, the card line stays held (UPCL CEEBUILD APPROVED DRAWING.pdf)', () => {
  const vals = [val({ markNo: 'M1', drawingRef: 'GD:1' })];
  const current = new Map([['M1', 'GD:1'], ['M2', 'GD:2']]);
  // UPCL file: nobody validated against it.
  assert.equal(validationConfirms([UPCL], vals, current).size, 0);
  // M2 of the LCC order has no validation.
  assert.equal(validationConfirms([CIP], vals, current).has('M2'), false);
  const draft = { approvedDrawingNo: null, cardNo: 'PC-261211-02', plan: { status: 'DRAFT', releasedAt: null } };
  assert.equal(isApprovedForProduction(cardLineRef(draft, null, undefined, [UPCL])), false);
  // Validated against another (clear) file: no confirmation of the to-confirm one.
  assert.equal(validationConfirms([CIP], [val({ approvedFileId: CLEAR.id, approvedDrawingNo: CLEAR.drawingNo })], new Map([['M1', 'GD:1']])).size, 0);
});

test('only the newest validation of the CURRENT part drawing confirms; copies from another order do not', () => {
  // Validated an older part drawing; the current one (GD:9) is not validated.
  assert.equal(validationConfirms([CIP], [val({ drawingRef: 'GD:1' })], new Map([['M1', 'GD:9']])).size, 0);
  // Taken back / comments after the validation: the newest row decides.
  const v1 = val({ drawingRef: 'GD:1' });
  const v2 = val({ drawingRef: 'GD:1', status: 'CHANGE_REQUESTED', validatedById: null, validatedByName: null });
  assert.equal(validationConfirms([CIP], [v1, v2], new Map([['M1', 'GD:1']])).size, 0);
  // Not validated yet / no current part drawing.
  assert.equal(validationConfirms([CIP], [val({ status: 'PENDING', validatedById: null })], new Map([['M1', 'GD:1']])).size, 0);
  assert.equal(validationConfirms([CIP], [val({})], new Map()).size, 0);
  // PART_DRG_COPY_1012 copy (validated on the source order): not a comparison with this order's file.
  assert.equal(validationConfirms([CIP], [val({ validatedById: null, validatedByName: 'Satya (copy)' })], new Map([['M1', 'GD:1']])).size, 0);
});

// ---------------------------------------------------------------- released cards are never newly held

test('a card released before rule 210 keeps the file named on it; new / later cards do not', () => {
  const released = { approvedDrawingNo: 'CIP Approved MSDSS Supporting Structures Drawings', cardNo: 'PC-261209-03', plan: { status: 'RELEASED', releasedAt: new Date('2026-12-09T05:00:00Z') } };
  // The file became APPROVED_TO_CONFIRM (approvedRefs finds no sheet) and the mark has no validation: still approved.
  const toConfirmRow: ConfirmFileRow = { ...CIP, kind: 'APPROVED_TO_CONFIRM' };
  const r = cardLineRef(released, null, undefined, [toConfirmRow]);
  assert.equal(r?.state, 'AVAILABLE');
  assert.equal(isApprovedForProduction(r), true);
  assert.equal(r?.href, '/api/drawings/open?id=10');
  assert.match(r?.confirmed ?? '', /approved reference of released card PC-261209-03/);
  // Closed plans too; spelling of the no. on the card ignored.
  assert.equal(isApprovedForProduction(releasedLineRef({ ...released, approvedDrawingNo: 'CIP APPROVED MSDSS SUPPORTING STRUCTURES DRAWINGS', plan: { status: 'CLOSED', releasedAt: '2026-12-08T10:00:00Z' } }, [toConfirmRow])), true);
  // Not grandfathered: a draft card, a card released after the rule, a line without a drawing no., another file.
  assert.equal(releasedLineRef({ ...released, plan: { status: 'DRAFT', releasedAt: null } }, [toConfirmRow]), null);
  assert.equal(releasedLineRef({ ...released, plan: { status: 'RELEASED', releasedAt: '2026-12-10T08:00:00Z' } }, [toConfirmRow]), null);
  assert.equal(releasedLineRef({ ...released, approvedDrawingNo: null }, [toConfirmRow]), null);
  assert.equal(releasedLineRef(released, [UPCL]), null);
  assert.equal(releasedBeforeRule({ status: 'RELEASED', releasedAt: '2026-12-10T03:00:00Z' }), true);
  assert.equal(releasedBeforeRule({ status: 'RELEASED', releasedAt: null }), false);
});
