import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RM_SCOPE_FACTS_SQL, RM_SCOPE_REASONS, isLiveForRmScope, rmScope, rmScopeFactsSql, rmScopeWhy, type RmScopeFact } from '../src/lib/bom/rmScope';
import {
  BOM_UPDATE_TASK_TAG,
  bomTaskText,
  filledTotalWtKg,
  lineSets,
  marksMissingFromBom,
  mergeTaskDetails,
  newerBomSources,
  orderSets,
  planSetsFills,
  qtyNotSet,
  uploadSets,
  type PoLineIn,
  type TaskFacts,
  type UpdPiece,
} from '../src/lib/bom/bomUpdate1012';

// ------------------------------------------------------------------ scope

const ord = (id: number, cancelStatus: string | null = null, stage: string | null = 'RM indented') => ({ id, poNumber: `PO-${id}`, cancelStatus, stage });
const fact = (orderId: number, reason: RmScopeFact['reason'], detail: string | null = null): RmScopeFact => ({ orderId, reason, detail });

test('scope: live orders with at least one fact; reasons in fixed order', () => {
  const r = rmScope(
    [ord(1), ord(2), ord(3), ord(4)],
    [fact(1, 'STORE_RESERVED', 'IND-1-1 – 4 bar(s)'), fact(1, 'INDENT_ISSUED', 'IND-1-1'), fact(2, 'RM_ALLOCATED', '10 bar(s) / 500 kg'), fact(4, 'CUT_PIECE_ALLOCATED')],
  );
  assert.deepEqual(r.inScope.map((o) => o.id), [1, 2, 4]);
  assert.deepEqual(r.inScope[0].reasons.map((x) => x.reason), ['INDENT_ISSUED', 'STORE_RESERVED']);
  assert.equal(r.notLive.length, 0);
});

test('scope: cancelled / superseded / short-closed / supply history / Closed stage are left out (listed as not live)', () => {
  const orders = [ord(1, 'CANCELLED'), ord(2, 'SUPERSEDED'), ord(3, 'SHORT_CLOSED'), ord(4, 'SUPPLY_HISTORY'), ord(5, null, 'Closed'), ord(6, null, 'Rework – closed'), ord(7, null, 'Billed'), ord(8, null, null)];
  const r = rmScope(orders, orders.map((o) => fact(o.id, 'PO_PLACED', 'PO R-PO-138')));
  assert.deepEqual(r.inScope.map((o) => o.id), [7, 8]);
  assert.deepEqual(r.notLive.map((o) => o.id), [1, 2, 3, 4, 5, 6]);
  assert.equal(isLiveForRmScope({ cancelStatus: '  ', stage: 'Part dispatched' }), true);
  assert.equal(isLiveForRmScope({ cancelStatus: 'ANYTHING', stage: null }), false);
});

test('scope: unknown reasons ignored; why text names each condition with its detail', () => {
  const r = rmScope([ord(1)], [fact(1, 'XX' as RmScopeFact['reason']), fact(1, 'PO_PLACED', 'PO R-PO-138')]);
  assert.equal(r.inScope[0].reasons.length, 1);
  assert.equal(rmScopeWhy(r.inScope[0].reasons), 'RM ordered – PO placed on the indent (PO R-PO-138)');
});

test('scope SQL: one part per reason, rule-routed lines are not a PO, parts left out when a table is missing', () => {
  for (const r of RM_SCOPE_REASONS) assert.ok(RM_SCOPE_FACTS_SQL.includes(`'${r}'::text`), r);
  assert.ok(RM_SCOPE_FACTS_SQL.includes("'Supplier routing rule'") && RM_SCOPE_FACTS_SQL.includes("'Purchase split rule'"));
  assert.ok(RM_SCOPE_FACTS_SQL.includes("i.status = 'ISSUED'"));
  assert.ok(RM_SCOPE_FACTS_SQL.includes("NOT IN ('LEGACY', 'CANCELLED')"));
  assert.ok(RM_SCOPE_FACTS_SQL.includes("s.status IN ('PENDING', 'APPROVED')"));
  const noLots = rmScopeFactsSql(['rm_indents', 'rm_indent_lines', 'stock_allocations', 'rm_store_stock'])!;
  assert.ok(!noLots.includes("'RM_ALLOCATED'"));
  assert.equal(noLots.split('UNION ALL').length, 5);
  assert.equal(rmScopeFactsSql([]), null);
});

// ------------------------------------------------------------------ quantity not set / sets fill

let nextId = 1;
const pc = (markNo: string, qtyPerSet: number | null, sets: number | null, totalQty: number | null): UpdPiece => ({ id: nextId++, markNo, qtyPerSet, sets, totalQty });
const setLine = (qty: number, unit = 'SETS'): PoLineIn => ({ lineNo: 1, description: 'DTR fencing set', unit, qty });

test('qty not set = qty/set given, sets and total blank (the old blank-qty flag misses it)', () => {
  assert.equal(qtyNotSet(pc('TOP-CHNL-11KV', 1, null, null)), true);
  assert.equal(qtyNotSet(pc('A', 1, 4, null)), false);
  assert.equal(qtyNotSet(pc('A', 1, null, 4)), false);
  assert.equal(qtyNotSet(pc('A', null, null, null)), false); // blank qty – the BOM flag covers it
  assert.equal(lineSets(pc('A', 2, null, 8)), 4);
  assert.equal(lineSets(pc('A', null, null, 8)), null);
});

test('rule 1: every other line states the same whole sets -> that sets (UPCL NC26Y-00008 lines)', () => {
  const ps = [pc('L1', 2, 50, 100), pc('L2', 1, 50, 50), pc('L3', 4, null, 200), pc('BOLT', null, null, 400), pc('TOP-CHNL-11KV', 1, null, null), pc('BELTING-ANGLE', 2, null, null)];
  const r = planSetsFills(ps, [setLine(10), setLine(20)]);
  assert.equal(r.unfilled.length, 0);
  assert.deepEqual(r.fills.map((f) => [f.markNo, f.sets, f.totalQty, f.rule]), [['TOP-CHNL-11KV', 50, 50, 'UPLOAD_SETS'], ['BELTING-ANGLE', 50, 100, 'UPLOAD_SETS']]);
  assert.match(r.fills[0].basis, /all 3 other line\(s\) of this BOM carry 50 sets/);
});

test('rule 1 fails on different sets; rule 2 refuses when other lines carry a different set count', () => {
  const ps = [pc('A', 1, 50, 50), pc('B', 1, 30, 30), pc('X', 1, null, null)];
  assert.equal(uploadSets(ps).sets, null);
  const r = planSetsFills(ps, [setLine(50)]);
  assert.equal(r.fills.length, 0);
  assert.match(r.unfilled[0].reason, /different sets \(30, 50\)/);
  assert.match(r.unfilled[0].reason, /does not cover the PO line/);
});

test('rule 1 refuses a fractional set count', () => {
  const r = planSetsFills([pc('A', 2, null, 5), pc('X', 1, null, null)], []);
  assert.equal(r.fills.length, 0);
  assert.match(r.unfilled[0].reason, /2\.5 sets – not a whole number/);
});

test('rule 2: no other line states sets -> the order\'s only PO line in set / no.', () => {
  const ps = [pc('A', 2, null, null), pc('B', 1, null, null), pc('BOLT', null, null, 400)];
  const r = planSetsFills(ps, [setLine(33), { lineNo: 2, description: 'Freight', unit: 'LOT', qty: 1 }]);
  assert.deepEqual(r.fills.map((f) => [f.markNo, f.sets, f.totalQty, f.rule]), [['A', 33, 66, 'ORDER_SETS'], ['B', 33, 33, 'ORDER_SETS']]);
  assert.match(r.fills[0].basis, /only PO line in set \/ no\.: line 1 "DTR fencing set" 33 set\(s\)/);
  assert.equal(planSetsFills(ps, [setLine(200, 'Nos')]).fills[0].sets, 200);
});

test('rule 2 refuses: no set line, two set lines, a kg / MT line, a fractional PO qty', () => {
  const ps = [pc('A', 2, null, null)];
  assert.match(orderSets([], ps).why, /no PO line in set \/ no\./);
  assert.match(orderSets([setLine(10), setLine(5, 'NOS')], ps).why, /2 PO lines in set \/ no\./);
  assert.match(orderSets([setLine(10), { lineNo: 2, description: 'Structure', unit: 'MT', qty: 12.5 }], ps).why, /kg \/ MT/);
  assert.match(orderSets([setLine(10.5)], ps).why, /not a whole number/);
  const r = planSetsFills(ps, [setLine(10), setLine(5)]);
  assert.equal(r.fills.length, 0);
  assert.match(r.unfilled[0].reason, /^Not filled: no other line of this BOM states its sets; the order has 2 PO lines/);
});

test('locked lines (BOM marked correct / part drawing validated) and qty/set 0 are listed, never filled', () => {
  const a = pc('A', 1, 50, 50);
  const x = pc('X', 1, null, null);
  const z = pc('Z', 0, null, null);
  const r = planSetsFills([a, x, z], [], new Map([[x.id, 'BOM marked correct – reopen it to edit, then set the quantity']]));
  assert.equal(r.fills.length, 0);
  assert.deepEqual(r.unfilled.map((u) => u.markNo), ['X', 'Z']);
  assert.match(r.unfilled[0].reason, /BOM marked correct/);
  assert.match(r.unfilled[1].reason, /Qty\/set 0/);
});

test('total weight after a fill: unit wt, else kg/m × length; sale item 0', () => {
  assert.equal(filledTotalWtKg({ unitWtKg: 2.5, kgPerM: 5, lengthMm: 1000, saleItem: false }, 4), 10);
  assert.equal(filledTotalWtKg({ unitWtKg: null, kgPerM: 3.77, lengthMm: 1450, saleItem: false }, 2), 10.933);
  assert.equal(filledTotalWtKg({ unitWtKg: null, kgPerM: null, lengthMm: 1450, saleItem: false }, 2), null);
  assert.equal(filledTotalWtKg({ unitWtKg: 2.5, kgPerM: null, lengthMm: null, saleItem: true }, 2), 0);
});

// ------------------------------------------------------------------ marks / sources / task

test('marks on cutting jobs / indents missing from the BOM (lists split, "/" parts accepted)', () => {
  const out = marksMissingFromBom(
    ['A1', 'a2', 'B1', 'B2', 'EPC-PD-011/R01'],
    [
      { mark: 'A1', where: 'cutting job J-9-1' },
      { mark: 'A1, A3', where: 'indent IND-9-1' },
      { mark: 'B1/B2', where: 'indent IND-9-1' },
      { mark: 'EPC-PD-011/R01', where: 'cutting job J-9-2' },
      { mark: 'K1', where: 'cutting job J-9-3' },
      { mark: 'K1', where: 'indent IND-9-1 (bar plan)' },
      { mark: null, where: 'indent IND-9-1' },
    ],
  );
  assert.deepEqual(out, [
    { mark: 'A3', where: ['indent IND-9-1'] },
    { mark: 'K1', where: ['cutting job J-9-3', 'indent IND-9-1 (bar plan)'] },
  ]);
});

test('newer BOM sources: BOM documents after the latest upload not loaded by name; mail threads naming a BOM', () => {
  const at = new Date('2026-12-06T10:00:00Z');
  const docs = [
    { fileName: 'BOM Rev 3.xlsx', createdAt: new Date('2026-12-08T10:00:00Z'), source: 'MAILBOX' },
    { fileName: 'BOM Rev 2.xlsx', createdAt: new Date('2026-12-09T10:00:00Z'), source: 'UPLOAD' }, // loaded already
    { fileName: 'BOM Rev 1.xlsx', createdAt: new Date('2026-12-01T10:00:00Z'), source: 'UPLOAD' }, // older
  ];
  const threads = [
    { subject: 'Revised BOM for 11KV DP', lastDate: new Date('2026-12-09T10:00:00Z') },
    { subject: 'Bill of Materials – DTR', lastDate: new Date('2026-12-05T10:00:00Z') }, // older
    { subject: 'Inspection call', lastDate: new Date('2026-12-09T10:00:00Z') },
    { subject: 'BOMBAY dispatch', lastDate: new Date('2026-12-09T10:00:00Z') },
  ];
  const r = newerBomSources({ createdAt: at, fileNames: ['bom rev 2.xlsx '] }, docs, threads);
  assert.deepEqual(r.map((x) => [x.kind, x.name]), [['Mail thread', 'Revised BOM for 11KV DP'], ['Order document', 'BOM Rev 3.xlsx']]);
  assert.equal(newerBomSources(null, docs, threads).length, 5);
});

const facts = (f: Partial<TaskFacts>): TaskFacts => ({
  po: 'NC26Y-00008', why: 'RM ordered – indent issued (IND-8-1)', bom: { file: 'Planning register 28-11-2026', status: 'DRAFT' }, draftMade: null,
  qtyNotSet: [], filled: [], markLength: [], blankQty: [], kgm: [], fractional: [], section: [], noDrawing: [], missingMarks: [], newerSources: [], ...f,
});

test('task text: draft BOM always needs a task; validated BOM only when something is to fix', () => {
  const t = bomTaskText(facts({ qtyNotSet: ['TOP-CHNL-11KV', 'BELTING-ANGLE', 'BRACING-ANGLE'], filled: ['L1 → 4 sets'] }));
  assert.equal(t.needed, true);
  assert.equal(t.items, 2);
  assert.ok(t.details.startsWith(BOM_UPDATE_TASK_TAG));
  assert.match(t.details, /Quantity not set \(Qty\/set given, Sets and Total qty blank\) – 3: TOP-CHNL-11KV, BELTING-ANGLE, BRACING-ANGLE – enter the Sets or the Total qty/);
  assert.match(t.details, /Then press "✓ Correct BOM"/);
  assert.equal(t.title, 'BOM update – NC26Y-00008: fix and validate');
  assert.equal(bomTaskText(facts({ bom: { file: 'x', status: 'CORRECT' } })).needed, false);
  const c = bomTaskText(facts({ bom: { file: 'x', status: 'CORRECT' }, missingMarks: ['K1'] }));
  assert.equal(c.needed, true);
  assert.match(c.details, /reopen it to fix these/);
  assert.match(bomTaskText(facts({ bom: null })).details, /upload the client BOM/);
  const many = bomTaskText(facts({ noDrawing: Array.from({ length: 25 }, (_, i) => `M${i}`) })).details;
  assert.match(many, /No drawing no\. – 25: M0, .*M19 … \+5 more/);
});

test('open task re-written: fresh list first, its own earlier note kept, an older run\'s list dropped', () => {
  const fresh = `${BOM_UPDATE_TASK_TAG} (new list)`;
  assert.equal(mergeTaskDetails(null, fresh), fresh);
  const first = mergeTaskDetails('stock waiting – Puja 09-12-2026: request #15 rejected', fresh);
  assert.equal(first, `${fresh}\n\nEarlier note: stock waiting – Puja 09-12-2026: request #15 rejected`);
  assert.equal(mergeTaskDetails(first, `${BOM_UPDATE_TASK_TAG} (newer list)`), `${BOM_UPDATE_TASK_TAG} (newer list)\n\nEarlier note: stock waiting – Puja 09-12-2026: request #15 rejected`);
  assert.equal(mergeTaskDetails(`${BOM_UPDATE_TASK_TAG} (old list)`, fresh), fresh);
});
