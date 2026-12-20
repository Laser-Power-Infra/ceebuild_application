import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameMailAsDocket } from '@/lib/enquiry/mailboxes';

const on = [{ sender: 'Dipjoy Saha <dipjoy@laserpowerinfra.com>', subject: 'Purchase enquiry for supply of GI line Structural Items as per TS & approved drawings' }];

test('same sender + same subject (Re: ignored) = same docket', () => {
  assert.equal(sameMailAsDocket({ sender: 'dipjoy@laserpowerinfra.com', subject: 'Re: Purchase enquiry for supply of GI line Structural Items as per TS & approved drawings', kind: 'ENQUIRY' }, on), true);
});
test('another sender of the same company: new enquiry = own docket, clarification = same docket', () => {
  const m = { sender: 'Bivas <bivas@laserpowerinfra.com>', subject: 'Fwd: Purchase enquiry for supply of GI line Structural Items as per TS & approved drawings' };
  assert.equal(sameMailAsDocket({ ...m, kind: 'ENQUIRY' }, on), false);
  assert.equal(sameMailAsDocket({ ...m, kind: 'CLARIFICATION' }, on), true);
});
test('same party, different subject = own docket', () => {
  assert.equal(sameMailAsDocket({ sender: 'dipjoy@laserpowerinfra.com', subject: 'Purchase enquiry for GI earthing strip – APDCL', kind: 'ENQUIRY' }, on), false);
});
