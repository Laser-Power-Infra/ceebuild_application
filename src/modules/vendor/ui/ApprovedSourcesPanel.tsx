'use client';

import { useCallback, useEffect, useState } from 'react';
import { fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { addApprovedSourceAction, listApprovedSourcesAction, setApprovedSourceActiveAction } from '@/app/actions/vendors';
import { SUPPLY_CONDITIONS } from '@/lib/vendor/supplyConditions';
import { Card } from '@/modules/rm/ui/parts';
import type { ApprovedSourceView } from '../server/approvedSources';

/**
 * Vendor master: approved sources / makes per section or material (Satya 01-12-2026). Printed on the
 * supplier copy of an indent next to each section, with the four supply conditions.
 */
export function ApprovedSourcesPanel({ id, isAdmin, onError }: { id: number; isAdmin: boolean; onError: (e: string) => void }) {
  const [rows, setRows] = useState<ApprovedSourceView[]>([]);
  const [f, setF] = useState({ material: '', makes: '', remarks: '' });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await listApprovedSourcesAction(id);
    if (r.success) setRows(r.data);
    else onError(r.error);
  }, [id, onError]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card title="Approved sources / makes per section (supplier copy)">
      <div className="flex flex-col gap-2 p-4 text-sm">
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1 pr-3">Section / material</th>
              <th className="py-1 pr-3">Approved makes / sources</th>
              <th className="py-1 pr-3">Remarks</th>
              <th className="py-1 pr-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`border-t border-slate-100 ${r.active ? '' : 'text-slate-400 line-through'}`}>
                <td className="py-1 pr-3 font-semibold">{r.material}</td>
                <td className="py-1 pr-3">{r.makes}</td>
                <td className="py-1 pr-3">{r.remarks ?? ''}</td>
                <td className="py-1 pr-3">
                  {isAdmin ? (
                    <button
                      type="button"
                      className="text-blue-700 hover:underline"
                      onClick={async () => {
                        const res = await setApprovedSourceActiveAction(r.id, !r.active);
                        if (!res.success) onError(res.error);
                        await load();
                      }}
                    >
                      {r.active ? 'Deactivate' : 'Activate'}
                    </button>
                  ) : r.active ? 'Active' : 'Inactive'}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={4} className="py-1 text-slate-500">None listed – the supplier copy prints &quot;Standard makes as per IS 2062 (mill TC)&quot;.</td>
              </tr>
            )}
          </tbody>
        </table>
        {isAdmin && (
          <div className="flex flex-wrap items-end gap-2">
            <input className={`${fieldCls} w-40`} placeholder="ISA / FLAT / ALL …" value={f.material} onChange={(e) => setF({ ...f, material: e.target.value })} />
            <input className={`${fieldCls} w-72`} placeholder="Makes (comma separated)" value={f.makes} onChange={(e) => setF({ ...f, makes: e.target.value })} />
            <input className={`${fieldCls} w-56`} placeholder="Remarks" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
            <Button
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const res = await addApprovedSourceAction(id, f);
                setBusy(false);
                if (!res.success) return onError(res.error);
                setF({ material: '', makes: '', remarks: '' });
                await load();
              }}
            >
              Add
            </Button>
          </div>
        )}
        <div className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
          <p className="font-semibold">Supply conditions printed on every supplier copy:</p>
          <ol className="list-decimal pl-4">
            {SUPPLY_CONDITIONS.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ol>
        </div>
      </div>
    </Card>
  );
}
