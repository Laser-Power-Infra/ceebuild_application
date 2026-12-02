import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AD_DRIVE_CALLBACK,
  AD_DRIVE_WEBHOOK,
  adDriveRequest,
  adMailBody,
  adMailSubject,
  defaultRecipients,
  driveIdFromUrl,
  mailDecision,
  missingFiles,
  parseDriveResult,
  requestDriveUpload,
  splitMails,
  subFolderName,
  type ShareFileIn,
} from '../src/lib/assembly/driveShare';

// WP4: ADs to Drive through the n8n "order-drive-upload" webhook (mocked here) + link mail on the thread.

const files: ShareFileIn[] = [
  { fileId: 11, variant: 'FULL', docNo: 'CB/CEE-000523/AD-4P', rev: 'R0', title: 'Assembly drawing 4P', fileName: 'AD-4P_R0.pdf', sizeBytes: 9_000_000 },
  { fileId: 12, variant: 'LITE', docNo: 'CB/CEE-000523/AD-4P', rev: 'R0', title: 'Assembly drawing 4P', fileName: 'AD-4P_R0_compressed.pdf', sizeBytes: 2_100_000 },
];
const payload = () =>
  adDriveRequest({ requestId: 7, orderId: 5, poNumber: '42008150', docketNo: 'CEE-000523', client: 'LCC', parentFolderId: null, parentName: 'CEE-000523 – PO 42008150', subFolderName: 'AD Rev R0 – 03-12-2026', appBaseUrl: 'https://ceebuild.example/', files });

test('webhook payload: folder 04, anyone-with-link editor, download links with the n8n route', () => {
  const p = payload();
  assert.equal(p.folder.key, '04_PROD_DRG');
  assert.deepEqual(p.share, { type: 'anyone', role: 'writer', allowDownload: true });
  assert.equal(p.callback, AD_DRIVE_CALLBACK);
  assert.equal(p.files[1].download, 'https://ceebuild.example/api/n8n/drawing-file?id=12');
  assert.equal(p.files[1].variant, 'LITE');
});

test('mocked webhook: synchronous result is parsed; accepted-only reply waits for the callback', async () => {
  const calls: { path: string; payload: unknown }[] = [];
  const sync = async (path: string, p: unknown) => {
    calls.push({ path, payload: p });
    return { ok: true, folderUrl: 'https://drive.google.com/drive/folders/1FolderAbcdefghij', files: [{ fileId: 11, driveFileId: '13iOGRAYQkUa4d6m' }, { fileId: 12, url: 'https://drive.google.com/file/d/1tuTJSsPJLzVLay79/view' }] };
  };
  const r = await requestDriveUpload(sync, payload());
  assert.equal(calls[0].path, AD_DRIVE_WEBHOOK);
  assert.equal(r.result?.requestId, 7);
  assert.equal(r.result?.folderId, '1FolderAbcdefghij');
  assert.equal(r.result?.files[0].url, 'https://drive.google.com/file/d/13iOGRAYQkUa4d6m/view?usp=sharing');
  assert.equal(r.result?.files[1].driveFileId, '1tuTJSsPJLzVLay79');
  assert.deepEqual(missingFiles(files, r.result!.files), []);

  const accepted = await requestDriveUpload(async () => ({ accepted: true }), payload());
  assert.equal(accepted.result, null);

  const failed = await requestDriveUpload(async () => ({ ok: false, error: 'quota' }), payload());
  assert.equal(failed.result?.error, 'quota');

  await assert.rejects(requestDriveUpload(async () => Promise.reject(new Error('n8n down')), payload()), /n8n down/);
});

test('missing files are reported', () => {
  assert.deepEqual(missingFiles(files, [{ fileId: 11, driveFileId: 'x', url: 'u' }]), ['AD-4P_R0_compressed.pdf']);
  assert.equal(driveIdFromUrl('https://drive.google.com/open?id=1qnTFgA4SeUh_TCv'), '1qnTFgA4SeUh_TCv');
  assert.equal(driveIdFromUrl('not a link'), null);
});

test('mail: reply subject on the thread, links + disclaimers in the body', () => {
  assert.equal(adMailSubject('PO 42008150 drawings', { poNumber: '42008150', client: 'LCC' }), 'Re: PO 42008150 drawings');
  assert.equal(adMailSubject('RE: x', { poNumber: '1', client: null }), 'RE: x');
  assert.match(adMailSubject(null, { poNumber: '42008150', client: 'LCC' }), /Assembly drawings for approval – PO 42008150/);
  const body = adMailBody({ poNumber: '42008150', docketNo: 'CEE-000523' }, 'https://drive/f', [
    { docNo: 'CB/CEE-000523/AD-LA', rev: 'R0', title: 'Assembly drawing LA', url: 'https://d/1', liteUrl: 'https://d/2', liteSizeBytes: 2_097_152, disclaimers: ['plate item 21 not in BOM'] },
  ]);
  assert.match(body, /CB\/CEE-000523\/AD-LA Rev R0/);
  assert.match(body, /Compressed copy \(2\.0 MB\): https:\/\/d\/2/);
  assert.match(body, /DISCLAIMER: plate item 21/);
  assert.match(body, /Drive folder, download allowed\): https:\/\/drive\/f/);
});

test('auto-send default OFF = draft; ON sends only with thread, To and no mail guard', () => {
  const base = { autoSend: false, threadId: 't1', to: ['a@client.in'], mailGuard: null };
  assert.deepEqual([mailDecision(base).status, mailDecision(base).send], ['DRAFT', false]);
  assert.equal(mailDecision({ ...base, autoSend: true }).send, true);
  assert.equal(mailDecision({ ...base, autoSend: true, threadId: null }).send, false);
  assert.equal(mailDecision({ ...base, autoSend: true, to: [] }).send, false);
  assert.equal(mailDecision({ ...base, autoSend: true, mailGuard: 'test run – mail blocked' }).send, false);
});

test('recipients from the thread without our own addresses', () => {
  assert.deepEqual(defaultRecipients('Mohan <mohan@lccengineering.co.in>, info@ceebuildcompany.com', null), ['mohan@lccengineering.co.in']);
  assert.deepEqual(defaultRecipients(null, 'buyer@client.in; info@ceebuildcompany.com'), ['buyer@client.in']);
  assert.deepEqual(splitMails('A@x.in, a@x.in; bad'), ['a@x.in']);
  assert.equal(subFolderName(['R1', 'R0', 'R1'], '03-12-2026'), 'AD Revs R0, R1 – 03-12-2026');
});
