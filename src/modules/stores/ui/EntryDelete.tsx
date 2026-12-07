'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { adminDeleteEntryAction, entryDeleteStatesAction, requestEntryDeleteAction } from '@/app/actions/entryDelete';
import { MIN_REASON, NOT_SET_UP, type EntryKind } from '@/lib/stores/entryDelete';
import type { EntryDeleteRowState, EntryDeleteStates } from '@/modules/stores/server/entryDelete';

// Entry-level delete with Admin approval (Puja 07-12-2026): "Request delete" on the row (maker / department head /
// Admin, mandatory reason), "Delete pending approval" while Admin decides, the rejection remark after a reject, and
// Admin's direct delete (reason, same checks).

/** Row states of a list (reload after a request / delete). */
export function useEntryDeleteStates(kind: EntryKind, ids: number[]) {
  const key = useMemo(() => [...new Set(ids)].sort((a, b) => a - b).join(','), [ids]);
  const [data, setData] = useState<EntryDeleteStates | null>(null);
  const load = useCallback(() => {
    const list = key ? key.split(',').map(Number) : [];
    if (!list.length) return setData({ ready: true, message: null, rows: {} });
    void entryDeleteStatesAction(kind, list).then((r) => r.success && setData(r.data));
  }, [kind, key]);
  useEffect(load, [load]);
  return { states: data, reload: load };
}

/** The row cell: state chip + Request delete / Delete (Admin). `refresh` = reload the list (default: router.refresh()). */
export function EntryDeleteCell({ kind, id, st, ready = true, label, refresh }: { kind: EntryKind; id: number; st: EntryDeleteRowState | undefined; ready?: boolean; label?: string; refresh?: () => void }) {
  const router = useRouter();
  const [mode, setMode] = useState<null | 'request' | 'admin'>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  if (!st) return null;
  const after = () => (refresh ? refresh() : router.refresh());

  const send = async () => {
    if (reason.trim().length < MIN_REASON) return setErr(`Give the reason (${MIN_REASON}+ characters).`);
    setBusy(true);
    setErr('');
    const r = mode === 'admin' ? await adminDeleteEntryAction(kind, id, reason) : await requestEntryDeleteAction(kind, id, reason);
    setBusy(false);
    if (!r.success) return setErr(r.error);
    setDone('result' in r.data ? r.data.result : r.data.note);
    setMode(null);
    setReason('');
    after();
  };

  return (
    <span className="flex flex-col gap-1 text-[11px]">
      {st.state === 'DELETED' && <span className="w-fit rounded bg-slate-200 px-1.5 py-0.5 font-semibold text-slate-700">Deleted</span>}
      {st.state === 'DELETE_PENDING' && <span className="w-fit rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900" title="Pcs / kg on hold until Admin decides (Approvals)">{st.note}</span>}
      {st.rejected && st.note && <span className="max-w-[16rem] text-rose-800">{st.note}</span>}
      {done && <span className="max-w-[16rem] text-emerald-800">{done}</span>}
      {st.state !== 'DELETED' && !mode && (
        <span className="flex flex-wrap gap-2">
          {st.state === 'ACTIVE' && (st.canRequest || !ready) && !st.canDelete && (
            <button type="button" className="text-blue-800 hover:underline disabled:text-slate-400" disabled={!ready} title={ready ? 'Ask Admin to delete this entry (nothing is deleted until approved)' : NOT_SET_UP} onClick={() => setMode('request')}>
              Request delete
            </button>
          )}
          {st.canDelete && (
            <button type="button" className="text-rose-800 hover:underline" title="Admin: delete this entry now (soft delete, logged)" onClick={() => setMode('admin')}>
              {st.state === 'DELETE_PENDING' ? 'Approve delete (Admin)' : 'Delete (Admin)'}
            </button>
          )}
        </span>
      )}
      {mode && (
        <span className="flex flex-col gap-1 rounded border border-slate-300 bg-white p-1">
          <span className="font-semibold">{mode === 'admin' ? 'Delete now' : 'Request delete'}{label ? `: ${label}` : ''}</span>
          <input aria-label="Reason for the delete" className="h-8 rounded border border-slate-300 px-1 text-xs" placeholder="Reason (mandatory)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="flex gap-2">
            <button type="button" disabled={busy} className="rounded bg-rose-700 px-2 py-0.5 font-semibold text-white disabled:opacity-50" onClick={() => void send()}>
              {mode === 'admin' ? 'Delete' : 'Send to Admin'}
            </button>
            <button type="button" className="text-slate-600 hover:underline" onClick={() => (setMode(null), setErr(''))}>Cancel</button>
          </span>
        </span>
      )}
      {err && <span className="max-w-[16rem] text-rose-800">{err}</span>}
    </span>
  );
}

/** One line above a list when the migration is not applied yet. */
export function EntryDeleteBanner({ states }: { states: Pick<EntryDeleteStates, 'ready' | 'message'> | null }) {
  if (!states || states.ready) return null;
  return <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">{states.message ?? NOT_SET_UP}</p>;
}
