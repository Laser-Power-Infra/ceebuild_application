import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { applyChanges, cleanChangeSet, featureOperations, fieldDiff, type DrawingData } from '../src/lib/drawingValidation/data';
import { classifyRoute, ruleChecks, type ApprovedFix } from '../src/lib/drawingValidation/route';
import { gateApplies, gateRow, markGate, markState, nextRevisionLetter, pendingOnCurrent } from '../src/lib/drawingValidation/gate';
import { applyFactoryStamps, factoryStamp, gaPrintOptions, istDateTime } from '../src/lib/drawingValidation/stamp';
import { aiCacheKey, changeSetFromAi, plainQueryLetter, replySuggestions } from '../src/lib/drawingValidation/prompts';
import { renderApprovalDrawingPdf, type GaModel } from '../src/lib/fabdrawing/approvalDrawing';

const base: DrawingData = { section: 'ISA 50x50x6', lengthMm: 1450, holes: [{ diaMm: 18, positionMm: 50 }], bends: null };
const approved: ApprovedFix = { drawingNo: 'EPC-PD-2023-HT-011', section: 'ISA 50X50X6', lengthMm: 1450, holeCount: 2, bendCount: null };

// ------------------------------------------------------------------ gate

test('gate: no card until the current drawing is validated; override and old orders pass', () => {
  const g = (o: Partial<Parameters<typeof markGate>[0]>) => markGate({ applies: true, currentRef: 'DF:10', validation: null, openQueries: [], override: false, ...o }, 'CL-1');
  assert.equal(g({}).ok, false);
  assert.equal(g({}).state, 'PENDING');
  assert.match(g({}).reason!, /not validated/);
  assert.equal(g({ validation: { status: 'VALIDATED', drawingRef: 'DF:10' } }).ok, true);
  // Validated an older revision: the new one must be validated again.
  const re = g({ validation: { status: 'VALIDATED', drawingRef: 'DF:9' } });
  assert.equal(re.ok, false);
  assert.equal(re.state, 'RECHECK');
  assert.equal(g({ currentRef: null }).state, 'NO_DRAWING');
  assert.equal(g({ currentRef: null }).ok, false);
  // Client query open: blocked even though validated before.
  const q = g({ validation: { status: 'VALIDATED', drawingRef: 'DF:10' }, openQueries: [{ status: 'CLARIFICATION_AWAITED' }] });
  assert.equal(q.ok, false);
  assert.equal(q.state, 'CLARIFICATION_AWAITED');
  assert.equal(g({ openQueries: [{ status: 'IN_QUERY' }] }).state, 'QUERY_DRAFT');
  // Admin override (logged elsewhere) lets the card through.
  const o = g({ override: true });
  assert.equal(o.ok, true);
  assert.equal(o.overridden, true);
  // Orders before the gate date are not held.
  assert.equal(markGate({ applies: false, currentRef: null, validation: null, openQueries: [], override: false }, 'X').ok, true);
});

test('gate applies from the settings date (IST)', () => {
  assert.equal(gateApplies(new Date('2026-12-02T18:29:00Z'), '2026-12-03'), false);
  assert.equal(gateApplies(new Date('2026-12-02T18:31:00Z'), '2026-12-03'), true);
  assert.equal(gateApplies(new Date('2020-01-01T00:00:00Z'), 'bad'), true);
  assert.equal(markState({ currentRef: 'DF:1', validation: { status: 'CHANGE_REQUESTED', drawingRef: 'DF:1' }, openQueries: [] }), 'CHANGE_REQUESTED');
});

test('part drawings still waiting: only the newest row of the mark\'s current drawing counts', () => {
  const cur = new Map([['7|L1', 'GD:20'], ['7|L2', 'GD:21'], ['8|L1', 'DF:5']]);
  const rows = [
    { orderId: 7, mark: 'L1', drawingRef: 'GD:20', status: 'VALIDATED' },
    { orderId: 7, mark: 'L1', drawingRef: 'GD:20', status: 'CHANGE_REQUESTED' }, // older row of the same sheet
    { orderId: 7, mark: 'L1', drawingRef: 'GD:11', status: 'PENDING' }, // superseded revision – was counted
    { orderId: 7, mark: 'L2', drawingRef: 'GD:21', status: 'PENDING' },
    { orderId: 8, mark: 'L1', drawingRef: 'DF:4', status: 'CLARIFICATION_AWAITED' }, // superseded
    { orderId: 9, mark: 'X', drawingRef: 'GD:1', status: 'PENDING' }, // no current drawing
  ];
  assert.deepEqual([...pendingOnCurrent(rows, cur)], [[7, 1]]);
  // Gate: the current drawing's own validation decides, not a newer row of another drawing.
  const l1 = rows.filter((r) => r.orderId === 7 && r.mark === 'L1');
  assert.equal(gateRow([{ drawingRef: 'DF:99', status: 'PENDING' }, ...l1], 'GD:20')?.status, 'VALIDATED'); // was "validate again"
  assert.equal(markState({ currentRef: 'GD:30', validation: gateRow(l1, 'GD:30'), openQueries: [] }), 'RECHECK'); // new revision, only older rows
  assert.equal(gateRow([], 'GD:20'), null);
});

test('revision letters: 0 -> A -> B, Z -> AA', () => {
  assert.equal(nextRevisionLetter('0'), 'A');
  assert.equal(nextRevisionLetter('R1'), 'A');
  assert.equal(nextRevisionLetter(2), 'A');
  assert.equal(nextRevisionLetter('A'), 'B');
  assert.equal(nextRevisionLetter('b'), 'C');
  assert.equal(nextRevisionLetter('Z'), 'AA');
  assert.equal(nextRevisionLetter('AZ'), 'BA');
});

// ------------------------------------------------------------------ stamps

test('client approval setting: No = no submitted stamp and no approval box; Yes / not set = with', () => {
  assert.deepEqual(gaPrintOptions(false), { submittedForApproval: false, clientApprovalBox: false });
  assert.deepEqual(gaPrintOptions(true), { submittedForApproval: true, clientApprovalBox: true });
  assert.deepEqual(gaPrintOptions(null), { submittedForApproval: true, clientApprovalBox: true });
});

test('factory stamp: FOR FACTORY VALIDATION until Satya validates, then APPROVED FOR PRODUCTION with name, time, remarks', () => {
  const none = factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: null });
  assert.equal(none.kind, 'FOR_VALIDATION');
  assert.equal(none.lines[0], 'FOR FACTORY VALIDATION');
  const pending = factoryStamp({ kind: 'PART', needsClientApproval: false, clientApproved: false, validation: { status: 'PENDING', by: null, at: null, remarks: null } });
  assert.equal(pending.kind, 'FOR_VALIDATION');
  const clar = factoryStamp({ kind: 'PART', needsClientApproval: false, clientApproved: false, validation: { status: 'CLARIFICATION_AWAITED', by: null, at: null, remarks: null } });
  assert.match(clar.lines[1], /Clarification awaited/);
  const at = '2026-12-02T09:00:00Z';
  const ok = factoryStamp({ kind: 'PART', needsClientApproval: true, clientApproved: false, validation: { status: 'VALIDATED', by: 'Satya Nayak', at, remarks: 'Checked against approved sheet 2' } });
  assert.equal(ok.kind, 'APPROVED');
  assert.equal(ok.lines[0], 'APPROVED FOR PRODUCTION');
  assert.equal(ok.lines[1], `validated by Satya Nayak, ${istDateTime(at)}`);
  assert.equal(istDateTime(at), '02-12-2026 14:30');
  assert.equal(ok.lines[2], 'Remarks: Checked against approved sheet 2');
  // GA still awaiting the client's approval (setting Yes): never "approved for production".
  const ga = factoryStamp({ kind: 'GA', needsClientApproval: true, clientApproved: false, validation: { status: 'VALIDATED', by: 'Satya Nayak', at, remarks: null } });
  assert.equal(ga.kind, 'VALIDATED_AWAITING_CLIENT');
  // Setting No (internal drawing) or client approved: approved for production.
  assert.equal(factoryStamp({ kind: 'GA', needsClientApproval: false, clientApproved: false, validation: { status: 'VALIDATED', by: 'Satya Nayak', at, remarks: null } }).kind, 'APPROVED');
  assert.equal(factoryStamp({ kind: 'GA', needsClientApproval: true, clientApproved: true, validation: { status: 'VALIDATED', by: 'Satya Nayak', at, remarks: null } }).kind, 'APPROVED');
  assert.equal(factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: { status: 'SUPERSEDED', by: null, at: null, remarks: null } }).kind, 'SUPERSEDED');
});

const gaModel = (clientApproval?: boolean): GaModel => ({
  drawingNo: 'CB/CEE-000531/GA-HT011',
  revision: 'R0',
  date: '02-12-2026',
  title: 'GENERAL ARRANGEMENT – 4 Pole structure',
  company: 'Ceebuild Company Pvt. Ltd.',
  client: 'Laser Power & Infra Limited',
  projectRef: 'UPCL',
  state: 'Uttarakhand',
  poNumber: 'PO-1',
  docketNo: 'CEE-000531',
  clientDrawingRef: 'EPC-PD-2023-HT-011',
  basis: 'order BOM',
  preparedBy: 'system',
  checkedBy: null,
  approvedBy: null,
  finish: 'Hot-dip galvanised',
  notes: ['note'],
  arrangement: 'MEMBERS',
  dtrOverall: null,
  parts: [{ mark: 'CL-1', member: 'Cross arm', section: 'ISMC 100', lengthMm: 1450, qtyPerSet: 2, sets: 10, totalQty: 20, unitWtKg: 13.8, category: 'STRUCTURE' }],
  revNote: null,
  ...(clientApproval === undefined ? {} : { clientApproval }),
});

test('GA prints as internal production drawing when client approval is not needed', async () => {
  const internal = await PDFDocument.load(await renderApprovalDrawingPdf(gaModel(false)));
  assert.match(internal.getTitle() ?? '', /internal production drawing/);
  const forApproval = await PDFDocument.load(await renderApprovalDrawingPdf(gaModel()));
  assert.match(forApproval.getTitle() ?? '', /submitted for approval/);
});

test('stamp overlay keeps every page and stamps only the chosen ones', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([1190, 842]);
  doc.addPage([1190, 842]);
  const src = await doc.save();
  const st = factoryStamp({ kind: 'PART', needsClientApproval: null, clientApproved: true, validation: { status: 'VALIDATED', by: 'Satya Nayak', at: new Date('2026-12-02T09:00:00Z'), remarks: 'ok – Ø18 holes' } });
  const out = await applyFactoryStamps(src, (i) => (i === 0 ? st : null));
  const back = await PDFDocument.load(out);
  assert.equal(back.getPageCount(), 2);
  assert.ok(out.length > src.length);
});

// ------------------------------------------------------------------ Route A vs B

test('route: internal changes stay in Route A', () => {
  // Approved drawing shows no bends: adding a bend is internal.
  const a = applyChanges(base, { bends: [{ positionMm: 200, angleDeg: 90 }] });
  assert.deepEqual(classifyRoute(base, a, approved, 0), { route: 'A', reasons: [] });
  // Correcting the length TO the approved length is internal.
  const wrong = { ...base, lengthMm: 1440 };
  assert.equal(classifyRoute(wrong, { ...wrong, lengthMm: 1450 }, approved, 0).route, 'A');
  // Correcting the section TO the approved section is internal.
  assert.equal(classifyRoute({ ...base, section: 'ISA 50x50x5' }, base, approved, 0).route, 'A');
  // Approved length unknown: a length change is internal.
  assert.equal(classifyRoute(base, { ...base, lengthMm: 1460 }, { ...approved, lengthMm: null }, 0).route, 'A');
  // Within the length tolerance.
  assert.equal(classifyRoute(base, { ...base, lengthMm: 1452 }, approved, 2).route, 'A');
});

test('route: anything fixed by the approved drawing goes to the client (Route B)', () => {
  const sec = classifyRoute(base, { ...base, section: 'ISA 65x65x6' }, approved, 0);
  assert.equal(sec.route, 'B');
  assert.match(sec.reasons[0], /Section is fixed by approved drawing EPC-PD-2023-HT-011/);
  // Section unknown on the approved side: still the client's decision.
  assert.equal(classifyRoute(base, { ...base, section: 'ISA 65x65x6' }, null, 0).route, 'B');
  const len = classifyRoute(base, { ...base, lengthMm: 1500 }, approved, 2);
  assert.equal(len.route, 'B');
  assert.match(len.reasons[0], /Length differs/);
  // Hole pattern shown on the approved drawing.
  const holes = classifyRoute(base, { ...base, holes: [{ diaMm: 22, positionMm: 50 }] }, approved, 0);
  assert.equal(holes.route, 'B');
  assert.match(holes.reasons[0], /Hole pattern/);
  // Holes not shown on the approved drawing: internal.
  assert.equal(classifyRoute(base, { ...base, holes: [{ diaMm: 22, positionMm: 50 }] }, { ...approved, holeCount: null }, 0).route, 'A');
  // Mixed: one fixed field is enough for Route B.
  const mixed = classifyRoute(base, { ...base, section: 'ISA 65x65x6', bends: [{ positionMm: 10, angleDeg: 45 }] }, approved, 0);
  assert.equal(mixed.route, 'B');
  assert.equal(mixed.reasons.length, 1);
});

test('rule checks: approved drawing, BOM and cutting plan', () => {
  const after = { ...base, bends: [{ positionMm: 300, angleDeg: 90 }] };
  const c = ruleChecks({ before: base, after, approved, lengthTolMm: 0, bom: { section: 'ISA 50x50x6', lengthMm: 1450 }, cutting: { cutPcs: 0, openCards: [] } });
  assert.deepEqual(c.map((x) => `${x.code}:${x.level}`), ['APPROVED:OK', 'BOM:OK', 'CUTTING:OK']);
  const b = ruleChecks({ before: base, after: { ...base, lengthMm: 1500 }, approved, lengthTolMm: 0, bom: { section: 'ISA 50x50x6', lengthMm: 1450 }, cutting: { cutPcs: 12, openCards: ['PC-261202-3'] } });
  assert.equal(b.find((x) => x.code === 'APPROVED')!.level, 'ROUTE_B');
  assert.equal(b.find((x) => x.code === 'BOM')!.level, 'WARN');
  assert.ok(b.filter((x) => x.code === 'CUTTING').every((x) => x.level === 'WARN'));
  assert.match(b.find((x) => x.code === 'CUTTING')!.text, /12 piece\(s\)/);
  assert.equal(ruleChecks({ before: base, after: base, approved, lengthTolMm: 0, bom: null, cutting: { cutPcs: 0, openCards: [] } })[0].code, 'NO_CHANGE');
});

test('field-level diff and feature operations', () => {
  const after = applyChanges(base, { lengthMm: 1460, holes: [{ diaMm: 18, positionMm: 50 }, { diaMm: 18, positionMm: 1410 }] });
  const d = fieldDiff(base, after);
  assert.deepEqual(d.map((x) => x.field), ['lengthMm', 'holes']);
  assert.equal(d[0].before, '1450');
  assert.equal(d[0].after, '1460');
  assert.match(d[1].after, /Ø18 @ 1410/);
  assert.deepEqual(fieldDiff(base, { ...base, section: 'isa 50 x 50 x 6' }), []);
  assert.match(featureOperations(after)[0], /2 hole\(s\) Ø18 at 50, 1410/);
});

// ------------------------------------------------------------------ AI reading (no AI call in tests)

test('AI answer is cleaned and only real changes kept', () => {
  const r = changeSetFromAi(base, { section: 'ISA 50x50x6', lengthMm: '1460', holes: [{ diaMm: 18, positionMm: 50 }, { diaMm: -1, positionMm: 3 }], junk: 1, understood: 'shorten' });
  assert.equal(r.changes.section, undefined);
  assert.equal(r.changes.lengthMm, 1460);
  assert.equal(r.changes.holes!.length, 1);
  assert.equal(r.understood, 'shorten');
  assert.deepEqual(cleanChangeSet({ lengthMm: 99999, section: '  ' }), {});
  assert.equal(aiCacheKey('INTERPRET', { a: 1 }), aiCacheKey('INTERPRET', { a: 1 }));
  assert.notEqual(aiCacheKey('INTERPRET', { a: 1 }), aiCacheKey('MAP_REPLY', { a: 1 }));
});

test('client reply suggestions: accepted / modified / rejected / unanswered', () => {
  const proposed = { ...base, section: 'ISA 65x65x6' };
  const items = [
    { requestId: 1, before: base, proposed },
    { requestId: 2, before: base, proposed: { ...base, lengthMm: 1500 } },
    { requestId: 3, before: base, proposed },
    { requestId: 4, before: base, proposed },
  ];
  const s = replySuggestions(items, {
    answers: [
      { requestId: 1, decision: 'accepted', quote: 'Point 1 agreed' },
      { requestId: 2, decision: 'MODIFIED', lengthMm: 1480, quote: 'use 1480' },
      { requestId: 3, decision: 'REJECTED', quote: 'keep as approved' },
    ],
  });
  assert.equal(s[0].decision, 'ACCEPTED');
  assert.equal(s[0].after.section, 'ISA 65x65x6');
  assert.equal(s[1].after.lengthMm, 1480);
  assert.equal(s[2].diff.length, 0);
  assert.equal(s[3].decision, 'UNCLEAR');
  assert.equal(replySuggestions(items, null).every((x) => x.decision === 'UNCLEAR'), true);
});

test('plain query letter lists every point (no AI)', () => {
  const body = plainQueryLetter({ poNumber: 'PO-77', client: 'Laser Power & Infra Limited', project: 'UPCL', docketNo: null }, [
    { requestId: 1, mark: 'CL-1', approvedDrawingNo: 'HT-011', comment: 'Use 65 angle', diff: fieldDiff(base, { ...base, section: 'ISA 65x65x6' }), reasons: [] },
    { requestId: 2, mark: 'CL-2', approvedDrawingNo: null, comment: 'Hole 22', diff: [], reasons: [] },
  ]);
  assert.match(body, /1\. Mark CL-1 \(approved drawing HT-011\): Use 65 angle/);
  assert.match(body, /2\. Mark CL-2: Hole 22/);
  assert.match(body, /PO PO-77/);
});
