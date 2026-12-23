'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError, fieldCls } from '@/components/Modal';
import {
  answerClientFollowupItemAction,
  createClientFollowupAction,
  listClientFollowupsAction,
  sendClientFollowupNowAction,
  setClientFollowupStatusAction,
  updateClientFollowupAction,
} from '@/app/actions/clientFollowups';
import type { listClientFollowups } from '../server/clientFollowups';

type Data = Awaited<ReturnType<typeof listClientFollowups>>;
type Res = { success: true; data: unknown } | { success: false; error: string };
const time = (iso: string | null) => (!iso ? '–' : iso === 'next run' ? 'next run' : new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }));
const TONE: Record<string, string> = { OPEN: 'bg-blue-100 text-blue-800', HELD: 'bg-amber-100 text-amber-800', ANSWERED: 'bg-emerald-100 text-emerald-800', CLOSED: 'bg-slate-100 text-slate-600' };
const EMPTY = { title: '', po: '', groupName: '', mentionNumbers: '', greeting: '', items: '', askedOn: '', askedTo: '', closingNote: '', intervalHours: '3' };

/**
 * Client query follow-ups (Puja 21-12-2026, LCC PO 42008150): points asked of a client, reminded in the client's
 * WhatsApp group by the app number every N hours (staff hours) until each point is marked answered here.
 */
export function ClientFollowupsPage({ isAdmin, canEdit }: { isAdmin: boolean; canEdit: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [preview, setPreview] = useState<number | null>(null);

  const load = useCallback(async () => {
    const r = await listClientFollowupsAction(all);
    if (r.success) {
      setData(r.data);
      setError('');
    } else setError(r.error);
  }, [all]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<Res>) => {
    setBusy(true);
    setError('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error);
    setNote(typeof r.data === 'string' ? r.data : 'Done.');
    void load();
    return true;
  };
  const ask = (q: string, d = '') => (window.prompt(q, d) ?? '').trim();

  if (!data) return error ? <FormError error={error} /> : <p className="text-sm text-slate-500">Loading the client follow-ups…</p>;
  const job = data.job;
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
        <div className="text-sm font-bold text-slate-900">Client query follow-ups (WhatsApp group)</div>
        Points we asked a client and are waiting on. The app&apos;s WhatsApp number (AI Team) posts the points still pending in the client&apos;s group every interval (default 3 h), only 9 am–7 pm Mon–Sat, not on company holidays.
        Mark a point answered when the client replies – it drops out; when every point is answered the reminders stop by themselves. The app number must be a member of the group.{' '}
        {job ? (
          <span className={job.enabled && job.autoSend ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>
            {!job.enabled ? 'Job client-query-followup is OFF (Admin › Scheduler).' : job.autoSend ? 'Auto-send ON.' : 'Auto-send OFF on job client-query-followup – logged as "would send" only.'} Last run {time(job.lastRunAt)}.
          </span>
        ) : (
          <span className="font-semibold text-rose-700">Job not set up yet (migration 20261231000000_client_query_followups is applied by itself when the app starts).</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show answered / closed too
        </label>
        <span className="flex-1" />
        {canEdit && !form && (
          <Button size="sm" onClick={() => setForm({ ...EMPTY })}>
            New follow-up
          </Button>
        )}
      </div>
      <FormError error={error} />
      {note && <p className="text-xs text-emerald-700">{note}</p>}

      {form && (
        <div className="grid gap-2 rounded-xl border border-blue-200 bg-blue-50/40 p-3 text-xs sm:grid-cols-2">
          {(
            [
              ['title', 'Title (client + PO + subject)'],
              ['po', 'PO no. (optional)'],
              ['groupName', 'WhatsApp group name (exact)'],
              ['mentionNumbers', 'Tag mobiles (comma separated)'],
              ['greeting', 'Greeting names (e.g. Arun ji, Mohan ji)'],
              ['askedOn', 'Asked on (YYYY-MM-DD, default today)'],
              ['askedTo', 'Asked to / how (e.g. Arun ji on WhatsApp)'],
              ['intervalHours', 'Remind every (hours)'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex flex-col gap-0.5">
              <span className="font-semibold text-slate-600">{label}</span>
              <input className={fieldCls} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            </label>
          ))}
          <label className="flex flex-col gap-0.5 sm:col-span-2">
            <span className="font-semibold text-slate-600">Points – one per line (optional: text | asked on | asked to)</span>
            <textarea className={`${fieldCls} min-h-24`} value={form.items} onChange={(e) => setForm({ ...form, items: e.target.value })} />
          </label>
          <label className="flex flex-col gap-0.5 sm:col-span-2">
            <span className="font-semibold text-slate-600">Closing line (e.g. what is on hold till they reply)</span>
            <input className={fieldCls} value={form.closingNote} onChange={(e) => setForm({ ...form, closingNote: e.target.value })} />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <Button size="sm" disabled={busy} onClick={async () => (await act(() => createClientFollowupAction(form))) && setForm(null)}>
              Create
            </Button>
            <Button size="sm" variant="outline" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {!data.rows.length ? (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">No client follow-up open.</p>
      ) : (
        data.rows.map((r) => (
          <div key={r.id} className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
            <div className="flex flex-wrap items-start gap-2">
              <div className="flex-1">
                <div className="text-sm font-bold text-slate-900">
                  {r.title}{' '}
                  {r.orderId && (
                    <a href={`/orders/${r.orderId}`} className="text-xs font-semibold text-blue-700 hover:underline">
                      PO {r.po}
                    </a>
                  )}
                </div>
                <div className="text-slate-500">
                  Group <b>{r.groupName}</b> · every {r.intervalHours} h · {r.sendCount} reminder(s) · last {time(r.lastSentAt)} · next {r.nextDue ? time(r.nextDue) : '–'}
                  {r.mentionNumbers && <> · tags {r.mentionNumbers}</>}
                </div>
                {r.lastResult && <div className={r.lastResult.startsWith('FAILED') ? 'text-rose-700' : 'text-slate-400'}>{r.lastResult}</div>}
                {r.holdReason && <div className="text-amber-800">On hold: {r.holdReason}</div>}
                {r.closedReason && <div className="text-slate-500">Closed: {r.closedReason}</div>}
              </div>
              <span className={`rounded-full px-2 py-0.5 font-semibold ${TONE[r.status] ?? ''}`}>{r.status}</span>
            </div>
            <ul className="mt-2 flex flex-col gap-1">
              {r.items.map((it) => (
                <li key={it.key} className={`flex flex-wrap items-start gap-2 rounded-md px-2 py-1 ${it.answeredOn ? 'bg-emerald-50 text-slate-500' : 'bg-slate-50'}`}>
                  <span className="font-bold">({it.key})</span>
                  <span className="flex-1">
                    <span className={it.answeredOn ? 'line-through' : ''}>{it.text}</span>
                    <span className="block text-[11px] text-slate-400">
                      {it.askedOn ? `asked ${it.askedOn}` : ''} {it.askedTo ?? ''}
                      {it.answeredOn ? ` · answered ${it.answeredOn}${it.answer ? `: ${it.answer}` : ''}` : ''}
                    </span>
                  </span>
                  {canEdit && r.status !== 'CLOSED' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void act(() => (it.answeredOn ? answerClientFollowupItemAction(r.id, it.key, '') : answerClientFollowupItemAction(r.id, it.key, ask(`Client's answer for (${it.key}) – optional`))))}
                    >
                      {it.answeredOn ? 'Re-open' : 'Answered'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setPreview(preview === r.id ? null : r.id)}>
                {preview === r.id ? 'Hide message' : 'Next message'}
              </Button>
              {canEdit && r.status === 'OPEN' && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { const w = ask('Reason to hold the reminders'); if (w) void act(() => setClientFollowupStatusAction(r.id, 'hold', w)); }}>
                  Hold
                </Button>
              )}
              {canEdit && (r.status === 'HELD' || r.status === 'CLOSED') && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => setClientFollowupStatusAction(r.id, 'resume', ''))}>
                  Resume
                </Button>
              )}
              {canEdit && r.status !== 'CLOSED' && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { const w = ask('Reason to close (no more reminders)'); if (w) void act(() => setClientFollowupStatusAction(r.id, 'close', w)); }}>
                  Close
                </Button>
              )}
              {canEdit && r.status !== 'CLOSED' && (
                <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => { const v = ask('Add points – one per line', ''); if (v) void act(() => updateClientFollowupAction(r.id, { addItems: v })); }}>
                    Add point
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => { const v = ask('Tag mobiles (comma separated)', r.mentionNumbers); void act(() => updateClientFollowupAction(r.id, { mentionNumbers: v })); }}>
                    Tags
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => { const v = ask('Remind every (hours)', String(r.intervalHours)); if (v) void act(() => updateClientFollowupAction(r.id, { intervalHours: v })); }}>
                    Interval
                  </Button>
                </>
              )}
              {isAdmin && r.status === 'OPEN' && (
                <Button size="sm" disabled={busy} onClick={() => { if (window.confirm(`Send the reminder to "${r.groupName}" now?`)) void act(() => sendClientFollowupNowAction(r.id)); }}>
                  Send now
                </Button>
              )}
            </div>
            {preview === r.id && <pre className="mt-2 whitespace-pre-wrap rounded-md bg-slate-900 p-2 text-[11px] text-slate-100">{r.preview ?? 'Nothing pending – no message.'}</pre>}
          </div>
        ))
      )}
    </div>
  );
}
