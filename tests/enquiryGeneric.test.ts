import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(p, 'utf8');

describe('Enquiry intake – no limit, generic item (Puja 25-12-2026)', () => {
  it('enquiry-mails route has no cap', () => {
    assert.match(src('src/app/api/n8n/enquiry-mails/route.ts'), /const limit = Number\.MAX_SAFE_INTEGER/);
  });
  it('generic item gives a docket line and a BOM request', () => {
    const s = src('src/modules/enquiry/server/intake.ts');
    assert.match(s, /export function genericItemFromMail/);
    assert.match(s, /requestBomForGenericEnquiry\(intakeId, out\.docketNo, generic\.description\)/);
    assert.match(src('src/modules/enquiry/server/bomRequest.ts'), /offerAutoSendOn/);
  });
});

import { enquiryKind, kindRank } from '../src/lib/enquiry/priority';
describe('Enquiry priority by kind (Puja 25-12-2026)', () => {
  it('direct tender > purchase > tender > other', () => {
    assert.equal(enquiryKind('Pur Enq for GI Strip - PVVNL'), 'PURCHASE');
    assert.equal(enquiryKind('Tender Enquiry for Earthmat'), 'TENDER');
    assert.equal(enquiryKind('Budgetary offer for structures'), 'OTHER');
    assert.equal(enquiryKind('NIT for 33kV structures', '', 'ee@wbsedcl.gov.in'), 'DIRECT_TENDER');
    assert.equal(enquiryKind('Tender for fencing', 'EMD Rs 50,000, bid on GeM portal'), 'DIRECT_TENDER');
    const s = {};
    assert.ok(kindRank('DIRECT_TENDER', s) < kindRank('PURCHASE', s));
    assert.ok(kindRank('PURCHASE', s) < kindRank('TENDER', s));
    assert.ok(kindRank('TENDER', s) < kindRank('OTHER', s));
  });
});

describe('BOM request goes as a reply in the party thread (Puja 25-12-2026)', () => {
  it('sends threadId of the enquiry thread to the mailbox it came to; drawing reminders reply in their thread', () => {
    const b = src('src/modules/enquiry/server/bomRequest.ts');
    assert.match(b, /threadId: th\?\.threadId/);
    assert.match(b, /'ceebuild-send-mail' : 'ceebuild-send-mail-laser'/);
    assert.match(src('src/modules/drawingmap/server/drawingFollowups.ts'), /threadId: m\.threadId/);
  });
});
