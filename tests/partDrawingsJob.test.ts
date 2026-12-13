import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adPlan,
  approvedLabel,
  gateReason,
  isBoughtOutLine,
  markAction,
  parsePartDrgInput,
  scopeGroups,
  scopeReasons,
  taskPlan,
  validationLabel,
  wouldAssumeHoles,
  type MarkFacts,
} from '../src/lib/drawingmap/partDrawingsJob';
import { parseJobInput } from '../src/lib/maintenance/jobInput';

test('scope: an order without RM ordered / received / stock is out; each reason is named', () => {
  assert.deepEqual(scopeReasons({}), []);
  assert.deepEqual(scopeReasons({ issuedLines: 0, poLines: 0, lotBars: 0, lotKg: 0, stockAllocs: 0, storeBars: 0 }), []);
  const r = scopeReasons({ issuedLines: 12, issuedIndents: 'IND-9-1', poLines: 3, poRefs: 'R-PO-138', lotBars: 84, lotKg: 7432.4, stockAllocs: 2, stockPcs: 10, stockKinds: 'CUT_PIECE', storeBars: 7, storeIndents: 'IND-5-1' });
  assert.equal(r.length, 5);
  assert.match(r[0], /issued indent IND-9-1 \(12 lines\)/);
  assert.match(r[1], /PO R-PO-138 on 3 indent lines/);
  assert.match(r[2], /84 bars \/ 7,432 kg/);
  assert.match(r[3], /10 pcs \(2 allocations: CUT_PIECE/);
  assert.match(r[4], /7 bars \(indent IND-5-1\)/);
  assert.match(scopeReasons({ poLines: 1 })[0], /PO \(no ref typed\) on 1 indent line$/);
  assert.deepEqual(scopeGroups({ lotKg: 5 }), { ordered: false, received: true, stock: false });
  assert.deepEqual(scopeGroups({ issuedLines: 1, storeBars: 2 }), { ordered: true, received: false, stock: true });
});

test('input box: po list split by | and standardHoles flag', () => {
  assert.deepEqual(parsePartDrgInput(parseJobInput('po=PF25Y-00267|OZ26826-003; standardHoles=true').value), { pos: ['PF25Y-00267', 'OZ26826-003'], standardHoles: true });
  assert.deepEqual(parsePartDrgInput(null), { pos: [], standardHoles: false });
  assert.deepEqual(parsePartDrgInput({ po: ' 112 ', standardHoles: 'no' }), { pos: ['112'], standardHoles: false });
});

test('bought-out lines get no part drawing', () => {
  assert.equal(isBoughtOutLine({ markNo: 'BO-3', section: 'M16 bolt', totalWtKg: 2 }), true);
  assert.equal(isBoughtOutLine({ markNo: 'N1', section: 'M16', totalWtKg: 2, category: 'Fasteners' }), true);
  assert.equal(isBoughtOutLine({ markNo: 'X1', section: null, totalWtKg: null }), true);
  assert.equal(isBoughtOutLine({ markNo: 'SC-1', section: 'ISA 50x50x6', totalWtKg: 12 }), false);
  assert.equal(isBoughtOutLine({ markNo: 'SC-1', section: null, totalWtKg: 12 }), false);
});

test('standard holes would be assumed only for a bolted part (the generator\'s own rule)', () => {
  assert.equal(wouldAssumeHoles({ mark: 'BR1', member: 'Bracing', item: 'DP structure', section: 'ISA 50x50x6', lengthMm: 1200 }), true);
  assert.equal(wouldAssumeHoles({ mark: 'M1', member: 'Mesh clamp strip', item: 'DTR fencing', section: 'Flat 75x6', lengthMm: 1450 }), true);
  assert.equal(wouldAssumeHoles({ mark: 'S1', member: 'Stiffener', item: 'DP structure', section: 'Flat 50x6', lengthMm: 150 }), false);
  assert.equal(wouldAssumeHoles({ mark: 'L1', member: 'Leg', item: 'DP structure', section: 'ISA 65x65x6', lengthMm: 3000 }), false);
});

const mf = (p: Partial<MarkFacts> = {}): MarkFacts => ({ mark: 'L1', section: 'ISA 65x65x6', lengthMm: 3000, member: 'Leg', item: 'DP structure', boughtOut: false, hasPartDrawing: false, holesCaptured: false, gate: null, ...p });

test('mark: on file / bought-out / generate', () => {
  assert.equal(markAction(mf({ hasPartDrawing: true })).action, 'HAS');
  assert.equal(markAction(mf({ boughtOut: true, hasPartDrawing: false })).action, 'BOUGHT_OUT');
  assert.deepEqual(markAction(mf({ holesCaptured: true })), { action: 'GENERATE', reason: 'Part drawing to generate' });
  // Puja 13-12-2026: no plain bar – features not captured = on hold.
  const plain = markAction(mf());
  assert.equal(plain.action, 'CANNOT');
  assert.match(plain.reason, /On hold – drawing details not captured/);
});

test('mark: never drawn with guesses – section / length / mark / hole pattern missing = cannot generate', () => {
  const a = markAction(mf({ section: '' }));
  assert.equal(a.action, 'CANNOT');
  assert.match(a.reason, /^cannot generate – section missing/);
  assert.match(markAction(mf({ lengthMm: 0 })).reason, /cut length missing/);
  assert.match(markAction(mf({ lengthMm: null, section: null })).reason, /section missing on the BOM line; cut length missing/);
  assert.match(markAction(mf({ markMissing: true })).reason, /mark no\. missing/);
  const bolted = mf({ mark: 'BR1', member: 'Bracing', section: 'ISA 50x50x6', lengthMm: 1200 });
  const h = markAction(bolted);
  assert.equal(h.action, 'CANNOT');
  assert.match(h.reason, /hole pattern not captured/);
  // Holes captured, or Puja's standard-holes option chosen in the box: drawn.
  assert.equal(markAction({ ...bolted, holesCaptured: true }).action, 'GENERATE');
  assert.equal(markAction(bolted, { standardHoles: true }).action, 'GENERATE');
});

test('mark: assembly-drawing gate holds generation; missing data still named first', () => {
  const g = 'waits – assembly drawing CB/CEE-000531/AD-4P R0 not yet approved by the client';
  assert.deepEqual(markAction(mf({ gate: g, holesCaptured: true })), { action: 'WAIT', reason: g });
  const c = markAction(mf({ gate: g, lengthMm: null }));
  assert.equal(c.action, 'CANNOT');
  assert.match(c.reason, /cut length missing on the BOM line; also waits – assembly drawing/);
});

test('assembly drawings: only where views are tagged; no AD at all + every prefix tagged = full set with index', () => {
  const p = adPlan({ tagged: ['4P', 'EXCLUDE'], piecePrefixes: ['4P', '8P', 'BO', null, '4P'], currentAds: [] });
  assert.deepEqual(p, { generate: ['4P'], noViews: ['8P'], have: [], full: false });
  assert.deepEqual(adPlan({ tagged: ['8P', '4P'], piecePrefixes: ['4P'], currentAds: [] }), { generate: ['4P', '8P'], noViews: [], have: [], full: true });
  assert.deepEqual(adPlan({ tagged: ['4P', '8P'], piecePrefixes: [], currentAds: ['4P'] }), { generate: ['8P'], noViews: [], have: ['4P'], full: false });
  assert.deepEqual(adPlan({ tagged: [], piecePrefixes: ['JB', null], currentAds: [] }), { generate: [], noViews: [], have: [], full: false });
});

test('part-drawing gate mirrors partDrawingGate', () => {
  const ads = new Map([['4P', { drawingNo: 'CB/CEE-000531/AD-4P', approved: true }], ['8P', { drawingNo: 'CB/CEE-000531/AD-8P', approved: false }]]);
  assert.equal(gateReason({ prefix: '4P', supplyHold: false }, new Map()), null);
  assert.equal(gateReason({ prefix: '4P', supplyHold: false }, ads), null);
  assert.match(gateReason({ prefix: '8P', supplyHold: false }, ads)!, /AD-8P not yet approved/);
  assert.match(gateReason({ prefix: '4P', supplyHold: true }, ads)!, /supply hold/);
  assert.match(gateReason({ prefix: 'LA', supplyHold: false }, ads)!, /no assembly drawing for assembly LA/);
  assert.match(gateReason({ prefix: null, supplyHold: false }, ads)!, /no assembly prefix/);
});

test('validation of the current drawing only', () => {
  assert.deepEqual(validationLabel(null, []), { validated: false, text: '–' });
  const vals = [
    { drawingRef: 'DF:12', status: 'PENDING' },
    { drawingRef: 'DF:7', status: 'VALIDATED', by: 'Satya', at: '2026-12-08T10:00:00Z' },
  ];
  assert.deepEqual(validationLabel('DF:7', vals), { validated: true, text: 'Validated – Satya 2026-12-08' });
  assert.deepEqual(validationLabel('DF:12', vals), { validated: false, text: 'Pending validation' });
  assert.deepEqual(validationLabel('DF:20', vals), { validated: false, text: 'Not validated (an older drawing was validated)' });
  assert.equal(validationLabel('GD:3', [{ drawingRef: 'GD:3', status: 'CHANGE_REQUESTED' }]).text, 'Change requested');
});

test('approved drawing link: sheet, letter, or missing', () => {
  assert.equal(approvedLabel(null, null).ok, false);
  assert.deepEqual(approvedLabel('RDSS/ASSAM/22', { state: 'AVAILABLE', drawingNo: 'RDSS/ASSAM/22', revision: '1' }), { ok: true, text: 'RDSS/ASSAM/22 Rev 1 – sheet linked' });
  const l = approvedLabel('351DM', { state: 'AWAITING_FILE', drawingNo: '351DM', letterNo: 'SBPDCL 2333', letterDate: '28-07-2025' });
  assert.equal(l.ok, true);
  assert.match(l.text, /approved by letter SBPDCL 2333 dt 28-07-2025, sheet not uploaded/);
  assert.deepEqual(approvedLabel('X-1', { state: 'MISSING' }), { ok: false, text: 'X-1 – approved drawing not available (not in the Approved Drawing Library)' });
  assert.equal(approvedLabel('X-1', { state: 'AWAITING_FILE' }).ok, false);
});

test('one task per order, never a second open one', () => {
  assert.deepEqual(taskPlan({ po: 'PF25Y-00267', toValidate: 0, openTaskId: null }).create, false);
  assert.deepEqual(taskPlan({ po: 'PF25Y-00267', toValidate: 4, openTaskId: 31 }), { create: false, title: 'Validate part drawings of PF25Y-00267: 4 marks', why: 'Already open – task #31' });
  assert.deepEqual(taskPlan({ po: 'PF25Y-00267', toValidate: 1, openTaskId: null }), { create: true, title: 'Validate part drawings of PF25Y-00267: 1 mark', why: 'Task for Satya' });
});
