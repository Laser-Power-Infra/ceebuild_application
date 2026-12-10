/**
 * Factory uploads (Puja 10-12-2026: "The factory person is not able to upload the PDFs and kanta slips in the galvanising
 * section … if any n8n / AI function does not work, skip it for now, but give the provision to add the kanta slip").
 * One set of rules for "Add photos", the kanta slip box and the register copies:
 *  - a PDF or a photo (any image type the phone camera / gallery gives, never SVG) up to UPLOAD_MAX_MB;
 *  - the AI read never stops an upload: not set up, file type it cannot read, too big for it, an error, n8n down or no
 *    answer within AI_READ_TIMEOUT_MS = the file is still stored and linked, and the screen says SAVED_NOT_READ;
 *  - every failure is a plain sentence for the screen, never a silent "Reading…".
 * Pure, client-safe (no server imports).
 */

export const UPLOAD_MAX_MB = 20;
export const UPLOAD_MAX_BYTES = UPLOAD_MAX_MB * 1024 * 1024;
/** The upload never waits longer than this for the AI read (the read may still finish later and is cached by file). */
export const AI_READ_TIMEOUT_MS = 20_000;
/** File picker filter: photos (camera / gallery) and PDFs. */
export const UPLOAD_ACCEPT = 'image/*,application/pdf,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif';
export const SAVED_NOT_READ = 'Saved – could not read automatically, enter the values';

const EXT_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};
/** Types the AI (Gemini, inline) reads: PDF incl. scans, PNG, JPEG, WEBP, HEIC, HEIF. Others are stored only. */
export const AI_READABLE_MIME: readonly string[] = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];

/** MIME type of an upload by its extension, else by what the browser says; null = not a PDF / photo (SVG never). */
export function uploadMime(name: string | null | undefined, type: string | null | undefined): string | null {
  const ext = (String(name ?? '').match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  if (EXT_MIME[ext]) return EXT_MIME[ext];
  const t = String(type ?? '').toLowerCase().split(';')[0].trim();
  if (t === 'application/pdf') return t;
  if (t === 'image/jpg' || t === 'image/pjpeg') return 'image/jpeg';
  if (t.startsWith('image/') && !t.includes('svg')) return t;
  return null;
}

export const mbText = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

export type UploadCheck = { ok: true; mime: string } | { ok: false; error: string };

/** May this file be uploaded? The error is the sentence shown next to the upload box. */
export function checkUpload(f: { name?: string | null; type?: string | null; size: number } | null | undefined, maxBytes = UPLOAD_MAX_BYTES): UploadCheck {
  const name = String(f?.name ?? '').trim() || 'The file';
  if (!f || !(f.size > 0)) return { ok: false, error: `${name}: the file is empty – choose it again.` };
  if (f.size > maxBytes) return { ok: false, error: `${name} is ${mbText(f.size)} – the limit is ${Math.round(maxBytes / 1048576)} MB. Take the photo again at a lower size, or scan the PDF at 150–200 dpi.` };
  const mime = uploadMime(f.name, f.type);
  if (!mime) return { ok: false, error: `${name}: only a PDF or a photo (JPG / PNG / WEBP / HEIC) can be attached.` };
  return { ok: true, mime };
}

export const notReadNote = (reason: string) => `${SAVED_NOT_READ} (${reason}).`;

/**
 * Should the AI read this stored file? A "no" never refuses the upload – it only says why the values are typed by hand.
 */
export function aiReadPlan(o: { mime: string | null; sizeBytes: number; aiConfigured: boolean; maxReadBytes: number }): { read: true } | { read: false; note: string } {
  if (!o.aiConfigured) return { read: false, note: notReadNote('automatic reading is not set up') };
  if (!o.mime || !AI_READABLE_MIME.includes(o.mime)) return { read: false, note: notReadNote('this file type is not read') };
  if (o.sizeBytes > o.maxReadBytes) return { read: false, note: notReadNote(`files over ${Math.round(o.maxReadBytes / 1048576)} MB are not read`) };
  return { read: true };
}

export type TimedResult<T> = { ok: true; value: T } | { ok: false; timedOut: boolean; error: string };

/**
 * The promise's answer, or a failure after `ms` (timedOut) / when it throws – never throws, never waits longer.
 * The promise keeps running after a time-out (its own errors are swallowed), so a late AI answer still lands in the cache.
 */
export function withTimeLimit<T>(p: Promise<T>, ms: number): Promise<TimedResult<T>> {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve({ ok: false, timedOut: true, error: `no answer within ${Math.round(ms / 1000)} s` });
    }, ms);
    p.then(
      (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ ok: true, value });
      },
      (e: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ ok: false, timedOut: false, error: (e instanceof Error ? e.message : String(e ?? 'unknown error')).slice(0, 200) || 'unknown error' });
      },
    );
  });
}

/** Note for a stored file whose AI read failed / timed out. */
export const readFailNote = (r: { timedOut: boolean; error: string }) => notReadNote(r.timedOut ? 'reading took too long' : `reading failed: ${r.error}`);

/**
 * Plain message when the upload request itself failed in the browser (server action / fetch threw: body over the limit,
 * connection dropped, server restarted) – shown next to the upload box instead of a box stuck on "Reading…".
 */
export function uploadFailText(e: unknown, status?: number): string {
  const m = e instanceof Error ? e.message : String(e ?? '');
  if (status === 413 || /body exceeded|too large|payload|413/i.test(m)) return `Upload failed – the file is too big for the server (limit ${UPLOAD_MAX_MB} MB). Take the photo again at a lower size.`;
  if (status === 401 || status === 403) return 'Upload failed – sign in again (your session may have ended).';
  return 'Upload failed – the connection dropped or the server did not answer. Check the network and try again; the values can also be typed by hand.';
}

/**
 * Browser: one checked file to an upload route (POST form-data { file } -> { key, name }) – mill TC, invoice, receipt
 * photos and QA records (Puja 10-12-2026). Throws an Error whose message is the plain sentence for the screen: size /
 * type first (nothing sent), then the server's reason, else why the request failed.
 */
export async function postUpload(url: string, file: File): Promise<{ key: string; name: string }> {
  const c = checkUpload(file);
  if (!c.ok) throw new Error(c.error);
  const fd = new FormData();
  fd.append('file', file);
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', body: fd });
  } catch (e) {
    throw new Error(uploadFailText(e));
  }
  const j = (await res.json().catch(() => ({}))) as { key?: string; name?: string; error?: string };
  if (!res.ok || !j.key) throw new Error(j.error || uploadFailText(null, res.status));
  return { key: j.key, name: j.name ?? file.name };
}
