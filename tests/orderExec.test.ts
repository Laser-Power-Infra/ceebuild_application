import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviationPoints, parseLd, proposeRow, submitProblem, type StandardDef } from '../src/lib/orderExec/contractReview';
import { actualPaymentDays, creditCheck, extensionLetterText, ldExposure, parseDays, proposeCreditLimit, ratingFor, reminderStagesDue } from '../src/lib/orderExec/ldCredit';
import { bundleTickSummary, chooseVehicle, dispatchInvoiceProblem, masterTripAmount, ownTripProblem, packagesCheck, quoteVsMaster, trackingMail, type VehicleTypeDef } from '../src/lib/orderExec/logistics';
import { bottleneckOptions, capacityLoad, daysOfCapacity, isWorkDay, processShares, sortPlan, weekStart } from '../src/lib/orderExec/capacity';
import { checklistMissing, deliveryFollowUp, indentTiles, vendorRating, categoriesOfVendor } from '../src/lib/orderExec/purchase';
import { ORDER_DRIVE_FOLDERS, isOutsideEdit, orderFolderName } from '../src/lib/orderExec/driveFolders';
import { numSetting, pendingItems, settingProblem } from '../src/lib/orderExec/settings';
import { renderLetterPdf } from '../src/lib/orderExec/deviationLetterPdf';

// Order set-up / contract review, LD & credit, logistics, master plan, purchase (spec 7C / 7D, 02-12-2026).

const std = (paramKey: string, rule: string, standardText = 'std'): StandardDef => ({ paramKey, label: paramKey, standardText, rule });

test('LD clause parsing: per week / per day / cap / basis', () => {
  assert.deepEqual(parseLd('LD @ 0.5% per week subject to maximum 10% of undelivered value'), { ratePctWeek: 0.5, maxPct: 10, basis: 'UNDELIVERED' });
  const d = parseLd('0.1% per day of contract value, max 5%');
  assert.equal(d.ratePctWeek, 0.7);
  assert.equal(d.maxPct, 5);
  assert.equal(d.basis, 'CONTRACT');
  assert.deepEqual(parseLd(''), { ratePctWeek: null, maxPct: null, basis: 'CONTRACT' });
});

test('contract review proposals: MAX, LD, forecast date, payment days, missing text', () => {
  assert.equal(proposeRow(std('pbgPct', 'MAX:10'), { values: { pbgPct: 10 } }).decision, 'ACCEPT');
  const pbg = proposeRow(std('pbgPct', 'MAX:10'), { values: { pbgPct: '15' } });
  assert.equal(pbg.decision, 'DEVIATION');
  assert.match(pbg.aiComment!, /at most 10/);
  assert.equal(proposeRow(std('ldPenalty', 'LD:0.5:5'), { values: { ldPenalty: '0.5% per week max 5% of undelivered portion' } }).decision, 'ACCEPT');
  assert.equal(proposeRow(std('ldPenalty', 'LD:0.5:5'), { values: { ldPenalty: '1% per week max 10%' } }).decision, 'DEVIATION');
  assert.equal(proposeRow(std('ldPenalty', 'LD:0.5:5'), { values: {} }).decision, 'ACCEPT');
  const date = proposeRow(std('completionDate', 'DATE_FORECAST'), { values: { completionDate: '2026-12-10' }, forecastDate: '2026-12-30' });
  assert.equal(date.decision, 'DEVIATION');
  assert.match(date.aiComment!, /2026-12-30/);
  assert.equal(proposeRow(std('completionDate', 'DATE_FORECAST'), { values: { completionDate: '2026-12-31' }, forecastDate: '2026-12-30' }).decision, 'ACCEPT');
  assert.equal(proposeRow(std('paymentTerms', 'TEXT', '100% within 45 days'), { values: { paymentTerms: '100% within 90 days' } }).decision, 'DEVIATION');
  assert.equal(proposeRow(std('paymentTerms', 'TEXT', '100% within 45 days'), { values: { paymentTerms: '100% within 30 days' } }).decision, 'ACCEPT');
  assert.equal(proposeRow(std('warranty', 'TEXT', '12 months'), { values: {} }).decision, 'DEVIATION');
});

test('contract review submit gate and deviation letter points', () => {
  assert.match(submitProblem([])!, /No review rows/);
  assert.match(submitProblem([{ label: 'PBG', decision: null, finalComment: null, aiComment: null }])!, /Decide every row/);
  assert.match(submitProblem([{ label: 'PBG', decision: 'DEVIATION', finalComment: '', aiComment: null }])!, /deviation comment/);
  assert.equal(submitProblem([{ label: 'PBG', decision: 'ACCEPT', finalComment: null, aiComment: null }]), null);
  const pts = deviationPoints([
    { label: 'PBG %', poValue: '15', decision: 'DEVIATION', finalComment: 'We request 10%.', aiComment: 'x' },
    { label: 'Warranty', poValue: null, decision: 'ACCEPT', finalComment: null, aiComment: null },
    { label: 'Other term 1', poValue: 'Site unloading by supplier', decision: 'REJECT', finalComment: null, aiComment: 'Unloading by client.' },
  ]);
  assert.equal(pts.length, 2);
  assert.equal(pts[0], 'PBG % (PO: 15): We request 10%.');
  assert.match(pts[1], /^Other term 1 .*Not acceptable\. Unloading by client\./);
});

test('LD exposure: DELAYED at >= 15 days, capped, undelivered basis, client days excluded', () => {
  const base = { contractValue: 1_000_000, undeliveredValue: 400_000, ratePctWeek: 0.5, maxPct: 5, basis: 'UNDELIVERED' as const, delayedDays: 15 };
  const a = ldExposure({ ...base, dueDate: '2026-12-01', forecastDate: '2026-12-10' });
  assert.equal(a.status, 'AT_RISK');
  assert.equal(a.weeks, 2);
  assert.equal(a.amount, 4000);
  const b = ldExposure({ ...base, dueDate: '2026-12-01', forecastDate: '2027-06-01' });
  assert.equal(b.status, 'DELAYED');
  assert.equal(b.pct, 5);
  assert.equal(b.amount, 20000);
  const c = ldExposure({ ...base, dueDate: '2026-12-01', forecastDate: '2026-12-16', clientDays: 15 });
  assert.equal(c.status, 'DELAYED');
  assert.equal(c.amount, 0);
  assert.equal(ldExposure({ ...base, dueDate: '2026-12-10', forecastDate: '2026-12-01' }).status, 'ON_TIME');
  assert.equal(ldExposure({ ...base, dueDate: null, forecastDate: '2026-12-01' }).status, 'NO_DATE');
  const letter = extensionLetterText({
    poNumber: 'P-1',
    poDate: '2026-10-01',
    client: 'X',
    dueDate: '2026-12-01',
    proposedDate: '2026-12-31',
    reasons: [
      { date: '2026-11-01', reason: 'Our machine breakdown', clientCaused: false, days: 3, evidence: null },
      { date: '2026-10-10', reason: 'Drawing approval delayed', clientCaused: true, days: 20, evidence: 'mail 10-10' },
    ],
  });
  assert.match(letter, /1\. 10-10-2026: Drawing approval delayed \(20 days\) – ref\. mail 10-10/);
  assert.match(letter, /31-12-2026/);
});

test('client credit: payment days, rating, proposed limit, checks per stage', () => {
  assert.equal(actualPaymentDays([{ invoiceDate: '2026-01-01', receiptDate: '2026-01-31', amount: 100 }, { invoiceDate: '2026-01-01', receiptDate: '2026-03-02', amount: 300 }]), 53);
  assert.equal(ratingFor(40, 45, 75), 'A');
  assert.equal(ratingFor(60, 45, 75), 'B');
  assert.equal(ratingFor(90, 45, 75), 'C');
  assert.equal(ratingFor(90, 45, 75, 'A'), 'A');
  assert.equal(ratingFor(null, 45, 75), null);
  assert.equal(proposeCreditLimit(1_200_000, 12, 2), 200000);
  const common = { amount: 500_000, outstanding: 800_000, overdueOld: 0, holdDays: 60, creditLimit: 1_000_000, rating: 'A' as const, backupApprover: 'Deepakji' };
  const acc = creditCheck({ ...common, stage: 'ACCEPTANCE' });
  assert.equal(acc.result, 'HOLD');
  assert.match(acc.approver!, /Deepakji/);
  assert.equal(creditCheck({ ...common, stage: 'ACCEPTANCE', amount: 100_000 }).result, 'OK');
  assert.equal(creditCheck({ ...common, stage: 'OFFER', amount: 1, rating: 'C' }).result, 'HOLD');
  const disp = creditCheck({ ...common, stage: 'DISPATCH', overdueOld: 50_000 });
  assert.equal(disp.result, 'HOLD');
  assert.match(disp.reasons[0], /invoice still prepared/);
  assert.equal(creditCheck({ ...common, stage: 'DISPATCH' }).result, 'OK');
});

test('collection reminders: day 0/7/15/30 + escalation Puja 30 / management 60', () => {
  assert.deepEqual(parseDays('0, 7,15,30'), [0, 7, 15, 30]);
  const s = reminderStagesDue('2026-10-01', '2026-12-05', [0, 7, 15, 30], 30, 60);
  assert.deepEqual(
    s.map((x) => [x.stage, x.escalateTo]),
    [
      ['D0', null],
      ['D7', null],
      ['D15', null],
      ['D30', 'Puja'],
      ['ESC60', 'Management'],
    ],
  );
  assert.equal(reminderStagesDue('2026-12-01', '2026-11-30', [0, 7], 30, 60).length, 0);
});

const vt = (code: string, maxMt: number, maxLengthM: number, own = false, trailer = false): VehicleTypeDef => ({ code, label: code, maxMt, maxLengthM, ownVehicle: own, isTrailer: trailer, active: true });
const TYPES = [vt('OWN', 1.5, 2.6, true), vt('T6', 6, 5.2), vt('T9', 9, 6.1), vt('T16', 16, 7.3), vt('T25', 25, 9.7), vt('TRAILER', 30, 12.2, false, true)];

test('vehicle type from weight and longest length, no trailers, own vehicle 2 trips/day', () => {
  assert.equal(chooseVehicle(1.2, 2, TYPES)!.code, 'OWN');
  assert.equal(chooseVehicle(1.2, 2, TYPES, { allowOwn: false })!.code, 'T6');
  assert.equal(chooseVehicle(1.2, 6, TYPES)!.code, 'T9');
  assert.equal(chooseVehicle(20, 6, TYPES)!.code, 'T25');
  const many = chooseVehicle(60, 9, TYPES)!;
  assert.equal(many.code, 'T25');
  assert.equal(many.count, 3);
  assert.equal(chooseVehicle(5, 11, TYPES), null);
  assert.equal(ownTripProblem(1, 2), null);
  assert.match(ownTripProblem(2, 2)!, /maximum 2 trips/);
});

test('quotes vs freight master, packages match, no dispatch without invoice, bundle ticks, tracking mail', () => {
  assert.deepEqual(quoteVsMaster(10500, 10000, 5), { variancePct: 5, flag: 'OK' });
  assert.equal(quoteVsMaster(11000, 10000, 5).flag, 'ABOVE');
  assert.equal(quoteVsMaster(11000, null, 5).flag, 'NO_MASTER');
  assert.equal(masterTripAmount({ perTrip: null, perMt: 1000 }, 9.5), 9500);
  assert.equal(packagesCheck({ invoice: 12, challan: 12, lr: 12, eway: 12 }).ok, true);
  assert.match(packagesCheck({ invoice: 12, challan: 11, lr: 12, eway: 12 }).text, /differ/);
  assert.deepEqual(packagesCheck({ invoice: 12, challan: 12, lr: null, eway: 12 }).missing, ['LR']);
  assert.match(dispatchInvoiceProblem({ invoiceNo: null, linkedInvoices: 0 })!, /No dispatch without invoice/);
  assert.equal(dispatchInvoiceProblem({ invoiceNo: 'CB/1', linkedInvoices: 0 }), null);
  const s = bundleTickSummary([{ id: 1, bundleNo: 'B1' }, { id: 2, bundleNo: 'B1' }, { id: 3, bundleNo: 'B2' }], new Set([1, 2]));
  assert.deepEqual(s, { bundles: 2, complete: 1, allTicked: false });
  const m = trackingMail({ poNumber: 'P1', consignee: null, vehicleNo: 'WB01', driverName: 'D', driverPhone: '9', transporter: 'T', lrNo: 'L', packages: 4, invoiceNo: 'I', ewayNo: 'E', dispatchDate: '2026-12-02', eta: '2026-12-05' });
  assert.match(m.subject, /dispatched – PO P1/);
  assert.match(m.body, /Packages: 4/);
});

test('master plan: priority order, capacity load by process/week, costed bottleneck options', () => {
  assert.equal(weekStart('2026-12-02'), '2026-11-30');
  const sorted = sortPlan([
    { rank: null, dueDate: '2026-12-01', po: 'B' },
    { rank: 2, dueDate: '2027-01-01', po: 'C' },
    { rank: 1, dueDate: '2027-02-01', po: 'A' },
  ]);
  assert.deepEqual(sorted.map((x) => x.po), ['A', 'C', 'B']);
  const shares = processShares([
    { kg: 600, holes: 2, notches: 0, bends: 0, welds: 0 },
    { kg: 400, holes: 0, notches: 0, bends: 1, welds: 0 },
  ]);
  assert.equal(shares.PUNCHING, 0.6);
  assert.equal(shares.BENDING, 0.4);
  const cap = { CUTTING: 1000, PUNCHING: 1000, NOTCHING: 1000, BENDING: 100, WELDING: 100 };
  // Wed 02-12: week 0 has 4 working days left (Wed–Sat), weeks 1–2 six each; spread by working days (4 / 16).
  const r = capacityLoad([{ orderId: 1, po: 'A', client: null, rank: 1, dueDate: '2026-12-14', balanceKg: 12000, shares }], cap, '2026-12-02', 4, 6);
  assert.equal(r.weeks.length, 4);
  assert.deepEqual(r.workDays, [4, 6, 6, 6]);
  assert.equal(r.cells.CUTTING[0].capacityKg, 4000);
  assert.equal(r.cells.CUTTING[0].loadKg, 3000);
  assert.equal(r.cells.CUTTING[1].loadKg, 4500);
  assert.equal(r.cells.CUTTING[0].overKg, 0);
  assert.equal(r.cells.BENDING[0].loadKg, 1200);
  assert.equal(r.cells.BENDING[0].overKg, 800);
  assert.equal(r.cells.CUTTING[3].loadKg, 0);
  assert.equal(r.backlog.CUTTING, 0);
  const opts = bottleneckOptions(1000, 100, { overtimeHoursDay: 2, overtimeCostHour: 250, shiftHours: 8, extraShiftCost: 3500, outsourceCostKg: 4, workDaysPerWeek: 6 });
  assert.equal(opts.find((o) => o.kind === 'OVERTIME')!.feasible, false);
  assert.equal(opts.find((o) => o.kind === 'EXTRA_SHIFT')!.feasible, false);
  const out = opts.find((o) => o.kind === 'OUTSOURCE')!;
  assert.equal(out.costRs, 4000);
  assert.equal(out.cheapest, true);
  const small = bottleneckOptions(100, 100, { overtimeHoursDay: 2, overtimeCostHour: 250, shiftHours: 8, extraShiftCost: 3500, outsourceCostKg: 4, workDaysPerWeek: 6 });
  assert.equal(small.find((o) => o.cheapest)!.kind, 'OUTSOURCE');
  assert.equal(small.find((o) => o.kind === 'OVERTIME')!.costRs, 2000);
});

test('master plan: overdue backlog and no due date stay out of this week (Puja 06-12-2026)', () => {
  const cap = { CUTTING: 5000, PUNCHING: 3000, NOTCHING: 0, BENDING: 1500, WELDING: 1000 };
  const orders = [
    { orderId: 1, po: 'LATE', client: null, rank: 1, dueDate: '2026-10-15', balanceKg: 300000, shares: { PUNCHING: 0.5 } },
    { orderId: 2, po: 'NODATE', client: null, rank: 2, dueDate: null, balanceKg: 20000, shares: {} },
    { orderId: 3, po: 'NEXT', client: null, rank: 3, dueDate: '2026-12-12', balanceKg: 12000, shares: {} },
  ];
  // Thursday 10-12: Thu, Fri, Sat left in week 0.
  const r = capacityLoad(orders, cap, '2026-12-10', 4, 6);
  assert.equal(r.workDays[0], 3);
  assert.equal(r.cells.CUTTING[0].capacityKg, 15000);
  assert.equal(r.cells.CUTTING[0].loadKg, 12000); // only the order due this week
  assert.equal(r.cells.CUTTING[0].overKg, 0);
  assert.equal(r.backlog.CUTTING, 300000);
  assert.equal(r.backlog.PUNCHING, 150000);
  assert.equal(r.backlogOrders, 1);
  assert.equal(r.noDue.CUTTING, 20000);
  assert.equal(r.noDueOrders, 1);
  assert.equal(daysOfCapacity(r.backlog.CUTTING, cap.CUTTING), 60);
  assert.equal(daysOfCapacity(1000, cap.NOTCHING), null);
  assert.equal(r.perOrder.find((o) => o.orderId === 1)!.bucket, 'BACKLOG');
  // Sunday 06-12: no working day left this week -> an order due today goes to next week, never a % of 0.
  const sun = capacityLoad([{ orderId: 4, po: 'TODAY', client: null, rank: 1, dueDate: '2026-12-06', balanceKg: 6000, shares: {} }], cap, '2026-12-06', 3, 6);
  assert.equal(sun.workDays[0], 0);
  assert.equal(sun.cells.CUTTING[0].loadKg, 0);
  assert.equal(sun.cells.CUTTING[1].loadKg, 6000);
  assert.equal(isWorkDay('2026-12-06', 6), false);
  assert.equal(isWorkDay('2026-12-05', 6), true);
  assert.equal(isWorkDay('2026-12-05', 5), false);
});

test('purchase: indent tiles by section, checklist, vendor rating, follow-up, categories', () => {
  const tiles = indentTiles(
    [
      { orderId: 1, sectionKey: 'ISA50X50X5', sectionLabel: 'ISA 50x50x5', requiredKg: 1000, orderedKg: 600 },
      { orderId: 2, sectionKey: 'isa50x50x5', sectionLabel: 'ISA 50x50x5', requiredKg: 500, orderedKg: 0 },
      { orderId: 2, sectionKey: 'FLAT25X3', sectionLabel: null, requiredKg: 100, orderedKg: 100 },
    ],
    new Map([['ISA50X50X5', 400]]),
  );
  const isa = tiles.find((t) => t.sectionKey === 'ISA50X50X5')!;
  assert.deepEqual([isa.requiredKg, isa.receivedKg, isa.orderedPendingKg, isa.toOrderKg, isa.orders], [1500, 400, 200, 900, 2]);
  assert.deepEqual(checklistMissing(['a', 'b'], { a: true }), ['b']);
  const r = vendorRating(
    [
      { promisedDate: '2026-11-01', receivedDate: '2026-11-02', rejectedPct: 0 },
      { promisedDate: '2026-11-01', receivedDate: '2026-11-20', rejectedPct: 2 },
      { promisedDate: '2026-11-01', receivedDate: null, rejectedPct: null },
    ],
    3,
  );
  assert.deepEqual([r.deliveries, r.onTimePct, r.avgRejectionPct, r.grade], [2, 50, 1, 'B']);
  assert.equal(deliveryFollowUp({ status: 'APPROVED', promisedDate: '2026-12-01', receivedDate: null }, '2026-12-02'), 'OVERDUE');
  assert.equal(deliveryFollowUp({ status: 'PROPOSED', promisedDate: '2026-12-01', receivedDate: null }, '2026-12-02'), null);
  assert.deepEqual(categoriesOfVendor({ vendorTypes: ['RM'], itemsSupplied: 'MS angles, bolts' }).sort(), ['FASTENER', 'RM']);
});

test('drive folders: 11 fixed, outside edits, folder name', () => {
  assert.equal(ORDER_DRIVE_FOLDERS.length, 11);
  assert.equal(new Set(ORDER_DRIVE_FOLDERS.map((f) => f.key)).size, 11);
  assert.equal(isOutsideEdit('2026-12-01T10:00:00Z', '2026-12-01T10:01:00Z'), false);
  assert.equal(isOutsideEdit('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z'), true);
  assert.equal(isOutsideEdit(null, null), false);
  assert.equal(orderFolderName({ poNumber: 'LPIL/2025-26/073', docketNo: 'CEE-000531', client: 'Lanarsy' }), 'CEE-000531 – PO LPIL-2025-26-073 – Lanarsy');
});

test('settings validation and order pending list', () => {
  assert.equal(numSetting({}, 'DELAYED_DAYS'), 15);
  assert.equal(numSetting({ DELAYED_DAYS: '20' }, 'DELAYED_DAYS'), 20);
  assert.match(settingProblem('TRACKING_MAIL_AUTO_SEND', 'yes')!, /true or false/);
  assert.equal(settingProblem('REMINDER_DAYS', '0,7,15'), null);
  assert.match(settingProblem('DELAYED_DAYS', 'x')!, /number/);
  const items = pendingItems({
    reviewStatus: 'DRAFT',
    kickoff: false,
    setupMissing: ['QAP required'],
    driveMissing: 11,
    outsideEdits: 0,
    qapRequired: true,
    qapApproved: false,
    approvalsPending: 0,
    indentsIssued: 0,
    bomPieces: 10,
    openVehicleIndents: 0,
    dispatchesWithoutInvoice: 1,
    packageMismatches: 0,
    unpaidOverdue: 2,
    creditHolds: 1,
    delay: 'DELAYED',
    delayDays: 20,
    money: false,
  });
  const keys = items.map((i) => i.key);
  assert.deepEqual(keys, ['review', 'settings', 'drive', 'qap', 'indent', 'delay', 'noinv']);
});

test('deviation letter PDF renders (no logo)', async () => {
  const bytes = await renderLetterPdf({ refNo: 'CB/CR/1', date: '2026-12-02', to: { name: 'Client', address: 'Kolkata' }, subject: 'Deviations', intro: 'We accept the PO with these deviations:', points: ['PBG 10% – ok', 'LD ≤ 5%'], closing: 'Thanks', signatory: 'Puja Agarwal', logoPng: null });
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
});
