import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fyOf, markItem, planDispatchLines, type MarkBalance } from '../src/lib/dispatch/markLines';
import { deliveryChallanHtml } from '../src/lib/dispatch/challanHtml';

const mk = (p: Partial<MarkBalance> & { markNo: string }): MarkBalance => ({
  key: p.key ?? p.markNo,
  bomConfirmed: true,
  item: 'HT-022', partNo: null, section: 'ISMC 100', lengthMm: 2200, unitWtKg: 20.24, bomQty: 100, accepted: 80, dispatched: 0, balance: 100, ready: 80, hold: false, ...p,
});

test('one mark loaded, another left: only the loaded mark is a line', () => {
  const r = planDispatchLines([{ markNo: 'm1', pieces: '50' }, { markNo: '', pieces: '' }], [mk({ markNo: 'M1' }), mk({ markNo: 'M2' })]);
  assert.equal(r.error, null);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].markNo, 'M1');
  assert.equal(r.pieces, 50);
  assert.equal(r.kg, 1012);
  assert.deepEqual(r.warnings, []);
});

test('more than BOM balance is refused; more than accepted is a warning', () => {
  assert.match(planDispatchLines([{ markNo: 'M1', pieces: 31 }], [mk({ markNo: 'M1', dispatched: 70, balance: 30, ready: 10 })]).error ?? '', /more than the balance/);
  const w = planDispatchLines([{ markNo: 'M1', pieces: 20 }], [mk({ markNo: 'M1', dispatched: 70, balance: 30, ready: 10 })]);
  assert.equal(w.error, null);
  assert.match(w.warnings[0], /only 10 accepted/);
  assert.match(planDispatchLines([{ markNo: 'M1', pieces: 1 }], [mk({ markNo: 'M1', accepted: null, ready: null })]).warnings[0], /no inspection/);
});

test('unknown mark, duplicate mark, hold and bad pieces are refused', () => {
  const m = [mk({ markNo: 'M1' }), mk({ markNo: 'H1', hold: true })];
  assert.match(planDispatchLines([{ markNo: 'X9', pieces: 1 }], m).error ?? '', /not on this order/);
  assert.match(planDispatchLines([{ markNo: 'M1', pieces: 1 }, { markNo: 'm1', pieces: 2 }], m).error ?? '', /twice/);
  assert.match(planDispatchLines([{ markNo: 'H1', pieces: 1 }], m).error ?? '', /supply hold/);
  assert.match(planDispatchLines([{ markNo: 'M1', pieces: '2.5' }], m).error ?? '', /whole number/);
});

test('item of a mark and financial year', () => {
  const iom = (s: string) => s.slice(0, s.lastIndexOf('/'));
  assert.equal(markItem({ mark: 'EPC-HT-022/911', prefix: '4P', description: null, itemOfMark: iom }), 'EPC-HT-022');
  assert.equal(markItem({ mark: '4P-5', prefix: '4P', description: 'x', itemOfMark: iom }), '4P');
  assert.equal(markItem({ mark: 'C1', prefix: null, description: 'Top channel for DP structure long', itemOfMark: iom }), 'Top channel for DP');
  assert.equal(fyOf(new Date('2026-12-18T00:00:00Z')), '2026-27');
  assert.equal(fyOf(new Date('2027-03-31T00:00:00Z')), '2026-27');
  assert.equal(fyOf(new Date('2027-04-01T00:00:00Z')), '2027-28');
});

test('challan groups marks under items, escapes text, no amounts', () => {
  const html = deliveryChallanHtml({
    company: 'CEEBUILD', companyAddress: 'Howrah', companyEmail: 'a@b', challanNo: 'DC/2026-27/0001', date: '18-12-2026', buyer: 'Laser Power & Infra Limited', buyerGstin: null,
    poNumber: 'NC26Y-00008', poDate: null, project: null, deliveryAddress: '<b>x</b>', diNo: null, vehicleNo: 'WB11A1234', lrNo: null, invoiceNo: null, ewayBillNo: null, kantaNetKg: 1010,
    pieces: 50, wtKg: 1012, remarks: null,
    lines: [{ item: 'HT-022', markNo: 'M1', partNo: null, section: 'ISMC 100', lengthMm: 2200, pieces: 50, unitWtKg: 20.24, wtKg: 1012 }],
  });
  assert.match(html, /DC\/2026-27\/0001/);
  assert.match(html, /Item: HT-022/);
  assert.match(html, /Laser Power &amp; Infra Limited/);
  assert.ok(!html.includes('<b>x</b>'));
  assert.ok(!/₹|\bRs\b|\brate\b|amount/i.test(html));
});

test('draft BOM: over balance is a warning; same mark two sections picked by key', () => {
  const m = [mk({ markNo: 'GI-PIPE-150', bomQty: 1, balance: 1, bomConfirmed: false }), mk({ markNo: 'GI-FLAT', key: 'GI-FLAT · FLAT 35X6' }), mk({ markNo: 'GI-FLAT', key: 'GI-FLAT · FLAT 25X6' })];
  const r = planDispatchLines([{ markNo: 'GI-PIPE-150', pieces: 240 }, { markNo: 'GI-FLAT · FLAT 35X6', pieces: 60 }, { markNo: 'GI-FLAT · FLAT 25X6', pieces: 2 }], m);
  assert.equal(r.error, null);
  assert.equal(r.lines.length, 3);
  assert.match(r.warnings.join(' '), /BOM is still a draft/);
  assert.equal(r.lines[1].markNo, 'GI-FLAT');
});
