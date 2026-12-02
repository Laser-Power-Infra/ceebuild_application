import { timingSafeEqual } from 'crypto';
import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { parseWebsiteLead } from '@/lib/growth/leads';
import { runLeadPull, websiteLead } from '@/modules/growth/server/leads';

export const dynamic = 'force-dynamic';

const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
/** Website form key (env WEBSITE_LEAD_KEY, at least 16 characters), header x-lead-key. */
function isWebsiteRequest(req: Request): boolean {
  const want = clean(process.env.WEBSITE_LEAD_KEY);
  const got = req.headers.get('x-lead-key') ?? '';
  if (!want || want.length < 16) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Lead intake (WP12 r3).
 *   Website form (header x-lead-key = WEBSITE_LEAD_KEY) or n8n (x-api-key = N8N_API_KEY):
 *     { name, company?, mobile?, email?, city?, state?, product?, qty?, message?, utm_source?, utm_campaign?, id? }
 *     -> { id, status } – a new Enquiry (BACKLOG) tagged "Website form". Needs Growth > Leads: Website ON.
 *   n8n only: { action: "pull" } – same as the scheduler job lead-pull (IndiaMART / TradeIndia, only
 *     sources that are enabled and have their key set).
 * Disabled (404) while neither key is configured.
 */
export async function POST(req: Request) {
  const n8n = isN8nRequest(req);
  const site = !n8n && isWebsiteRequest(req);
  if (!n8n && !site) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') throw new UserError('Send one JSON object.');
    if (body.action === 'pull') {
      if (!n8n) return Response.json({ error: 'Unauthorized' }, { status: 401 });
      return Response.json(await runLeadPull());
    }
    const p = parseWebsiteLead(body);
    if (!p.lead) throw new UserError(p.error ?? 'Lead not valid.');
    const r = await websiteLead(p.lead);
    return Response.json({ id: r.id, status: r.status, duplicate: r.duplicate });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[lead-intake]', (e as Error).message);
    return Response.json({ error: 'Lead could not be saved.' }, { status: 500 });
  }
}
