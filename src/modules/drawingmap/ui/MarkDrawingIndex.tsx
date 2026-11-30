'use client';

import { useMemo, useState } from 'react';
import { fieldCls } from '@/components/Modal';
import { orderMappingAction } from '@/app/actions/drawingmap';
import type { OrderMapping } from '../server/load';
import { DrawingLink } from './DrawingLink';
import { approvedHref, productionHref } from './MappingTab';

/** Collapsible "drawing behind each mark" list for the cutting plan: mark -> approved / production drawing links. */
export function MarkDrawingIndex({ orderId }: { orderId: number }) {
  const [m, setM] = useState<OrderMapping | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');

  const rows = useMemo(() => {
    const k = q.trim().toUpperCase();
    return (m?.rows ?? []).filter((r) => !k || r.markNo.includes(k) || (r.approvedNo ?? '').toUpperCase().includes(k) || (r.section ?? '').toUpperCase().includes(k));
  }, [m, q]);

  return (
    <details
      className="rounded-xl border border-slate-200 bg-white px-4 py-2"
      onToggle={async (e) => {
        if (!(e.currentTarget as HTMLDetailsElement).open || m) return;
        const r = await orderMappingAction(orderId);
        if (r.success) setM(r.data);
        else setError(r.error);
      }}
    >
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">Drawings behind the marks (approved / production)</summary>
      {!m ? (
        <p className="py-2 text-xs text-slate-500">{error || 'Loading…'}</p>
      ) : (
        <div className="py-2">
          <input className={`${fieldCls} mb-2 max-w-xs`} placeholder="Filter mark / drawing / section" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="max-h-80 overflow-auto">
            <table className="min-w-full text-[11px]">
              <thead className="sticky top-0 bg-white text-left text-slate-500">
                <tr>
                  {['Mark', 'Section', 'Length', 'Total qty', 'Approved drawing', 'Production drawing', 'Job card', 'Flags'].map((h) => (
                    <th key={h} className="px-2 py-1 font-bold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const ah = approvedHref(r, orderId);
                  const ph = productionHref(r, orderId);
                  return (
                    <tr key={r.pieceId} className={`border-t border-slate-100 ${r.blocking ? 'bg-rose-50/60' : ''}`}>
                      <td className="px-2 py-1 font-semibold">{r.markNo}</td>
                      <td className="px-2 py-1">{r.section ?? r.sectionKey}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.lengthMm}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.totalQty}</td>
                      <td className="px-2 py-1">{r.approved ? ah ? <DrawingLink href={ah}>{`${r.approved.drawingNo} / ${r.approved.mark}`}</DrawingLink> : `${r.approved.drawingNo} / ${r.approved.mark}` : (r.approvedNo ?? '–')}</td>
                      <td className="px-2 py-1">{r.production ? ph ? <DrawingLink href={ph}>{`${r.production.drawingNo} r${r.production.rev}`}</DrawingLink> : `${r.production.drawingNo} r${r.production.rev}` : '–'}</td>
                      <td className="px-2 py-1">{r.jobs.map((j) => j.jobNo).join(', ') || '–'}</td>
                      <td className="px-2 py-1 text-rose-700">{r.flags.filter((f) => f.blocking).map((f) => f.code.replace(/_/g, ' ').toLowerCase()).join(', ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </details>
  );
}
