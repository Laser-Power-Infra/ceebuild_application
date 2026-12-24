import Link from 'next/link';
import { listOutbox, outboxSummary } from '@/modules/stores/server/common';
import { connectWaRecordForm, flushOutboxForm, outboxActionForm } from '@/app/actions/stores';
import { listWaLog } from '@/modules/stores/server/waLog';
import { evolutionConfigured } from '@/lib/whatsapp';
import { waEvents } from '@/lib/wa/events';
import { btn, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'WhatsApp outbox · Ceebuild' };
export const dynamic = 'force-dynamic';

const TABS: { key: string; label: string; statuses: string[] }[] = [
  { key: 'pending', label: 'Pending', statuses: ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS', 'HELD_AUTO_SEND_OFF', 'NO_NUMBER'] },
  { key: 'sent', label: 'Sent – not done', statuses: ['SENT'] },
  { key: 'problem', label: 'Failed / blocked', statuses: ['FAILED', 'BLOCKED'] },
  { key: 'done', label: 'Closed (done / replied)', statuses: ['DONE', 'REPLIED', 'CANCELLED'] },
  { key: 'all', label: 'All app messages', statuses: [] },
  { key: 'record', label: 'Message record (all in / out)', statuses: ['__none__'] },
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
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string; q?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.tab) ?? TABS[0];
  const q = (sp.q ?? '').trim();
  const [rows, sum, log] = await Promise.all([tab.key === 'record' ? Promise.resolve([]) : listOutbox(undefined, tab.statuses, q), outboxSummary(), tab.key === 'record' ? listWaLog(q) : Promise.resolve(null)]);
  const history = await waEvents(rows.map((r) => r.id));
  const count = (t: (typeof TABS)[number]) => (t.key === 'record' ? (log?.rows.length ?? 0) : t.statuses.length ? t.statuses.reduce((s, k) => s + (sum[k] ?? 0), 0) : Object.values(sum).reduce((a, b) => a + b, 0));
  const back = `/admin/whatsapp?tab=${tab.key}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  // Person-wise follow-up record of the rows shown.
  const people = new Map<string, { name: string; open: number; sent: number; reminders: number; replied: number; last: string }>();
  for (const r of rows) {
    const k = r.toNumber ?? r.toName ?? '–';
    const p = people.get(k) ?? { name: `${r.toName ?? ''} ${r.toNumber ?? ''}`.trim() || '–', open: 0, sent: 0, reminders: 0, replied: 0, last: '' };
    const ev = history.get(r.id) ?? [];
    if (['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS', 'SENT', 'HELD_AUTO_SEND_OFF', 'NO_NUMBER', 'FAILED'].includes(r.status)) p.open++;
    p.sent += ev.filter((e) => e.event === 'SENT').length;
    p.reminders += ev.filter((e) => e.event === 'REMINDER').length;
    p.replied += r.status === 'REPLIED' ? 1 : 0;
    const lastEv = ev[ev.length - 1]?.at ?? '';
    if (lastEv && lastEv.split(' ')[0].split('-').reverse().join('') + lastEv.slice(11) > p.last.split(' ')[0].split('-').reverse().join('') + p.last.slice(11)) p.last = lastEv;
    people.set(k, p);
  }
  return (
    <Screen>
      <PageHead eyebrow="Admin" title="WhatsApp outbox – every message the app sends" />
      <Msg msg={sp.msg} />
      <p className="small">
        All WhatsApp triggers of the app (approvals, factory checks, stock checks, vendor notices, calibration, machine issues, scheduled reports, n8n alerts) come here.
        Each item goes as its own numbered message (#id) in the person&apos;s WhatsApp group with the person tagged (factory work → WA_GROUP_FACTORY, the rest →
        WA_GROUP_OFFICE), with that person&apos;s pending items listed under it; Puja and vendors get it on their own number. Sent any time; an item stays open until it is
        closed (approval decided, task closed, Done here) or a reply comes (reply to the message or with its #no.), and is reminded every WA_REMIND_HOURS
        hours – except the kinds in WA_NO_REMIND_KINDS (they remind by their own rule, or are information nothing closes). Never to the sending number. Routes (doer via coordinator, tagged together): WA_ROUTE_STOCK_CHECK, WA_ROUTE_PART_DRAWING. {evolutionConfigured() ? '' : <b style={{ color: 'var(--bad)' }}>WhatsApp key (EVOLUTION_API_KEY) is not on the server – messages go out when n8n flushes the outbox with its key.</b>}
      </p>
      <div className="flex flex-wrap items-center gap-2" style={{ margin: '8px 0' }}>
        {TABS.map((t) => (
          <Link key={t.key} href={`/admin/whatsapp?tab=${t.key}`} className={`rounded border px-2 py-1 text-sm ${t.key === tab.key ? 'border-orange-600 bg-orange-50 font-semibold' : 'border-slate-300'}`}>
            {t.label} · {count(t)}
          </Link>
        ))}
        <form action="/admin/whatsapp" className="flex gap-1">
          <input type="hidden" name="tab" value={tab.key} />
          <input name="q" defaultValue={q} placeholder="Person, number, #no., text…" className="rounded border border-slate-300 px-2 py-1 text-sm" />
          <button className={btn}>Search</button>
        </form>
        <form action={flushOutboxForm}>
          <input type="hidden" name="_back" value={back} />
          <button className={btn}>Send queued now</button>
        </form>
      </div>
      {log && (
        <Card icon="mail" title={`Message record – every message in and out (${log.rows.length}${log.rows.length >= 300 ? '+ latest' : ''})`}>
          {!log.setUp && <p className="small" style={{ color: 'var(--bad)' }}>The record table is not on the server yet (migration 20261231100000_wa_messages, applied at the next start).</p>}
          <form action={connectWaRecordForm} className="mb-2 flex items-center gap-2">
            <input type="hidden" name="_back" value={back} />
            <button className={btn}>Connect message record</button>
            <span className="small muted">Points the WhatsApp number&apos;s webhook to the app once; from then every message in its chats and groups (in and out, including replies) is kept here. A reply quoting an app message or naming its #no. closes that item.</span>
          </form>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead><tr className="bg-slate-100 text-left text-xs uppercase"><th className="p-1.5">When</th><th className="p-1.5">Chat</th><th className="p-1.5">From</th><th className="p-1.5">Message</th><th className="p-1.5">App item</th></tr></thead>
              <tbody>
                {log.rows.map((m) => (
                  <tr key={m.id} className={`border-b border-slate-200 align-top ${m.fromMe ? 'bg-emerald-50' : ''}`}>
                    <td className="p-1.5 text-xs whitespace-nowrap">{m.at}</td>
                    <td className="p-1.5 text-xs">{m.chatName ?? m.chat.replace(/@.*$/, '')}</td>
                    <td className="p-1.5 text-xs">{m.fromMe ? 'App number (out)' : `${m.senderName ?? ''} ${m.sender ?? ''}`.trim()}</td>
                    <td className="p-1.5 whitespace-pre-wrap" style={{ maxWidth: 560 }}>{(m.body ?? `[${m.kind}]`).slice(0, 800)}</td>
                    <td className="p-1.5 text-xs">{m.outboxId ? `#${m.outboxId}` : ''}</td>
                  </tr>
                ))}
                {!log.rows.length && <tr><td className="p-2 text-slate-500" colSpan={5}>No message recorded yet – press Connect message record.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {!log && <Card icon="users" title={`Person-wise follow-up (${people.size})`}>
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="bg-slate-100 text-left text-xs uppercase"><th className="p-1.5">Person</th><th className="p-1.5 text-right">Open</th><th className="p-1.5 text-right">Sent</th><th className="p-1.5 text-right">Reminders</th><th className="p-1.5 text-right">Replied</th><th className="p-1.5">Last follow-up</th></tr>
          </thead>
          <tbody>
            {[...people.entries()].sort((a, b) => b[1].open - a[1].open).map(([k, p]) => (
              <tr key={k} className="border-b border-slate-200">
                <td className="p-1.5"><Link className="text-blue-800 hover:underline" href={`/admin/whatsapp?tab=all&q=${encodeURIComponent(k)}`}>{p.name}</Link></td>
                <td className="p-1.5 text-right">{p.open}</td><td className="p-1.5 text-right">{p.sent}</td><td className="p-1.5 text-right">{p.reminders}</td><td className="p-1.5 text-right">{p.replied}</td><td className="p-1.5">{p.last || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>}
      {!log && <Card icon="mail" title={`${tab.label} (${rows.length})`}>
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
                  <td className="p-1.5 whitespace-pre-wrap" style={{ maxWidth: 520 }}>
                    {r.body.length > 600 ? `${r.body.slice(0, 600)}…` : r.body}
                    {(history.get(r.id) ?? []).length > 0 && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-blue-800">Follow-up record ({(history.get(r.id) ?? []).length})</summary>
                        <ul className="mt-1 list-none pl-0">
                          {(history.get(r.id) ?? []).map((e, i) => (
                            <li key={i} className="border-l-2 border-slate-300 pl-2">
                              <b>{e.at}</b> {e.event}{e.sentTo ? ` → ${e.sentTo}` : ''}{e.by && e.by !== 'system' ? ` · ${e.by}` : ''}
                              {e.detail && e.event !== 'SENT' && e.event !== 'REMINDER' && <div className="text-slate-600">{e.detail.slice(0, 300)}</div>}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </td>
                  <td className="p-1.5">{LABEL[r.status] ?? r.status}{r.error && <div className="text-xs text-slate-500">{r.error}</div>}</td>
                  <td className="p-1.5 text-xs">{ist(r.createdAt)}{r.sentAt && <div>sent {ist(r.sentAt)}</div>}<div>{r.createdByName}</div></td>
                  <td className="p-1.5">
                    {[
                      r.status === 'SENT' && ['DONE', 'Done'],
                      ['SENT', 'DONE', 'REPLIED'].includes(r.status) && ['RESEND', 'Resend corrected'],
                      ['SENT', 'DONE', 'REPLIED'].includes(r.status) && ['UNSEND', 'Delete from WhatsApp'],
                      ['SENT', 'DONE'].includes(r.status) && r.providerId && ['NOTE_DONE', 'Reply: validated / done'],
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
      </Card>}
    </Screen>
  );
}
