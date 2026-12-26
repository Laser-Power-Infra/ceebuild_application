import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decideChangeOutcome, offerValidTill, offerValidityDays, validityTermText } from '../src/lib/offer/offerRules';
import { checkRegularQuote, isStale, matchItem, regularEnquiryMail } from '../src/lib/costing/regularItems';

const src = (p: string) => fs.readFileSync(p, 'utf8');

test('offer validity is never more than 7 days', () => {
  assert.equal(offerValidityDays('7'), 7);
  assert.equal(offerValidityDays('15'), 7);
  assert.equal(offerValidityDays('5'), 5);
  assert.equal(offerValidityDays(''), 7);
  assert.equal(offerValidTill(new Date('2026-12-25T06:00:00Z'), 7), '2027-01-01');
  assert.match(validityTermText(7), /7 days/);
});

test('our-side BOM change outcome', () => {
  assert.equal(decideChangeOutcome({ vaPct: 10, vaWithSavingsPct: null, minVaPct: 8, offerValid: true }), 'UNCHANGED');
  assert.equal(decideChangeOutcome({ vaPct: 6, vaWithSavingsPct: 9, minVaPct: 8, offerValid: true }), 'KEPT_WITH_SAVINGS');
  assert.equal(decideChangeOutcome({ vaPct: 6, vaWithSavingsPct: 7, minVaPct: 8, offerValid: true }), 'APPROVAL');
  assert.equal(decideChangeOutcome({ vaPct: 6, vaWithSavingsPct: null, minVaPct: 8, offerValid: false }), 'EXPIRED');
});

test('regular items: stale, mail without client names, reply check', () => {
  assert.equal(isStale(null, '2026-12-25', 30), true);
  assert.equal(isStale('2026-12-01', '2026-12-25', 30), false);
  assert.equal(isStale('2026-11-01', '2026-12-25', 30), true);
  const items = [{ itemKey: 'DANGER_PLATE', label: 'Danger plate', spec: null, unit: 'no', rateKind: 'BOUGHT_OUT' }];
  const m = regularEnquiryMail({ id: 9, items, date: '25-12-2026', replyDays: 3 });
  assert.match(m.subject, /\[CB-RATE-9\]/);
  assert.match(m.body, /Danger plate/);
  assert.equal(matchItem('danger plate 11kv', items)?.itemKey, 'DANGER_PLATE');
  assert.deepEqual(checkRegularQuote({ rate: 118, gst: 'included' }, 100, { maxMovePct: 10, minValidityDays: 3 }).rate, 100);
  assert.equal(checkRegularQuote({ rate: 150 }, 100, { maxMovePct: 10, minValidityDays: 3 }).ok, false);
  assert.equal(checkRegularQuote({ rate: 0 }, 100, { maxMovePct: 10, minValidityDays: 3 }).ok, false);
});

test('approvals relay and gates are wired', () => {
  assert.match(src('src/modules/controls/server/approvalQueue.ts'), /parseRelayApprover\(t\.approverName\)/);
  assert.match(src('src/app/actions/controls.ts'), /onBehalf'\) !== 'PUJA'/);
  assert.match(src('src/modules/bomCheck/server/run.ts'), /offerChangeGate\(docketId, run\.id/);
  assert.match(src('src/modules/scheduler/server/jobs.ts'), /'puja-approval-relay'/);
  assert.match(src('src/modules/costing/server/rmEnquiry.ts'), /REGULAR_ITEMS/);
});
