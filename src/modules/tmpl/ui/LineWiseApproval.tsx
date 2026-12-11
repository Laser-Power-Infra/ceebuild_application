'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { approveAllocationLinesAction } from '@/app/actions/tmpl';
import { worksOrderNo } from '@/lib/orders/worksOrder';

export interface PendingLine {
  id: number;
  requestId: number | null;
  /** Shown as the works order no. WO-<id> (rule 241, Factory › Start from stock). */
  orderId: number;
  poNumber: string;
  markNo: string;
  pcs: number;
  kg: number | null;
  sourceKind: string;
  sourceLengthMm: number;
  bars: number;
  grade: string | null;
  heatNo: string | null;
  nablOpen: boolean;
}

/**
 * SAT-05 "Approve allocation (Puja: whole order or line-wise)". Whole order = Approve on /approvals;
 * line-wise = tick the lines here; the others are rejected with the remark. Admin (Puja) only.
 */
export function LineWiseApproval({ lines }: { lines: PendingLine[] }) {
  const router = useRouter();
  const groups = [...new Set(lines.filter((l) => l.requestId).map((l) => l.requestId!))];
  const [picked, setPicked] = useState<Record<number, boolean>>(() => Object.fromEntries(lines.map((l) => [l.id, true])));
  const [remark, setRemark] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  if (!groups.length) return null;
  const go = async (requestId: number) => {
    const ids = lines.filter((l) => l.requestId === requestId && picked[l.id]).map((l) => l.id);
    setBusy(true);
    const r = await approveAllocationLinesAction({ requestId, ids, remark: remark[requestId] ?? '' });
    setBusy(false);
    setMsg(r.success ? r.data : r.error);
    if (r.success) router.refresh();
  };
  return (
    <section className="rounded-xl border border-blue-200 bg-blue-50/40 p-3">
      <h2 className="text-sm font-semibold text-slate-900">Approve allocation – whole order or line-wise (Puja)</h2>
      <p className="mb-2 text-xs text-slate-600">
        Whole order: <Link className="text-blue-700 underline" href="/approvals">Approve on Approvals</Link>. Line-wise: untick the lines not to allocate and press Approve ticked lines – those lines become Uncut assigned, the rest are rejected with your remark.
      </p>
      {msg && <p className="mb-2 rounded bg-white px-2 py-1 text-xs font-semibold text-slate-800">{msg}</p>}
      <div className="space-y-3">
        {groups.map((g) => {
          const ls = lines.filter((l) => l.requestId === g);
          const n = ls.filter((l) => picked[l.id]).length;
          return (
            <div key={g} className="overflow-x-auto rounded border border-slate-200 bg-white p-2">
              <div className="mb-1 text-xs font-semibold text-slate-800">Request #{g} · {worksOrderNo(ls[0].orderId)} · {ls.length} line(s)</div>
              <table className="w-full min-w-[640px] text-xs">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="w-8"></th><th>Mark</th><th>Stock</th><th className="text-right">Pcs</th><th className="text-right">Kg</th><th>Grade / heat</th><th>TC / NABL</th>
                  </tr>
                </thead>
                <tbody>
                  {ls.map((l) => (
                    <tr key={l.id} className={`border-t border-slate-100 ${picked[l.id] ? '' : 'text-slate-400 line-through'}`}>
                      <td><input type="checkbox" aria-label={`Allocate ${l.markNo}`} checked={!!picked[l.id]} onChange={(e) => setPicked({ ...picked, [l.id]: e.target.checked })} /></td>
                      <td>{l.markNo}</td>
                      <td>{l.sourceKind} {l.sourceLengthMm} mm × {l.bars}</td>
                      <td className="text-right">{l.pcs}</td>
                      <td className="text-right">{l.kg ?? '–'}</td>
                      <td>{[l.grade, l.heatNo].filter(Boolean).join(' / ') || '–'}</td>
                      <td>{l.nablOpen ? 'NABL to be arranged' : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <input value={remark[g] ?? ''} onChange={(e) => setRemark({ ...remark, [g]: e.target.value })} placeholder={n < ls.length ? 'Reason for the unticked lines (required)' : 'Remark (optional)'} className="h-8 w-72 rounded border border-slate-300 px-2 text-xs" />
                <button type="button" disabled={busy || !n} onClick={() => void go(g)} className="h-8 rounded bg-blue-700 px-3 text-xs font-semibold text-white disabled:opacity-50">
                  Approve ticked lines ({n} of {ls.length})
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
