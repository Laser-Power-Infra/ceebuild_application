import 'server-only';
import { driveIdOf } from '@/lib/driveStore';
import { driveFiles } from '@/lib/s3';

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic)$/i;

/**
 * Drive link for an app file (Puja 06-12-2026: "open the Drive link directly, so a file opens even when the app is
 * slow"). Images get the direct image link (works inside <img>), everything else Drive's viewer. Files are
 * "anyone with the link can view", so no Google sign-in is needed.
 */
export function driveUrl(id: string, key: string): string {
  return IMAGE.test(key) ? `https://lh3.googleusercontent.com/d/${id}` : `https://drive.google.com/file/d/${id}/view`;
}

/**
 * The file routes call this after their own access checks: with FILE_STORE=drive and the file on Drive, the browser is
 * sent to the Drive link (302) instead of the app streaming the bytes. `?raw=1` keeps the bytes coming from the app
 * (AI reads, PDF building, n8n). A file not on Drive yet (still being moved) = null, the route serves it as before.
 */
export async function driveRedirect(key: string, req: Request): Promise<Response | null> {
  if (!driveFiles) return null;
  if (new URL(req.url).searchParams.get('raw') === '1') return null;
  const id = await driveIdOf(key).catch(() => null);
  if (!id) return null;
  return new Response(null, { status: 302, headers: { Location: driveUrl(id, key), 'Cache-Control': 'no-store' } });
}
