'use client';

import { useEffect, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { feedbackAddDetailAction, feedbackMineAction, feedbackSubmitAction } from '@/app/actions/assistant';
import { FEEDBACK_TYPE_LABEL, STATUS_LABEL, type FeedbackStatus, type FeedbackType } from '@/lib/assistant/feedback';
import { fmtTime } from '@/lib/assistant/types';
import type { FeedbackView } from '../server/feedback';
import { useDictation } from './useDictation';

const inp = 'w-full rounded border border-slate-300 px-2 py-1 text-xs';

/** Bug / change / new feature report from any page (text, voice dictation, screenshot). */
export function FeedbackForm({ lang }: { lang: string }) {
  const [type, setType] = useState<FeedbackType>('BUG');
  const [f, setF] = useState({ title: '', description: '', steps: '', expected: '', actual: '' });
  const [shot, setShot] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ id: number; similar: { id: number; score: number; title: string }[]; proposedPriority: string } | null>(null);
  const dict = useDictation(lang, (t) => setF((x) => ({ ...x, description: x.description ? `${x.description} ${t}` : t })));

  const submit = async () => {
    setBusy(true);
    setError('');
    const fd = new FormData();
    fd.set('type', type);
    Object.entries(f).forEach(([k, v]) => fd.set(k, v));
    fd.set('page', window.location.pathname + window.location.search);
    if (shot) fd.set('screenshot', shot);
    const r = await feedbackSubmitAction(fd);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setDone(r.data);
    setF({ title: '', description: '', steps: '', expected: '', actual: '' });
    setShot(null);
  };

  if (done)
    return (
      <div className="space-y-2 text-xs">
        <p className="text-emerald-700">Sent as #{done.id} (proposed priority {done.proposedPriority}). Admin will review it; you will see each step under Updates.</p>
        {done.similar.length > 0 && (
          <p className="text-amber-800">Looks similar to: {done.similar.map((s) => `#${s.id} ${s.title}`).join('; ')} – Admin may merge them.</p>
        )}
        <button type="button" className="rounded border border-slate-300 px-2 py-0.5" onClick={() => setDone(null)}>Report another</button>
      </div>
    );

  return (
    <form
      className="space-y-2 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex gap-1">
        {(Object.keys(FEEDBACK_TYPE_LABEL) as FeedbackType[]).map((t) => (
          <button key={t} type="button" onClick={() => setType(t)} className={`flex-1 rounded border px-2 py-1 ${type === t ? 'border-blue-600 bg-blue-50 font-semibold text-blue-800' : 'border-slate-300'}`}>
            {FEEDBACK_TYPE_LABEL[t]}
          </button>
        ))}
      </div>
      <input className={inp} placeholder="Short title (optional)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      <div className="flex gap-1">
        <textarea className={inp} rows={3} placeholder={type === 'BUG' ? 'What went wrong?' : 'What should change / what do you need?'} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        {dict.supported && (
          <button type="button" onClick={dict.toggle} aria-label="Speak" className={`self-start rounded p-1 ${dict.on ? 'bg-rose-100 text-rose-700' : 'text-slate-500 hover:bg-slate-100'}`}>
            {dict.on ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
        )}
      </div>
      {type === 'BUG' && (
        <>
          <textarea className={inp} rows={2} placeholder="Steps (what you clicked)" value={f.steps} onChange={(e) => setF({ ...f, steps: e.target.value })} />
          <input className={inp} placeholder="Expected" value={f.expected} onChange={(e) => setF({ ...f, expected: e.target.value })} />
          <input className={inp} placeholder="Actual" value={f.actual} onChange={(e) => setF({ ...f, actual: e.target.value })} />
        </>
      )}
      <label className="block">
        <span className="text-slate-600">Screenshot (optional)</span>
        <input type="file" accept="image/*" className="block text-[11px]" onChange={(e) => setShot(e.target.files?.[0] ?? null)} />
      </label>
      <p className="text-[11px] text-slate-500">Page, your name and role are added automatically.</p>
      {error && <p className="text-rose-700">{error}</p>}
      <button type="submit" disabled={busy} className="rounded bg-blue-600 px-3 py-1 font-semibold text-white disabled:opacity-50">{busy ? 'Sending…' : 'Send to Admin'}</button>
    </form>
  );
}

/** The user's own reports with status; add detail when Admin asked for it. */
export function MyReports() {
  const [rows, setRows] = useState<FeedbackView[] | null>(null);
  const [detail, setDetail] = useState<Record<number, string>>({});
  const [error, setError] = useState('');
  const load = async () => {
    const r = await feedbackMineAction();
    if (r.success) setRows(r.data);
    else setError(r.error);
  };
  useEffect(() => {
    void load();
  }, []);
  if (!rows) return <p className="text-slate-500">{error || 'Loading…'}</p>;
  if (!rows.length) return <p className="text-slate-500">No reports yet.</p>;
  return (
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.id} className="rounded border border-slate-200 px-2 py-1">
          <b>#{r.id}</b> {r.title} <span className="text-slate-500">· {FEEDBACK_TYPE_LABEL[r.type as FeedbackType] ?? r.type}</span>
          <p className="text-slate-600">
            {STATUS_LABEL[r.status as FeedbackStatus] ?? r.status}
            {r.adminRemark ? ` – ${r.adminRemark}` : ''}
            {r.targetDate ? ` · target ${r.targetDate}` : ''} · {fmtTime(r.createdAt)}
          </p>
          {r.status === 'NEEDS_DETAIL' && (
            <div className="mt-1 flex gap-1">
              <input className={inp} placeholder="Add the detail Admin asked for" value={detail[r.id] ?? ''} onChange={(e) => setDetail({ ...detail, [r.id]: e.target.value })} />
              <button
                type="button"
                className="rounded bg-blue-600 px-2 text-white"
                onClick={() =>
                  void feedbackAddDetailAction(r.id, detail[r.id] ?? '').then((x) => {
                    if (!x.success) setError(x.error);
                    else void load();
                  })
                }
              >
                Send
              </button>
            </div>
          )}
        </li>
      ))}
      {error && <li className="text-rose-700">{error}</li>}
    </ul>
  );
}
