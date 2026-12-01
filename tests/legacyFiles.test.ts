import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFile, driveFileId, legacyKey, legacyType, parseDriveConfirm, saveAsName } from '../src/lib/legacyFiles';

test('legacy type from the workbook Type column', () => {
  assert.equal(legacyType('Drawing'), 'DRAWING');
  assert.equal(legacyType('Job card (Print Button)'), 'JOB_CARD');
  assert.equal(legacyType('Other'), null);
});

test('save-as name: given, else project + legacy id; safe for a key', () => {
  assert.equal(saveAsName('AIIB_NAGAON_A_LOT_I_SC-1_1972', 'AIIB - NAGAON A - LOT I', 'DRAWING', '1972'), 'AIIB_NAGAON_A_LOT_I_SC-1_1972');
  assert.equal(saveAsName('', 'BADARPUR RDSS PROJECT -PKG-2', 'DRAWING', '1043'), 'BADARPUR_RDSS_PROJECT_-PKG-2_1043');
  assert.equal(saveAsName('', null, 'JOB_CARD', 'CPL0000002@1'), 'JOBCARD_CPL0000002_1');
  assert.equal(legacyKey('JOB_CARD', 'JOBCARD_CPL0000002_1', 'pdf'), 'legacy/jobcards/JOBCARD_CPL0000002_1.pdf');
  assert.equal(legacyKey('DRAWING', 'X', 'png'), 'legacy/drawings/X.png');
});

test('Drive file id from view / open links, null for other hosts', () => {
  assert.equal(driveFileId('https://drive.google.com/file/d/1rLynzVZWr7pc4FUU5Dn2reIyC6ySJeGi/view?usp=drivesdk'), '1rLynzVZWr7pc4FUU5Dn2reIyC6ySJeGi');
  assert.equal(driveFileId('https://drive.google.com/open?id=abcDEF123456'), 'abcDEF123456');
  assert.equal(driveFileId('https://app.workongrid.com/object-storage/object/01a20df2'), null);
});

test('Drive virus-scan confirm page → download URL', () => {
  const html = '<form id="download-form" action="https://drive.usercontent.google.com/download" method="get"><input type="submit"/><input type="hidden" name="id" value="ID1"><input type="hidden" name="export" value="download"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="u-1"></form>';
  assert.equal(parseDriveConfirm(html, 'ID1'), 'https://drive.usercontent.google.com/download?id=ID1&export=download&confirm=t&uuid=u-1');
  assert.equal(parseDriveConfirm('<a href="/uc?export=download&amp;confirm=AbC&amp;id=ID2">Download anyway</a>', 'ID2'), 'https://drive.google.com/uc?export=download&confirm=AbC&id=ID2');
  assert.equal(parseDriveConfirm('<html>nothing</html>', 'x'), null);
});

test('file type from magic bytes, then file name, then content type', () => {
  assert.deepEqual(detectFile(Buffer.from('%PDF-1.5\n'), 'application/octet-stream'), { ext: 'pdf', contentType: 'application/pdf' });
  assert.deepEqual(detectFile(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]), 'image/png; charset=UTF-8'), { ext: 'png', contentType: 'image/png' });
  assert.deepEqual(detectFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), ''), { ext: 'jpg', contentType: 'image/jpeg' });
  assert.deepEqual(detectFile(Buffer.from('BM....'), ''), { ext: 'bmp', contentType: 'image/bmp' });
  assert.equal(detectFile(Buffer.from('PK\u0003\u0004'), 'application/octet-stream', 'attachment; filename="a.xlsx"').ext, 'xlsx');
  assert.equal(detectFile(Buffer.from('????'), 'application/octet-stream').ext, 'bin');
});
