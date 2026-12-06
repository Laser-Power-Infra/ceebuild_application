import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dnHasRef, dnItemFit, matchDeliveryNote, type DnDispatch, type DnInvoice, type DnNote, type DnOpts, type DnOrder } from '../src/lib/dispatch/dnOrderMatch';

const norm = (s: string | null) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '').replace(/(LIMITED|LTD|PVT|PRIVATE)/g, '');
const opts: DnOpts = { ordersOfRef: (r) => (r === 'O225Y-00062' ? [1] : []), sameParty: (a, b) => !!a && !!b && norm(a) === norm(b), dupDays: 3, invoiceDays: 15, tolPct: 1 };
const note = (n: Partial<DnNote> = {}): DnNote => ({ key: 'g', no: 'DN-1', date: '2026-08-10', party: 'Laser Power & Infra Limited', partyState: 'Odisha', orderRef: null, kg: 5000, items: ['MS Angle 50x50x6'], vehicle: null, ...n });
const orders: DnOrder[] = [
  { id: 1, po: 'O225Y-00062', parties: ['Laser Power & Infra Limited'], state: 'Odisha', poDate: '2026-05-01', open: true, items: ['MS Angle 50x50x6 GI'], balanceKg: 20000 },
  { id: 2, po: 'BT26Y-00003', parties: ['Laser Power & Infra Limited'], state: 'Assam', poDate: '2026-05-01', open: true, items: ['MS Angle 50x50x6'], balanceKg: 20000 },
  { id: 3, po: 'O225Y-00099', parties: ['Laser Power & Infra Limited'], state: 'Odisha', poDate: '2026-09-01', open: true, items: ['MS Angle 50x50x6'], balanceKg: 20000 },
];

test('Tally ref decides and is never overridden; "–" is no ref', () => {
  const r = matchDeliveryNote(note({ orderRef: 'O225Y-00062' }), orders, [], [], opts);
  assert.equal(r.state, 'LINK');
  assert.equal(r.orderId, 1);
  const x = matchDeliveryNote(note({ orderRef: 'ZZ-1' }), orders, [], [], opts);
  assert.equal(x.state, 'UNCLEAR');
  assert.equal(x.refNotInApp, 'ZZ-1');
  assert.equal(x.candidates.length, 0);
  assert.equal(dnHasRef('–'), false);
});

test('app dispatch of the same party and date: linked, kg difference shown', () => {
  const d: DnDispatch[] = [{ id: 'D1', orderId: 1, date: '2026-08-11', party: 'LASER POWER & INFRA LTD', kg: 4700, vehicle: 'WB 23 C 4567' }];
  const r = matchDeliveryNote(note({ vehicle: 'WB23C4567' }), orders, d, [], opts);
  assert.equal(r.state, 'LINK');
  assert.equal(r.rule, 'DISPATCH');
  assert.equal(r.orderId, 1);
  assert.deepEqual(r.kgDiff, { appKg: 4700, diffPct: -6 });
  assert.match(r.why, /kg differs/);
  // Same kg: no difference flagged.
  assert.equal(matchDeliveryNote(note(), orders, [{ ...d[0], kg: 5000 }], [], opts).kgDiff, null);
});

test('invoice after the note (same party, kg) -> its order', () => {
  const inv: DnInvoice[] = [{ id: 'T1', no: 'CB/101', date: '2026-08-15', party: 'Laser Power & Infra Limited', kg: 5020, orderIds: [1] }];
  const r = matchDeliveryNote(note(), orders, [], inv, opts);
  assert.equal(r.rule, 'INVOICE');
  assert.equal(r.orderId, 1);
  // Invoice before the note or 3 % off: not used.
  assert.notEqual(matchDeliveryNote(note(), orders, [], [{ ...inv[0], date: '2026-08-01' }], opts).rule, 'INVOICE');
});

test('same party + state + item + balance: one fit links; other state / later PO never; unknown state = Fix only', () => {
  const r = matchDeliveryNote(note(), orders, [], [], opts);
  assert.equal(r.state, 'LINK');
  assert.equal(r.rule, 'ORDER');
  assert.equal(r.orderId, 1);
  const u = matchDeliveryNote(note({ partyState: null }), orders, [], [], opts);
  assert.equal(u.state, 'UNCLEAR');
  assert.deepEqual(u.candidates.map((c) => c.orderId).sort(), [1, 2]);
  // Balance too small: not a candidate.
  assert.equal(matchDeliveryNote(note({ kg: 50000 }), orders, [], [], opts).state, 'NONE');
  assert.equal(dnItemFit(['ISMC 100'], ['MS Angle 50x50x6']), 0);
});
