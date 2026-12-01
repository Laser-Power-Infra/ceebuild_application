import { test } from 'node:test';
import assert from 'node:assert/strict';
import { d20Debit, reminderDue, runReceiptChecks, vendorScore, worstDecision, type CheckConfig, type LotIn, type PoLineIn } from '../src/lib/vendor/checks';
import { leaksIn, renderNoticeEmail, renderWhatsApp, type NoticeFacts } from '../src/lib/vendor/messages';

const cfg: CheckConfig = { tolPlusMm: 30, qtyTolPct: 2, underweightPct: 2, scrapRate: 30, stdKgPerM: { FLAT200X8: 12.56, ISMC100X50: 9.56 } };
const line = (o: Partial<PoLineIn> = {}): PoLineIn => ({ id: 1, sectionKey: 'FLAT200X8', sectionLabel: 'FLAT 200x8', lengthMm: 468, orderedNos: 44, kgPerM: 12.56, ratePerKg: 70, deliveryDate: null, receivedBeforeNos: 0, receivedBeforeKg: 0, ...o });
const lot = (o: Partial<LotIn> = {}): LotIn => ({ id: 10, sectionKey: 'FLAT200X8', sectionLabel: 'FLAT 200x8', orderedLengthMm: 468, measuredLengthMm: 480, nos: 44, wtKg: null, indentLineId: null, mappingDecision: 'ACCEPTED', mappingDebit: null, ...o });
const rc = { date: '2026-12-02', millTc: true, invoiceRate: null as number | null };
const codes = (items: { code: string }[]) => items.map((i) => i.code).sort();

test('receipt within ordered + agreed tolerance, qty and TC fine: no discrepancy', () => {
  assert.deepEqual(runReceiptChecks(rc, [lot()], [line()], cfg), []);
});

test('check 1: any length below ordered rejects the whole size lot', () => {
  const items = runReceiptChecks(rc, [lot({ measuredLengthMm: 467, mappingDecision: 'REJECTED' })], [line()], cfg);
  assert.deepEqual(codes(items), ['LENGTH_SHORT']);
  assert.equal(items[0].decision, 'REJECTED');
  assert.equal(items[0].receivedQty, 44); // the whole lot, never single bars
});

test('check 1: a short lot re-planned within the 2 % scrap rule stays accepted with its debit', () => {
  const items = runReceiptChecks(rc, [lot({ measuredLengthMm: 460, mappingDecision: 'ACCEPTED_REPLANNED', mappingDebit: 123.4 })], [line()], cfg);
  assert.equal(items[0].decision, 'ACCEPTED_DEBIT');
  assert.equal(items[0].debit, 123.4);
});

test('check 2: above ordered + vendor tolerance -> accepted with D20 debit', () => {
  const ok = runReceiptChecks(rc, [lot({ measuredLengthMm: 498 })], [line()], cfg);
  assert.deepEqual(ok, []);
  const items = runReceiptChecks({ ...rc, invoiceRate: 72 }, [lot({ measuredLengthMm: 510 })], [line()], cfg);
  assert.deepEqual(codes(items), ['LENGTH_EXCESS']);
  // 42 mm x 44 x 12.56 = 23.211 kg x Rs 30 = 696.33 + Rs 2 x (0.51 x 44 x 12.56 = 281.846 kg) = 563.69
  assert.equal(items[0].debit, 1260.02);
  assert.equal(items[0].decision, 'ACCEPTED_DEBIT');
});

test('check 3: a length not on the PO is held', () => {
  const items = runReceiptChecks(rc, [lot({ orderedLengthMm: 500, measuredLengthMm: 500 })], [line()], cfg);
  assert.deepEqual(codes(items), ['LENGTH_UNORDERED']);
  assert.equal(items[0].decision, 'ON_HOLD');
});

test('check 4: qty more than 2 % over the PO line, or short once the line is due', () => {
  assert.deepEqual(codes(runReceiptChecks(rc, [lot({ nos: 46 })], [line()], cfg)), ['QTY']);
  assert.deepEqual(runReceiptChecks(rc, [lot({ nos: 44 })], [line({ receivedBeforeNos: 0 })], cfg), []);
  // short before the delivery date = part delivery, no flag; on / after it = short
  assert.deepEqual(runReceiptChecks(rc, [lot({ nos: 20 })], [line({ deliveryDate: '2026-12-10' })], cfg), []);
  const short = runReceiptChecks(rc, [lot({ nos: 20 })], [line({ deliveryDate: '2026-12-01' })], cfg);
  assert.deepEqual(codes(short), ['QTY']);
  assert.match(short[0].discrepancy, /^short/);
  // cumulative with earlier receipts
  assert.deepEqual(codes(runReceiptChecks(rc, [lot({ nos: 10 })], [line({ receivedBeforeNos: 40 })], cfg)), ['QTY']);
});

test('check 5: a section / thickness not on the PO is rejected', () => {
  const items = runReceiptChecks(rc, [lot({ sectionKey: 'FLAT200X10', sectionLabel: 'FLAT 200x10' })], [line()], cfg);
  assert.deepEqual(codes(items), ['SECTION']);
  assert.equal(items[0].decision, 'REJECTED');
  const chosen = runReceiptChecks(rc, [lot({ sectionKey: 'FLAT200X10', sectionLabel: 'FLAT 200x10', indentLineId: 1 })], [line()], cfg);
  assert.deepEqual(codes(chosen), ['SECTION']);
});

test('check 6: kg/m more than 2 % below the IS weight', () => {
  const std = 0.48 * 44 * 12.56; // 265.27 kg
  assert.deepEqual(runReceiptChecks(rc, [lot({ wtKg: Math.round(std * 0.985) })], [line()], cfg), []);
  const items = runReceiptChecks(rc, [lot({ wtKg: Math.round(std * 0.95) })], [line()], cfg);
  assert.deepEqual(codes(items), ['UNDERWEIGHT']);
});

test('check 7: no mill TC', () => {
  assert.deepEqual(codes(runReceiptChecks({ ...rc, millTc: false }, [lot()], [line()], cfg)), ['NO_MILL_TC']);
});

test('D20 debit: excess length x kg/m x scrap rate + rate difference x kg', () => {
  assert.deepEqual(d20Debit({ excessMm: 50, nos: 100, kgPerM: 9.56, scrapRate: 30, rateDiff: 0, kg: 0 }).amount, 1434); // 0.05 x 100 x 9.56 = 47.8 kg x 30
  assert.equal(d20Debit({ excessMm: 0, nos: 10, kgPerM: 9.56, scrapRate: 30, rateDiff: 1.5, kg: 500 }).amount, 750);
  assert.equal(d20Debit({ excessMm: 0, nos: 10, kgPerM: 9.56, scrapRate: 30, rateDiff: -2, kg: 500 }).amount, 0); // a lower invoice rate is no debit
  assert.equal(worstDecision(['ACCEPTED_DEBIT', 'ON_HOLD']), 'ON_HOLD');
  assert.equal(worstDecision(['ON_HOLD', 'REJECTED']), 'REJECTED');
});

const facts: NoticeFacts = {
  noticeNo: 'VN-00012',
  company: 'Ceebuild Company Private Limited',
  vendorName: 'Bineet Enterprise',
  poNo: 'CB/PO/118',
  poDate: '2026-11-30',
  grnNo: 'GRN-7',
  grnDate: '2026-12-02',
  vehicleNo: 'WB11D1234',
  invoiceNo: null,
  items: [{ code: 'LENGTH_SHORT', section: 'FLAT 200x8', orderedLengthMm: 468, orderedQty: 44, receivedLengthMm: 460, receivedQty: 44, orderedKg: null, receivedKg: 254, discrepancy: '−8 mm on 44 nos', decision: 'REJECTED', debit: 0, debitWorking: null }],
  decision: 'REJECTED',
  debitTotal: 0,
  photoUrls: [],
  ackUrl: 'https://ceebuild.example/vendor-ack/tok',
};

test('vendor messages carry PO, GRN, vehicle, discrepancy, decision, link – and no client / project name', () => {
  const m = renderNoticeEmail(facts);
  for (const s of ['CB/PO/118', '30-11-2026', 'GRN-7', '02-12-2026', 'WB11D1234', '468 mm', '460 mm', 'Rejected – whole size lot', 'https://ceebuild.example/vendor-ack/tok']) assert.ok(m.text.includes(s), s);
  const wa = renderWhatsApp(facts);
  assert.equal(wa.params.length, 8);
  const forbidden = ['LCC Engineering Pvt Ltd', 'Laser Power & Infra Limited', 'Chelligada', '42008150'];
  assert.deepEqual(leaksIn([m.subject, m.text, wa.preview], forbidden), []);
  assert.deepEqual(leaksIn([m.text + ' for LCC Engineering Pvt Ltd'], forbidden), ['LCC Engineering Pvt Ltd']);
  assert.ok(renderNoticeEmail(facts, 'REMINDER', 1).subject.startsWith('Reminder 1:'));
});

test('24 h reminder: only open, unacknowledged notices; first reminder flags the GM', () => {
  const created = new Date('2026-12-02T10:00:00Z');
  const n = { status: 'OPEN', ackAt: null, createdAt: created, lastReminderAt: null, reminders: 0 };
  assert.equal(reminderDue(n, new Date('2026-12-03T09:00:00Z'), 24).due, false);
  assert.deepEqual(reminderDue(n, new Date('2026-12-03T10:00:00Z'), 24), { due: true, reminderNo: 1, flag: true });
  const after1 = { ...n, reminders: 1, lastReminderAt: new Date('2026-12-03T10:00:00Z') };
  assert.equal(reminderDue(after1, new Date('2026-12-04T09:00:00Z'), 24).due, false);
  assert.deepEqual(reminderDue(after1, new Date('2026-12-04T10:30:00Z'), 24), { due: true, reminderNo: 2, flag: false });
  assert.equal(reminderDue({ ...n, ackAt: new Date() }, new Date('2026-12-09T00:00:00Z'), 24).due, false);
  assert.equal(reminderDue({ ...n, status: 'CLOSED' }, new Date('2026-12-09T00:00:00Z'), 24).due, false);
});

test('vendor score: 100 for a clean vendor, lower for discrepancies, rejections, delay and slow replies', () => {
  const w = { discrepancyPct: 0.4, rejectedLotPct: 0.3, delayDays: 20, delayCapDays: 30, responseHours: 10, responseCapHours: 72 };
  assert.equal(vendorScore({ receipts: 0, receiptsWithDiscrepancy: 0, lots: 0, lotsRejected: 0, avgDelayDays: null, debitValue: 0, avgResponseHours: null }, w), null);
  assert.equal(vendorScore({ receipts: 10, receiptsWithDiscrepancy: 0, lots: 30, lotsRejected: 0, avgDelayDays: 0, debitValue: 0, avgResponseHours: null }, w), 100);
  assert.equal(vendorScore({ receipts: 10, receiptsWithDiscrepancy: 5, lots: 20, lotsRejected: 2, avgDelayDays: 15, debitValue: 0, avgResponseHours: 36 }, w), 62); // 100-20-3-10-5
});
