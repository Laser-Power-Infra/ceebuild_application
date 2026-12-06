import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyRows, planHistory, poKeyOf, sheetDate, sheetState, titleState } from '../src/lib/finance/tallyHistory';
import { TALLY_HISTORY_0612 } from '../src/data/tallyHistory0612';

// Orders from Tally – supply history (Puja 06-12-2026).
test('PO no. key: no spaces / symbols, case ignored, "PO NO-" prefix dropped', () => {
  assert.equal(poKeyOf('PO NO-PF25Y-00267'), poKeyOf('PF25Y-00267'));
  assert.equal(poKeyOf(' pf25y 00267 '), 'PF25Y00267');
  assert.equal(poKeyOf('PO/GA/1244/25-26/54'), 'POGA12442526' + '54', 'a ref starting PO/ keeps its letters');
  assert.notEqual(poKeyOf('AJ25Y-00002'), poKeyOf('AJ26Y-00002'));
  assert.notEqual(poKeyOf('OZ26826-001'), poKeyOf('OZ26826-003'));
});

test('sheet dates and states', () => {
  assert.equal(sheetDate('8-Dec-2025'), '2025-12-08');
  assert.equal(sheetDate('18-Oct-2025; 23-May-2025'), '2025-10-18');
  assert.equal(sheetDate('11-04-2026'), '2026-04-11');
  assert.equal(sheetDate(''), null);
  assert.equal(sheetState('K.G.N. Trading (party)'), null);
  assert.equal(sheetState('West Bengal'), 'West Bengal');
  assert.equal(titleState('WEST BENGAL'), 'West Bengal');
});

test('the sheet: one order per ref; "PO NO-PF25Y-00267" is the same PO; existing orders skipped', () => {
  const rows = historyRows(TALLY_HISTORY_0612);
  assert.equal(rows.length, 134);
  const plan = planHistory(rows, [{ id: 7, po: 'AJ26Y-00002' }, { id: 8, po: 'OZ26826-003' }, { id: 9, po: 'bu25y 00014' }], [{ key: 'OZ26515001', orderId: 7 }], new Set([7]));
  const by = (ref: string) => plan.find((p) => p.row.ref === ref)!;
  assert.equal(by('PO NO-PF25Y-00267').kind, 'DUP_SHEET');
  assert.equal(by('PF25Y-00267').kind, 'CREATE');
  assert.equal(by('AJ25Y-00002').kind, 'CREATE', 'not the app order AJ26Y-00002');
  assert.equal(by('OZ26826-001').kind, 'CREATE');
  assert.equal(by('OZ26826-002').kind, 'CREATE');
  assert.equal(by('BU25Y-00014').kind, 'DUP_ORDER', 'same PO no. written differently');
  assert.equal(by('OZ26515-001').kind, 'CREATE', 'its ref on the wrong order (being cleared) does not block it');
  assert.equal(plan.filter((p) => p.kind === 'CREATE').length, 130, '2 refs are our own Tally SO nos. (CB-SO/1, CB-SO/3) – never an order');
  assert.equal(by('CB-SO/1/2025-26').kind, 'OWN_SO');
  assert.equal(by('CB-SO/3/2025-26').kind, 'OWN_SO');
  assert.equal(rows.filter((r) => r.poCopyPending).length, 79);
  assert.equal(by('AH25Y-00005').row.tallySoNo, 'CB-SO/34/2025-26');
  assert.equal(by('AH25Y-00005').row.poDate, '2025-07-10');
});

test('a ref saved on another (kept) order is not created again', () => {
  const rows = historyRows([['OZ25302-001', 'Assam', 1, 1, 1, '', '', '', '', '', 'Ready to create']]);
  const p = planHistory(rows, [{ id: 3, po: 'UA25Y-00005' }], [{ key: 'OZ25302001', orderId: 3 }], new Set());
  assert.equal(p[0].kind, 'ALIAS_ON_ORDER');
});
