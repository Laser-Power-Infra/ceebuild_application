import { NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { cleanFileName, putObject, s3Configured } from '@/lib/s3';

export const dynamic = 'force-dynamic';

const MAX = 15 * 1024 * 1024;
const OK_TYPES = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

/**
 * QA files (Puja 01-12-2026): mill TCs, NABL reports, filled / signed inspection formats, DCC,
 * calibration certificates. Stored under qa-records/ (records only accept keys from here).
 * POST form-data { file } -> { key, name }
 */
export async function POST(req: Request) {
  const auth = await requireUser(rolesWith('qa.edit'));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'No file provided' }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: 'File is larger than 15 MB' }, { status: 413 });
  if (!OK_TYPES.test(file.type)) return NextResponse.json({ error: 'Only photos (JPG / PNG / WEBP / HEIC) or PDF' }, { status: 415 });
  const key = `qa-records/${randomBytes(8).toString('hex')}_${Date.now().toString(36)}_${cleanFileName(file.name)}`;
  await putObject(key, Buffer.from(await file.arrayBuffer()), file.type);
  return NextResponse.json({ key, name: file.name });
}
