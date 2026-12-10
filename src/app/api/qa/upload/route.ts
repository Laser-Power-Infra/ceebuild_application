import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { storeStagedUpload } from '@/modules/factory/server/photos';

export const dynamic = 'force-dynamic';

/**
 * QA files (Puja 01-12-2026): mill TCs, NABL reports, filled / signed inspection formats, DCC,
 * calibration certificates. Stored under qa-records/ (records only accept keys from here).
 * Puja 10-12-2026 ("TC not added"): PDF or photo up to 20 MB, type by extension when the phone sends none, every failure
 * a plain sentence for the box (src/lib/factory/uploadFile.ts).
 * POST form-data { file } -> { key, name }
 */
export async function POST(req: Request) {
  const auth = await requireUser(rolesWith('qa.edit'));
  if (auth.error) return auth.error;
  const r = await storeStagedUpload(await req.formData().catch(() => null), 'qa-records');
  return NextResponse.json(r.body, { status: r.status });
}
