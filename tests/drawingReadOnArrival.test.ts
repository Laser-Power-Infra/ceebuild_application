import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  arrivalPlan,
  bomStateOf,
  DRAFT_BOM_INDENT_REFUSAL,
  DRAWING_READ_SOURCE,
  duplicateOf,
  fileStem,
  indentStep,
  isAutoReadIndent,
  isDraftBomIndent,
  isReadDocKind,
  isReadDrawingFile,
  looksLikeBom,
  needsReading,
  parseLimit,
  planReads,
  readModeOf,
  resolveDocket,
  revOf,
  type ArrivalFacts,
} from '../src/lib/drawingCapture/autoRead';

// Rule 242 (Puja 11-12-2026): drawings / approved drawings / GTP / BOM files read on arrival (no switch), BOM + draft
// indent; Maintenance job BOM_FILES_READ_1112 (every BOM file read and attached to its docket).

const facts = (o: Partial<ArrivalFacts> = {}): ArrivalFacts => ({
  mode: 'VISION',
  bom: 'NONE',
  orderLive: true,
  capture: null,
  validatedCapture: false,
  approvedDrawing: true,
  arrivedBeforeConfirm: false,
  sheetLoaded: false,
  ...o,
});

describe('read mode and kinds', () => {
  it('PDF / image = AI vision, spreadsheet = columns, anything else = not read', () => {
    assert.equal(readModeOf('LANARSY 112 approved.PDF'), 'VISION');
    assert.equal(readModeOf('scan.jpeg'), 'VISION');
    assert.equal(readModeOf('x', 'image/png'), 'VISION');
    assert.equal(readModeOf('BOM R1.xlsx'), 'SHEET');
    assert.equal(readModeOf('cutting list.csv'), 'SHEET');
    assert.equal(readModeOf('drawing.dwg'), null);
    assert.equal(readModeOf(''), null);
  });
  it('drawing / GTP / BOM documents and client drawing files are read; our generated drawings never', () => {
    assert.ok(isReadDocKind('DRAWING') && isReadDocKind('gtp') && isReadDocKind('BOM') && isReadDocKind('APPROVED_DRAWING'));
    assert.ok(!isReadDocKind('PO') && !isReadDocKind('MC') && !isReadDocKind(null));
    assert.ok(isReadDrawingFile({ kind: 'APPROVED', source: 'UPLOAD' }));
    assert.ok(isReadDrawingFile({ kind: 'GTP', source: 'ORDER_DOCUMENT' }));
    assert.ok(!isReadDrawingFile({ kind: 'PRODUCTION', source: 'UPLOAD' }));
    assert.ok(!isReadDrawingFile({ kind: 'APPROVED', source: 'GENERATED' }));
  });
  it('BOM by its name (docket attachments)', () => {
    assert.ok(looksLikeBom('CEE-000545 BOM.pdf'));
    assert.ok(looksLikeBom('Bill of Materials R2.xlsx'));
    assert.ok(looksLikeBom('cutting_list.xlsx'));
    assert.ok(!looksLikeBom('BOMBAY office.pdf'));
    assert.ok(!looksLikeBom('PO 42008150.pdf'));
  });
});

describe('what arrival of a file does (arrivalPlan)', () => {
  it('no BOM: read, build, DRAFT BOM upload + draft indent', () => {
    const p = arrivalPlan(facts());
    assert.equal(p.action, 'READ');
    assert.ok(p.read && p.build);
    assert.equal(p.upload, 'CREATE');
    assert.ok(p.indent);
    assert.ok(!p.revisionCheck);
  });
  it('✓ Correct BOM: never changed – read + BOM revision check only (rule 232)', () => {
    const p = arrivalPlan(facts({ bom: 'CORRECT' }));
    assert.equal(p.action, 'READ');
    assert.ok(p.read);
    assert.ok(!p.build, 'no draft BOM / drawings over a validated BOM');
    assert.equal(p.upload, 'NONE');
    assert.ok(!p.indent);
    assert.ok(p.revisionCheck);
    // A GTP / non-approved drawing: read only, no revision check (bom_revision_checks needs an approved drawing).
    const g = arrivalPlan(facts({ bom: 'CORRECT', approvedDrawing: false }));
    assert.ok(!g.revisionCheck && !g.build && g.upload === 'NONE');
    // A BOM sheet never changes a ✓ Correct BOM.
    const s = arrivalPlan(facts({ bom: 'CORRECT', mode: 'SHEET' }));
    assert.equal(s.action, 'SKIP');
    assert.ok(!s.indent && s.upload === 'NONE');
    // Arrived before the BOM was confirmed: nothing newer to compare, no AI spent.
    const old = arrivalPlan(facts({ bom: 'CORRECT', arrivedBeforeConfirm: true }));
    assert.equal(old.action, 'SKIP');
    assert.ok(!old.read);
  });
  it('the earlier auto draft is replaced; a draft from another source is kept', () => {
    assert.equal(arrivalPlan(facts({ bom: 'AUTO_DRAFT' })).upload, 'REPLACE');
    const kept = arrivalPlan(facts({ bom: 'DRAFT' }));
    assert.equal(kept.upload, 'NONE');
    assert.ok(!kept.indent);
    assert.ok(kept.read && kept.build, 'still read, the drawing BOM waits on Drawings › capture');
  });
  it('a BOM validated by production is never superseded by a new file', () => {
    const p = arrivalPlan(facts({ validatedCapture: true }));
    assert.ok(p.read);
    assert.ok(!p.build);
    assert.equal(p.upload, 'NONE');
  });
  it('same file never read twice; a failed reading is read again', () => {
    const done = arrivalPlan(facts({ capture: { status: 'BOM_DRAFT' } }));
    assert.ok(!done.read && !done.build);
    assert.equal(done.upload, 'CREATE', 'the after-steps are idempotent and still run');
    assert.ok(arrivalPlan(facts({ capture: { status: 'AI_FAILED' } })).read);
    assert.ok(arrivalPlan(facts({ capture: { status: 'UPLOADED' } })).read);
    assert.ok(needsReading(null) && needsReading('AI_FAILED') && !needsReading('CAPTURED') && !needsReading('RELEASED'));
    // Read earlier (✓ Correct then) but never built, BOM reopened since: built now without a new reading.
    const cap = arrivalPlan(facts({ capture: { status: 'CAPTURED' } }));
    assert.ok(!cap.read && cap.build);
  });
  it('BOM sheet: new DRAFT version + draft indent, once', () => {
    const s = arrivalPlan(facts({ mode: 'SHEET' }));
    assert.equal(s.action, 'IMPORT_SHEET');
    assert.ok(s.indent);
    assert.equal(arrivalPlan(facts({ mode: 'SHEET', sheetLoaded: true })).action, 'SKIP');
  });
  it('cancelled order / unreadable file: skipped', () => {
    assert.equal(arrivalPlan(facts({ orderLive: false })).action, 'SKIP');
    assert.equal(arrivalPlan(facts({ mode: null })).action, 'SKIP');
  });
  it('BOM state of the latest upload', () => {
    assert.equal(bomStateOf(null), 'NONE');
    assert.equal(bomStateOf({ status: 'CORRECT', source: DRAWING_READ_SOURCE }), 'CORRECT');
    assert.equal(bomStateOf({ status: 'DRAFT', source: DRAWING_READ_SOURCE }), 'AUTO_DRAFT');
    assert.equal(bomStateOf({ status: 'DRAFT', source: 'QUOTATION' }), 'DRAFT');
    assert.equal(bomStateOf({ status: 'DRAFT', source: null }), 'DRAFT');
  });
});

describe('draft indent step', () => {
  it('issued indent never touched; hand-made draft kept; earlier auto draft replaced; same BOM = once', () => {
    assert.equal(indentStep({ issuedPrimary: 'IND-26-1', draftPrimary: null, uploadId: 9 }).action, 'SKIP');
    assert.equal(indentStep({ issuedPrimary: null, draftPrimary: { indentNo: 'IND-26-2', bomUploadId: 9, auto: true }, uploadId: 9 }).action, 'SKIP');
    assert.equal(indentStep({ issuedPrimary: null, draftPrimary: { indentNo: 'IND-26-2', bomUploadId: 8, auto: true }, uploadId: 9 }).action, 'REPLACE');
    assert.equal(indentStep({ issuedPrimary: null, draftPrimary: { indentNo: 'IND-26-2', bomUploadId: 8, auto: false }, uploadId: 9 }).action, 'SKIP');
    assert.equal(indentStep({ issuedPrimary: null, draftPrimary: null, uploadId: 9 }).action, 'GENERATE');
  });
  it('a draft planned on a DRAFT BOM is never issued', () => {
    assert.ok(isDraftBomIndent({ bomDraft: true, autoRead: true }));
    assert.ok(isAutoReadIndent({ autoRead: true }));
    assert.ok(!isDraftBomIndent({ confirmed: true }) && !isDraftBomIndent(null));
    assert.match(DRAFT_BOM_INDENT_REFUSAL('IND-26-3'), /IND-26-3.*never issued/);
  });
});

describe('BOM_FILES_READ_1112: docket by rule, never guessed', () => {
  it('order document / BOM upload / Drive link → the order’s docket', () => {
    const r = resolveDocket({ source: 'ORDER_DOCUMENT', order: { id: 26, docketId: 536 } });
    assert.deepEqual([r.docketId, r.orderId], [536, 26]);
    assert.equal(resolveDocket({ source: 'BOM_UPLOAD', order: { id: 29, docketId: 540 } }).docketId, 540);
    assert.equal(resolveDocket({ source: 'DRIVE_LINK', order: { id: 29, docketId: 540 } }).docketId, 540);
    const none = resolveDocket({ source: 'ORDER_DOCUMENT', order: { id: 31, docketId: null } });
    assert.equal(none.docketId, null);
    assert.match('why' in none ? none.why : '', /no docket/);
  });
  it('enquiry attachment → its docket', () => {
    const r = resolveDocket({ source: 'DOCKET_ATTACHMENT', order: null, docketId: 545 });
    assert.deepEqual([r.docketId, r.orderId], [545, null]);
  });
  it('mail thread mapped to an order → its docket; several dockets = listed, never guessed', () => {
    const one = resolveDocket({ source: 'MAIL_FILE', order: { id: 26, docketId: 536 }, threadOrders: [{ id: 26, docketId: 536 }] });
    assert.deepEqual([one.docketId, one.orderId], [536, 26]);
    const sameDocket = resolveDocket({ source: 'MAIL_FILE', order: { id: 29, docketId: 540 }, threadOrders: [{ id: 29, docketId: 540 }, { id: 31, docketId: 540 }] });
    assert.deepEqual([sameDocket.docketId, sameDocket.orderId], [540, 29]);
    const two = resolveDocket({ source: 'MAIL_FILE', order: { id: 26, docketId: 536 }, threadOrders: [{ id: 26, docketId: 536 }, { id: 29, docketId: 540 }] });
    assert.equal(two.docketId, null);
    assert.match('why' in two ? two.why : '', /2 dockets/);
    assert.equal(resolveDocket({ source: 'MAIL_FILE', order: null, threadOrders: [] }).docketId, null);
  });
});

describe('BOM_FILES_READ_1112: duplicate skip', () => {
  const docket = [
    { hash: 'abc', name: 'BOM Kanpur fencing R1.xlsx' },
    { hash: null, name: 'CPL0000108 BOM Rev 2.pdf' },
  ];
  it('same hash = already on the docket', () => {
    assert.match(duplicateOf(docket, { hash: 'abc', name: 'other name.xlsx' }) ?? '', /hash/);
  });
  it('same name + same rev = skip; another rev = attached', () => {
    assert.match(duplicateOf(docket, { hash: 'zzz', name: 'BOM_Kanpur_Fencing_R1 (1).xlsx' }) ?? '', /rev 1/);
    assert.match(duplicateOf(docket, { hash: null, name: 'CPL0000108-BOM-Rev-2.pdf' }) ?? '', /rev 2/);
    assert.equal(duplicateOf(docket, { hash: 'zzz', name: 'BOM Kanpur fencing R2.xlsx' }), null);
    assert.equal(duplicateOf(docket, { hash: null, name: 'CPL0000108 BOM Rev 3.pdf' }), null);
    assert.equal(duplicateOf([], { hash: 'abc', name: 'x.pdf' }), null);
  });
  it('file stem and revision', () => {
    assert.equal(fileStem('BOM_Kanpur_Fencing_R1 (1).xlsx'), 'BOMKANPURFENCINGR1');
    assert.equal(revOf('CPL0000108 BOM Rev 2.pdf'), '2');
    assert.equal(revOf('BOM-REV-A.xlsx'), 'A');
    assert.equal(revOf('BOM R01.xlsx'), '1');
    assert.equal(revOf('BOM.xlsx'), null);
  });
});

describe('BOM_FILES_READ_1112: AI limit per run', () => {
  it('limit from the box, default 40, at least 1 (reading is never switched off)', () => {
    assert.equal(parseLimit(null), 40);
    assert.equal(parseLimit({ limit: '5' }), 5);
    assert.equal(parseLimit({ limit: '0' }), 40);
    assert.equal(parseLimit({ limit: 'x' }), 40);
    assert.equal(parseLimit({ limit: '9999' }), 500);
    assert.equal(parseLimit({}, 10), 10);
  });
  it('cached / sheet files always run, AI readings up to the limit, the rest waits for the next run', () => {
    const items = [
      { id: 1, needsAi: true },
      { id: 2, needsAi: false },
      { id: 3, needsAi: true },
      { id: 4, needsAi: true },
      { id: 5, needsAi: false },
    ];
    const p = planReads(items, 2);
    assert.deepEqual(p.now.map((x) => x.id), [1, 2, 3, 5]);
    assert.deepEqual(p.later.map((x) => x.id), [4]);
    assert.equal(p.aiNow, 2);
    const re = planReads(p.later, 2);
    assert.deepEqual(re.now.map((x) => x.id), [4], 'a re-run continues with what is left');
  });
});

describe('wiring: every upload path calls the read trigger (no switch)', () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  const paths: [string, RegExp][] = [
    ['src/modules/drawingCapture/server/service.ts', /readOnArrival\(\{ kind: 'CAPTURE'/],
    ['src/modules/drawingmap/server/files.ts', /readOnArrival\(\{ kind: 'DRAWING_FILE'/],
    ['src/modules/drawingmap/server/approvalDrawings.ts', /readOnArrival\(\{ kind: 'DRAWING_FILE'/],
    ['src/modules/drawingmap/server/mailDrawings.ts', /readAllOnArrival\(/],
    ['src/modules/orderMails/server/files.ts', /readAllOnArrival\(/],
    ['src/modules/poIntake/server/intake.ts', /readAllOnArrival\(/],
    ['src/modules/poIntake/server/intake.ts', /readOnArrival\(\{ kind: 'ORDER_DOCUMENT'/],
    ['src/modules/assistant/server/chat.ts', /readOnArrival\(\{ kind: 'ORDER_DOCUMENT'/],
    ['src/app/actions/bom.ts', /readOnArrival\(\{ kind: 'BOM_UPLOAD'/],
    ['src/app/api/dockets/route.ts', /readOnArrival\(\{ kind: 'DOCKET'/],
  ];
  for (const [file, re] of paths) it(file, () => assert.match(src(file), re));
  it('the trigger runs after the response (Next after) and never throws', () => {
    const hook = src('src/modules/drawingCapture/server/autoReadHook.ts');
    assert.match(hook, /from 'next\/server'/);
    assert.match(hook, /after\(run\)/);
    assert.match(hook, /catch/);
    assert.doesNotMatch(hook, /Setting|setting\(/, 'no on / off switch');
  });
  it('the catch-up job is registered and seeded', () => {
    assert.match(src('src/modules/scheduler/server/jobs.ts'), /'drawing-read-catchup'/);
    assert.match(src('prisma/migrations/20261220090000_drawing_read_catchup/migration.sql'), /ON CONFLICT \(job_key\) DO NOTHING/);
  });
  it('caps that meant "0 = off" are at least 1', () => {
    assert.match(src('src/modules/drawingmap/server/titleLink.ts'), /Math\.max\(1, Math\.round\(numSetting\(await execSettings\(\), 'APPROVED_DWG_AI_MAX'\)\)\)/);
    assert.doesNotMatch(src('src/modules/orderMails/server/files.ts'), /aiLeft: numSetting\(/);
  });
  it('an indent planned on a DRAFT BOM is refused on Issue', () => {
    assert.match(src('src/modules/rm/server/indents.ts'), /isDraftBomIndent\(pre\.settings\)/);
  });
  it('Maintenance job BOM_FILES_READ_1112 registered with its undo', () => {
    const m = src('src/modules/maintenance/server/maintenance.ts');
    assert.match(m, /BOM_FILES_READ_1112: \{/);
    assert.match(m, /undoBomFilesRead\(c, r\.run_user, bk\)/);
  });
});
