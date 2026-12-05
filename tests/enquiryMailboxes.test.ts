import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameEnquiryMail, subjectKey, threadRefFor, messageIdKey } from '../src/lib/enquiry/mailboxes';
import { isStandardsFor, specAttached } from '../src/lib/enquiry/isBasis';

test('thread refs per mailbox (Ceebuild keeps the old form)', () => {
  assert.equal(threadRefFor('ceebuild', 'abc123'), 'thread:abc123');
  assert.equal(threadRefFor('puja', 'abc123'), 'puja:thread:abc123');
});

test('subject key strips RE / FW prefixes and punctuation', () => {
  assert.equal(subjectKey('Fwd: RE: Enquiry for 11 kV V-cross arm – SBPDCL'), subjectKey('Enquiry for 11kV V cross arm SBPDCL'));
  assert.equal(subjectKey('Re: hi'), null); // too short to match on
});

test('same enquiry in both mailboxes = recorded once', () => {
  const d = (s: string) => new Date(`${s}T10:00:00Z`);
  const a = { mailbox: 'ceebuild', messageId: messageIdKey('<CAB123@mail.gmail.com>'), subjectKey: subjectKey('RFQ GI fencing APDCL'), mailDate: d('2026-12-01') };
  assert.equal(sameEnquiryMail(a, { mailbox: 'puja', messageId: 'cab123@mail.gmail.com', subjectKey: null, mailDate: null }), true);
  assert.equal(sameEnquiryMail(a, { mailbox: 'puja', messageId: 'other@x', subjectKey: subjectKey('RFQ GI fencing APDCL'), mailDate: d('2026-12-02') }), false); // ids differ
  assert.equal(sameEnquiryMail({ ...a, messageId: null }, { mailbox: 'puja', messageId: null, subjectKey: subjectKey('FW: RFQ GI fencing APDCL'), mailDate: d('2026-12-03') }), true);
  assert.equal(sameEnquiryMail({ ...a, messageId: null }, { mailbox: 'puja', messageId: null, subjectKey: subjectKey('RFQ GI fencing APDCL'), mailDate: d('2026-12-09') }), false); // > 3 days
});

test('spec attached / IS standards for a line', () => {
  assert.equal(specAttached([{ type: 'BOQ' }, { type: 'OTHER' }]), false);
  assert.equal(specAttached([{ type: 'BOQ' }, { type: 'GTP' }]), true);
  const s = isStandardsFor('GI V-cross arm ISMC 100x50, 11 kV', 'GALVANISED');
  assert.ok(s.some((x) => x.startsWith('IS 808')));
  assert.ok(s.some((x) => x.startsWith('IS 4759')));
  assert.ok(!isStandardsFor('MS black angle 50x50x6', 'MS').some((x) => x.startsWith('IS 4759')));
});
