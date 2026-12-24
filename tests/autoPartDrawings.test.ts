import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_PD_BY,
  AUTO_PD_MIGRATION,
  autoPdStatusLine,
  autoPdTargets,
  autoRunChanged,
  autoTaskAction,
  cannotSummary,
  istStamp,
  nextGeneratedTotal,
  planAutoMarks,
  poLineCounts,
  type AutoPdStatus,
} from '../src/lib/drawingmap/autoPartDrawings';
import type { MarkFacts } from '../src/lib/drawingmap/partDrawingsJob';

// Backlog 1.9 (Puja 08/09-12-2026): part drawings auto-generated once RM is indented and received.

test('trigger: indent issued / RM received run that order only', () => {
  assert.deepEqual(autoPdTargets({ kind: 'INDENT_ISSUED', orderId: 531 }), { trigger: 'INDENT_ISSUED', orderIds: [531] });
  assert.deepEqual(autoPdTargets({ kind: 'RM_RECEIVED', orderId: 533 }), { trigger: 'RM_RECEIVED', orderIds: [533] });
  assert.deepEqual(autoPdTargets({ kind: 'INDENT_ISSUED', orderId: 0 }).orderIds, []);
  assert.deepEqual(autoPdTargets({ kind: 'INDENT_ISSUED', orderId: null }).orderIds, []);
});

test('trigger: PO placed – PO no. or ordered by a person, on a live indent; routing rule / legacy / cancelled do not count', () => {
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'ISSUED', orderRef: 'R-PO-138' }), true);
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'DRAFT', orderedToKind: 'SUPPLIER', orderedByName: 'Avirup' }), true);
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'ISSUED', orderedToKind: 'LOCAL_PURCHASE', orderedByName: 'Purchase split rule' }), false);
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'ISSUED', orderedToKind: 'SUPPLIER', orderedByName: 'Supplier routing rule' }), false);
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'LEGACY', orderRef: 'OLD-PO' }), false);
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'CANCELLED', orderRef: 'R-PO-1' }), false);
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'ISSUED', orderedToKind: 'NOT_ORDERED', orderedByName: 'Puja' }), false);
  assert.equal(poLineCounts({ orderId: 531, indentStatus: 'ISSUED', orderedToKind: 'QUOTE_AWAITED', orderedByName: 'Puja' }), false);
  const t = autoPdTargets({
    kind: 'PO_PLACED',
    lines: [
      { orderId: 531, indentStatus: 'ISSUED', orderRef: 'R-PO-138' },
      { orderId: 531, indentStatus: 'ISSUED', orderRef: 'R-PO-138' },
      { orderId: 538, indentStatus: 'ISSUED', orderedToKind: 'NOT_ORDERED' },
      { orderId: 533, indentStatus: 'ISSUED', orderedToKind: 'SUPPLIER', orderedByName: 'Avirup' },
    ],
  });
  assert.deepEqual(t, { trigger: 'PO_PLACED', orderIds: [531, 533] });
});

test('trigger: lot allocation – orders with a positive share whose allocation changed; free stock never', () => {
  const shares = [
    { orderId: 531, bars: 12, kg: 600 },
    { orderId: null, bars: 30, kg: 1500 },
    { orderId: 533, bars: 0, kg: 0 },
    { orderId: 538, bars: 4, kg: 200 },
  ];
  assert.deepEqual(autoPdTargets({ kind: 'LOT_ALLOCATED', shares }).orderIds, [531, 538]);
  // Only the orders whose share changed (538 kept the same bars = no run).
  assert.deepEqual(autoPdTargets({ kind: 'LOT_ALLOCATED', shares, changedOrders: [531, 533] }).orderIds, [531]);
  // An order that only lost its share is not run.
  assert.deepEqual(autoPdTargets({ kind: 'LOT_ALLOCATED', shares: [{ orderId: null, bars: 10 }], changedOrders: [531] }).orderIds, []);
});

test('trigger: stock allocated / approved / reserved runs; rejected / withdrawn does not', () => {
  for (const s of ['PENDING', 'APPROVED', 'RESERVED']) assert.deepEqual(autoPdTargets({ kind: 'STOCK_ALLOCATED', orderId: 538, status: s }).orderIds, [538], s);
  for (const s of ['REJECTED', 'WITHDRAWN']) assert.deepEqual(autoPdTargets({ kind: 'STOCK_ALLOCATED', orderId: 538, status: s }).orderIds, [], s);
});

test('trigger: BOM confirmed (✓ Correct) runs; a reopened (draft) BOM does not', () => {
  assert.deepEqual(autoPdTargets({ kind: 'BOM_CONFIRMED', orderId: 531 }), { trigger: 'BOM_CONFIRMED', orderIds: [531] });
  assert.deepEqual(autoPdTargets({ kind: 'BOM_CONFIRMED', orderId: 531, status: 'CORRECT' }).orderIds, [531]);
  assert.deepEqual(autoPdTargets({ kind: 'BOM_CONFIRMED', orderId: 531, status: 'DRAFT' }).orderIds, []);
});

const mf = (p: Partial<MarkFacts> = {}): MarkFacts => ({ mark: 'L1', section: 'ISA 65x65x6', lengthMm: 3000, member: 'Leg', item: 'DP structure', boughtOut: false, hasPartDrawing: false, holesCaptured: false, gate: null, ...p });

test('marks: same rules as PART_DRAWINGS_1012; standard holes are never assumed on the automatic path', () => {
  // Holes / bends / welds not captured = on hold (cannot), so the drawable marks carry holesCaptured.
  const p = planAutoMarks([
    mf({ mark: 'L1', holesCaptured: true }),
    mf({ mark: 'L2', hasPartDrawing: true }),
    mf({ mark: 'BR1', member: 'Bracing', section: 'ISA 50x50x6', lengthMm: 1200 }),
    mf({ mark: 'X1', lengthMm: null }),
    mf({ mark: 'W1', holesCaptured: true, gate: 'waits – assembly drawing CB/CEE-000531/AD-4P R0 not yet approved by the client' }),
    mf({ mark: 'BO-1', boughtOut: true }),
  ]);
  assert.deepEqual(p.generate, ['L1']);
  assert.deepEqual(p.has, ['L2']);
  assert.deepEqual(p.boughtOut, ['BO-1']);
  assert.deepEqual(p.waits.map((w) => w.mark), ['W1']);
  assert.deepEqual(p.cannot.map((c) => c.mark), ['BR1', 'X1']);
  assert.match(p.cannot[0].reason, /hole pattern not captured/);
  assert.match(p.cannot[1].reason, /cut length missing/);
  // Holes captured from the approved drawing = drawn.
  assert.deepEqual(planAutoMarks([mf({ mark: 'BR1', member: 'Bracing', section: 'ISA 50x50x6', lengthMm: 1200, holesCaptured: true })]).generate, ['BR1']);
});

test('idempotent: a second run makes nothing, writes nothing and keeps the one task', () => {
  const marks = [mf({ mark: 'L1', holesCaptured: true }), mf({ mark: 'L2', holesCaptured: true }), mf({ mark: 'X1', lengthMm: null })];
  // Run 1: two drawings made, one task for Satya.
  const run1 = planAutoMarks(marks);
  assert.deepEqual(run1.generate, ['L1', 'L2']);
  const t1 = autoTaskAction({ po: 'LPIL/PO/1', toValidate: run1.generate.length, open: null });
  assert.deepEqual(t1, { action: 'CREATE', title: 'Validate part drawings of LPIL/PO/1: 2 marks' });
  assert.equal(autoRunChanged({ partsGenerated: 2, adsGenerated: 0, task: t1.action }), true);
  const total1 = nextGeneratedTotal(0, 2);
  // Run 2 (daily safety net, or a second trigger): the marks now have their drawing.
  const run2 = planAutoMarks(marks.map((m) => (run1.generate.includes(m.mark) ? { ...m, hasPartDrawing: true } : m)));
  assert.deepEqual(run2.generate, []);
  assert.deepEqual(run2.has, ['L1', 'L2']);
  assert.deepEqual(run2.cannot.map((c) => c.mark), ['X1']);
  const t2 = autoTaskAction({ po: 'LPIL/PO/1', toValidate: 2, open: { id: 77, title: t1.title } });
  assert.equal(t2.action, 'KEEP');
  assert.equal(autoRunChanged({ partsGenerated: 0, adsGenerated: 0, task: t2.action }), false);
  assert.equal(nextGeneratedTotal(total1, run2.generate.length), 2);
});

test('task: refreshed when the count changes, never a second one; nothing to validate = no new task', () => {
  const open = { id: 77, title: 'Validate part drawings of LPIL/PO/1: 2 marks' };
  assert.deepEqual(autoTaskAction({ po: 'LPIL/PO/1', toValidate: 5, open }), { action: 'REFRESH', title: 'Validate part drawings of LPIL/PO/1: 5 marks' });
  // All validated: the open task closes by itself (it stayed open with its old "2 marks" on Puja's My tasks).
  assert.equal(autoTaskAction({ po: 'LPIL/PO/1', toValidate: 0, open }).action, 'CLOSE');
  assert.equal(autoRunChanged({ partsGenerated: 0, adsGenerated: 0, task: 'CLOSE' }), true);
  assert.equal(autoTaskAction({ po: 'LPIL/PO/1', toValidate: 0, open: null }).action, 'NONE');
  assert.equal(autoTaskAction({ po: 'LPIL/PO/1', toValidate: 1, open: null }).title, 'Validate part drawings of LPIL/PO/1: 1 mark');
  assert.equal(autoRunChanged({ partsGenerated: 0, adsGenerated: 0, task: 'REFRESH' }), true);
  assert.equal(autoRunChanged({ partsGenerated: 0, adsGenerated: 1, task: 'KEEP' }), true);
});

test('cannot generate: reasons counted in plain words', () => {
  const s = cannotSummary([
    'cannot generate – hole pattern not captured (bolted part – only standard IS end holes could be drawn): capture the holes from the approved drawing',
    'cannot generate – section missing on the BOM line; cut length missing on the BOM line',
    'cannot generate – cut length missing on the BOM line; also waits – assembly drawing X not yet approved by the client',
    'cannot generate – hole pattern not captured (bolted part)',
    'not generated – File storage (S3) is not configured on the server.',
  ]);
  assert.equal(s, 'cut length missing 2, hole pattern not captured 2, not generated: File storage (S3) is not configured on the server 1, section missing 1');
  assert.equal(cannotSummary([]), '');
});

test('status line on the Drawings & mapping tab', () => {
  assert.match(autoPdStatusLine(null).text, /^Auto part drawings: no run yet/);
  assert.match(autoPdStatusLine(null, { tableMissing: true }).text, new RegExp(AUTO_PD_MIGRATION));
  const base: AutoPdStatus = { lastRunAt: '2026-12-10T09:05:00.000Z', trigger: 'INDENT_ISSUED', inScope: true, generatedLast: 3, generatedTotal: 5, adsLast: 0, cannot: 2, cannotText: 'hole pattern not captured 2', waits: 0, toValidate: 5, note: null, error: null };
  const l = autoPdStatusLine(base);
  assert.equal(l.text, 'Auto part drawings: last run 10-12-2026 14:35 (indent issued) · generated 5 (3 in the last run) · cannot generate 2 (hole pattern not captured 2)');
  assert.equal(l.tone, 'amber');
  assert.equal(autoPdStatusLine({ ...base, generatedLast: 0, cannot: 0, cannotText: null, trigger: 'DAILY' }).text, 'Auto part drawings: last run 10-12-2026 14:35 (daily check) · generated 5 · cannot generate 0');
  assert.equal(autoPdStatusLine({ ...base, cannot: 0 }).tone, 'green');
  const out = autoPdStatusLine({ ...base, inScope: false, note: 'RM not indented / ordered / received / allocated yet' });
  assert.match(out.text, /RM not indented \/ ordered \/ received \/ allocated yet – nothing generated\.$/);
  assert.equal(istStamp('2026-12-10T20:00:00.000Z'), '11-12-2026 01:30');
  assert.equal(AUTO_PD_BY, 'system:auto-part-drawings');
});
