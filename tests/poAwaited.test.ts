import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockReasons, blockText, isPoAwaitedNo, poAwaitedGates, PROVISIONAL_ALLOWED, PROVISIONAL_LABEL, type GateFacts } from '../src/lib/orders/poAwaited';

// Backlog 3.10 (Puja 08-12-2026, order "PO AWAITED – ADV-33SETS", 33 sets Badarpur DTR fencing, offer CEE-000542).
const awaited: GateFacts = { poAwaited: true, poLines: 1, revisionAwaited: true, basis: 'offer CEE-000542 @ Rs 25,500 / set' };

test('PO awaited = the placeholder PO no. only', () => {
  assert.equal(isPoAwaitedNo('PO AWAITED – ADV-33SETS'), true);
  assert.equal(isPoAwaitedNo('  po awaited - x'), true);
  assert.equal(isPoAwaitedNo('OZ26826-003'), false);
  assert.equal(isPoAwaitedNo('PF25Y-00267 (PO awaited)'), false);
  assert.equal(isPoAwaitedNo(null), false);
  assert.equal(PROVISIONAL_LABEL, 'Provisional – PO awaited');
});

test('provisional lines: plan, indent, stage entry, 4.1, galvanising, inspection and packing are never blocked by the awaited PO', () => {
  for (const a of PROVISIONAL_ALLOWED) assert.deepEqual(blockReasons(a, awaited), [], a);
});

test('dispatch and invoice wait for the fresh PO – revision pending, with what clears it', () => {
  for (const a of ['DISPATCH', 'INVOICE'] as const) {
    const r = blockReasons(a, awaited);
    assert.equal(r.length, 1);
    assert.equal(r[0].code, 'REVISION_PENDING');
    assert.match(r[0].text, /client’s PO is awaited/);
    assert.match(r[0].text, /CEE-000542/);
    assert.match(r[0].clears, /Apply the fresh PO/);
  }
  assert.match(blockText('DISPATCH', blockReasons('DISPATCH', awaited)), /^Dispatch is blocked: Revision pending .* To clear: Apply the fresh PO/);
  // no line at all = no PO line
  assert.equal(blockReasons('DISPATCH', { ...awaited, poLines: 0 })[0].code, 'NO_PO_LINE');
  // a real PO: nothing new blocks dispatch / invoice
  assert.deepEqual(blockReasons('DISPATCH', { poAwaited: false, poLines: 0 }), []);
  assert.deepEqual(blockReasons('INVOICE', { poAwaited: false, poLines: 3 }), []);
  assert.equal(blockText('DISPATCH', []), '');
});

test('galvanising OUT: not cleared at 4.1 – released less sent, never negative', () => {
  const f: GateFacts = { poAwaited: false, poLines: 1, markNo: 'B2', bomQty: 132, sentOut: 20, wanted: 30, qap41: { applies: true, orderReleased: false, released: 40 } };
  const r = blockReasons('GALV_OUT', f);
  assert.equal(r.length, 1);
  assert.equal(r[0].code, 'NOT_CLEARED_41');
  assert.match(r[0].text, /released 40, already sent 20, 30 asked; 20 pc\(s\) can go now/);
  // within the release = fine
  assert.deepEqual(blockReasons('GALV_OUT', { ...f, wanted: 20 }), []);
  // sent more than released (old data) = 0 can go, not a negative figure
  const over = blockReasons('GALV_OUT', { ...f, sentOut: 50, wanted: 0 });
  assert.match(over.find((x) => x.code === 'NOT_CLEARED_41')!.text, /0 pc\(s\) can go now/);
  // order-level release or no QAP with 4.1 = nothing to clear
  assert.deepEqual(blockReasons('GALV_OUT', { ...f, qap41: { applies: true, orderReleased: true, released: 0 } }), []);
  assert.deepEqual(blockReasons('GALV_OUT', { ...f, qap41: null }), []);
});

test('galvanising OUT: BOM balance 0 and the balance left', () => {
  const f: GateFacts = { poAwaited: true, poLines: 1, markNo: 'M1', bomQty: 33, sentOut: 33, wanted: 1 };
  const r = blockReasons('GALV_OUT', f);
  assert.equal(r[0].code, 'BOM_BALANCE_0');
  assert.match(r[0].text, /BOM balance 0 – all 33 pc\(s\) M1/);
  const r2 = blockReasons('GALV_OUT', { ...f, sentOut: 30, wanted: 5 });
  assert.match(r2[0].text, /Only 3 pc\(s\) M1 left on the BOM/);
  assert.deepEqual(blockReasons('GALV_OUT', { ...f, sentOut: 30, wanted: 3 }), []);
  assert.deepEqual(blockReasons('GALV_OUT', { ...f, bomQty: null, sentOut: 99, wanted: 5 }), []);
});

test('outside-cut pieces without the receipt check hold 4.1 and galvanising OUT for those pieces', () => {
  const f: GateFacts = { poAwaited: false, poLines: 1, markNo: 'A1-KIT', receiptCheckPending: 17 };
  for (const a of ['RELEASE_41', 'GALV_OUT'] as const) {
    const r = blockReasons(a, f);
    assert.equal(r[0].code, 'RECEIPT_CHECK_PENDING');
    assert.match(r[0].text, /17 pc\(s\) A1-KIT came back cut from outside/);
    assert.match(r[0].clears, /receipt check/);
  }
  assert.deepEqual(blockReasons('DISPATCH', f), []);
});

test('order page gates: every action listed, mark-level reasons keep the action open', () => {
  const rows = poAwaitedGates({ ...awaited, marks: [{ poAwaited: true, poLines: 1, markNo: 'A1-KIT', receiptCheckPending: 17 }] });
  assert.equal(rows.length, 9);
  const by = Object.fromEntries(rows.map((r) => [r.action, r]));
  assert.equal(by.DISPATCH.allowed, false);
  assert.equal(by.INVOICE.allowed, false);
  assert.equal(by.PLAN.allowed, true);
  assert.equal(by.INSPECTION_CALL.allowed, true);
  assert.match(by.PLAN.note!, /provisional lines/);
  assert.equal(by.DISPATCH.note, null);
  // the mark held for the receipt check is listed, the action itself stays allowed
  assert.equal(by.GALV_OUT.allowed, true);
  assert.equal(by.GALV_OUT.reasons[0].code, 'RECEIPT_CHECK_PENDING');
});
