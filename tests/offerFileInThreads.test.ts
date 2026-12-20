import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offerFileInThreads } from '@/lib/enquiry/offerQueue';

const t = (threadId: string, date: string, ...names: string[]) => ({ threadId, date, subject: 's', files: names.map((name) => ({ name })) });

test('offer PDF of the docket in a mail thread = sent', () => {
  const hit = offerFileInThreads('CEE-000531', [t('a', '2026-12-10', 'R1_CEE-000531_INDIA POWER CORPORATION LIMITED.pdf'), t('b', '2026-12-05', 'CEE-000531_INDIA POWER.pdf')]);
  assert.equal(hit?.threadId, 'b');
});
test('another docket or a longer number is not a match', () => {
  assert.equal(offerFileInThreads('CEE-000531', [t('a', '2026-12-10', 'CEE-0005310_X.pdf', 'CEE-000532_X.pdf', 'enquiry CEE-000531.pdf')]), null);
});
