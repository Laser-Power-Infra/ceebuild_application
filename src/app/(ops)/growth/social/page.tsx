import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { PLATFORMS, PLATFORM_LABEL, brandOverlaySvg, type ComplianceIssue, type Platform } from '@/lib/growth/social';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { socialData } from '@/modules/growth/server/social';
import { getBrandTemplate } from '@/modules/growth/server/settings';
import { EditRecord, PostActions, PostEditor, PosterActions, PosterForm, PosterImages, PublishQueueButton, RecordForm, type FieldDef } from '@/modules/growth/ui/forms';
import { GrowthHeader, Pending, fmtDate, rs, ymd } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Social & posters · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

const CAMPAIGN_FIELDS: FieldDef[] = [
  { name: 'name', label: 'Campaign', required: true, wide: true },
  { name: 'channel', label: 'Channel' },
  { name: 'status', label: 'Status', type: 'select', options: ['PLANNED', 'RUNNING', 'DONE'].map((x) => ({ value: x, label: x })) },
  { name: 'startDate', label: 'Start', type: 'date' },
  { name: 'endDate', label: 'End', type: 'date' },
  { name: 'leads', label: 'Leads', type: 'number' },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

const tone = (s: string) => (s === 'PUBLISHED' || s === 'APPROVED' ? 'green' : s === 'CHECK_FAILED' || s === 'REJECTED' ? 'red' : s === 'PENDING_APPROVAL' ? 'amber' : 'blue');

/** Social drafts → compliance check → Puja approval → publish queue; posters (Claude SVG by default, OpenAI optional) with spend cap; campaigns. */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const edit = can(role, 'growth.edit');
  const admin = isAdminRole(role);
  const [d, brand] = await Promise.all([socialData(), getBrandTemplate()]);
  const s = d.settings;
  const overlay = brandOverlaySvg({ companyName: brand.companyName, tagline: brand.tagline, phone: brand.phone, email: brand.email, website: brand.website, primaryColor: brand.primaryColor, textColor: brand.textColor }, 600, 300);
  const platforms = PLATFORMS.map((p) => ({ value: p, label: PLATFORM_LABEL[p] }));
  const campaigns = d.campaigns.map((c) => ({ value: String(c.id), label: c.name }));
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Social media, posters and campaigns" active="/growth/social">
        Drafts per platform are checked automatically (Ceebuild only – no &quot;{s.bannedWords.join(', ')}&quot;, no client name unless reference allowed, no drawing / vehicle numbers – blur them in photos), then Puja approves (backup Devesh Goel). Publishing integrations are stubbed: social_publish_enabled is {s.socialPublishEnabled ? 'ON (integrations not built – nothing is sent)' : 'OFF'}. Accounts (LinkedIn, IndiaMART, Google, Facebook, WhatsApp Business) are pending inputs.
      </GrowthHeader>
      {edit && (
        <section className={card}>
          <h2 className="mb-2 text-sm font-semibold text-slate-900">New draft</h2>
          <PostEditor platforms={platforms} campaigns={campaigns} />
        </section>
      )}
      <section className={`${card} overflow-x-auto p-0`}>
        <div className="flex items-center justify-between px-3 pt-3">
          <h2 className="text-sm font-semibold text-slate-900">Posts</h2>
          {admin && <PublishQueueButton enabled={s.socialPublishEnabled} />}
        </div>
        <table className="mt-2 w-full min-w-[1000px] border-collapse">
          <thead>
            <tr>
              {['#', 'Platform', 'Post', 'Check', 'Status', 'Approved', 'Queue / result', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!d.posts.length && (
              <tr>
                <td colSpan={8} className={`${td} py-4 text-center text-slate-700`}>No post drafted yet.</td>
              </tr>
            )}
            {d.posts.map((p) => {
              const issues = (p.compliance as unknown as ComplianceIssue[]) ?? [];
              return (
                <tr key={p.id}>
                  <td className={td}>{p.id}</td>
                  <td className={td}>{PLATFORM_LABEL[p.platform as Platform] ?? p.platform}</td>
                  <td className={`${td} max-w-md`}>
                    {p.title && <div className="font-semibold">{p.title}</div>}
                    <div className="line-clamp-3 whitespace-pre-wrap text-[12px]">{p.body}</div>
                    {edit && p.status !== 'PUBLISHED' && p.status !== 'QUEUED' && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-[11px] text-blue-800">Edit</summary>
                        <PostEditor platforms={platforms} campaigns={campaigns} initial={{ id: p.id, platform: p.platform, title: p.title, body: p.body, linkUrl: p.linkUrl, campaignId: p.campaignId }} />
                      </details>
                    )}
                  </td>
                  <td className={`${td} text-[12px]`}>{issues.length ? issues.map((i, k) => <div key={k} className="text-rose-800">{i.message}</div>) : <span className="text-emerald-800">Passed</span>}</td>
                  <td className={td}>
                    <Badge tone={tone(p.status)}>{p.status}</Badge>
                    {p.rejectNote && <div className="text-[11px] text-rose-800">{p.rejectNote}</div>}
                  </td>
                  <td className={td}>{p.approvedByName ? `${p.approvedByName} ${fmtDate(p.approvedAt)}` : '–'}</td>
                  <td className={`${td} max-w-xs text-[11px]`}>
                    {p.linkUrl && <div className="truncate" title={p.linkUrl}>{p.linkUrl}</div>}
                    {p.publishResult ?? '–'}
                  </td>
                  <td className={td}>{edit && <PostActions id={p.id} status={p.status} admin={admin} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <section className={card}>
        <h2 className="text-sm font-semibold text-slate-900">Posters ({s.posterProvider === 'CLAUDE' ? 'Claude – SVG layout + text' : 'OpenAI image API'})</h2>
        <p className="mb-2 text-xs text-slate-700">
          {s.posterProvider === 'CLAUDE' ? (
            <>
              Uses the company Claude key already on the server (the same as Ask Ceebuild) – no OpenAI key needed. API {s.posterApiEnabled ? 'ON' : 'OFF'} · model {s.posterClaudeModel ?? 'Ask Ceebuild model'} · {s.posterSize} · USD {s.posterClaudeUsdPerMtokIn} / {s.posterClaudeUsdPerMtokOut} per million tokens in / out · spent this month {rs(d.spendThisMonth)} of cap {s.posterMonthlyCapRs !== null ? rs(s.posterMonthlyCapRs) : <Pending>cap not set</Pending>}. Claude writes each option as an SVG (headline, 2–4 lines, call to action, &quot;Ceebuild Company (P) Ltd.&quot;, brand colours); options that fail the compliance check (client names, banned words) are dropped. &quot;Our work&quot; posters place the real factory / dispatch photo unchanged. 2–3 options, Puja picks and approves; &quot;Download PNG&quot; makes the file to post.
            </>
          ) : (
            <>
              OpenAI image API (OPENAI_API_KEY on the server). API {s.posterApiEnabled ? 'ON' : 'OFF'} · model {s.posterModel} {s.posterSize} {s.posterQuality} · est. Rs {Math.round(s.posterUsdPerImage * s.usdInr * 100) / 100} per image · spent this month {rs(d.spendThisMonth)} of cap {s.posterMonthlyCapRs !== null ? rs(s.posterMonthlyCapRs) : <Pending>cap not set</Pending>}. AI makes the visual only; logo, name, contact and tagline are overlaid from the brand template. 2–3 options, Puja picks and approves.
            </>
          )}
        </p>
        {edit && <PosterForm />}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse">
            <thead>
              <tr>
                {['#', 'Purpose', 'Brief', 'Options', 'Est. Rs', 'Status', 'Images', ''].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.posters.map((p) => (
                <tr key={p.id}>
                  <td className={td}>{p.id}</td>
                  <td className={td}>{p.purpose}</td>
                  <td className={`${td} max-w-sm truncate`} title={p.brief}>{p.brief}</td>
                  <td className={td}>{p.options}</td>
                  <td className={td}>{p.estCostRs?.toNumber() ?? '–'}</td>
                  <td className={td}>
                    <Badge tone={p.status === 'APPROVED' || p.status === 'DONE' ? 'green' : p.status === 'BLOCKED' || p.status === 'FAILED' ? 'red' : 'blue'}>{p.status}</Badge>
                    {p.statusNote && <div className="text-[11px] text-rose-800">{p.statusNote}</div>}
                  </td>
                  <td className={`${td} text-[11px]`}>
                    <PosterImages id={p.id} keys={(p.imageKeys as string[]) ?? []} />
                    {p.chosenIndex !== null ? <div>chosen option {p.chosenIndex + 1}</div> : null}
                  </td>
                  <td className={td}><PosterActions id={p.id} status={p.status} options={((p.imageKeys as string[]) ?? []).length} admin={admin} provider={(p.request as { provider?: string } | null)?.provider === 'CLAUDE' ? 'CLAUDE' : 'OPENAI'} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3">
          <div className="text-[12px] font-semibold text-slate-800">Brand overlay template (preview) – edit in Growth settings</div>
          <div className="mt-1 w-[600px] max-w-full overflow-hidden rounded border border-slate-200 bg-slate-300" dangerouslySetInnerHTML={{ __html: overlay.svg }} />
        </div>
      </section>
      <section id="campaigns" className={`${card} overflow-x-auto`}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Campaigns</h2>
        {edit && (
          <details className="mb-3">
            <summary className="cursor-pointer text-[12px] font-semibold text-blue-800">Add campaign</summary>
            <div className="mt-2">
              <RecordForm kind="campaign" fields={CAMPAIGN_FIELDS} initial={{ status: 'PLANNED' }} submitLabel="Add" />
            </div>
          </details>
        )}
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {['Campaign', 'Channel', 'Status', 'From', 'To', 'Leads', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.campaigns.map((c) => (
              <tr key={c.id}>
                <td className={`${td} font-semibold`}>{c.name}</td>
                <td className={td}>{c.channel ?? '–'}</td>
                <td className={td}>{c.status}</td>
                <td className={td}>{fmtDate(c.startDate)}</td>
                <td className={td}>{fmtDate(c.endDate)}</td>
                <td className={td}>{c.leads}</td>
                <td className={td}>
                  {edit && <EditRecord kind="campaign" id={c.id} fields={CAMPAIGN_FIELDS} initial={{ name: c.name, channel: c.channel, status: c.status, startDate: ymd(c.startDate), endDate: ymd(c.endDate), leads: String(c.leads), notes: c.notes }} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
