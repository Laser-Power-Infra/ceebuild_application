import { isN8nRequest } from '@/lib/n8n';
import { prisma } from '@/lib/prisma';
import { validityState } from '@/lib/growth/social';
import { scanCredentials } from '@/modules/growth/server/records';
import { followupLists } from '@/modules/growth/server/home';
import { getGrowthSettings } from '@/modules/growth/server/settings';
import { istToday } from '@/modules/cockpit/server/cockpit';

export const dynamic = 'force-dynamic';

/**
 * Growth daily run (n8n schedule): references / performance-certificate requests from closed orders,
 * quote follow-ups due (day 3 / 7 / 15), dormant clients, vendor registrations to renew. Returns the
 * digest text for n8n to mail / WhatsApp – nothing is sent from the app.
 * POST [?dryRun=1]   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const dry = new URL(req.url).searchParams.get('dryRun') === '1';
    const today = istToday();
    const credentials = dry ? null : await scanCredentials({ id: null, name: 'n8n' });
    const [f, s, regs] = await Promise.all([followupLists(today), getGrowthSettings(), prisma.vendorRegistration.findMany({ where: { deletedAt: null } })]);
    const renew = regs
      .map((r) => ({ r, v: validityState(r.validTo ? r.validTo.toISOString().slice(0, 10) : null, today, s.vendorRegAlertDays) }))
      .filter((x) => x.v.state === 'DUE' || x.v.state === 'EXPIRED');
    const lines = [
      `Quote follow-ups due: ${f.quotes.length}`,
      ...f.quotes.slice(0, 20).map((q) => `- ${q.party ?? '?'} | ${q.docketNo ?? ''} | day ${q.step} (due ${q.dueOn})`),
      `Dormant clients (${f.dormantDays} d): ${f.dormant.length}`,
      ...f.dormant.slice(0, 10).map((d) => `- ${d.client} – last order ${d.lastOrder}`),
      `Vendor registrations to renew / expired: ${renew.length}`,
      ...renew.map((x) => `- ${x.r.clientName} – ${x.v.state === 'EXPIRED' ? 'expired' : `${x.v.daysLeft} d left`}`),
    ];
    return Response.json({ date: today, credentials, quoteFollowups: f.quotes.length, dormant: f.dormant.length, renewals: renew.length, text: lines.join('\n') });
  } catch (e) {
    console.error('[n8n growth-daily]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
