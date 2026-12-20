import Link from 'next/link';
import { listOutbox, outboxSummary } from '@/modules/stores/server/common';
import { flushOutboxForm, outboxActionForm } from '@/app/actions/stores';
import { evolutionConfigured } from '@/lib/whatsapp';
import { btn, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'WhatsApp outbox · Ceebuild' };
export const dynamic = 'force-dynamic';

const TABS: { key: string; label: string; statuses: string[] }[] = [
  { key: 'pending', label: 'Pending', statuses: ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS', 'HELD_AUTO_SEND_OFF', 'NO_NUMBER'] },
  { key: 'sent', label: 'Sent – not done', statuses: ['SENT'] },
  { key: 'problem', label: 'Failed / blocked', statuses: ['FAILED', 'BLOCKED'] },
  { key: 'done', label: 'Closed (done / replied)', statuses: ['DONE', 'REPLIED', 'CANCELLED'] },
];
const LABEL: Record<string, string> = {
  QUEUED: 'Queued',
  QUEUED_URGENT: 'Queued – urgent',
  HELD_HOURS: 'Pending – office hours',
  HELD_AUTO_SEND_OFF: 'Held – auto-send OFF',
  NO_NUMBER: 'No mobile number',
  SENT: 'Sent',
  FAILED: 'Failed',
  BLOCKED: 'Blocked',
  DONE: 'Done',
  REPLIED: 'Replied – closed',
  CANCELLED: 'Cancelled',
};
const ist = (d: Date | null) => (d ? new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '–');

/**
 * Every WhatsApp the app sends (Puja 20-12-2026: all triggers inside the app). One outbox: staff hours, one numbered,
 * tagged message per item in the person's group with their pending items, never to the sending number; Done closes it.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.tab) ?? TABS[0];
  const [rows, sum] = await Promise.all([listOutbox(undefined, tab.statuses), outboxSummary()]);
  const count = (t: (typeof TABS)[number]) => t.statuses.reduce((s, k) => s + (sum[k] ?? 0), 0);
  const back = `/admin/whatsapp?tab=${tab.key}`;
  return (
    <Screen>
      <PageHead eyebrow="Admin" title="WhatsApp outbox – every message the app sends" />
      <Msg msg={sp.msg} />
      <p className="small">
        All WhatsApp triggers of the app (approvals, factory checks, stock checks, vendor notices, calibration, machine issues, scheduled reports, n8n alerts) come here.
        Each item goes as its own numbered message (#id) in the person&apos;s WhatsApp group with the person tagged (factory work → WA_GROUP_FACTORY, the rest →
        WA_GROUP_OFFICE), with that person&apos;s pending items listed under it; Puja and vendors get it on their own number. Sent any time; an item stays open until it is
        closed (approval decided, task closed, Done here) or a reply comes (reply to the message or with its #no.), and is reminded every WA_REMIND_HOURS
        hours. Never to the sending number. Routes (doer via coordinator, tagged together): WA_ROUTE_STOCK_CHECK, WA_ROUTE_PART_DRAWING. {evolutionConfigured() ? '' : <b style={{ color: 'var(--bad)' }}>WhatsApp key (EVOLUTION_API_KEY) is not on the server – messages go out when n8n flushes the outbox with its key.</b>}
      </p>
      <div className="flex flex-wrap items-center gap-2" style={{ margin: '8px 0' }}>
        {TABS.map((t) => (
          <Link key={t.key} href={`/admin/whatsapp?tab=${t.key}`} className={`rounded border px-2 py-1 text-sm ${t.key === tab.key ? 'border-orange-600 bg-orange-50 font-semibold' : 'border-slate-300'}`}>
            {t.label} · {count(t)}
          </Link>
        ))}
        <form action={flushOutboxForm}>
          <input type="hidden" name="_back" value={back} />
          <button className={btn}>Send queued now</button>
        </form>
      </div>
      <Card icon="mail" title={`${tab.label} (${rows.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-slate-100 text-left text-xs uppercase">
                <th className="p-1.5">#</th><th className="p-1.5">To</th><th className="p-1.5">Kind</th><th className="p-1.5">Message</th><th className="p-1.5">Status</th><th className="p-1.5">Queued / sent</th><th className="p-1.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-slate-200 align-top">
                  <td className="p-1.5">{r.id}</td>
                  <td className="p-1.5">{r.toName ?? ''}<div className="text-xs text-slate-500">{r.toNumber ?? '–'}</div></td>
                  <td className="p-1.5 text-xs">{r.kind}</td>
                  <td className="p-1.5 whitespace-pre-wrap" style={{ maxWidth: 520 }}>{r.body.length > 600 ? `${r.body.slice(0, 600)}…` : r.body}</td>
                  <td className="p-1.5">{LABEL[r.status] ?? r.status}{r.error && <div className="text-xs text-slate-500">{r.error}</div>}</td>
                  <td className="p-1.5 text-xs">{ist(r.createdAt)}{r.sentAt && <div>sent {ist(r.sentAt)}</div>}<div>{r.createdByName}</div></td>
                  <td className="p-1.5">
                    {[
                      r.status === 'SENT' && ['DONE', 'Done'],
                      ['HELD_AUTO_SEND_OFF', 'HELD_HOURS', 'FAILED', 'BLOCKED'].includes(r.status) && ['RETRY', r.status === 'HELD_AUTO_SEND_OFF' ? 'Release' : 'Send again'],
                      !['DONE', 'CANCELLED', 'SENT'].includes(r.status) && ['CANCEL', 'Cancel'],
                    ]
                      .filter((x): x is string[] => Array.isArray(x))
                      .map(([a, l]) => (
                        <form key={a} action={outboxActionForm} style={{ display: 'inline-block', marginRight: 4 }}>
                          <input type="hidden" name="_back" value={back} />
                          <input type="hidden" name="id" value={r.id} />
                          <input type="hidden" name="action" value={a} />
                          <button className={btn}>{l}</button>
                        </form>
                      ))}
                  </td>
                </tr>
              ))}
              {!rows.length && <tr><td className="p-2 text-slate-500" colSpan={7}>Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </Screen>
  );
}
