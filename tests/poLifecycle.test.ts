import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPoSignal, detectPoSignals, revisionPoNumber, sameProjectPairs, type OrderBrief } from '../src/lib/orders/poLifecycle';

test('rejected / cancelled PO mails are caught, negations are not', () => {
  assert.equal(detectPoSignal('RE: PO No. 117 stands cancelled')?.kind, 'CANCELLED');
  assert.equal(detectPoSignal('Cancellation of PO LIL/JH/2026/117')?.kind, 'CANCELLED');
  assert.equal(detectPoSignal('Your PO has been rejected by the client')?.kind, 'REJECTED');
  assert.equal(detectPoSignal('PO Status: Rejected')?.kind, 'REJECTED');
  assert.equal(detectPoSignal('Purchase order withdrawn')?.kind, 'CANCELLED');
  assert.equal(detectPoSignal('The PO is not cancelled, please proceed'), null);
  assert.equal(detectPoSignal('Inspection call for 20 MT clamps'), null);
  assert.equal(detectPoSignal('Order Confirmation Mail 7100'), null);
});

test('draft copy and revised PO', () => {
  assert.equal(detectPoSignal('PO Status: Draft')?.kind, 'DRAFT');
  assert.equal(detectPoSignal('Revised PO for Chelligara project')?.kind, 'REVISION');
  assert.equal(detectPoSignal('PO 42008150 Amendment 1')?.kind, 'REVISION');
  assert.equal(detectPoSignal('PO Status: Approved'), null);
  const all = detectPoSignals(['Revised PO', 'PO Status: Draft', 'PO stands cancelled']);
  assert.deepEqual(all.map((s) => s.kind), ['CANCELLED', 'DRAFT', 'REVISION']);
});

test('revision PO no. is the next free R-number', () => {
  assert.equal(revisionPoNumber('42008150', ['42008150']), '42008150 R1');
  assert.equal(revisionPoNumber('42008150', ['42008150', '42008150 R1']), '42008150 R2');
  assert.equal(revisionPoNumber('42008150 R1', ['42008150', '42008150 R1']), '42008150 R2');
});

const o = (id: number, po: string, party: string, place: string, date: string): OrderBrief => ({ id, poNumber: po, party, place, poDate: new Date(date) });

test('same party + same project within 60 days = pair; other project, later date or same PO no. = none', () => {
  const list = [
    o(1, 'LIL/117', 'Lanarsy Infra Limited', 'SBPDCL RDSS Patna Bihta substation', '2026-10-01'),
    o(2, 'LIL/131', 'Lanarsy Infra Ltd', 'SBPDCL RDSS Patna Bihta', '2026-10-20'),
    o(3, 'LIL/140', 'Lanarsy Infra Ltd', 'UPCL Dehradun Rishikesh', '2026-10-21'),
    o(4, 'LIL/150', 'Lanarsy Infra Ltd', 'Patna Bihta', '2027-02-01'),
    o(5, 'LIL/117 R1', 'Lanarsy Infra Ltd', 'Patna Bihta', '2026-10-05'),
  ];
  const p = sameProjectPairs(list, 60);
  assert.ok(p.some((x) => x.earlier.id === 1 && x.later.id === 2));
  assert.ok(!p.some((x) => x.later.id === 3 || x.earlier.id === 3));
  assert.ok(!p.some((x) => x.later.id === 4));
  assert.ok(!p.some((x) => (x.earlier.id === 1 && x.later.id === 5) || (x.earlier.id === 5 && x.later.id === 1)));
  assert.equal(sameProjectPairs([o(1, 'A1', 'Lanarsy', 'Patna Bihta', '2026-10-01'), o(2, 'B2', 'Laser Power', 'Patna Bihta', '2026-10-02')]).length, 0);
});
