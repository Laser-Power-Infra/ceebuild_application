'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { listSetupItemsAction, updateSetupItemAction } from '@/app/actions/setupItems';
import { SETUP_STATUSES, SETUP_STATUS_LABEL, type SetupStatus } from '@/lib/setupItems';
import type { SetupItemView } from '../types';

const TONE: Record<SetupStatus, 'slate' | 'green' | 'amber' | 'red' | 'blue'> = { OPEN: 'red', IN_PROGRESS: 'blue', WAITING: 'amber', DONE: 'green', EXCLUDED: 'slate' };
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

/** Pending setup (M-list, Puja 01-12-2026): M01–M22 with auto status from the app, editable by Admin. */
export function SetupItemsPage({ isAdmin }: { isAdmin: boolean }) {
  const [rows, setRows] = useState<SetupItemView[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'PENDING' | SetupStatus>('PENDING');
  const [editing, setEditing] = useState<SetupItemView | null>(null);

  const load = useCallback(async () => {
    const r = await listSetupItemsAction();
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows ?? []) if (r.kind === 'SETUP') c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);
  const shown = (rows ?? []).filter((r) => (filter === 'ALL' ? true : filter === 'PENDING' ? r.status !== 'DONE' && r.status !== 'EXCLUDED' : r.status === filter));

  if (error) return <FormError error={error} />;
  if (!rows) return <Skeleton className="h-64 w-full" />;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Pending setup (M-list)</h1>
        <p className="text-xs text-slate-500">
          Items not yet configured in the app (Puja, 01-12-2026, M01–M22). The status comes from the app&apos;s own check (rows loaded, rules active, counts) unless an Admin sets it; M21 / M22 data lines are Home cockpit follow-ups until done.
        </p>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {(['PENDING', 'ALL', ...SETUP_STATUSES] as const).map((s) => (
          <button key={s} type="button" onClick={() => setFilter(s)} className={`rounded-full border px-3 py-1 ${filter === s ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700'}`}>
            {s === 'PENDING' ? 'Pending' : s === 'ALL' ? 'All' : SETUP_STATUS_LABEL[s]}
            {s !== 'PENDING' && s !== 'ALL' && counts[s] ? ` (${counts[s]})` : ''}
          </button>
        ))}
      </div>
      <Card>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
                {['ID', 'Area', 'Item', 'Current state', 'Required', 'Owner', 'Priority', 'Status', 'Target', ''].map((h) => (
                  <th key={h} className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={`border-b border-slate-100 align-top ${r.parentCode ? 'bg-slate-50/50' : ''}`}>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{r.code}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">{r.area ?? '–'}</td>
                  <td className={`px-3 py-2 ${r.parentCode ? 'pl-6 text-slate-700' : 'font-medium text-slate-900'}`}>
                    {r.title}
                    {typeof r.details?.source === 'string' && <div className="text-[11px] text-slate-500">Source: {r.details.source}</div>}
                    {Array.isArray(r.details?.tables) && <div className="text-[11px] text-slate-500">Tables: {(r.details!.tables as string[]).join(', ')}</div>}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600">
                    {r.autoNote ? <span className="text-slate-800">{r.autoNote}</span> : (r.currentState ?? '–')}
                    {r.autoNote && r.currentState && <div className="mt-0.5 text-[11px] text-slate-400">01-12: {r.currentState}</div>}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600">{r.required ?? '–'}</td>
                  <td className="px-3 py-2 text-xs">{r.owner ?? '–'}</td>
                  <td className="px-3 py-2 text-xs">{r.priority ?? '–'}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <Badge tone={TONE[r.status]}>{SETUP_STATUS_LABEL[r.status]}</Badge>
                    <div className="text-[10px] text-slate-400">{r.statusManual ? `set by ${r.updatedByName ?? 'user'}` : r.autoStatus ? 'auto (app check)' : ''}</div>
                    {r.remarks && <div className="max-w-[14rem] text-[11px] text-slate-600">{r.remarks}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{dmy(r.targetDate)}</td>
                  <td className="px-3 py-2">
                    {isAdmin && (
                      <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                        Edit
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-sm text-slate-500">
                    {rows.length ? 'Nothing in this filter.' : 'No setup items yet – run scripts/setup_items_seed.ts.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      {editing && (
        <EditModal
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function EditModal({ item, onClose, onSaved }: { item: SetupItemView; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ status: item.statusManual ? item.storedStatus : 'AUTO', owner: item.owner ?? '', priority: item.priority ?? '', targetDate: item.targetDate ?? '', remarks: item.remarks ?? '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Modal title={`${item.code} – ${item.title.slice(0, 60)}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await updateSetupItemAction(item.id, f);
          setBusy(false);
          if (!r.success) return setError(r.error);
          onSaved();
        }}
      >
        <div>
          <label className={labelCls} htmlFor="si-status">
            Status
          </label>
          <select id="si-status" className={fieldCls} value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="AUTO">{item.autoStatus ? `Auto – ${SETUP_STATUS_LABEL[item.autoStatus]}` : `Auto (no app check) – ${SETUP_STATUS_LABEL[item.status]}`}</option>
            {SETUP_STATUSES.map((s) => (
              <option key={s} value={s}>
                {SETUP_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          {item.autoNote && <p className="mt-1 text-[11px] text-slate-500">App check: {item.autoNote}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="si-owner">
              Owner
            </label>
            <input id="si-owner" className={fieldCls} value={f.owner} maxLength={120} onChange={(e) => set('owner', e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="si-prio">
              Priority
            </label>
            <select id="si-prio" className={fieldCls} value={f.priority} onChange={(e) => set('priority', e.target.value)}>
              {['', 'high', 'medium', 'low', 'none'].map((p) => (
                <option key={p} value={p}>
                  {p || '–'}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="si-target">
              Target date
            </label>
            <input id="si-target" type="date" className={fieldCls} value={f.targetDate} onChange={(e) => set('targetDate', e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="si-remarks">
            Remarks
          </label>
          <textarea id="si-remarks" className={fieldCls} rows={3} maxLength={2000} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} />
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
