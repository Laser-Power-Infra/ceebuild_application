import 'server-only';
import { prisma } from '@/lib/prisma';
import { validityState } from '@/lib/growth/social';
import { scanCredentials } from './records';
import { followupLists } from './home';
import { getGrowthSettings } from './settings';
import { istToday } from '@/modules/cockpit/server/cockpit';

/**
 * Growth daily run (route /api/n8n/growth-daily and the in-app scheduler): references / performance-
 * certificate requests from closed orders, quote follow-ups due (day 3 / 7 / 15), dormant clients,
 * vendor registrations to renew. Returns the digest text – nothing is sent from the app.
 */
export async function growthDailyRun(opts: { dryRun?: boolean; by?: string } = {}) {
  const today = istToday();
  const credentials = opts.dryRun ? null : await scanCredentials({ id: null, name: opts.by ?? 'n8n' });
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
  return { date: today, credentials, quoteFollowups: f.quotes.length, dormant: f.dormant.length, renewals: renew.length, text: lines.join('\n') };
}
