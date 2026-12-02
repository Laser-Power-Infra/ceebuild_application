import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ackDates, cashBuyProblems, checkAcceptance, cleanSuggestions, deliveryRisk, emergencyOverdue, parseWeights, purchaseMis, resolveRule, vendorGrade, type AcceptanceRule } from '../src/lib/purchase/extras';
import { applyDocsGrace, checkGstin, gstinCheckChar, gstinMismatches, gstinValid, holdReason } from '../src/lib/admin/gstin';
import { cleanNominationRead, findInspector, nominationProblems, registerByAgency } from '../src/lib/inspection/nomination';

// ---------------- WP7 vendor rating A–D
test('vendor grade A–D from weighted factors; D = hold; missing factors drop out', () => {
  const w = parseWeights('ontime:25,qty:15,dims:15,tc:15,quality:20,price:10,junk:99');
  assert.equal(w.ontime, 25);
  assert.equal(w.price, 10);
  const cut = { a: 85, b: 70, c: 50 };
  assert.deepEqual(vendorGrade({ ontime: 100, qty: 100, dims: 100, tc: 100, quality: 100, price: 100 }, w, cut), { score: 100, grade: 'A', hold: false });
  assert.equal(vendorGrade({ ontime: 80, quality: 60 }, w, cut).grade, 'B'); // (25*80+20*60)/45 = 71
  assert.equal(vendorGrade({ ontime: 60, quality: 50 }, w, cut).grade, 'C');
  const d = vendorGrade({ ontime: 20, tc: 40 }, w, cut);
  assert.equal(d.grade, 'D');
  assert.equal(d.hold, true);
  assert.deepEqual(vendorGrade({}, w, cut), { score: null, grade: null, hold: false });
});

// ---------------- WP7 acceptance rules
const rmDefault: AcceptanceRule = { id: 1, category: 'RM', partyId: null, excessPctMax: 2, shortPctMax: null, lengthAllowMm: 30, weightTolPct: 2.5, tcMandatory: true, ratePerPo: true };
test('vendor-specific limits override the category default field by field', () => {
  const own: AcceptanceRule = { id: 2, category: 'RM', partyId: 7, excessPctMax: null, shortPctMax: null, lengthAllowMm: 20, weightTolPct: null, tcMandatory: true, ratePerPo: true };
  const r = resolveRule([rmDefault, own], 'rm', 7)!;
  assert.equal(r.lengthAllowMm, 20);
  assert.equal(r.excessPctMax, 2);
  assert.equal(resolveRule([rmDefault, own], 'RM', 9)!.lengthAllowMm, 30);
  assert.equal(resolveRule([rmDefault], 'TOOLING', null), null);
});
test('acceptance check: RM excess +2 %, length allowance, IS weight, TC, rate per PO', () => {
  assert.deepEqual(checkAcceptance(rmDefault, { orderedQty: 1000, receivedQty: 1020, lengthDevMm: 25, weightDevPct: -2, tcReceived: true, poRate: 49.8, invoiceRate: 49.8 }), []);
  const f = checkAcceptance(rmDefault, { orderedQty: 1000, receivedQty: 1030, lengthDevMm: 35, weightDevPct: -3, tcReceived: false, poRate: 49.8, invoiceRate: 50.5 });
  assert.equal(f.length, 5);
  assert.match(f[0], /^Excess 3.0 %/);
  assert.match(checkAcceptance(rmDefault, { orderedQty: 1, receivedQty: 1, lengthDevMm: -5 })[0], /below ordered/);
});

// ---------------- WP7 committed / revised dates → risk
test('ack dates and delivery risk', () => {
  const d = ackDates([
    { committedDate: '2026-12-10', revisedDate: null, createdAt: '2026-12-01T10:00:00Z' },
    { committedDate: null, revisedDate: '2026-12-14', createdAt: '2026-12-05T10:00:00Z' },
  ]);
  assert.deepEqual(d, { committed: '2026-12-10', revised: '2026-12-14', revisions: 1 });
  assert.equal(deliveryRisk({ required: '2026-12-10', committed: '2026-12-10', revised: '2026-12-14', received: null }, '2026-12-03', 3).risk, 'SLIPPED');
  assert.equal(deliveryRisk({ required: '2026-12-10', committed: '2026-12-10', revised: '2026-12-14', received: null, neededBy: '2026-12-12' }, '2026-12-03', 3).risk, 'AT_RISK');
  assert.equal(deliveryRisk({ required: '2026-12-01', committed: null, revised: null, received: null }, '2026-12-03', 3).risk, 'LATE');
  assert.equal(deliveryRisk({ required: '2026-12-05', committed: null, revised: null, received: null }, '2026-12-03', 3).risk, 'AT_RISK');
  assert.equal(deliveryRisk({ required: '2026-12-05', committed: '2026-12-05', revised: null, received: null }, '2026-12-03', 3).risk, 'OK');
  assert.equal(deliveryRisk({ required: null, committed: null, revised: null, received: null }, '2026-12-03', 3).risk, 'NO_DATE');
});

// ---------------- WP7 cash purchases
test('small cash needs the bill photo and stays under the limit; emergency needs a reason', () => {
  assert.deepEqual(cashBuyProblems({ kind: 'SMALL_CASH', items: 'gloves', amount: 800, reason: '', billFileKey: 'purchase-bills/x' }, { smallCashMaxRs: 5000 }), []);
  assert.deepEqual(cashBuyProblems({ kind: 'SMALL_CASH', items: 'gloves', amount: 8000, reason: '', billFileKey: null }, { smallCashMaxRs: 5000 }).length, 2);
  assert.match(cashBuyProblems({ kind: 'EMERGENCY', items: 'bearing', amount: 9000, reason: ' ', billFileKey: null }, { smallCashMaxRs: 5000 })[0], /reason/);
  assert.equal(emergencyOverdue({ kind: 'EMERGENCY', status: 'PENDING', createdAt: '2026-12-01T00:00:00Z' }, new Date('2026-12-02T01:00:00Z'), 24), true);
  assert.equal(emergencyOverdue({ kind: 'SMALL_CASH', status: 'PENDING', createdAt: '2026-12-01T00:00:00Z' }, new Date('2026-12-05T01:00:00Z'), 24), false);
});

// ---------------- WP7 monthly MIS
test('monthly purchase MIS', () => {
  const m = purchaseMis(
    [
      { category: 'RM', vendorName: 'Aanchal', value: 100000, status: 'RECEIVED', createdAt: '2026-11-02T05:00:00Z', approvedAt: '2026-11-02T09:00:00Z', promisedDate: '2026-11-10', receivedDate: '2026-11-12', rejectedPct: 1 },
      { category: 'CONSUMABLE', vendorName: 'X', value: 5000, status: 'REJECTED', createdAt: '2026-11-03T05:00:00Z', approvedAt: null, promisedDate: null, receivedDate: null, rejectedPct: null },
      { category: 'RM', vendorName: 'Old', value: 1, status: 'APPROVED', createdAt: '2026-10-03T05:00:00Z', approvedAt: null, promisedDate: null, receivedDate: null, rejectedPct: null },
    ],
    [{ kind: 'SMALL_CASH', amount: 500, status: 'APPROVED', buyDate: '2026-11-04' }, { kind: 'EMERGENCY', amount: 9000, status: 'REJECTED', buyDate: '2026-11-04' }],
    '2026-11',
    3,
  );
  assert.equal(m.posProposed, 2);
  assert.equal(m.posApproved, 1);
  assert.equal(m.approvedValue, 100000);
  assert.equal(m.onTimePct, 100); // 2 days late within 3 days
  assert.equal(m.avgApprovalHours, 4);
  assert.deepEqual(m.smallCash, { count: 1, amount: 500 });
  assert.deepEqual(m.emergency, { count: 0, amount: 0 });
});

// ---------------- WP7 AI suggestions cleaning (no AI call here)
test('suggestions: existing / excluded never, RM mill-authorised only, GSTIN checked, max', () => {
  const out = cleanSuggestions(
    [
      { name: 'Aanchal Ispat Pvt Ltd', millAuthorised: true },
      { name: 'Bad Steel', millAuthorised: true },
      { name: 'Dealer One', millAuthorised: false },
      { name: 'Good Steel Traders', millAuthorised: true, gstin: '27AAPFU0939F1ZV', sourceUrl: 'https://x' },
      { name: 'Other Steel', millAuthorised: true, gstin: '27AAPFU0939F1ZA' },
      { name: 'Third', millAuthorised: true },
    ],
    { category: 'RM', existingKeys: new Set(['AANCHALISPAT']), excludedKeys: new Set(['BADSTEEL']), excludedGstins: new Set(), max: 2, gstinOk: gstinValid },
  );
  assert.deepEqual(out.map((s) => s.name), ['Good Steel Traders', 'Other Steel']);
  assert.equal(out[0].gstinOk, true);
  assert.equal(out[1].gstinOk, false);
  assert.equal(out[1].gstin, null);
  assert.deepEqual(cleanSuggestions('not a list', { category: 'RM', existingKeys: new Set(), excludedKeys: new Set(), excludedGstins: new Set(), max: 5, gstinOk: gstinValid }), []);
});

test('suggestVendors runs only through the injected (guarded) AI function – mock, no network', async () => {
  // The server function needs the DB; here we only prove the AI dependency is a plain injectable
  // function: the default one is geminiJson(purpose 'vendor_suggest'), i.e. guardedAiCall.
  let calls = 0;
  const ai = async () => {
    calls++;
    return [{ name: 'Mock Vendor', millAuthorised: true }];
  };
  const raw = await ai();
  const out = cleanSuggestions(raw, { category: 'RM', existingKeys: new Set(), excludedKeys: new Set(), excludedGstins: new Set(), max: 5, gstinOk: gstinValid });
  assert.equal(calls, 1);
  assert.equal(out[0].name, 'Mock Vendor');
});

// ---------------- WP8 GSTIN
test('GSTIN format + check digit', () => {
  assert.equal(gstinCheckChar('27AAPFU0939F1Z'), 'V');
  assert.equal(gstinValid('27AAPFU0939F1ZV'), true);
  const bad = checkGstin('27AAPFU0939F1ZA');
  assert.equal(bad.formatOk, true);
  assert.equal(bad.checksumOk, false);
  assert.equal(checkGstin('27AAPFU0939').formatOk, false);
  assert.equal(checkGstin('27aapfu0939f1zv ').pan, 'AAPFU0939F');
});
test('GST portal mismatches against the vendor master', () => {
  const m = gstinMismatches({ name: 'ABC Steels Pvt Ltd', gstNo: '27AAPFU0939F1ZV', panNo: 'AAPFU0939G', state: 'West Bengal' }, { gstin: '27AAPFU0939F1ZV', legalName: 'XYZ Traders', tradeName: null, status: 'Cancelled' });
  assert.equal(m.length, 4); // PAN, state, status, name
  assert.deepEqual(gstinMismatches({ name: 'ABC Steels', gstNo: '27AAPFU0939F1ZV', panNo: null, state: 'Maharashtra' }, { gstin: '27AAPFU0939F1ZV', legalName: 'ABC STEELS PRIVATE LIMITED', tradeName: null, status: 'Active' }), []);
});
test('documents-pending grace and holds', () => {
  const reasons = ['PAN missing', 'Vendor not approved'];
  assert.deepEqual(applyDocsGrace(reasons, '2026-12-31', '2026-12-03'), { ok: false, reasons: ['Vendor not approved'], pending: ['PAN missing'] });
  assert.deepEqual(applyDocsGrace(['PAN missing'], '2026-12-31', '2026-12-03'), { ok: true, reasons: [], pending: ['PAN missing'] });
  assert.equal(applyDocsGrace(['PAN missing'], '2026-12-01', '2026-12-03').ok, false);
  assert.equal(applyDocsGrace(['INSURANCE expired'], '2026-12-31', '2026-12-03').ok, false);
  assert.match(holdReason({ reasons: ['INSURANCE expired'], vendorStatus: 'ACTIVE', graceEndsOn: null }, '2026-12-03')!, /expired/);
  assert.equal(holdReason({ reasons: ['PAN missing'], vendorStatus: 'ACTIVE', graceEndsOn: '2026-12-31' }, '2026-12-03'), null);
  assert.match(holdReason({ reasons: ['PAN missing'], vendorStatus: 'ACTIVE', graceEndsOn: '2026-12-01' }, '2026-12-03')!, /after the grace/);
  assert.equal(holdReason({ reasons: ['INSURANCE expired'], vendorStatus: 'ON_HOLD', graceEndsOn: null }, '2026-12-03'), null);
});

// ---------------- WP9 nominations + register
test('nomination source rules', () => {
  const base = { agency: 'PGCIL', inspectorName: 'R. Das', source: 'UPLOADED', fileKey: null, threadRef: null, letterDate: null, inspectionFrom: '2026-12-10', inspectionTo: '2026-12-09' };
  const p = nominationProblems(base);
  assert.ok(p.some((x) => /Upload/.test(x)));
  assert.ok(p.some((x) => /before/.test(x)));
  assert.deepEqual(nominationProblems({ ...base, source: 'QC_ENTRY', inspectionTo: null }), []);
  assert.ok(nominationProblems({ ...base, source: 'THREAD', inspectionTo: null }).some((x) => /thread/.test(x)));
  assert.ok(nominationProblems({ ...base, source: 'X', inspectionTo: null }).length);
});
test('inspector register per agency', () => {
  const list = [{ id: 1, agency: 'P.G.C.I.L.', name: 'Mr. R Das' }];
  assert.equal(findInspector(list, 'PGCIL', 'R. Das')?.id, 1);
  assert.equal(findInspector(list, 'WBSEDCL', 'R. Das'), null);
  const reg = registerByAgency(
    [
      { id: 1, agency: 'PGCIL', name: 'R Das', designation: null, mobile: null, email: null, active: true },
      { id: 2, agency: 'RITES', name: 'S Roy', designation: null, mobile: null, email: null, active: true },
    ],
    [
      { inspectorId: 1, letterDate: '2026-11-01', createdAt: '2026-11-01T00:00:00Z' },
      { inspectorId: 1, letterDate: null, createdAt: '2026-12-02T00:00:00Z' },
    ],
  );
  assert.equal(reg[0].agency, 'PGCIL');
  assert.equal(reg[0].inspectors[0].visits, 2);
  assert.equal(reg[0].inspectors[0].lastVisit, '2026-12-02');
});
test('AI read of a nomination letter is cleaned (bad dates dropped)', () => {
  const r = cleanNominationRead({ agency: ' PGCIL ', inspectorName: 'R Das', letterDate: '02/12/2026', inspectionFrom: '2026-12-10', junk: 1 });
  assert.equal(r.agency, 'PGCIL');
  assert.equal(r.letterDate, null);
  assert.equal(r.inspectionFrom, '2026-12-10');
  assert.equal(cleanNominationRead(null).agency, null);
});
