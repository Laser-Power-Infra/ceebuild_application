import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { readCalibrationCert } from '@/modules/factory/server/certRead';

export const dynamic = 'force-dynamic';

/**
 * Calibration certificate read (Puja 17-12-2026): POST { key } of a certificate uploaded through /api/qa/upload ->
 * { read, prefill, note }. One cached lite AI read per file; the form is only pre-filled, the user saves.
 */
export async function POST(req: Request) {
  const auth = await requireUser(rolesWith('qa.edit'));
  if (auth.error) return auth.error;
  const body = (await req.json().catch(() => ({}))) as { key?: unknown };
  const key = typeof body.key === 'string' ? body.key : '';
  return NextResponse.json(await readCalibrationCert(key));
}
