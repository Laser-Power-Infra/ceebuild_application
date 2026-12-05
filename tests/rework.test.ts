import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RateRow } from '../src/lib/costing/calc';
import { computePoProgress, type PoProgressInput } from '../src/lib/costing/poProgress';
import { markFrom, parseReworkItems, reworkLabel, reworkNumber, reworkOperationText, reworkRouting, reworkStagesOf, totalKg } from '../src/modules/rework/types';
import { basisEml } from '../src/modules/rework/eml';

// Rework order (Puja 30-11-2026): returned items, routing, number, and the cost booked against the PARENT PO.

let id = 1;
const rate = (kind: string, value: number, unit: string, subject = 'DEFAULT'): RateRow => ({ id: id++, kind, subject, value, unit, effectiveFrom: '2026-01-01' });
const parent = (): PoProgressInput => ({
  asOf: '2026-12-01',
  rates: [rate('RM_RATE', 50, 'Rs/kg', 'ROD16'), rate('FAB_RATE', 6, 'Rs/kg', 'CH_ANG'), rate('INTEREST_PCT', 1, '%'), rate('MIN_VA_PCT', 8, '%')],
  galvanised: false,
  destState: null,
  planned: [{ sectionKey: 'ROD16', kg: 1000 }],
  plannedFallbackKg: 0,
  sectionKgm: { ROD16: 1.58 },
  receipts: [],
  stockPulls: [],
  produced: [],
  galvOut: [],
  galvIn: [],
  dispatches: [],
  invoices: [],
  fabPerKg: null,
  boPerKg: null,
  quotedVaPct: 12,
  poLines: [{ id: 1, lineNo: 1, description: 'Stay sets', unit: 'MT', qty: 1, rate: 100000, value: null, quotedVaPct: null }],
  fallbackPoValue: null,
  deliveryDue: '2026-12-31',
  paymentTermsDays: 30,
});

test('rework cost (job work, transport both ways) is booked against the parent PO and lowers its net profit', () => {
  const before = computePoProgress(parent());
  const after = computePoProgress({
    ...parent(),
    reworkCosts: [
      { ref: 'Rework RW-UA25Y-00013-1: Job work', date: '2026-12-05', amount: 23644, note: null },
      { ref: 'Rework RW-UA25Y-00013-1: Transport – return to factory', date: '2026-12-02', amount: 18000, note: null },
      { ref: 'Rework RW-UA25Y-00013-1: Transport – back to client', date: '2026-12-10', amount: 18000, note: null },
    ],
  });
  const rw = after.byCategory.find((c) => c.category === 'REWORK');
  assert.ok(rw, 'REWORK category present');
  assert.equal(rw!.toDate, 59644);
  assert.equal(after.total.costToDate - before.total.costToDate, 59644);
  assert.ok(after.total.net < before.total.net - 59644 + 1e-6, 'net falls by the cost plus its interest');
  assert.equal(after.total.revenue, before.total.revenue, 'rework bills nothing: revenue unchanged');
  assert.ok(after.items.filter((i) => i.category === 'REWORK').every((i) => i.basis === 'ACTUAL'));
  assert.ok(after.notes.some((n) => /Rework cost of Rs 59644 booked against this PO/.test(n)));
});

test('zero / negative rework entries add nothing', () => {
  const r = computePoProgress({ ...parent(), reworkCosts: [{ ref: 'x', date: '2026-12-01', amount: 0, note: null }] });
  assert.equal(r.byCategory.find((c) => c.category === 'REWORK'), undefined);
});

test('returned items: kg = nos x kg each, marks from the item name, totals (Sasaram stay sets)', () => {
  const items = parseReworkItems([
    { item: 'Stay rods', nos: '4,000', kgEach: '2.848', note: 'with 3 nuts each' },
    { item: 'Eye bolts', nos: 500, kgEach: 0.86, note: 'with 2 nuts each' },
    { item: '', nos: '' },
  ]);
  assert.deepEqual(items.map((i) => [i.markNo, i.nos, i.kg]), [['SR', 4000, 11392], ['EB', 500, 430]]);
  assert.equal(totalKg(items), 11822);
  assert.throws(() => parseReworkItems([]), /at least one/);
  assert.throws(() => parseReworkItems([{ item: 'Rod', nos: 1.5 }]), /whole number/);
  assert.throws(() => parseReworkItems([{ item: 'Rod A', nos: 1, markNo: 'R' }, { item: 'Rod B', nos: 1, markNo: 'r' }]), /used twice/);
  assert.equal(markFrom('---', 2), 'RW3');
});

test('rework routing: no cutting; threading for re-threading; numbering when nothing is named', () => {
  assert.deepEqual(reworkRouting('Re-threading to M16 x 2'), { cutOp: 'NONE', holes: 0, notches: 0, bends: 0, welds: 0, threads: 1, numbering: false });
  assert.equal(reworkRouting('re-galvanise').numbering, true);
  assert.equal(reworkRouting('weld repair').welds, 1);
});

test('number and list tag: RW-<parent PO>-n, "Rework (parent PO)"', () => {
  assert.equal(reworkNumber('UA25Y-00013', 1), 'RW-UA25Y-00013-1');
  assert.equal(reworkLabel('UA25Y-00013'), 'Rework (UA25Y-00013)');
});

test('basis .eml keeps headers and body', () => {
  const e = basisEml({ from: 'A <a@x.com>', to: 'b@y.com', date: new Date('2026-11-28T10:16:00Z'), subject: 'Re: Urgent: Thread\nMismatch', body: 'Line 1\nLine 2' });
  assert.match(e, /^From: A <a@x.com>\r\nTo: b@y.com\r\nDate: Sat, 28 Nov 2026 10:16:00 \+0000\r\nSubject: Re: Urgent: Thread Mismatch\r\n/);
  assert.match(e, /\r\n\r\nLine 1\r\nLine 2\r\n$/);
});

test('rework stages: multiple selection stored as text, read back, routing from the stages (user 05-12-2026)', () => {
  const op = reworkOperationText(['GALVANISING', 'CUTTING', 'HOLING'], 'flat 75x6 short supply');
  assert.equal(op, 'Stages: Cutting + Holing + Re-galvanising — flat 75x6 short supply');
  assert.deepEqual(reworkStagesOf(op), { stages: ['CUTTING', 'HOLING', 'GALVANISING'], detail: 'flat 75x6 short supply' });
  assert.deepEqual(reworkRouting(op), { cutOp: 'CROPPING', holes: 1, notches: 0, bends: 0, welds: 0, threads: 0, numbering: false });
  assert.equal(reworkRouting(reworkOperationText(['GALVANISING', 'INSPECTION'], '')).numbering, true);
  assert.deepEqual(reworkStagesOf('Re-threading to M16 x 2'), { stages: [], detail: 'Re-threading to M16 x 2' });
  assert.equal(reworkOperationText([], 'free text only'), 'free text only');
});
