import { pageRequires } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { counts, listInbox, listLog, listTypes, previewRun } from '@/modules/waFollowup/server/service';
import { createFollowupForm, markFollowupRepliedForm, runFollowupsForm, saveFollowupTypeForm, sendFollowupNowForm } from '@/app/actions/waFollowup';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'WhatsApp Follow-up · Ceebuild' };
export const dynamic = 'force-dynamic';

const STATUS: Record<string, string> = { WAITING: 'Waiting', REPLIED: 'Replied', SUPERSEDED: 'Superseded' };
const TONE: Record<string, string> = { WAITING: 'bg-amber-100 text-amber-800', REPLIED: 'bg-emerald-100 text-emerald-800', SUPERSEDED: 'bg-slate-100 text-slate-600' };
const MODE: Record<string, string> = { DAILY: 'Every day', DAILY_WORKING: 'Every working day (Mon-Sat, no holidays)', EVERY_N_DAYS: 'Every N days', NEVER: 'Never re-sent' };

/**
 * WhatsApp Follow-up (Puja 21-12-2026). One query / message / suggestion = one number (C-0001) = one WhatsApp message from the
 * app's AI Team number to Puja. Views (left-panel sub-items, ?tab=): log · preview (dry run) · types (Puja's instruction per
 * type) · inbox (her number's message log).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string; q?: string; status?: string }> }) {
  const role = await pageRequires('users.manage');
  const admin = isAdminRole(role);
  const sp = await searchParams;
  const tab = ['log', 'preview', 'types', 'inbox'].includes(sp.tab ?? '') ? (sp.tab as string) : 'log';
  const back = `/admin/whatsapp-followup${tab === 'log' ? '' : `?tab=${tab}`}`;
  const [sum, types] = await Promise.all([counts(), listTypes()]);
  return (
    <Screen>
      <PageHead eyebrow="Admin" title="WhatsApp Follow-up" />
      <Msg msg={sp.msg} />
      <p className="small">
        One query, message or suggestion = one number and one WhatsApp message (No. C-0001, C = Ceebuild app) from the AI Team number to Puja. Her reply is saved on the
        record, matched by the number she writes first (for example &quot;C-0003 approved&quot;) or by the message she quotes. Anything still waiting is sent again as a fresh
        message with a new number by its type&apos;s instruction (Types view). Waiting {sum.WAITING ?? 0} · Replied {sum.REPLIED ?? 0} · Superseded {sum.SUPERSEDED ?? 0}.
        The daily job wa-followup (Admin › Scheduler) only previews while its auto-send is OFF; an Admin's Send now is a manual send.
      </p>
      {!types.setUp && <p className="small" style={{ color: 'var(--bad)' }}>The tables are not on the server yet (migration 20261231200000_wa_followup_tab – apply it from Admin › Maintenance after the DB backup).</p>}
      {tab === 'log' && <LogView q={sp.q} status={sp.status} admin={admin} back={back} types={types.types.map((t) => [t.key, t.label])} />}
      {tab === 'preview' && <PreviewView admin={admin} back={back} />}
      {tab === 'types' && <TypesView types={types.types} admin={admin} back={back} />}
      {tab === 'inbox' && <InboxView />}
    </Screen>
  );
}

async function LogView({ q, status, admin, back, types }: { q?: string; status?: string; admin: boolean; back: string; types: [string, string][] }) {
  const { rows } = await listLog({ q, status });
  return (
    <>
      <form action="/admin/whatsapp-followup" className="flex flex-wrap items-center gap-2" style={{ margin: '8px 0' }}>
        <input name="q" defaultValue={q ?? ''} placeholder="Number, subject, reply…" className={field} />
        <select name="status" defaultValue={status ?? ''} className={field}>
          <option value="">All statuses</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className={btn}>Filter</button>
      </form>
      {admin && (
        <Card title="New follow-up (one item = one number)">
          <form action={createFollowupForm} className="grid gap-2" style={{ maxWidth: 720 }}>
            <input type="hidden" name="_back" value={back} />
            <select name="typeKey" className={field}>{types.map(([k, l]) => <option key={k} value={k}>{k} – {l}</option>)}</select>
            <input name="subject" required placeholder="Subject (one line)" className={field} />
            <textarea name="body" rows={3} placeholder="Message (optional)" className="rounded-lg border border-slate-300 p-2 text-sm" />
            <input name="refKey" placeholder="Item reference (optional, stops a second record for the same item)" className={field} />
            <input name="originTask" placeholder="Originating task (optional)" className={field} />
            <div><button className={btn}>Create</button></div>
          </form>
        </Card>
      )}
      <Card title={`Log (${rows.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-slate-100 text-left text-xs uppercase">
                <th className="p-1.5">No.</th><th className="p-1.5">Type</th><th className="p-1.5">Subject</th><th className="p-1.5">Message</th><th className="p-1.5">Sent at</th>
                <th className="p-1.5">Status</th><th className="p-1.5">Reply</th><th className="p-1.5">Replied at</th><th className="p-1.5">Instruction</th><th className="p-1.5">Originating task</th><th className="p-1.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-slate-200 align-top">
                  <td className="p-1.5 font-semibold whitespace-nowrap">{r.no}{r.resendOf && <div className="text-xs font-normal text-slate-500">re-send of {r.resendOf}</div>}{r.supersededBy && <div className="text-xs font-normal text-slate-500">now {r.supersededBy}</div>}</td>
                  <td className="p-1.5 text-xs">{r.typeLabel}</td>
                  <td className="p-1.5" style={{ maxWidth: 260 }}>{r.subject}</td>
                  <td className="p-1.5 whitespace-pre-wrap text-xs" style={{ maxWidth: 360 }}>{r.message}</td>
                  <td className="p-1.5 text-xs whitespace-nowrap">{r.sentAt ?? (r.sendState === 'FAILED' ? 'Not sent – failed' : 'Not sent yet')}{r.sendError && <div className="text-slate-500">{r.sendError}</div>}</td>
                  <td className="p-1.5"><span className={`rounded-full px-2 py-0.5 text-xs ${TONE[r.status] ?? ''}`}>{STATUS[r.status] ?? r.status}</span></td>
                  <td className="p-1.5 whitespace-pre-wrap" style={{ maxWidth: 260 }}>{r.reply ?? '–'}</td>
                  <td className="p-1.5 text-xs whitespace-nowrap">{r.repliedAt ?? '–'}</td>
                  <td className="p-1.5 text-xs whitespace-pre-wrap" style={{ maxWidth: 280 }}>{r.instruction.slice(0, 280)}{r.instruction.length > 280 ? '…' : ''}</td>
                  <td className="p-1.5 text-xs">{r.originTask ?? '–'}</td>
                  <td className="p-1.5">
                    {admin && r.status === 'WAITING' && (
                      <>
                        <form action={sendFollowupNowForm} className="mb-1"><input type="hidden" name="_back" value={back} /><input type="hidden" name="id" value={r.id} /><button className={btn}>{r.sendState === 'SENT' ? 'Send again (new number)' : 'Send now'}</button></form>
                        <form action={markFollowupRepliedForm} className="flex gap-1"><input type="hidden" name="_back" value={back} /><input type="hidden" name="id" value={r.id} /><input name="reply" placeholder="Her reply" className={field} style={{ width: 140 }} /><button className={btn}>Save</button></form>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && <tr><td className="p-2 text-slate-500" colSpan={11}>Nothing recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

async function PreviewView({ admin, back }: { admin: boolean; back: string }) {
  const p = await previewRun();
  return (
    <Card title={`Dry run – what the next run would send (${p.items.length})`}>
      <p className="small">
        To {p.to} (Puja) · job auto-send is {p.autoSend ? 'ON' : 'OFF'}. This list is exact: one message per number, nothing is written or sent. Numbers shown are the next ones in the
        sequence and are only taken when a real run happens.{p.note ? ` ${p.note}` : ''}
      </p>
      {admin && (
        <form action={runFollowupsForm} className="my-2 flex gap-2">
          <input type="hidden" name="_back" value={back} />
          <button name="dry" value="1" className={btn}>Dry run again</button>
          <button name="dry" value="0" className={btn} title="Sends only when the job wa-followup has auto-send ON; otherwise it only previews.">Run now</button>
        </form>
      )}
      {p.items.map((i) => (
        <div key={i.no} className="mb-2 rounded border border-slate-200 p-2">
          <div className="text-xs text-slate-500">{i.kind}{i.supersedes ? ` · replaces ${i.supersedes}` : ''} · {i.typeKey}</div>
          <pre className="whitespace-pre-wrap text-[13px]">{i.text}</pre>
        </div>
      ))}
      {!p.items.length && <p className="small">Nothing would be sent now.</p>}
    </Card>
  );
}

function TypesView({ types, admin, back }: { types: Awaited<ReturnType<typeof listTypes>>['types']; admin: boolean; back: string }) {
  return (
    <>
      {types.map((t) => (
        <Card key={t.key} title={`${t.key} – ${t.label}`}>
          <p className="small">
            Re-send: {MODE[t.resendMode]}{t.resendMode === 'EVERY_N_DAYS' ? ` (${t.resendEveryDays})` : ''} · Forward to: {t.forwardTo || '–'} · From task: {t.sourceTask || '–'} ·{' '}
            {t.instructionBy ? `Instruction set by ${t.instructionBy}` : 'Instruction is a DRAFT – Puja has not confirmed it yet'} · {t.active ? 'Active' : 'Inactive'}
          </p>
          {admin ? (
            <form action={saveFollowupTypeForm} className="grid gap-2" style={{ maxWidth: 760 }}>
              <input type="hidden" name="_back" value={back} />
              <input type="hidden" name="key" value={t.key} />
              <input name="label" defaultValue={t.label} className={field} />
              <textarea name="instruction" rows={4} defaultValue={t.instruction} className="rounded-lg border border-slate-300 p-2 text-sm" />
              <div className="flex flex-wrap gap-2">
                <select name="resendMode" defaultValue={t.resendMode} className={field}>{Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <input name="resendEveryDays" type="number" min={1} max={60} defaultValue={t.resendEveryDays} className={field} style={{ width: 90 }} />
                <input name="forwardTo" defaultValue={t.forwardTo ?? ''} placeholder="Forward her reply to…" className={field} />
                <select name="active" defaultValue={t.active ? 'true' : 'false'} className={field}><option value="true">Active</option><option value="false">Inactive</option></select>
                <button className={btn}>Save instruction</button>
              </div>
            </form>
          ) : (
            <p className="whitespace-pre-wrap text-[13px]">{t.instruction}</p>
          )}
        </Card>
      ))}
      {admin && (
        <Card title="New type">
          <form action={saveFollowupTypeForm} className="grid gap-2" style={{ maxWidth: 760 }}>
            <input type="hidden" name="_back" value={back} />
            <input name="key" placeholder="KEY_LIKE_THIS" className={field} />
            <input name="label" placeholder="Name" className={field} />
            <textarea name="instruction" rows={3} placeholder="Puja's instruction: what to do with her reply, whether it is re-sent, who to forward to" className="rounded-lg border border-slate-300 p-2 text-sm" />
            <div className="flex flex-wrap gap-2">
              <select name="resendMode" defaultValue="DAILY" className={field}>{Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <input name="resendEveryDays" type="number" min={1} max={60} defaultValue={1} className={field} style={{ width: 90 }} />
              <input name="forwardTo" placeholder="Forward her reply to…" className={field} />
              <button className={btn}>Add type</button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}

async function InboxView() {
  const { rows, pujaInstance, setUp } = await listInbox();
  return (
    <Card title={`Log of Puja's number (${rows.length})`}>
      <p className="small">
        Her replies and the app&apos;s numbered messages, from the WhatsApp message record. {pujaInstance ? `Messages other people send to her number are included from the instance "${pujaInstance}".` : 'Messages other people send to her own number appear here once her number\'s Evolution instance posts to the message-record webhook and WA_FOLLOWUP_PUJA_INSTANCE (exec_settings) names it.'}
        {!setUp && ' The message record table is not on the server yet.'}
      </p>
      <table className="w-full border-collapse text-[13px]">
        <thead><tr className="bg-slate-100 text-left text-xs uppercase"><th className="p-1.5">When</th><th className="p-1.5">From</th><th className="p-1.5">Message</th></tr></thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id} className={`border-b border-slate-200 align-top ${m.fromMe ? 'bg-emerald-50' : ''}`}>
              <td className="p-1.5 text-xs whitespace-nowrap">{m.at}</td>
              <td className="p-1.5 text-xs">{m.fromMe ? 'App number (out)' : `${m.senderName ?? ''} ${m.sender ?? ''}`.trim() || m.chat}{m.instance ? <div className="text-slate-500">{m.instance}</div> : null}</td>
              <td className="p-1.5 whitespace-pre-wrap" style={{ maxWidth: 640 }}>{(m.body ?? '').slice(0, 800)}</td>
            </tr>
          ))}
          {!rows.length && <tr><td className="p-2 text-slate-500" colSpan={3}>No message recorded yet.</td></tr>}
        </tbody>
      </table>
    </Card>
  );
}
