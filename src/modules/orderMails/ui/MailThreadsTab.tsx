'use client';

import { isAdminRole } from '@/lib/auth/session';
import { MoreList } from '@/components/MoreList';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { addOrderMailThreadAction, getOrderMailThreadsAction, updateOrderMailThreadAction } from '@/app/actions/orderMailThreads';
import { THREAD_CATEGORIES } from '@/lib/orders/mailThreads';
import type { OrderMailThreadRow } from '../server';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }) : '–');
const short = (s: string | null) => (s ? s.replace(/<.*>/, '').trim() || s : '–');

const FLAG: Record<string, { label: string; cls: string }> = {
  OURS: { label: 'Awaiting our reply', cls: 'bg-rose-100 text-rose-700' },
  THEIRS: { label: 'Awaiting their reply', cls: 'bg-blue-100 text-blue-700' },
  DONE: { label: 'No reply needed', cls: 'bg-slate-100 text-slate-600' },
};

/** Order -> Mail threads: every Gmail thread of the order, with the reply flag and a category. */
export function MailThreadsTab({ orderId, role }: { orderId: number; role: string }) {
  const canEdit = isAdminRole(role) || role === 'User';
  const [rows, setRows] = useState<OrderMailThreadRow[] | null>(null);
  const [error, setError] = useState('');
  const [showRemoved, setShowRemoved] = useState(false);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ link: '', category: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(async () => {
    const r = await getOrderMailThreadsAction(orderId, showRemoved);
    if (!r.success) return setError(r.error);
    setError('');
    setRows(r.data);
  }, [orderId, showRemoved]);
  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const w = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!cat || r.category === cat) && (!w || `${r.subject} ${r.participants.join(' ')} ${r.note ?? ''}`.toLowerCase().includes(w)));
  }, [rows, q, cat]);
  const ours = (rows ?? []).filter((r) => !r.removed && r.flag === 'OURS').length;

  async function update(id: number, input: Record<string, unknown>) {
    const r = await updateOrderMailThreadAction(id, input);
    if (!r.success) return setError(r.error);
    await load();
  }

  async function add() {
    setBusy(true);
    setFormError('');
    const r = await addOrderMailThreadAction(orderId, f);
    setBusy(false);
    if (!r.success) return setFormError(r.error);
    setAdding(false);
    setF({ link: '', category: '', note: '' });
    await load();
  }

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-slate-800">Mail threads</h3>
        {ours > 0 && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">{ours} awaiting our reply</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject / people" className={`${fieldCls} h-8 w-48`} />
          <select value={cat} onChange={(e) => setCat(e.target.value)} className={`${fieldCls} h-8 w-40`} aria-label="Category">
            <option value="">All categories</option>
            {THREAD_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Removed
          </label>
          {canEdit && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus /> Add thread (Gmail link)
            </Button>
          )}
        </div>
      </div>
      <FormError error={error} />
      {!rows ? (
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </div>
      ) : !shown.length ? (
        <p className="text-sm text-slate-500">No mail threads{rows.length ? ' match the filter' : ' mapped yet – the n8n mail reader adds them by PO no., docket, client domain and project, or paste a Gmail link'}.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2">Subject</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2">Participants</th>
                <th className="px-3 py-2">First</th>
                <th className="px-3 py-2">Last</th>
                <th className="px-3 py-2">Last sender</th>
                <th className="px-3 py-2">Status</th>
                {canEdit && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r) => (
                <tr key={r.id} className={r.removed ? 'opacity-50' : ''}>
                  <td className="max-w-md px-3 py-2">
                    <a href={r.link} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 font-medium text-blue-700 hover:underline">
                      {r.subject || r.threadId} <ExternalLink className="mt-0.5 size-3 shrink-0" />
                    </a>
                    <div className="text-[11px] text-slate-500">
                      {r.msgCount ? `${r.msgCount} msg · ` : ''}
                      {r.source === 'MANUAL' ? 'added by hand' : r.source === 'SEED' ? 'listed by Puja' : `mapped by ${(r.matchReason ?? r.source).toLowerCase().replace(/,/g, ', ')}`}
                      {r.note ? ` · ${r.note}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {canEdit ? (
                      <select value={r.category} onChange={(e) => void update(r.id, { category: e.target.value })} className="rounded border border-slate-200 bg-white px-1 py-0.5 text-xs">
                        {THREAD_CATEGORIES.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    ) : (
                      r.category
                    )}
                  </td>
                  <td className="max-w-xs px-3 py-2 text-slate-600" title={r.participants.join(', ')}>
                    <MoreList items={r.participants} limit={3} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fmt(r.firstDate)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fmt(r.lastDate)}</td>
                  <td className="px-3 py-2">{short(r.lastSender)}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.flag && <span className={`rounded-full px-2 py-0.5 font-semibold ${FLAG[r.flag].cls}`}>{FLAG[r.flag].label}</span>}</td>
                  {canEdit && (
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      {r.flag === 'OURS' && (
                        <button type="button" className="mr-2 text-slate-500 hover:text-slate-900" onClick={() => void update(r.id, { noReply: true })}>
                          No reply needed
                        </button>
                      )}
                      {r.flag === 'DONE' && (
                        <button type="button" className="mr-2 text-slate-500 hover:text-slate-900" onClick={() => void update(r.id, { noReply: false })}>
                          Undo
                        </button>
                      )}
                      <button type="button" className="text-rose-600 hover:text-rose-800" onClick={() => void update(r.id, { removed: !r.removed })}>
                        {r.removed ? 'Restore' : 'Remove'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <Modal title="Add a mail thread" onClose={() => setAdding(false)}>
          <div className="space-y-3">
            <div>
              <label className={labelCls}>Gmail link or thread id</label>
              <input autoFocus value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} placeholder="https://mail.google.com/mail/u/0/#all/1a21121d78f1b023" className={fieldCls} />
            </div>
            <div>
              <label className={labelCls}>Category (blank = from the subject)</label>
              <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={fieldCls}>
                <option value="">Auto</option>
                {THREAD_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Note</label>
              <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className={fieldCls} />
            </div>
            <FormError error={formError} />
            <div className="flex justify-end">
              <Button onClick={() => void add()} disabled={busy || !f.link.trim()}>
                {busy && <Loader2 className="animate-spin" />} Add
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
