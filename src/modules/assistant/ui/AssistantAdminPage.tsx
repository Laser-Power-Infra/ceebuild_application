'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, type Tone } from '@/modules/rm/ui/parts';
import {
  assistantAnswerQueueAction,
  assistantFaqListAction,
  assistantFaqSaveAction,
  assistantFaqSuggestionsAction,
  assistantQueueAction,
  assistantSetUserAction,
  assistantSettingsAction,
  assistantUpdateSettingAction,
  assistantUsageAction,
  assistantUsersAction,
  feedbackDeleteAction,
  feedbackListAction,
  feedbackMoveAction,
  feedbackUpdateAction,
} from '@/app/actions/assistant';
import { DEPTS, DEPT_LABEL } from '@/lib/assistant/questions';
import { FEEDBACK_TYPE_LABEL, STATUS_LABEL, type FeedbackStatus, type FeedbackType } from '@/lib/assistant/feedback';
import { fmtTime } from '@/lib/assistant/types';
import type { FeedbackView } from '../server/feedback';
import type { listQueue, usageReport } from '../server/admin';

type QueueRow = Awaited<ReturnType<typeof listQueue>>[number];
type Usage = Awaited<ReturnType<typeof usageReport>>;

type Tab = 'queue' | 'faq' | 'feedback' | 'backlog' | 'users' | 'settings' | 'usage';
const TABS: [Tab, string][] = [
  ['queue', 'Ask-admin queue'],
  ['faq', 'FAQ'],
  ['feedback', 'Feedback approval'],
  ['backlog', 'Development backlog'],
  ['users', 'Users & AI access'],
  ['settings', 'AI settings & spend'],
  ['usage', 'Usage report'],
];
const STATUS_TONE: Record<string, Tone> = { SUBMITTED: 'amber', NEEDS_DETAIL: 'amber', ACCEPTED: 'blue', IN_PROGRESS: 'blue', IN_TEST: 'blue', RELEASED: 'green', REJECTED: 'red', MERGED: 'slate', OPEN: 'amber', ANSWERED: 'green', FAQ: 'green', CLOSED: 'slate' };
const btn = 'rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-50 disabled:opacity-50';
const btnP = 'rounded bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50';

/** Admin side of Ask Ceebuild (spec 7D): queue, FAQ, feedback approval, Minmoy's backlog, AI access, spend, usage. */
export function AssistantAdminPage({ initialTab }: { initialTab: string }) {
  const [tab, setTab] = useState<Tab>((TABS.find(([k]) => k === initialTab)?.[0] ?? 'queue') as Tab);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Ask Ceebuild – Admin</h1>
        <p className="text-xs text-slate-500">
          Guided mode (no AI) for everyone; AI mode only for Admin users and users switched on below. Unanswered questions come to the Ask-admin queue; frequent ones become FAQ.
          Bug / change / feature reports are approved here and then worked in the backlog; the reporter is notified at each step. Release notes: <Link href="/assistant/whats-new" className="text-blue-700 underline">What&apos;s new</Link>.
        </p>
      </div>
      <nav className="flex flex-wrap gap-1">
        {TABS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`rounded-md px-3 py-1 text-sm ${tab === k ? 'bg-blue-600 text-white' : 'border border-slate-200 bg-white text-slate-700'}`}>{l}</button>
        ))}
      </nav>
      {tab === 'queue' && <QueueTab />}
      {tab === 'faq' && <FaqTab />}
      {tab === 'feedback' && <FeedbackTab scope="queue" />}
      {tab === 'backlog' && <FeedbackTab scope="backlog" />}
      {tab === 'users' && <UsersTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'usage' && <UsageTab />}
    </div>
  );
}

function QueueTab() {
  const [status, setStatus] = useState('OPEN');
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [sugg, setSugg] = useState<{ question: string; count: number; depts: string[] }[]>([]);
  const [ans, setAns] = useState<Record<number, { answer: string; faq: boolean; keywords: string }>>({});
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const [r, s] = await Promise.all([assistantQueueAction(status), assistantFaqSuggestionsAction()]);
    if (r.success) setRows(r.data);
    else setError(r.error);
    if (s.success) setSugg(s.data);
  }, [status]);
  useEffect(() => void load(), [load]);
  const answer = async (id: number, close = false) => {
    const a = ans[id] ?? { answer: '', faq: false, keywords: '' };
    const r = await assistantAnswerQueueAction(id, { answer: a.answer, faq: a.faq, keywords: a.keywords, close });
    if (!r.success) return setError(r.error);
    await load();
  };
  return (
    <>
      <FormError error={error} />
      {sugg.length > 0 && (
        <Card title="Asked often – add as FAQ">
          <ul className="text-xs">{sugg.map((s, i) => <li key={i}>{s.count}× {s.question} <span className="text-slate-500">({s.depts.join(', ')})</span></li>)}</ul>
        </Card>
      )}
      <Card title={`Questions (${rows?.length ?? '…'})`} actions={<select aria-label="Status" className={`${fieldCls} max-w-40`} value={status} onChange={(e) => setStatus(e.target.value)}>{['OPEN', 'ANSWERED', 'FAQ', 'CLOSED', 'ALL'].map((s) => <option key={s}>{s}</option>)}</select>}>
        {!rows ? <p className="text-sm text-slate-500">Loading…</p> : !rows.length ? <p className="text-sm text-slate-500">Nothing here.</p> : (
          <ul className="space-y-2 text-xs">
            {rows.map((q) => (
              <li key={q.id} className="rounded border border-slate-200 p-2">
                <p><b>#{q.id}</b> {q.question} <Badge tone={STATUS_TONE[q.status]}>{q.status}</Badge></p>
                <p className="text-slate-500">{q.userName} ({q.role}, {q.dept}) · {q.page} · {fmtTime(q.createdAt)}</p>
                {q.answer && <p className="mt-1 whitespace-pre-wrap text-slate-700">Answer ({q.answeredByName}): {q.answer}</p>}
                {q.status === 'OPEN' && (
                  <div className="mt-1 space-y-1">
                    <textarea className={fieldCls} rows={2} placeholder="Answer (the user is notified in the app)" value={ans[q.id]?.answer ?? ''} onChange={(e) => setAns({ ...ans, [q.id]: { ...(ans[q.id] ?? { faq: false, keywords: '' }), answer: e.target.value } })} />
                    <label className="flex items-center gap-1"><input type="checkbox" checked={ans[q.id]?.faq ?? false} onChange={(e) => setAns({ ...ans, [q.id]: { ...(ans[q.id] ?? { answer: '', keywords: '' }), faq: e.target.checked } })} /> Also add as FAQ for {q.dept}</label>
                    {ans[q.id]?.faq && <input className={fieldCls} placeholder="FAQ keywords (search words, EN / HI / BN)" value={ans[q.id]?.keywords ?? ''} onChange={(e) => setAns({ ...ans, [q.id]: { ...ans[q.id], keywords: e.target.value } })} />}
                    <div className="flex gap-1"><button type="button" className={btnP} onClick={() => void answer(q.id)}>Answer</button><button type="button" className={btn} onClick={() => void answer(q.id, true)}>Close without answer</button></div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

type Faq = { id?: number; dept: string; question: string; keywords: string | null; answer: string; active: boolean };
function FaqTab() {
  const [rows, setRows] = useState<Faq[] | null>(null);
  const [edit, setEdit] = useState<Faq | null>(null);
  const [error, setError] = useState('');
  const load = async () => {
    const r = await assistantFaqListAction();
    if (r.success) setRows(r.data);
    else setError(r.error);
  };
  useEffect(() => void load(), []);
  const save = async () => {
    if (!edit) return;
    const r = await assistantFaqSaveAction(edit);
    if (!r.success) return setError(r.error);
    setEdit(null);
    await load();
  };
  return (
    <Card title="FAQ (answered in guided mode, per department)" actions={<button type="button" className={btnP} onClick={() => setEdit({ dept: 'ALL', question: '', keywords: '', answer: '', active: true })}>+ FAQ</button>}>
      <FormError error={error} />
      {edit && (
        <div className="mb-3 space-y-1 rounded border border-blue-200 bg-blue-50 p-2 text-xs">
          <select className={fieldCls} value={edit.dept} onChange={(e) => setEdit({ ...edit, dept: e.target.value })}>{['ALL', ...DEPTS].map((d) => <option key={d}>{d}</option>)}</select>
          <input className={fieldCls} placeholder="Question" value={edit.question} onChange={(e) => setEdit({ ...edit, question: e.target.value })} />
          <input className={fieldCls} placeholder="Keywords" value={edit.keywords ?? ''} onChange={(e) => setEdit({ ...edit, keywords: e.target.value })} />
          <textarea className={fieldCls} rows={3} placeholder="Answer" value={edit.answer} onChange={(e) => setEdit({ ...edit, answer: e.target.value })} />
          <label className="flex items-center gap-1"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active</label>
          <div className="flex gap-1"><button type="button" className={btnP} onClick={() => void save()}>Save</button><button type="button" className={btn} onClick={() => setEdit(null)}>Cancel</button></div>
        </div>
      )}
      {!rows ? <p className="text-sm text-slate-500">Loading…</p> : !rows.length ? <p className="text-sm text-slate-500">No FAQ yet.</p> : (
        <ul className="space-y-1 text-xs">
          {rows.map((f) => (
            <li key={f.id} className={`rounded border border-slate-200 p-2 ${f.active ? '' : 'opacity-50'}`}>
              <p><b>{f.question}</b> <Badge>{f.dept}</Badge> <button type="button" className="text-blue-700 underline" onClick={() => setEdit(f)}>edit</button></p>
              <p className="whitespace-pre-wrap text-slate-700">{f.answer}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function FeedbackTab({ scope }: { scope: 'queue' | 'backlog' }) {
  const [rows, setRows] = useState<FeedbackView[] | null>(null);
  const [f, setF] = useState<Record<number, { note: string; priority: string; targetDate: string; mergeInto: string }>>({});
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const r = await feedbackListAction(scope);
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, [scope]);
  useEffect(() => void load(), [load]);
  const val = (id: number, r: FeedbackView) => f[id] ?? { note: '', priority: r.priority ?? r.proposedPriority ?? 'MEDIUM', targetDate: r.targetDate ?? '', mergeInto: r.similar[0] ? String(r.similar[0].id) : '' };
  const set = (id: number, r: FeedbackView, patch: Partial<ReturnType<typeof val>>) => setF({ ...f, [id]: { ...val(id, r), ...patch } });
  const move = async (r: FeedbackView, to: FeedbackStatus) => {
    const v = val(r.id, r);
    setError('');
    const res = await feedbackMoveAction(r.id, { to, note: v.note, priority: v.priority, targetDate: v.targetDate || undefined, mergeInto: v.mergeInto ? Number(v.mergeInto) : null });
    if (!res.success) return setError(res.error);
    setMsg(`#${r.id} → ${STATUS_LABEL[to]}; the reporter is notified.`);
    await load();
  };
  const update = async (r: FeedbackView) => {
    const v = val(r.id, r);
    const res = await feedbackUpdateAction(r.id, { priority: v.priority, targetDate: v.targetDate });
    if (!res.success) return setError(res.error);
    await load();
  };
  return (
    <Card title={scope === 'queue' ? `Waiting for Admin approval (${rows?.length ?? '…'})` : `Development backlog – Minmoy (${rows?.length ?? '…'})`}>
      <FormError error={error} />
      {msg && <p className="text-xs text-emerald-700">{msg}</p>}
      {!rows ? <p className="text-sm text-slate-500">Loading…</p> : !rows.length ? <p className="text-sm text-slate-500">Nothing here.</p> : (
        <ul className="space-y-2 text-xs">
          {rows.map((r) => {
            const v = val(r.id, r);
            return (
              <li key={r.id} className="rounded border border-slate-200 p-2">
                <p className="flex flex-wrap items-center gap-1">
                  <b>#{r.id}</b> {r.title} <Badge>{FEEDBACK_TYPE_LABEL[r.type as FeedbackType] ?? r.type}</Badge> <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status as FeedbackStatus] ?? r.status}</Badge>
                  <span className="text-slate-500">priority {r.priority ?? `${r.proposedPriority} (proposed)`}{r.targetDate ? ` · target ${r.targetDate}` : ''}</span>
                </p>
                <p className="text-slate-500">{r.userName} ({r.role}, {r.dept}) · page {r.page ?? '–'} ({r.module}) · {fmtTime(r.createdAt)}</p>
                {r.description && <p className="whitespace-pre-wrap">{r.description}</p>}
                {(r.steps || r.expected || r.actual) && <p className="whitespace-pre-wrap text-slate-700">Steps: {r.steps ?? '–'} · Expected: {r.expected ?? '–'} · Actual: {r.actual ?? '–'}</p>}
                {r.hasScreenshot && <a href={`/api/assistant/feedback/${r.id}/screenshot`} target="_blank" rel="noreferrer" className="text-blue-700 underline">Screenshot</a>}
                {r.similar.length > 0 && <p className="text-amber-800">Possible duplicates: {r.similar.map((s) => `#${s.id} ${s.title} (${Math.round(s.score * 100)}%)`).join('; ')}</p>}
                {r.adminRemark && <p className="text-slate-600">Admin: {r.adminRemark}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <input className={`${fieldCls} max-w-xs`} placeholder={scope === 'queue' ? 'Reason / question / note' : 'Note / release note'} value={v.note} onChange={(e) => set(r.id, r, { note: e.target.value })} />
                  <select aria-label="Priority" className={`${fieldCls} max-w-28`} value={v.priority} onChange={(e) => set(r.id, r, { priority: e.target.value })}>{['HIGH', 'MEDIUM', 'LOW'].map((p) => <option key={p}>{p}</option>)}</select>
                  <input type="date" aria-label="Target date" className={`${fieldCls} max-w-40`} value={v.targetDate} onChange={(e) => set(r.id, r, { targetDate: e.target.value })} />
                  {scope === 'queue' ? (
                    <>
                      <button type="button" className={btnP} onClick={() => void move(r, 'ACCEPTED')}>Approve → backlog</button>
                      <button type="button" className={btn} onClick={() => void move(r, 'REJECTED')}>Reject (reason)</button>
                      <button type="button" className={btn} onClick={() => void move(r, 'NEEDS_DETAIL')}>Ask user for detail</button>
                      <input className={`${fieldCls} max-w-20`} placeholder="#id" value={v.mergeInto} onChange={(e) => set(r.id, r, { mergeInto: e.target.value })} />
                      <button type="button" className={btn} onClick={() => void move(r, 'MERGED')}>Merge into</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className={btn} onClick={() => void update(r)}>Save priority / date</button>
                      {r.status === 'ACCEPTED' && <button type="button" className={btnP} onClick={() => void move(r, 'IN_PROGRESS')}>Start (in progress)</button>}
                      {r.status === 'IN_PROGRESS' && <button type="button" className={btnP} onClick={() => void move(r, 'IN_TEST')}>In test</button>}
                      {r.status === 'IN_TEST' && <button type="button" className={btnP} onClick={() => void move(r, 'RELEASED')}>Released (note = release note)</button>}
                      {r.status === 'IN_TEST' && <button type="button" className={btn} onClick={() => void move(r, 'IN_PROGRESS')}>Back to in progress</button>}
                      {r.releaseNote && <span className="text-slate-500">Release note: {r.releaseNote}</span>}
                    </>
                  )}
                  <button type="button" className="text-rose-700 underline" onClick={() => void feedbackDeleteAction(r.id).then(load)}>delete</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

type UserRow = { userId: number; name: string; username: string; role: string; dept: string | null; effectiveDept: string; aiEnabled: boolean; ai: boolean };
function UsersTab() {
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [error, setError] = useState('');
  const load = async () => {
    const r = await assistantUsersAction();
    if (r.success) setRows(r.data);
    else setError(r.error);
  };
  useEffect(() => void load(), []);
  const set = async (userId: number, input: Record<string, unknown>) => {
    const r = await assistantSetUserAction(userId, input);
    if (!r.success) return setError(r.error);
    await load();
  };
  return (
    <Card title="Department (which quick questions) and AI access per user">
      <FormError error={error} />
      <p className="mb-2 text-xs text-slate-500">Admin users always have the AI toggle. Switch AI on for a named user here – no rebuild. Production users always get the Production questions (no money).</p>
      {!rows ? <p className="text-sm text-slate-500">Loading…</p> : (
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['User', 'Role', 'Department', 'AI'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.userId} className="border-t border-slate-100">
                <td className="px-2 py-1">{u.name} <span className="text-slate-400">({u.username})</span></td>
                <td className="px-2 py-1">{u.role}</td>
                <td className="px-2 py-1">
                  <select aria-label="Department" className={`${fieldCls} max-w-40`} value={u.dept ?? ''} disabled={u.role === 'Production'} onChange={(e) => void set(u.userId, { dept: e.target.value })}>
                    <option value="">From role ({DEPT_LABEL[u.effectiveDept as keyof typeof DEPT_LABEL] ?? u.effectiveDept})</option>
                    {DEPTS.map((d) => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}
                  </select>
                </td>
                <td className="px-2 py-1">
                  {isAdminRole(u.role) ? <Badge tone="green">Admin – AI toggle</Badge> : (
                    <label className="flex items-center gap-1"><input type="checkbox" checked={u.aiEnabled} onChange={(e) => void set(u.userId, { aiEnabled: e.target.checked })} /> AI mode on</label>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function SettingsTab() {
  const [rows, setRows] = useState<{ key: string; value: string; note: string | null; updatedByName: string | null }[] | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [spend, setSpend] = useState<{ month: string; spentUsd: number; capUsd: number; pct: number; blocked: boolean; alert: boolean; model: string } | null>(null);
  const [error, setError] = useState('');
  const load = async () => {
    const [r, u] = await Promise.all([assistantSettingsAction(), assistantUsageAction(31)]);
    if (r.success) setRows(r.data);
    else setError(r.error);
    if (u.success) setSpend(u.data.spend);
  };
  useEffect(() => void load(), []);
  const save = async (key: string) => {
    const r = await assistantUpdateSettingAction(key, vals[key]);
    if (!r.success) return setError(r.error);
    await load();
  };
  return (
    <>
      {spend && (
        <Card title={`AI spend ${spend.month}`}>
          <p className="text-sm">
            USD {spend.spentUsd.toFixed(2)} of {spend.capUsd.toFixed(2)} ({spend.pct}%) · model {spend.model}{' '}
            {spend.blocked ? <Badge tone="red">Cap reached – AI off until next month</Badge> : spend.alert ? <Badge tone="amber">Alert level reached</Badge> : <Badge tone="green">Within cap</Badge>}
          </p>
          <p className="text-xs text-slate-500">API key: server environment CLAUDE_API_KEY (never stored in the app). Every call is in the spend ledger (usage report).</p>
        </Card>
      )}
      <Card title="Settings">
        <FormError error={error} />
        {!rows ? <p className="text-sm text-slate-500">Loading…</p> : (
          <table className="min-w-full text-xs">
            <tbody>
              {rows.map((s) => (
                <tr key={s.key} className="border-t border-slate-100">
                  <td className="px-2 py-1 font-mono">{s.key}</td>
                  <td className="px-2 py-1"><input className={`${fieldCls} max-w-48`} value={vals[s.key] ?? s.value} onChange={(e) => setVals({ ...vals, [s.key]: e.target.value })} /></td>
                  <td className="px-2 py-1 text-slate-500">{s.note}{s.note?.startsWith('PENDING') && <Badge tone="amber">pending input</Badge>}</td>
                  <td className="px-2 py-1">{vals[s.key] !== undefined && vals[s.key] !== s.value && <button type="button" className={btnP} onClick={() => void save(s.key)}>Save</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function UsageTab() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Usage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void assistantUsageAction(days).then((r) => (r.success ? setD(r.data) : setError(r.error)));
  }, [days]);
  const T = ({ head, rows }: { head: string[]; rows: (string | number | null)[][] }) => (
    <table className="min-w-full text-xs">
      <thead className="text-left text-slate-500"><tr>{head.map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map((r, i) => <tr key={i} className="border-t border-slate-100">{r.map((c, j) => <td key={j} className="px-2 py-1">{c ?? '–'}</td>)}</tr>) : <tr><td className="px-2 py-1 text-slate-500" colSpan={head.length}>Nothing yet.</td></tr>}</tbody>
    </table>
  );
  return (
    <>
      <FormError error={error} />
      <select aria-label="Period" className={`${fieldCls} max-w-40`} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 30, 90, 365].map((n) => <option key={n} value={n}>Last {n} days</option>)}</select>
      {!d ? <p className="text-sm text-slate-500">Loading…</p> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Questions by department / mode"><T head={['Department', 'Mode', 'Asked', 'Unanswered']} rows={d.byDept.map((r) => [r.dept, r.mode, r.asked, r.unanswered])} /></Card>
          <Card title="Quick questions used"><T head={['Question', 'Asked']} rows={d.byQuestion.map((r) => [r.question_key, r.asked])} /></Card>
          <Card title="AI spend (ledger)"><T head={['Month', 'User', 'Calls', 'In tokens', 'Out tokens', 'USD']} rows={d.spend.rows.map((r) => [r.month, r.user_name, r.calls, r.input_tokens, r.output_tokens, Number(r.cost).toFixed(4)])} /></Card>
          <Card title="Feedback by module (monthly)"><T head={['Month', 'Module', 'Type', 'Reports']} rows={d.feedbackByModule.map((r) => [r.month, r.module, r.type, r.n])} /></Card>
          <Card title="Feedback by user (monthly)"><T head={['Month', 'User', 'Reports']} rows={d.feedbackByUser.map((r) => [r.month, r.user_name, r.n])} /></Card>
          <Card title={`Weekly unanswered list (${d.unanswered.length})`} className="lg:col-span-2"><T head={['When', 'User', 'Dept', 'Mode', 'Question', 'Page']} rows={d.unanswered.map((r) => [fmtTime(r.at), r.userName, r.dept, r.mode, r.question, r.page])} /></Card>
        </div>
      )}
    </>
  );
}
