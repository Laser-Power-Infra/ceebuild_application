'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError, fieldCls } from '@/components/Modal';
import {
  closeDrawingFollowupAction,
  holdDrawingFollowupAction,
  listDrawingFollowupsAction,
  refreshDrawingFollowupsAction,
  resumeDrawingFollowupAction,
  sendDrawingFollowupAction,
  setDrawingFollowupRecipientsAction,
} from '@/app/actions/drawingFollowups';
import type { listFollowups } from '../server/drawingFollowups';

type Data = Awaited<ReturnType<typeof listFollowups>>;
const dmy = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('-') : '–');
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
const KIND: Record<string, string> = { NOT_AVAILABLE: 'Approved drawing not available', TO_CONFIRM: 'Drawing to confirm (no. / rev)' };
const TONE: Record<string, string> = { DRAFT: 'bg-slate-100 text-slate-700', QUEUED: 'bg-blue-100 text-blue-800', SENT: 'bg-emerald-100 text-emerald-800', FAILED: 'bg-rose-100 text-rose-800', HELD: 'bg-amber-100 text-amber-800', CLOSED: 'bg-slate-100 text-slate-500' };

/**
 * Drawing follow-ups to clients (Puja 10-12-2026): approved drawings not available / drawings to confirm, one row per
 * order + kind, a reminder every day at the send time until received / confirmed. Send / Hold / Close and the
 * recipients (before the first send) are Admin's; the app never mails – n8n sends from the Laser mailbox.
 */
export function DrawingFollowupsPage({ isAdmin }: { isAdmin: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [rcp, setRcp] = useState<{ id: number; to: string; cc: string } | null>(null);

  const load = useCallback(async () => {
    const r = await listDrawingFollowupsAction(all);
    if (r.success) {
      setData(r.data);
      setError('');
    } else setError(r.error);
  }, [all]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<{ success: true; data: unknown } | { success: false; error: string }>) => {
    setBusy(true);
    setError('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error);
    setNote(typeof r.data === 'string' ? r.data : 'Done.');
    void load();
  };
  const ask = (q: string) => (window.prompt(q) ?? '').trim();

  if (!data) return error ? <FormError error={error} /> : <p className="text-sm text-slate-500">Loading the drawing follow-ups…</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
        <div className="text-sm font-bold text-slate-900">Drawing follow-ups to clients</div>
        One mail per order: approved drawings needed to start production, or drawings whose no. / revision is to be confirmed. Before every reminder the app reads the client’s own mails: a reply = Hold with the reason. A drawing the client has already sent is checked by us and mailed only by Send. Clients without reminders (LCC) get none. A reminder goes at most once a day at <b>{data.sendTime} IST</b> (Sundays included) until the drawings are in the
        library / confirmed, or an Admin holds it. Cc Puja and techsupport (Soumitra). Sent only by n8n from the Laser mailbox.{' '}
        <span className={data.autoSend && data.templateApproved ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>
          {data.autoSend ? (data.templateApproved ? 'Auto-send ON – rows are queued by themselves.' : `Auto-send ON but the mail text (${data.templateVersion}) is not approved – rows stay Draft.`) : 'Auto-send OFF (DRAWING_FOLLOWUP_AUTO_SEND) – rows are Draft ("would send"); press Send per row.'}
        </span>
        {!data.ready && <div className="mt-1 font-semibold text-rose-700">The table is not there yet – apply migration 20261216150000_drawing_followups (set up by the app on its next start).</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show closed too
        </label>
        <span className="flex-1" />
        {isAdmin && (
          <Button size="sm" variant="outline" disabled={busy || !data.ready} onClick={() => void act(refreshDrawingFollowupsAction)}>
            Refresh from the library now
          </Button>
        )}
      </div>
      <FormError error={error} />
      {note && <p className="text-xs text-emerald-700">{note}</p>}
      {!data.rows.length ? (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">No drawing follow-up open.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>{['PO', 'Kind', 'Items / files', 'To / Cc', 'Pending since', 'Reminders', 'Last sent', 'Next due', 'Status', 'Actions'].map((h) => <th key={h} className="px-2 py-2 font-bold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <Fragment key={r.id}>
                  <tr className={`border-t border-slate-100 align-top ${r.overdue ? 'bg-amber-50/60' : ''}`}>
                    <td className="whitespace-nowrap px-2 py-2">
                      <a href={`/orders/${r.orderId}?tab=mapping`} className="font-semibold text-blue-700 hover:underline">{r.po}</a>
                      {r.client && <div className="max-w-[14rem] text-slate-500">{r.client}</div>}
                    </td>
                    <td className="px-2 py-2">{KIND[r.kind] ?? r.kind}</td>
                    <td className="max-w-[22rem] px-2 py-2">
                      {r.items.map((it, i) => <div key={i}>{it.drawingNo ? `Approved drawing ${it.drawingNo}` : `Approved drawing / GA for ${it.item ?? 'the structures of this PO'}`}{it.marks.length ? ` – ${it.marks.length} mark(s)` : ''}</div>)}
                      {r.files.map((f) => <div key={f.fileId}><a href={f.href} target="_blank" rel="noreferrer" className="text-amber-800 underline">{f.fileName}</a>{f.marks.length ? ` – ${f.marks.length} mark(s)` : ' – order-level'}</div>)}
                    </td>
                    <td className="max-w-[16rem] px-2 py-2">
                      <div>{r.to ?? <span className="font-semibold text-rose-700">no client e-mail</span>}</div>
                      <div className="text-slate-500">cc {r.cc ?? '–'}</div>
                      {r.recipientsSource && <div className="text-[10px] text-slate-400">{r.recipientsSource}</div>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2">{dmy(r.pendingSince)} ({r.pendingDays} days)</td>
                    <td className="px-2 py-2 tabular-nums">{r.sendCount}</td>
                    <td className="whitespace-nowrap px-2 py-2">{dmy(r.lastSent)}</td>
                    <td className="whitespace-nowrap px-2 py-2">{r.status === 'CLOSED' || r.status === 'HELD' ? '–' : time(r.nextDue)}</td>
                    <td className="px-2 py-2">
                      <span className={`rounded-full px-2 py-0.5 font-semibold ${TONE[r.status] ?? ''}`}>{r.status === 'DRAFT' ? 'Draft (would send)' : r.status}</span>
                      {r.holdReason && <div className="mt-1 text-amber-800">{r.holdReason}</div>}
                      {r.error && <div className="mt-1 text-rose-700">{r.error}</div>}
                      {r.closedReason && <div className="mt-1 text-slate-500">{r.closedReason}</div>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2">
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide mail' : 'Mail preview'}</Button>
                        {isAdmin && ['DRAFT', 'FAILED', 'SENT'].includes(r.status) && <Button size="sm" disabled={busy} onClick={() => void act(() => sendDrawingFollowupAction(r.id))}>Send</Button>}
                        {isAdmin && r.status !== 'CLOSED' && r.status !== 'HELD' && <Button size="sm" variant="outline" disabled={busy} onClick={() => { const why = ask('Reason for the hold'); if (why) void act(() => holdDrawingFollowupAction(r.id, why)); }}>Hold</Button>}
                        {isAdmin && r.status === 'HELD' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => resumeDrawingFollowupAction(r.id))}>Resume</Button>}
                        {isAdmin && r.status !== 'CLOSED' && <Button size="sm" variant="outline" disabled={busy} onClick={() => { const why = ask('Reason for closing (e.g. drawings received by hand)'); if (why) void act(() => closeDrawingFollowupAction(r.id, why)); }}>Close</Button>}
                        {isAdmin && r.canEditRecipients && <Button size="sm" variant="outline" onClick={() => setRcp({ id: r.id, to: r.to ?? '', cc: r.cc ?? '' })}>Recipients</Button>}
                      </div>
                    </td>
                  </tr>
                  {rcp?.id === r.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={10} className="px-2 py-2">
                        <div className="flex flex-wrap items-end gap-2">
                          <label className="flex-1">To<input className={fieldCls} value={rcp.to} onChange={(e) => setRcp({ ...rcp, to: e.target.value })} /></label>
                          <label className="flex-1">Cc<input className={fieldCls} value={rcp.cc} onChange={(e) => setRcp({ ...rcp, cc: e.target.value })} /></label>
                          <Button size="sm" disabled={busy} onClick={() => void act(() => setDrawingFollowupRecipientsAction(r.id, rcp.to, rcp.cc)).then(() => setRcp(null))}>Save</Button>
                          <Button size="sm" variant="outline" onClick={() => setRcp(null)}>Cancel</Button>
                        </div>
                      </td>
                    </tr>
                  )}
                  {open === r.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={10} className="px-2 py-2">
                        <div className="font-semibold">{r.subject}</div>
                        <pre className="mt-1 whitespace-pre-wrap font-sans text-slate-700">{r.body}</pre>
                        {r.files.length > 0 && <div className="mt-1 text-slate-500">Attachments: {r.files.map((f) => f.fileName).join(', ')}</div>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
