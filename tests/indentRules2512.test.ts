import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalBlockers } from '@/lib/drawingmap/mapping';
import { moveRate } from '@/lib/finance/oldMaterial';
import { enquiryLine, linesWithoutSize } from '@/lib/purchase/section';
import { followupMail } from '@/lib/drawingmap/drawingFollowup';

const row = (markNo: string, code: string, text: string) => ({ markNo, flags: [{ code, blocking: true, text }] }) as never;

test('indent issued only after the drawing approval (Puja 25-12-2026)', () => {
  const rows = [row('A1', 'MAPPING_MISSING', 'Drawing mapping missing: no approved drawing'), row('A2', 'LENGTH_MISMATCH', 'length')];
  assert.equal(approvalBlockers(rows, [], true, false).length, 1);
  assert.equal(approvalBlockers(rows, ['DRG-1 R0'], true, false).length, 2);
  assert.deepEqual(approvalBlockers(rows, ['DRG-1 R0'], true, true), []);
  assert.deepEqual(approvalBlockers(rows, ['DRG-1 R0'], false, false), []);
  assert.deepEqual(approvalBlockers([row('B', 'MAPPING_MISSING', 'Drawing mapping missing: no production drawing')], [], true, false), []);
});

test('old material: offcut at scrap, full bar at the lower of today / old rate', () => {
  assert.equal(moveRate('OFFCUT', 30, 55, 50).rate, 30);
  assert.equal(moveRate(undefined, 30, 55, 50).rate, 30);
  assert.equal(moveRate('BAR', 30, 55, 50).rate, 50);
  assert.equal(moveRate('BAR', 30, 48, 50).rate, 48);
  assert.equal(moveRate('BAR', 30, 48, null).rate, 48);
  assert.equal(moveRate('BAR', 30, null, null).rate, null);
});

test('enquiry lines: full size + part drawing no.', () => {
  assert.deepEqual(linesWithoutSize(['ISMC 100x50 x 6,000 mm', 'GI wire mesh']), ['GI wire mesh']);
  assert.equal(enquiryLine('Flat 50x6', 'CB/1/P-3'), 'Flat 50x6 (part drawing CB/1/P-3)');
});

test('drawing mail carries the complete set (re-validation part)', () => {
  const m = followupMail({ id: 1, kind: 'NOT_AVAILABLE', poNumber: 'PO1', client: null, items: [{ drawingNo: 'D-1', item: null, marks: ['A1'], ourDrawings: ['CB/9/P-1'] }, { drawingNo: 'D-2', item: null, marks: ['B1'], purpose: 'REVALIDATE' }], files: [], pendingSince: '2026-12-25', today: '2026-12-25', reminderNo: 1 });
  assert.match(m.body, /our drawing CB\/9\/P-1 for your approval/);
  assert.match(m.body, /re-validate/);
  assert.match(m.body, /D-2 – marks B1/);
});

test('one reminder rule for all parties; club partners in the receipt plan', () => {
  assert.match(readFileSync('src/lib/orderExec/settings.ts', 'utf8'), /CLIENT_REMIND_SKIP: '',/);
  assert.match(readFileSync('src/modules/production/server/receiptPlan.ts', 'utf8'), /const partners = await clubPartners\(receiptOrders\)/);
  assert.match(readFileSync('src/lib/ui/rules.ts', 'utf8'), /\[R330\] Indent after the drawing approval/);
});
