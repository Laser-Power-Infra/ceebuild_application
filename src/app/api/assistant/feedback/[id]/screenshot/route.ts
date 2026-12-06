import { isAdminRole } from '@/lib/auth/session';
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { getObject } from '@/lib/s3';
import { driveRedirect } from '@/lib/fileLink';
import { feedbackScreenshotKey } from '@/modules/assistant/server/feedback';

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** Screenshot of a feedback report: Admin, or the user who reported it. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth.error) return auth.error;
  const { id } = await params;
  const r = await feedbackScreenshotKey(Number(id));
  if (!r?.screenshotKey) return NextResponse.json({ error: 'No screenshot' }, { status: 404 });
  if (!isAdminRole(auth.user.role) && r.userId !== auth.user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  // Drive store: open the Drive link directly (anyone with the link), the app only checks access.
  const toDrive = await driveRedirect(r.screenshotKey, req);
  if (toDrive) return toDrive;
  const obj = await getObject(r.screenshotKey);
  if (!obj) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ext = (r.screenshotKey.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  return new NextResponse(Buffer.from(obj.body), { headers: { 'Content-Type': TYPES[ext] ?? 'application/octet-stream', 'Content-Disposition': TYPES[ext] ? 'inline' : 'attachment', 'X-Content-Type-Options': 'nosniff' } });
}
