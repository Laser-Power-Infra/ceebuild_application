import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { LEAD_SOURCE_LABEL, isLeadSource } from '@/lib/growth/leads';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { leadsData } from '@/modules/growth/server/leads';
import { socialChannels } from '@/modules/growth/server/social';
import { GrowthHeader } from '@/modules/growth/ui/parts';
import { ChannelRowForm, LeadActions, LeadSourceRow, PullNowButton } from '@/modules/growth/ui/LeadsPanel';

export const metadata = { title: 'Leads · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

const tone = (s: string) => (s === 'ENQUIRY' ? 'green' : s === 'DUPLICATE' ? 'blue' : s === 'IGNORED' ? 'red' : 'amber');
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

/** WP12 r3: IndiaMART / TradeIndia pull + website form -> Enquiries tagged by source; weekly channel stats; social channel settings. */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const edit = can(role, 'growth.edit');
  const admin = isAdminRole(role);
  const [d, channels] = await Promise.all([leadsData(), socialChannels()]);
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Leads from portals and the website" active="/growth/leads">
        IndiaMART (Lead Manager Pull API) and TradeIndia (My Inquiry API) are pulled by the scheduler job &quot;lead-pull&quot; (registered switched off – turn it on in Admin › Scheduler once a key is set); the website form posts to /api/n8n/lead-intake with its key. Keys live only in the server environment. Each new lead becomes an Enquiry (backlog, tagged by source) – the docket number is taken only on Admin approval, as for mails. Same mobile / e-mail within 7 days = duplicate.
      </GrowthHeader>

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">This week by channel</h2>
        {!d.stats.total ? (
          <p className="text-xs text-slate-600">No lead in the last 7 days.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {d.stats.channels.map((c) => (
              <div key={c.channel} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                <div className="font-bold text-slate-700">{isLeadSource(c.channel) ? LEAD_SOURCE_LABEL[c.channel] : c.channel}</div>
                <div className="text-lg font-semibold">{c.leads}</div>
                <div className="text-slate-600">{c.dockets} with docket</div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={`${card} overflow-x-auto`}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Sources</h2>
          {admin && <PullNowButton />}
        </div>
        <table className="w-full min-w-[900px] border-collapse">
          <thead>
            <tr>
              {['Source', 'Key', 'Switch', 'Last run', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.sources.map((s) => (
              <LeadSourceRow key={s.code} s={s} admin={admin} />
            ))}
          </tbody>
        </table>
      </section>

      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Leads</h2>
        <table className="mt-2 w-full min-w-[1100px] border-collapse">
          <thead>
            <tr>
              {['#', 'Source', 'Received', 'From', 'Product / qty', 'Message', 'Status', 'Enquiry', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!d.leads.length && (
              <tr>
                <td colSpan={9} className={`${td} py-4 text-center text-slate-700`}>No lead yet – sources are off until their keys are set.</td>
              </tr>
            )}
            {d.leads.map((l) => (
              <tr key={l.id}>
                <td className={td}>{l.id}</td>
                <td className={td}>
                  {isLeadSource(l.source) ? LEAD_SOURCE_LABEL[l.source] : l.source}
                  {l.utm && <div className="text-[11px] text-slate-500">{l.utm}{l.socialPostId ? ` (post #${l.socialPostId})` : ''}</div>}
                </td>
                <td className={td}>{when(l.receivedAt)}</td>
                <td className={td}>
                  <div className="font-semibold">{l.company ?? l.senderName ?? '–'}</div>
                  <div className="text-[11px] text-slate-600">{[l.company ? l.senderName : null, l.mobile, l.email, l.place].filter(Boolean).join(' · ')}</div>
                </td>
                <td className={td}>{[l.product, l.qtyText].filter(Boolean).join(' – ') || '–'}</td>
                <td className={`${td} max-w-sm text-[12px]`}><div className="line-clamp-3">{l.message ?? '–'}</div></td>
                <td className={td}>
                  <Badge tone={tone(l.status)}>{l.status}</Badge>
                  {l.note && <div className="text-[11px] text-slate-500">{l.note}</div>}
                </td>
                <td className={td}>{l.enquiryIntakeId ? <a className="text-blue-700 underline" href="/costing/enquiries">{l.docketNo ?? `backlog #${l.enquiryIntakeId}`}</a> : '–'}</td>
                <td className={td}>{edit && <LeadActions id={l.id} status={l.status} hasEnquiry={!!l.enquiryIntakeId} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={`${card} overflow-x-auto`}>
        <h2 className="text-sm font-semibold text-slate-900">Social publishing channels</h2>
        <p className="mb-2 text-xs text-slate-700">
          Settings and queue are ready; the API calls are not built yet. The publish queue logs per post why it was not sent (switch off, account id / token missing, daily limit, integration pending). Give only the NAME of the server env variable holding the token – never the token.
        </p>
        <table className="w-full min-w-[1000px] border-collapse">
          <thead>
            <tr>
              {['Channel', 'Switch', 'Token', 'Account'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!channels.length && (
              <tr>
                <td colSpan={4} className={`${td} py-3 text-center text-slate-700`}>Run migration 20261203230000_logistics_leads.</td>
              </tr>
            )}
            {channels.map((c) => (
              <ChannelRowForm key={c.platform} c={c} admin={admin} />
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
