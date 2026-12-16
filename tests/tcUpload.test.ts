import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkUpload, postUpload, UPLOAD_MAX_BYTES } from '../src/lib/factory/uploadFile';
import { isRmReceiptFileKey, nablAfterTc, RM_RECEIPT_FILE_PREFIX, TC_UPLOAD_CAP } from '../src/lib/stores/tc';

// Puja 10-12-2026: "When the factory person adds the TC (mill test certificate), it is not added."

const MB = 1024 * 1024;
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const fnBody = (code: string, fn: string) => {
  const start = code.indexOf(`export async function ${fn}(`);
  assert.ok(start >= 0, `${fn} exists`);
  const end = code.indexOf('\nexport ', start + 10);
  return code.slice(start, end < 0 ? undefined : end);
};

test('a TC on the receipt closes "TC not received" (mill purchase); open market still needs the NABL report', () => {
  assert.deepEqual(nablAfterTc({ openMarket: false, nablStatus: 'TO_BE_ARRANGED' }, 'TC/2026/118'), { nablStatus: 'ATTACHED', nablRef: 'Mill TC TC/2026/118' });
  assert.deepEqual(nablAfterTc({ openMarket: false, nablStatus: 'TO_BE_ARRANGED' }, '  '), { nablStatus: 'ATTACHED', nablRef: 'Mill TC attached' });
  assert.equal(nablAfterTc({ openMarket: true, nablStatus: 'TO_BE_ARRANGED' }, 'TC-1'), null);
  assert.equal(nablAfterTc({ openMarket: false, nablStatus: 'ATTACHED' }, 'TC-1'), null);
  assert.equal(nablAfterTc({ openMarket: false, nablStatus: 'NOT_NEEDED' }, 'TC-1'), null);
  assert.equal(nablAfterTc(null, 'TC-1'), null);
  assert.ok(nablAfterTc({ openMarket: false, nablStatus: 'TO_BE_ARRANGED' }, 'x'.repeat(300))!.nablRef.length <= 120);
});

test('Factory login (Production) and the Purchase login may upload / attach a TC: capability, actions and upload route pass the roles', async () => {
  const { can, rolesWith } = await import('../src/lib/auth/permissions');
  assert.equal(TC_UPLOAD_CAP, 'receipt.tc');
  assert.ok(can('Production', TC_UPLOAD_CAP));
  // Puja 16-12-2026: Avirup (Purchase) uploads the TCs he gets from suppliers.
  assert.ok(can('Purchase', TC_UPLOAD_CAP));
  assert.ok(!can('Purchase', 'receipt.edit'), 'Purchase gets TC upload only, not RM receipt entry');
  assert.ok(rolesWith(TC_UPLOAD_CAP).includes('Production'));
  assert.ok(rolesWith('qa.edit').includes('Production'), 'QA records (mill TC / NABL report) – Factory too');
  const actions = src('src/app/actions/stores.ts');
  for (const fn of ['uploadTcAction', 'uploadTcForm', 'savePurchaseEntryForm', 'readTcAiForm']) assert.match(fnBody(actions, fn), /rolesWith\(TC_UPLOAD_CAP\)/, `${fn} gates on TC_UPLOAD_CAP`);
  assert.match(fnBody(actions, 'uploadTcAction'), /roles: rolesWith\(TC_UPLOAD_CAP\)/, 'write() gets roles (no roles = Admin / User / Execution only)');
  const route = src('src/app/api/rm-receipts/upload/route.ts');
  assert.match(route, /requireUser\(rolesWith\(TC_UPLOAD_CAP\)\)/);
  assert.match(route, /storeStagedUpload/);
  assert.doesNotMatch(route, /15 \* 1024/);
  assert.match(src('src/app/api/qa/upload/route.ts'), /storeStagedUpload/);
});

test('TC files: PDF and phone photos (camera / gallery / HEIC / no extension) up to 20 MB; others refused with a reason', () => {
  assert.equal(UPLOAD_MAX_BYTES, 20 * MB);
  assert.deepEqual(checkUpload({ name: 'Mill TC 4521.pdf', type: 'application/pdf', size: 3 * MB }), { ok: true, mime: 'application/pdf' });
  assert.deepEqual(checkUpload({ name: 'IMG_20261210_101112.HEIC', type: '', size: 4 * MB }), { ok: true, mime: 'image/heic' });
  assert.deepEqual(checkUpload({ name: 'image', type: 'image/jpeg', size: 2 * MB }), { ok: true, mime: 'image/jpeg' });
  assert.deepEqual(checkUpload({ name: 'tc scan.pdf', type: 'application/pdf', size: 19.9 * MB }), { ok: true, mime: 'application/pdf' });
  const big = checkUpload({ name: 'tc.pdf', type: 'application/pdf', size: 21 * MB });
  assert.ok(!big.ok && /limit is 20 MB/.test(big.error));
  const xls = checkUpload({ name: 'tc.xlsx', type: '', size: MB });
  assert.ok(!xls.ok && /only a PDF or a photo/.test(xls.error));
});

test('staged receipt file keys: only rm-receipts/ keys are taken from a form', () => {
  assert.equal(RM_RECEIPT_FILE_PREFIX, 'rm-receipts/');
  assert.ok(isRmReceiptFileKey('rm-receipts/0a1b2c3d4e5f6a7b_mx1_TC_4521.pdf'));
  assert.ok(!isRmReceiptFileKey('qa-records/abc.pdf'));
  assert.ok(!isRmReceiptFileKey('rm-receipts/../secrets'));
  assert.ok(!isRmReceiptFileKey(''));
  assert.ok(!isRmReceiptFileKey(null));
});

test('postUpload: a file over 20 MB never leaves the phone; the server reason / a dropped connection is shown in words', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ key: 'rm-receipts/k_tc.pdf', name: 'tc.pdf' }), { status: 200 });
    }) as typeof fetch;
    await assert.rejects(postUpload('/api/rm-receipts/upload', { name: 'huge.pdf', type: 'application/pdf', size: 25 * MB } as File), /limit is 20 MB/);
    assert.equal(calls, 0);
    const ok = await postUpload('/api/rm-receipts/upload', new File([new Uint8Array([37, 80, 68, 70])], 'tc.pdf', { type: 'application/pdf' }));
    assert.deepEqual(ok, { key: 'rm-receipts/k_tc.pdf', name: 'tc.pdf' });
    assert.equal(calls, 1);
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'tc.pdf: the file could not be stored (file store not reachable) – try again in a minute.' }), { status: 502 })) as typeof fetch;
    await assert.rejects(postUpload('/x', new File([new Uint8Array([1])], 'tc.pdf', { type: 'application/pdf' })), /could not be stored/);
    globalThis.fetch = (async () => new Response('<html>413</html>', { status: 413 })) as typeof fetch;
    await assert.rejects(postUpload('/x', new File([new Uint8Array([1])], 'tc.jpg', { type: 'image/jpeg' })), /too big for the server/);
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    await assert.rejects(postUpload('/x', new File([new Uint8Array([1])], 'tc.jpg', { type: 'image/jpeg' })), /connection dropped/);
  } finally {
    globalThis.fetch = real;
  }
});

test('no camera-only TC pickers; the TC upload is stored, linked to the receipt and the AI read is capped', () => {
  const picker = src('src/modules/factory/ui/FilePickButtons.tsx');
  assert.match(picker, /accept=\{UPLOAD_ACCEPT\}/);
  assert.match(picker, /Photo \/ PDF from phone/);
  for (const p of ['src/modules/rm/ui/ReceiptTab.tsx', 'src/modules/stores/ui/TcUploadBox.tsx', 'src/modules/factory/ui/StagedFileField.tsx']) assert.doesNotMatch(src(p), /capture=/, p);
  const receive = src('src/app/(ops)/receive/page.tsx');
  assert.doesNotMatch(receive, /type="file" name="tc"/);
  assert.match(receive, /<StagedFileField name="tc"/);
  assert.match(receive, /<TcUploadBox key="tc"/);
  assert.match(src('src/app/(ops)/quality/tc/page.tsx'), /<TcUploadBox /);
  const inward = src('src/modules/stores/server/inward.ts');
  const up = fnBody(inward, 'uploadTc');
  assert.match(up, /millTcKey: fileKey/, 'the TC file becomes the receipt’s mill TC');
  assert.match(up, /nablAfterTc\(/, '"TC not received" closes');
  assert.doesNotMatch(up, /15 \* 1024/);
  assert.match(fnBody(inward, 'readTcCapped'), /withTimeLimit\(readTcWithAi\([^)]*\), AI_READ_TIMEOUT_MS\)/);
  assert.match(fnBody(inward, 'savePurchaseEntry'), /prepareTcFile\(tcSrc\)/);
});
