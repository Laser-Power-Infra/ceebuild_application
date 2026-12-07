import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENTRY_TABLE,
  deleteStatus,
  entryDetails,
  isEntryKind,
  kindOfTable,
  laterStageUse,
  lotUses,
  mayDeleteDirect,
  mayRequestDelete,
  nextDeleteState,
  readyAfterPendingDeletes,
  reasonProblem,
  storeStockUses,
  usedMessage,
} from '../src/lib/stores/entryDelete';
import { isRequestType, payloadProblem, requestSummary } from '../src/lib/approvalRequests';
import { isFree, isHeld, stockFigures, stockHoldReason } from '../src/lib/factory/stockFigures';

test('entry delete: who may request, who may delete directly', () => {
  const satya = { id: 7, name: 'Satya', isAdmin: false };
  assert.equal(mayRequestDelete(satya, { createdById: 7 }), true);
  assert.equal(mayRequestDelete(satya, { createdById: 8, createdByName: 'Satya' }), false, 'login id decides when both are known');
  assert.equal(mayRequestDelete(satya, { createdByName: 'satya' }), true, 'name match (store rows keep only the name)');
  assert.equal(mayRequestDelete(satya, { createdByName: 'Satya (satya)' }), true);
  assert.equal(mayRequestDelete(satya, { createdByName: 'Kalyan' }), false);
  assert.equal(mayRequestDelete(satya, {}), false);
  assert.equal(mayRequestDelete({ ...satya, isDeptHead: true }, { createdByName: 'Kalyan' }), true);
  assert.equal(mayRequestDelete({ id: 1, name: 'Puja', isAdmin: true }, { createdByName: 'Kalyan' }), true);
  assert.equal(mayDeleteDirect({ isAdmin: true }), true);
  assert.equal(mayDeleteDirect({ isAdmin: false }), false);
});

test('entry delete: reason is mandatory', () => {
  assert.ok(reasonProblem(''));
  assert.ok(reasonProblem('  ab '));
  assert.equal(reasonProblem('Wrong entry – double counted'), null);
});

test('entry delete: state transitions', () => {
  assert.deepEqual(nextDeleteState('ACTIVE', 'REQUEST'), { next: 'DELETE_PENDING' });
  assert.deepEqual(nextDeleteState('ACTIVE', 'ADMIN_DELETE'), { next: 'DELETED' });
  assert.ok('error' in nextDeleteState('ACTIVE', 'APPROVE'));
  assert.ok('error' in nextDeleteState('ACTIVE', 'REJECT'));
  assert.ok('error' in nextDeleteState('DELETE_PENDING', 'REQUEST'), 'one open request per entry');
  assert.deepEqual(nextDeleteState('DELETE_PENDING', 'APPROVE'), { next: 'DELETED' });
  assert.deepEqual(nextDeleteState('DELETE_PENDING', 'REJECT'), { next: 'ACTIVE' });
  assert.deepEqual(nextDeleteState('DELETE_PENDING', 'WITHDRAW'), { next: 'ACTIVE' });
  assert.deepEqual(nextDeleteState('DELETE_PENDING', 'ADMIN_DELETE'), { next: 'DELETED' });
  for (const a of ['REQUEST', 'APPROVE', 'REJECT', 'WITHDRAW', 'ADMIN_DELETE'] as const) assert.ok('error' in nextDeleteState('DELETED', a), `deleted stays deleted (${a})`);
});

test('entry delete: row status text', () => {
  assert.equal(deleteStatus({ deleted: false, pendingRequestId: null }).state, 'ACTIVE');
  const p = deleteStatus({ deleted: false, pendingRequestId: 12 });
  assert.equal(p.state, 'DELETE_PENDING');
  assert.match(p.note ?? '', /Delete pending approval \(#12\)/);
  const r = deleteStatus({ deleted: false, pendingRequestId: null, lastRejected: { id: 9, remark: 'Material is there', byName: 'Puja', at: null } });
  assert.equal(r.state, 'ACTIVE');
  assert.equal(r.rejected, true);
  assert.equal(r.note, 'Delete rejected by Puja: Material is there');
  // a newer pending request wins over an older rejection; a delete wins over both
  assert.equal(deleteStatus({ deleted: false, pendingRequestId: 14, lastRejected: { id: 9, remark: 'x', byName: null, at: null } }).state, 'DELETE_PENDING');
  assert.equal(deleteStatus({ deleted: true, pendingRequestId: 14 }).state, 'DELETED');
});

test('entry delete: used checks block the request', () => {
  // Angle 50x50x6, 6000 mm, 7 pcs, free, not assigned, not on any job: may be deleted.
  assert.deepEqual(storeStockUses({ active: true, qty: 7 }), []);
  assert.equal(usedMessage([]), null);
  const used = storeStockUses({ active: true, qty: 7, reservedIndentNo: 'IND-531-STOCK', reservedLabel: 'PO 4500012345 · Laser Power & Infra Limited', busyJobs: [{ jobNo: 'J-531-3', poNumber: '4500012345' }], allocations: [{ poNumber: 'LCC 42008150', status: 'PENDING' }], otherRequests: [{ id: 5, type: 'STOCK_SCRAP' }], usedByCards: ['C-0612-01'], dailyEntries: [44] });
  assert.equal(used.length, 6);
  const msg = usedMessage(used) ?? '';
  assert.match(msg, /^Used in order PO 4500012345/);
  assert.match(msg, /reverse that first\.$/);
  assert.match(msg, /\+2 more/);
  assert.equal(storeStockUses({ active: false, qty: 7 }).length, 1, 'a row already off the store cannot be deleted');
  assert.deepEqual(lotUses({ decision: 'ACCEPTED' }), []);
  assert.equal(lotUses({ decision: 'ACCEPTED', manualAllocations: [{ poNumber: 'UPCL-1', bars: 4 }] })[0], 're-allocation to UPCL-1 (4 bars)');
});

test('entry delete: a later stage made from the entry blocks it', () => {
  const route = ['CROPPING', 'PUNCHING', 'NUMBERING'];
  // 20 cut (this entry 8), 12 punched: without the entry 12 cut = 12 punched -> OK
  assert.equal(laterStageUse({ route, op: 'CROPPING', made: { CROPPING: 20, PUNCHING: 12 }, qty: 8, cardNo: 'C-1' }), null);
  // 15 punched > 12 left -> used
  assert.match(laterStageUse({ route, op: 'CROPPING', made: { CROPPING: 20, PUNCHING: 15 }, qty: 8, cardNo: 'C-1' }) ?? '', /PUNCHING on card C-1 \(15 pcs made from it\)/);
  // the last stage never blocks
  assert.equal(laterStageUse({ route, op: 'NUMBERING', made: { CROPPING: 20, PUNCHING: 20, NUMBERING: 20 }, qty: 20, cardNo: 'C-1' }), null);
  assert.equal(laterStageUse({ route, op: 'BENDING', made: {}, qty: 1, cardNo: null }), null);
  // pieces of an entry waiting for delete are not ready for the next stage
  assert.equal(readyAfterPendingDeletes(20, 8), 12);
  assert.equal(readyAfterPendingDeletes(5, 8), 0);
});

test('entry delete: kinds, tables and the approval request type', () => {
  assert.equal(isEntryKind('STORE_STOCK'), true);
  assert.equal(isEntryKind('ORDER'), false);
  assert.equal(ENTRY_TABLE.PROD_ENTRY, 'production_entry');
  assert.equal(kindOfTable('rm_receipt_lots'), 'RM_LOT');
  assert.equal(kindOfTable('orders'), null);
  assert.equal(isRequestType('ENTRY_DELETE'), true);
  assert.equal(payloadProblem('ENTRY_DELETE', { kind: 'STORE_STOCK', refId: 12 }, null), null, 'no order needed');
  assert.ok(payloadProblem('ENTRY_DELETE', { kind: 'X', refId: 12 }, null));
  assert.ok(payloadProblem('ENTRY_DELETE', { kind: 'RM_LOT' }, null));
  const d = entryDetails('STORE_STOCK', { section: 'ANGLE 50X50X6', lengthMm: 6000, pcs: 7, kg: 189, where: 'full bars', by: 'Satya', on: '2026-12-06' });
  assert.equal(d, 'Store stock entry: ANGLE 50X50X6 · 6000 mm · 7 pcs · 189 kg · full bars · entered by Satya · 2026-12-06');
  assert.match(requestSummary('ENTRY_DELETE', { kind: 'STORE_STOCK', refId: 12, details: d }), /^Delete #12 – Store stock entry: ANGLE 50X50X6.*not used anywhere/);
});

test('entry delete: a pending delete puts the row on hold (never free)', () => {
  const h = stockHoldReason({ deletePending: true });
  assert.equal(h, 'On hold – delete pending approval');
  const row = { group: 'UNCUT_FREE', kg: 189, hold: h };
  assert.equal(isHeld(row), true);
  assert.equal(isFree(row), false);
  const f = stockFigures([row, { group: 'UNCUT_FREE', kg: 100, hold: null }]);
  assert.equal(f.freeKg, 100);
  assert.equal(f.holdKg, 189);
  assert.equal(f.totalKg, 289);
  assert.equal(stockHoldReason({}), null);
});
