import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalRefText, gatedOpen, needsFormingDefault, pickApprovedRef, planCutLength, sortForShop, type MasterRow } from '../src/lib/drawingmap/approvedRef';

const m = (id: number, rev: string, status = 'APPROVED'): MasterRow => ({ id, drawingNo: 'EPC-PD-2023-HT-011', revision: rev, status, utility: 'SBPDCL', approvalLetterNo: '2333', approvalDate: '2025-07-28' });

test('latest approved revision with its sheet', () => {
  const r = pickApprovedRef('EPC PD 2023 HT 011', [m(1, '0', 'SUPERSEDED'), m(2, '1')], [
    { id: 10, drawingNo: 'EPC-PD-2023-HT-011', revision: '0', status: 'CURRENT', orderId: null },
    { id: 11, drawingNo: 'EPC-PD-2023-HT-011', revision: '1', status: 'CURRENT', orderId: null },
  ]);
  assert.equal(r.state, 'AVAILABLE');
  assert.equal(r.revision, '1');
  assert.equal(r.fileId, 11);
  assert.equal(r.client, 'SBPDCL');
  assert.equal(approvalRefText(r), '2333 dt 28-07-2025');
});

test('master without a sheet = awaiting file; nothing = missing', () => {
  assert.equal(pickApprovedRef('EPC-PD-2023-HT-011', [m(1, '0')], []).state, 'AWAITING_FILE');
  assert.equal(pickApprovedRef('EPC-PD-2023-HT-099', [m(1, '0')], []).state, 'MISSING');
  // An older sheet than the approved master revision does not count.
  assert.equal(pickApprovedRef('EPC-PD-2023-HT-011', [m(2, '1')], [{ id: 10, drawingNo: 'EPC-PD-2023-HT-011', revision: '0', status: 'CURRENT', orderId: null }]).state, 'AWAITING_FILE');
  // Another order's file is not used.
  assert.equal(pickApprovedRef('EPC-PD-2023-HT-011', [], [{ id: 10, drawingNo: 'EPC-PD-2023-HT-011', revision: '0', status: 'CURRENT', orderId: 5 }], 6).state, 'MISSING');
});

test('needs forming default', () => {
  assert.equal(needsFormingDefault('FLAT50X6', 'FLAT 50X6', 'CLAMP'), true);
  assert.equal(needsFormingDefault('ISA75X75X6', 'L75X75X6', 'BRACING ANGLE'), false);
  assert.equal(needsFormingDefault('RB16', 'Ø16', 'Bent eye rod'), true);
  assert.equal(needsFormingDefault('ISMC100X50', null, 'TOP CHANNEL'), false);
});

test('first-off gate and cut length', () => {
  assert.equal(gatedOpen(40, { needsForming: true, verifiedBlankMm: null }, 0), 1);
  assert.equal(gatedOpen(40, { needsForming: true, verifiedBlankMm: null }, 1), 0);
  assert.equal(gatedOpen(40, { needsForming: true, verifiedBlankMm: 412 }, 1), 40);
  assert.equal(gatedOpen(40, undefined, 0), 40);
  assert.equal(planCutLength(400, { needsForming: true, verifiedBlankMm: 412 }), 412);
  assert.equal(planCutLength(400, { needsForming: false, verifiedBlankMm: 412 }), 400);
});

test('cut angle / channel marks first', () => {
  const s = sortForShop([
    { markNo: 'F1', sectionKey: 'FLAT50X6', cutPcs: 0 },
    { markNo: 'R2', sectionKey: 'ISA75X75X6', cutPcs: 0 },
    { markNo: 'R1', sectionKey: 'ISMC100X50', cutPcs: 6 },
  ]);
  assert.deepEqual(s.map((x) => x.markNo), ['R1', 'R2', 'F1']);
});

// Approved via (item) (Puja 08-12-2026): SBPDCL letter 2333 approves the item drawing CB/2025/CHN-ANG-FLT-24; the Lanarsy
// drawing nos. differ, so a row without its own sheet shows the item drawing's sheet, else the approval's Drive copy.
test('approved via (item): own sheet first, then the item drawing sheet, then the Drive copy; never a non-http link', () => {
  const ht = { ...m(5, '0'), drawingNo: 'EPC-PD-2023-HT-015', approvedVia: 'CB/2025/CHN-ANG-FLT-24' };
  const item: MasterRow = { id: 6, drawingNo: 'CB/2025/CHN-ANG-FLT-24', revision: '0', status: 'APPROVED', utility: 'SBPDCL', approvalLetterNo: 'SBPDCL letter 2333', approvalDate: '2025-07-28', fileLink: 'https://drive.google.com/file/d/x/view' };
  const itemFile = { id: 40, drawingNo: 'CB-2025-CHN-ANG-FLT-24', revision: '0', status: 'CURRENT', orderId: null };
  const viaSheet = pickApprovedRef('EPC-PD-2023-HT-015', [ht, item], [itemFile]);
  assert.equal(viaSheet.state, 'AVAILABLE');
  assert.equal(viaSheet.fileId, 40);
  assert.equal(viaSheet.via, 'CB/2025/CHN-ANG-FLT-24');
  assert.equal(viaSheet.drawingNo, 'EPC-PD-2023-HT-015');
  const drive = pickApprovedRef('EPC-PD-2023-HT-015', [ht, item], []);
  assert.equal(drive.state, 'AVAILABLE');
  assert.equal(drive.fileId, null);
  assert.match(String(drive.href), /kind=APPROVED&no=EPC-PD-2023-HT-015/);
  const own = pickApprovedRef('EPC-PD-2023-HT-015', [ht, item], [itemFile, { id: 41, drawingNo: 'EPC-PD-2023-HT-015', revision: '0', status: 'CURRENT', orderId: null }]);
  assert.equal(own.fileId, 41);
  assert.equal(own.via, undefined);
  const noLink = pickApprovedRef('EPC-PD-2023-HT-015', [{ ...ht, approvedVia: null, fileLink: 'drawings/x.pdf' }], []);
  assert.equal(noLink.state, 'AWAITING_FILE');
});
