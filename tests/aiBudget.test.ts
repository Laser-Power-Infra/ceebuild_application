import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeLimit, threadFingerprint } from '../src/lib/ai/budget';
import { mailSkipReason } from '../src/lib/po/direction';
import { enquiryCandidate } from '../src/lib/enquiry/classify';

test('thread fingerprint changes only when a mail is added', () => {
  const a = [
    { threadId: 't1', msgCount: 3, date: '2026-11-27 10:00:00' },
    { threadId: 't2', msgCount: 1, date: '2026-11-20 09:00:00' },
  ];
  assert.equal(threadFingerprint(a), threadFingerprint([...a].reverse()));
  assert.notEqual(threadFingerprint(a), threadFingerprint([{ ...a[0], msgCount: 4, date: '2026-11-30 08:00:00' }, a[1]]));
});

test('inspection-call / packing-list mails never go to the AI', () => {
  assert.equal(mailSkipReason('Fwd: Inspection Call Letter - PO No. OZ26826-003').skip, true);
  assert.equal(mailSkipReason('Re: FW: Regs - Requesting for inspection call for 20 MT clamps for SBPDCL-RDSS').skip, true);
  assert.equal(mailSkipReason('Fwd: PO and MC Second Lot for Hardware & Structure materials - UPCL Project').skip, false);
  assert.equal(enquiryCandidate('Re: Original packing lists required vendor from Ceebuild Company Pvt. Ltd.', null, null), false);
  assert.equal(enquiryCandidate('Purchase Enquiry for GI Earthing Strips', null, null), true);
});

test('one probe mail per run while the AI is down', () => {
  assert.equal(probeLimit(true, 5), 1);
  assert.equal(probeLimit(false, 5), 5);
});
