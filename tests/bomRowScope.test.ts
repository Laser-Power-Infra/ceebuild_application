// Rule 228 (Puja 11-12-2026): BOM row scope – Remove – not in PO scope / Restore, Bought-out <-> Fabricated switch,
// Client / other party supply, blockers, the scope check against the PO's BOQ, carry-over to a new BOM version and the
// BOM_SCOPE_1112 job input (LCC PO 42008150: JB-1 / JB-2 / BO-17 removed, JB-3 fabricated).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fabOverrideOf } from '../src/lib/bom/fabOverride';
import { isBoughtOut, isNotFabricated, checkPieces } from '../src/lib/bom/checks';
import { isBoughtOutPiece } from '../src/lib/drawingmap/notMapped';
import { isBoughtOutLine } from '../src/lib/drawingmap/partDrawingsJob';
import {
  boqScopeCheck,
  boqWords,
  carryOverPlan,
  inScopeSql,
  isInScope,
  isOurSupply,
  ourSupplySql,
  parseScopeJobInput,
  planScopeAction,
  rowActionRight,
  rowIsBoughtOut,
  rowMenu,
  rowsForRef,
  scopeBlockers,
  type RowState,
} from '../src/lib/bom/scope';
import { parseJobInput } from '../src/lib/maintenance/jobInput';

const row = (o: Partial<RowState> & { markNo: string }): RowState => ({ partNo: null, section: null, totalWtKg: null, scopeRemoved: false, clientSupply: false, raw: {}, ...o });
const JB1 = row({ markNo: 'JB-1', partNo: 'JB-1', totalWtKg: 8, raw: { Category: 'Bought-out', Description: 'ISO box' } });
const JB3 = row({ markNo: 'JB-3', partNo: 'JB-3', section: 'ISA 50x50x5', totalWtKg: 24 });
const R1 = row({ markNo: '4P-5', partNo: '4P-5', section: 'ISMC 100x50', totalWtKg: 120 });
const REASON = 'LCC PO 42008150 scope correction (Puja 11-12-2026): not in LCC PO scope';

test('the stored switch is read first by every bought-out test', () => {
  assert.equal(fabOverrideOf({ fabOverride: 'FABRICATED' }), 'FABRICATED');
  assert.equal(fabOverrideOf('bought_out'), 'BOUGHT_OUT');
  assert.equal(fabOverrideOf({ fabOverride: 'x' }), null);
  assert.equal(fabOverrideOf(null), null);
  // JB-n / Category bought-out = bought-out until switched.
  assert.equal(isBoughtOut({ Category: 'Bought-out' }), true);
  assert.equal(isBoughtOut({ Category: 'Bought-out', fabOverride: 'FABRICATED' }), false);
  assert.equal(isNotFabricated({ Category: 'Bought-out', fabOverride: 'FABRICATED' }), false);
  assert.equal(isNotFabricated({ fabOverride: 'BOUGHT_OUT' }), true);
  assert.equal(isNotFabricated({ 'Sale item': 'Sale item – GI pipe', fabOverride: 'FABRICATED' }), false);
  assert.equal(isBoughtOutPiece({ markNo: 'JB-3', section: 'ISA 50x50x5', totalWtKg: 24 }), true);
  assert.equal(isBoughtOutPiece({ markNo: 'JB-3', section: 'ISA 50x50x5', totalWtKg: 24, raw: { fabOverride: 'FABRICATED' } }), false);
  assert.equal(isBoughtOutPiece({ markNo: '4P-5', section: 'ISMC 100x50', totalWtKg: 120, raw: { fabOverride: 'BOUGHT_OUT' } }), true);
  assert.equal(isBoughtOutLine({ markNo: 'JB-3', section: 'ISA 50x50x5', totalWtKg: 24 }), true);
  assert.equal(isBoughtOutLine({ markNo: 'JB-3', section: 'ISA 50x50x5', totalWtKg: 24, fabOverride: 'FABRICATED' }), false);
  assert.equal(isBoughtOutLine({ markNo: 'JB-3', section: 'ISA 50x50x5', totalWtKg: 24, fabOverride: { fabOverride: 'FABRICATED' } }), false);
  // A switched bought-out is checked as fabricated: a blank section is flagged.
  const [f] = checkPieces([{ markNo: 'JB-3', sectionKey: null, lengthMm: 1200, qtyPerSet: 1, sets: 2, totalQty: 2, kgPerM: null, unitWtKg: null, raw: { Category: 'Bought-out', fabOverride: 'FABRICATED' } }], new Map([['ISA50X50X5', { kgPerM: 3.8, approved: true }]]));
  assert.equal(f.flagSection, true);
});

test('one shared filter: on the BOM vs supplied by us', () => {
  assert.equal(inScopeSql('p'), 'NOT p.scope_removed');
  assert.equal(ourSupplySql('bp'), 'NOT bp.scope_removed AND NOT bp.client_supply');
  assert.throws(() => ourSupplySql('p; DROP'));
  assert.equal(isInScope({ scopeRemoved: false, clientSupply: true }), true);
  assert.equal(isOurSupply({ scopeRemoved: false, clientSupply: true }), false);
  assert.equal(isOurSupply({ scopeRemoved: true }), false);
  assert.equal(isOurSupply({}), true);
});

test('Admin or the BOM owner act; others are told who can', () => {
  assert.equal(rowActionRight({ admin: true, canEdit: true, userId: 9 }, { uploadedById: 3 }), null);
  assert.equal(rowActionRight({ admin: false, canEdit: true, userId: 3 }, { uploadedById: 3 }), null);
  assert.match(rowActionRight({ admin: false, canEdit: true, userId: 4 }, { uploadedById: 3 }) ?? '', /BOM owner/);
  assert.match(rowActionRight({ admin: false, canEdit: false, userId: 3 }, { uploadedById: 3 }) ?? '', /View only/);
  assert.match(rowActionRight({ admin: false, canEdit: true, userId: 3 }, { uploadedById: null }) ?? '', /BOM owner/);
});

test('remove / restore / client supply / switch – reason required, state checked, BOM status untouched', () => {
  assert.equal(planScopeAction(JB1, 'SCOPE_REMOVE', ' ', []).ok, false);
  const rm = planScopeAction(JB1, 'SCOPE_REMOVE', REASON, []);
  assert.equal(rm.ok, true);
  assert.deepEqual([rm.after.scopeRemoved, rm.after.clientSupply], [true, false]);
  assert.match(rm.text, /JB-1: Removed – not in PO scope – LCC PO 42008150/);
  assert.equal(planScopeAction({ ...JB1, scopeRemoved: true }, 'SCOPE_REMOVE', REASON, []).ok, false);
  assert.equal(planScopeAction(JB1, 'SCOPE_RESTORE', 'back', []).ok, false);
  assert.equal(planScopeAction({ ...JB1, scopeRemoved: true }, 'SCOPE_RESTORE', 'client asked again', []).after.scopeRemoved, false);
  const cs = planScopeAction(R1, 'CLIENT_SUPPLY', 'supplied by LCC', []);
  assert.equal(cs.ok && cs.after.clientSupply, true);
  assert.equal(planScopeAction({ ...R1, scopeRemoved: true }, 'CLIENT_SUPPLY', 'x', []).ok, false);
  assert.equal(planScopeAction({ ...R1, clientSupply: true }, 'CLIENT_SUPPLY_OFF', 'we supply', []).after.clientSupply, false);
  // JB-3 PT junction box post: bought-out (JB- prefix) -> fabricated, raw kept + switch stored.
  const sw = planScopeAction({ ...JB3, raw: { Category: 'Bought-out', Drawing: 'LCC-JB-01' } }, 'FAB_SWITCH', 'bought-out → fabricated – part of the LCC PO 42008150 scope correction', []);
  assert.equal(sw.ok, true);
  assert.equal(sw.fab, 'FABRICATED');
  assert.deepEqual(sw.after.raw, { Category: 'Bought-out', Drawing: 'LCC-JB-01', fabOverride: 'FABRICATED' });
  assert.match(sw.text, /bought-out → fabricated/);
  // Switching back.
  assert.equal(planScopeAction({ ...JB3, raw: { fabOverride: 'FABRICATED' } }, 'FAB_SWITCH', 'back', []).fab, 'BOUGHT_OUT');
});

test('a row in use (issued indent / open card / cutting job) is not removed – the refusal names them', () => {
  const facts = {
    issuedIndents: [
      { indentNo: 'IND-523-1', lineMarks: ['4P-5', null], cutMarks: [] },
      { indentNo: 'IND-523-2', lineMarks: [null], cutMarks: ['4P5'] },
    ],
    cardLines: [{ cardNo: 'C-1211-3', markNo: '4P-5', bomLineId: 77, pcs: 12 }],
    jobLines: [
      { jobNo: 'J-9-1', markNo: '4P-5', open: 4 },
      { jobNo: 'J-9-2', markNo: '4P-5', open: 0 },
    ],
  };
  const b = scopeBlockers({ id: 77, markNo: '4P-5' }, facts);
  assert.deepEqual(b.map((x) => `${x.kind} ${x.ref}`), ['INDENT IND-523-1', 'INDENT IND-523-2', 'CARD C-1211-3', 'JOB J-9-1']);
  const r = planScopeAction(R1, 'SCOPE_REMOVE', REASON, b);
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /issued indent IND-523-1.*production card C-1211-3.*cutting job J-9-1/);
  assert.equal(planScopeAction(R1, 'CLIENT_SUPPLY', 'x', b).ok, false);
  assert.equal(planScopeAction(R1, 'FAB_SWITCH', 'x', b).ok, false); // fabricated -> bought-out stops production
  assert.equal(planScopeAction(JB3, 'FAB_SWITCH', 'x', b).ok, true); // bought-out -> fabricated adds work, never blocked
  assert.deepEqual(scopeBlockers({ id: 1, markNo: 'JB-1' }, facts), []);
});

test('row menu', () => {
  assert.deepEqual(rowMenu({ ...JB1 }).map((m) => m.action), ['SCOPE_REMOVE', 'FAB_SWITCH', 'CLIENT_SUPPLY']);
  assert.equal(rowMenu({ ...JB1 })[1].label, 'Bought-out → Fabricated');
  assert.equal(rowMenu({ ...R1 })[1].label, 'Fabricated → Bought-out');
  assert.deepEqual(rowMenu({ ...JB1, scopeRemoved: true }).map((m) => m.action), ['SCOPE_RESTORE']);
  assert.equal(rowMenu({ ...R1, clientSupply: true })[2].action, 'CLIENT_SUPPLY_OFF');
  assert.equal(rowIsBoughtOut(JB3), true);
});

test('scope check: bought-outs not named on any PO line are flagged, structure members and quoted items are not', () => {
  assert.deepEqual(boqWords('Supply of 11 KV 4 Pole Structure complete with M16 nuts & bolts as per drawing'), ['POLE', 'NUT', 'BOLT']);
  const rows = [
    { id: 1, markNo: 'JB-1', partNo: 'JB-1', description: 'ISO box', section: null, totalWtKg: 8, raw: { Category: 'Bought-out' } },
    { id: 2, markNo: 'JB-2', partNo: 'JB-2', description: 'PT junction box', section: null, totalWtKg: 15, raw: {} },
    { id: 3, markNo: 'BO-17', partNo: 'BO-17', description: 'M8 box bolts', section: 'M8x25', totalWtKg: 0.2, raw: {} },
    { id: 4, markNo: 'JB-3', partNo: 'JB-3', description: 'PT junction box post', section: 'ISA 50x50x5', totalWtKg: 24, raw: { fabOverride: 'FABRICATED' } },
    { id: 5, markNo: '4P-5', partNo: '4P-5', description: 'Cross arm', section: 'ISMC 100x50', totalWtKg: 120, raw: {} },
  ];
  const po = [{ text: '11 kV 4 Pole Structure (HDG) as per approved drawing', itemIds: [] }];
  const r = boqScopeCheck(rows, po);
  assert.equal(r.checked, true);
  assert.deepEqual([...r.flags.keys()].sort(), [1, 2, 3]);
  assert.match(r.flags.get(2) ?? '', /^Scope check – not in PO BOQ: JB-2 "PT junction box" is not named on any PO line/);
  // A PO line that names bolts covers BO-17.
  const withBolts = boqScopeCheck(rows, [{ text: '4 Pole Structure complete with nuts & bolts', itemIds: [] }]);
  assert.deepEqual([...withBolts.flags.keys()].sort(), [1, 2]);
  // No PO lines on file: nothing checked, nothing flagged.
  const none = boqScopeCheck(rows, []);
  assert.equal(none.checked, false);
  assert.equal(none.flags.size, 0);
  // Rows copied from a quoted item: in scope when a PO line maps the item, else flagged.
  const quoted = [
    { id: 10, markNo: 'R1', description: 'Leg', section: 'ISA 65x65x6', totalWtKg: 30, raw: { itemBomId: 4 }, itemId: 40, itemText: 'DTR fencing' },
    { id: 11, markNo: 'R2', description: 'Leg', section: 'ISA 65x65x6', totalWtKg: 30, raw: { itemBomId: 5 }, itemId: 50, itemText: 'Stay set' },
  ];
  const q = boqScopeCheck(quoted, [{ text: 'DTR fencing', itemIds: [40] }]);
  assert.deepEqual([...q.flags.keys()], [11]);
  assert.match(q.flags.get(11) ?? '', /item "Stay set" is not on any PO line/);
});

test('decisions follow a new BOM version (same Part No. / mark, one row each side)', () => {
  const prev = [
    { id: 1, markNo: 'JB-1', partNo: 'JB-1', scopeRemoved: true, clientSupply: false, scopeNote: REASON, raw: {} },
    { id: 2, markNo: 'JB-3', partNo: 'JB-3', scopeRemoved: false, clientSupply: false, raw: { fabOverride: 'FABRICATED' } },
    { id: 3, markNo: 'R7', partNo: null, scopeRemoved: false, clientSupply: true, raw: {} },
    { id: 4, markNo: 'X1', partNo: null, scopeRemoved: true, clientSupply: false, raw: {} },
    { id: 5, markNo: 'X1', partNo: null, scopeRemoved: false, clientSupply: false, raw: {} },
  ];
  const next = [
    { id: 11, markNo: 'JB-1', partNo: 'JB-1', scopeRemoved: false, clientSupply: false, raw: {} },
    { id: 12, markNo: 'JB-3', partNo: 'JB-3', scopeRemoved: false, clientSupply: false, raw: {} },
    { id: 13, markNo: 'R7', partNo: null, scopeRemoved: false, clientSupply: false, raw: {} },
    { id: 14, markNo: 'X1', partNo: null, scopeRemoved: false, clientSupply: false, raw: {} },
  ];
  const plan = carryOverPlan(prev, next);
  assert.deepEqual(
    plan.map((p) => [p.id, p.fromId, p.scopeRemoved, p.clientSupply, p.fab]),
    [
      [11, 1, true, false, null],
      [12, 2, false, false, 'FABRICATED'],
      [13, 3, false, true, null],
    ],
  ); // X1 is two rows on the old BOM: not carried (unclear)
  assert.equal(plan[0].note, REASON);
});

test('BOM_SCOPE_1112 input as typed in the Maintenance box (LCC PO 42008150)', () => {
  const box =
    'po=42008150; remove=JB-1|JB-2|BO-17; fabricate=JB-3; reason=LCC PO 42008150 scope correction (Puja 11-12-2026): not in LCC PO scope; fabReason=bought-out → fabricated – part of the LCC PO 42008150 scope correction (JB-1 / JB-2 / BO-17 not in LCC PO scope)';
  const parsed = parseJobInput(box);
  assert.equal(parsed.error, null);
  const v = parseScopeJobInput(parsed.value);
  assert.equal(v.error, null);
  assert.equal(v.value?.po, '42008150');
  assert.deepEqual(v.value?.remove, ['JB-1', 'JB-2', 'BO-17']);
  assert.deepEqual(v.value?.fabricate, ['JB-3']);
  assert.equal(v.value?.reason, REASON);
  assert.match(v.value?.fabReason ?? '', /^bought-out → fabricated – part of the LCC PO 42008150 scope correction \(JB-1 \/ JB-2 \/ BO-17 not in LCC PO scope\)$/);
  assert.match(parseScopeJobInput({ po: '1' }).error ?? '', /Nothing to do/);
  assert.match(parseScopeJobInput({ po: '1', remove: 'A' }).error ?? '', /reason/);
  assert.match(parseScopeJobInput({ po: '1', remove: 'A', fabricate: 'a', reason: 'x' }).error ?? '', /given twice/);
  assert.equal(parseScopeJobInput({ po: '1', remove: ['A', 'B'], reason: 'x' }).value?.fabReason, 'x');
  // Scope check of BOMs already read in: alone (no PO / reason needed) or with the row changes.
  assert.deepEqual(parseScopeJobInput(parseJobInput('check=all').value).value?.check, ['ALL']);
  assert.deepEqual(parseScopeJobInput({ check: '42008150|OZ26826-003' }).value?.check, ['42008150', 'OZ26826-003']);
  assert.deepEqual(parseScopeJobInput({ ...parsed.value, check: 'All' }).value?.check, ['ALL']);
  assert.match(parseScopeJobInput({}).error ?? '', /po=42008150 \(or check=all/);
});

test('rows are found by Part No. first, else the mark', () => {
  const ps = [
    { id: 1, markNo: '17', partNo: 'BO-17' },
    { id: 2, markNo: 'BO-17', partNo: null },
    { id: 3, markNo: 'R01', partNo: null },
    { id: 4, markNo: 'JB-1', partNo: 'JB-1' },
    { id: 5, markNo: 'JB-1', partNo: 'JB-1' },
  ];
  assert.deepEqual(rowsForRef(ps, 'bo-17').map((r) => r.id), [1]);
  assert.deepEqual(rowsForRef(ps, 'R1').map((r) => r.id), [3]);
  assert.deepEqual(rowsForRef(ps, 'JB-1').map((r) => r.id), [4, 5]);
  assert.deepEqual(rowsForRef(ps, 'JB-9'), []);
});
