import { isN8nRequest } from '@/lib/n8n';
import { savePunches } from '@/modules/factory/server/biometric';
import { parsePunchCsv, userKey } from '@/lib/attendance/biometric';

export const dynamic = 'force-dynamic';

/**
 * Biometric punches from the device / its cloud via n8n (Puja 20-12-2026).
 *   POST { punches: [{ userId, at: "yyyy-mm-dd HH:MM:SS", device? }] }  or  { csv: "<device export>" }
 *   header x-api-key: N8N_API_KEY  -> { added, total }
 * The same user + time is stored once; Attendance compares them with the manual register.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  let body: { punches?: { userId?: unknown; at?: unknown; device?: unknown }[]; csv?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Body must be JSON.' }, { status: 400 });
  }
  try {
    const punches = body.csv
      ? parsePunchCsv(String(body.csv)).punches
      : (body.punches ?? []).map((p) => ({ userId: userKey(String(p.userId ?? '')), at: String(p.at ?? '').replace('T', ' ').slice(0, 19), device: p.device ? String(p.device).slice(0, 100) : null }));
    return Response.json(await savePunches(punches, 'N8N', 'n8n'));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
