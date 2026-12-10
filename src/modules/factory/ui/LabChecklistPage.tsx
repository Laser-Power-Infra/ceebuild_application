'use client';

import { useCallback, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { labChecklistAction, saveLabChecklistItemAction } from '@/app/actions/factory';

type Item = Extract<Awaited<ReturnType<typeof labChecklistAction>>, { success: true }>['data'][number];

const STATUS: [string, string, string][] = [
  ['TO_CHECK', 'To check', 'bg-slate-100 text-slate-600'],
  ['AVAILABLE', 'Available', 'bg-emerald-100 text-emerald-700'],
  ['NOT_AVAILABLE', 'Not available', 'bg-rose-100 text-rose-700'],
  ['ORDERED', 'Ordered', 'bg-amber-100 text-amber-800'],
  ['NA', 'Not applicable', 'bg-slate-100 text-slate-400'],
];

/** Lab basics checklist (31 items sent to Satya 01-12-2026) – editable master with status per item. */
export function LabChecklistPage({ role, initial }: { role: string; initial?: Awaited<ReturnType<typeof labChecklistAction>> }) {
  const canEdit = can(role, 'qa.edit');
  const [items, setItems] = useState<Item[]>(okOr(initial, []));
  const [error, setError] = useState(errOf(initial));
  const [newItem, setNewItem] = useState({ item: '', category: '' });

  const load = useCallback(async () => {
    const r = await labChecklistAction();
    if (!r.success) return setError(r.error);
    setItems(r.data);
  }, []);
  useLoadEffect(load, initial);

  const save = async (input: Record<string, unknown>) => {
    const r = await saveLabChecklistItemAction(input);
    if (!r.success) return setError(r.error);
    setError('');
    await load();
  };

  const active = items.filter((i) => i.active);
  const done = active.filter((i) => i.status === 'AVAILABLE' || i.status === 'NA').length;

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Lab basics checklist</h1>
        <p className="text-xs text-slate-500">{done} of {active.length} items in place. The list is a master: edit an item&apos;s text, add one, or switch it off. Items seeded from the 31-point list – confirm against the list sent to Satya on 01-12.</p>
      </div>
      <FormError error={error} />
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['Sl', 'Area', 'Item', 'Status', 'Checked on', 'Remarks', ''].map((h) => <th key={h} className="px-2 py-2">{h}</th>)}</tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className={`border-t border-slate-100 ${i.active ? '' : 'text-slate-400 line-through'}`}>
                <td className="px-2 py-1">{i.slNo}</td>
                <td className="px-2 py-1">{i.category ?? '–'}</td>
                <td className="px-2 py-1">{i.item}</td>
                <td className="px-2 py-1">
                  {canEdit ? (
                    <select className={`rounded px-1 py-0.5 font-bold ${STATUS.find((s) => s[0] === i.status)?.[2] ?? ''}`} value={i.status} onChange={(e) => void save({ id: i.id, status: e.target.value })}>
                      {STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  ) : (
                    <span className={`rounded px-1.5 py-0.5 font-bold ${STATUS.find((s) => s[0] === i.status)?.[2] ?? ''}`}>{STATUS.find((s) => s[0] === i.status)?.[1] ?? i.status}</span>
                  )}
                </td>
                <td className="px-2 py-1">{i.checkedOn ?? '–'}</td>
                <td className="px-2 py-1">{i.remarks ?? ''}</td>
                <td className="whitespace-nowrap px-2 py-1">
                  {canEdit && (
                    <>
                      <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={() => { const r = prompt('Remarks', i.remarks ?? ''); if (r !== null) void save({ id: i.id, status: i.status, remarks: r }); }}>Remark</button>
                      <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={() => { const t = prompt('Item text', i.item); if (t) void save({ id: i.id, status: i.status, item: t }); }}>Edit</button>
                      <button type="button" className="text-slate-600 hover:underline" onClick={() => void save({ id: i.id, status: i.status, active: !i.active })}>{i.active ? 'Switch off' : 'Switch on'}</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input className="rounded border border-slate-200 px-2 py-1" placeholder="Area (Room / Instruments / Records …)" value={newItem.category} onChange={(e) => setNewItem({ ...newItem, category: e.target.value })} />
          <input className="min-w-[320px] rounded border border-slate-200 px-2 py-1" placeholder="New checklist item" value={newItem.item} onChange={(e) => setNewItem({ ...newItem, item: e.target.value })} />
          <Button type="button" size="sm" variant="outline" onClick={async () => { await save(newItem); setNewItem({ item: '', category: '' }); }}>Add item</Button>
        </div>
      )}
    </div>
  );
}
