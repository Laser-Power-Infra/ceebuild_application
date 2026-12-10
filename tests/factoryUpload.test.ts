import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_READ_TIMEOUT_MS,
  aiReadPlan,
  checkUpload,
  readFailNote,
  SAVED_NOT_READ,
  UPLOAD_ACCEPT,
  UPLOAD_MAX_BYTES,
  uploadFailText,
  uploadMime,
  withTimeLimit,
} from '../src/lib/factory/uploadFile';

// Puja 10-12-2026: "The factory person is not able to upload the PDFs and kanta slips in the galvanising section."

const MB = 1024 * 1024;

test('PDFs and photos (phone camera too) are accepted; other files and SVG are not', () => {
  assert.equal(uploadMime('slip.pdf', 'application/pdf'), 'application/pdf');
  assert.equal(uploadMime('SCAN.PDF', ''), 'application/pdf');
  assert.equal(uploadMime('IMG_20261210.JPG', 'image/jpeg'), 'image/jpeg');
  assert.equal(uploadMime('image.heic', ''), 'image/heic');
  // A camera capture / WhatsApp file without a usual extension: the browser's type decides.
  assert.equal(uploadMime('image', 'image/jpeg'), 'image/jpeg');
  assert.equal(uploadMime('blob', 'image/jpg'), 'image/jpeg');
  assert.equal(uploadMime('challan', 'application/pdf'), 'application/pdf');
  assert.equal(uploadMime('x.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), null);
  assert.equal(uploadMime('logo.svg', 'image/svg+xml'), null);
  assert.equal(uploadMime('logo', 'image/svg+xml'), null);
  assert.ok(UPLOAD_ACCEPT.includes('application/pdf') && UPLOAD_ACCEPT.includes('image/*'));
});

test('size: up to 20 MB passes, over it is refused with a plain reason; empty is refused', () => {
  assert.equal(UPLOAD_MAX_BYTES, 20 * MB);
  assert.deepEqual(checkUpload({ name: 'multi-page.pdf', type: 'application/pdf', size: 19.5 * MB }), { ok: true, mime: 'application/pdf' });
  assert.deepEqual(checkUpload({ name: 'phone.jpg', type: 'image/jpeg', size: 6 * MB }), { ok: true, mime: 'image/jpeg' });
  const big = checkUpload({ name: 'big.pdf', type: 'application/pdf', size: 24 * MB });
  assert.equal(big.ok, false);
  assert.match(!big.ok ? big.error : '', /big\.pdf is 24\.0 MB – the limit is 20 MB/);
  const empty = checkUpload({ name: 'a.jpg', type: 'image/jpeg', size: 0 });
  assert.equal(empty.ok, false);
  const doc = checkUpload({ name: 'a.xlsx', type: '', size: 1000 });
  assert.match(!doc.ok ? doc.error : '', /only a PDF or a photo/);
});

test('AI read plan: never a reason to refuse – not set up / unreadable type / too big = saved, typed by hand', () => {
  const base = { mime: 'application/pdf', sizeBytes: 2 * MB, aiConfigured: true, maxReadBytes: 11 * MB };
  assert.deepEqual(aiReadPlan(base), { read: true });
  const off = aiReadPlan({ ...base, aiConfigured: false });
  assert.equal(off.read, false);
  assert.ok(!off.read && off.note.startsWith(SAVED_NOT_READ));
  const gif = aiReadPlan({ ...base, mime: 'image/gif' });
  assert.ok(!gif.read && /file type is not read/.test(gif.note));
  const big = aiReadPlan({ ...base, sizeBytes: 15 * MB });
  assert.ok(!big.read && /over 11 MB/.test(big.note));
});

test('time limit: the AI answer in time is used; no answer in time / an error = not read, never thrown', async () => {
  assert.equal(AI_READ_TIMEOUT_MS, 20_000);
  const fast = await withTimeLimit(Promise.resolve({ netKg: 10250 }), 50);
  assert.deepEqual(fast, { ok: true, value: { netKg: 10250 } });
  let lateRejected = false;
  const slow = new Promise<never>((_, rej) => setTimeout(() => ((lateRejected = true), rej(new Error('late'))), 80));
  const t = await withTimeLimit(slow, 20);
  assert.equal(t.ok, false);
  assert.ok(!t.ok && t.timedOut);
  assert.equal(readFailNote(!t.ok ? t : { timedOut: false, error: '' }), `${SAVED_NOT_READ} (reading took too long).`);
  await new Promise((r) => setTimeout(r, 100)); // the late rejection is swallowed (no unhandled rejection)
  assert.ok(lateRejected);
  const down = await withTimeLimit(Promise.reject(new Error('n8n ceebuild-gemini error 502')), 50);
  assert.ok(!down.ok && !down.timedOut);
  assert.match(readFailNote(!down.ok ? down : { timedOut: false, error: '' }), /^Saved – could not read automatically, enter the values \(reading failed: n8n ceebuild-gemini error 502\)\.$/);
});

test('a failed request in the browser says why in plain words', () => {
  assert.match(uploadFailText(new Error('Body exceeded 25mb limit')), /too big for the server \(limit 20 MB\)/);
  assert.match(uploadFailText(null, 413), /too big/);
  assert.match(uploadFailText(null, 401), /sign in again/);
  assert.match(uploadFailText(new TypeError('Failed to fetch')), /connection dropped/);
});

test('Factory login (Production) passes the write gate of the kanta slip uploads (was Admin / User / Execution only)', async () => {
  const { can, rolesWith } = await import('../src/lib/auth/permissions');
  for (const cap of ['galv.edit', 'receipt.edit', 'production.edit', 'productionEntry.edit'] as const) assert.ok(can('Production', cap), cap);
  assert.ok(rolesWith('galv.edit').includes('Production'));
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const src = readFileSync(join(process.cwd(), 'src/app/actions/kantaSlips.ts'), 'utf8');
  for (const fn of ['addKantaSlipAction', 'addManualKantaSlipAction', 'confirmKantaSlipAction', 'linkKantaRecordAction', 'galvTallyMatchAction']) {
    const start = src.indexOf(`export async function ${fn}(`);
    assert.ok(start >= 0, fn);
    const end = src.indexOf('\nexport ', start + 10);
    assert.match(src.slice(start, end < 0 ? undefined : end), /roles: /, `${fn} passes roles to write()`);
  }
});
