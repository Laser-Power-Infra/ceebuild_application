import 'server-only';
import { getObject } from '@/lib/s3';
import { sha256 } from '@/lib/accounts/aiCache';
import { accountsAiJson } from '@/lib/accounts/ai';
import { GEMINI_MAX_INLINE_BYTES, geminiConfigured, geminiVia, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { AI_READ_TIMEOUT_MS, aiReadPlan, readFailNote, withTimeLimit } from '@/lib/factory/uploadFile';
import { CAL_CERT_PROMPT, CAL_CERT_SCHEMA, calCertPrefill, normaliseCalCert, type CalCertRaw, type CalCertRead } from '@/lib/factory/calCertRead';

const PURPOSE = 'calibration_cert_read';

/** Read an uploaded calibration certificate (qa-records/… key) once; never throws – no read = a note to type the values. */
export async function readCalibrationCert(key: string): Promise<{ read: CalCertRead | null; prefill: Record<string, string>; cached: boolean; note: string | null }> {
  if (!key.startsWith('qa-records/')) return { read: null, prefill: {}, cached: false, note: 'Not a QA file.' };
  const obj = await getObject(key).catch(() => null);
  if (!obj) return { read: null, prefill: {}, cached: false, note: 'File not found – enter the values.' };
  const buf = Buffer.from(obj.body);
  const name = key.split('/').pop() ?? 'certificate';
  const mime = obj.contentType || (name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
  const via = geminiVia();
  const plan = aiReadPlan({ mime, sizeBytes: buf.length, aiConfigured: geminiConfigured(), maxReadBytes: via === 'key' ? GEMINI_MAX_INLINE_BYTES : N8N_MAX_INLINE_BYTES });
  if (!plan.read) return { read: null, prefill: {}, cached: false, note: plan.note };
  const r = await withTimeLimit(
    accountsAiJson<CalCertRaw>({ purpose: PURPOSE, hash: sha256(buf), files: [{ name, mimeType: mime, data: buf }], prompt: CAL_CERT_PROMPT, schema: CAL_CERT_SCHEMA, lite: true, guardPurpose: PURPOSE, timeoutMs: AI_READ_TIMEOUT_MS - 2_000 }),
    AI_READ_TIMEOUT_MS,
  );
  if (!r.ok) return { read: null, prefill: {}, cached: false, note: readFailNote(r) };
  const read = normaliseCalCert(r.value.data);
  return { read, prefill: calCertPrefill(read), cached: r.value.cached, note: null };
}
