'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { can } from '@/lib/auth/permissions';
import { orderHoldsAction, supplyReleaseForm } from '@/app/actions/exceptions';
import { FlashMsg } from '@/components/ui/ds';

type Data = Extract<Awaited<ReturnType<typeof orderHoldsAction>>, { success: true }>['data'];

/**
 * Order › Holds (management 11-12-2026): DISCLAIMER lines held out of supply. Record the client's confirmation
 * (upload or one of the order's mail threads), the lines and qty released -> HO (Admin) approves in Exceptions to
 * clear; released qty goes back to indent / production, the rest stays on hold.
 */
export function SupplyHoldsTab({ orderId, role }: { orderId: number; role: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const msg = useSearchParams()?.get('msg') ?? null;
  useEffect(() => {
    void orderHoldsAction(orderId).then((r) => (r.success ? setData(r.data) : setError(r.error)));
  }, [orderId]);
  const edit = can(role, 'drawings.edit');
  const f = 'rounded border border-slate-300 px-2 py-1 text-xs';
  if (error) return <FlashMsg err={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  return (
    <div className="space-y-3 text-sm">
      <FlashMsg msg={msg} />
      {!data.lines.length ? (
        <p className="text-slate-600">No line of this order is held for client confirmation.</p>
      ) : (
        <form action={supplyReleaseForm} encType="multipart/form-data" className="space-y-2">
          <input type="hidden" name="_back" value={`/orders/${orderId}?tab=holds`} />
          <input type="hidden" name="orderId" value={orderId} />
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr><th className="p-1">Mark / part</th><th>Description</th><th>Section</th><th className="text-right">Held qty</th><th className="text-right">Kg</th><th>Why held</th><th>Release qty</th></tr>
            </thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.pieceId} className="border-t">
                  <td className="p-1 font-semibold">{l.partNo ? `${l.partNo} / ` : ''}{l.markNo ?? `#${l.pieceId}`}</td>
                  <td>{l.description ?? '–'}</td>
                  <td>{l.section ?? '–'}</td>
                  <td className="text-right">{l.totalQty}</td>
                  <td className="text-right">{l.totalWtKg ?? '–'}</td>
                  <td className="text-red-700">{l.reason ?? 'DISCLAIMER'}</td>
                  <td>
                    {l.requested > 0 ? <span className="text-amber-800">{l.requested} with HO</span> : edit ? <input name={`qty_${l.pieceId}`} type="number" min={0} max={l.totalQty} step="any" placeholder={`≤ ${l.totalQty}`} className={`${f} w-24`} /> : '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {edit && (
            <div className="grid gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
              <b>Client&apos;s written confirmation</b>
              <div className="flex flex-wrap items-end gap-2">
                <label>Letter / mail ref. <input name="confirmRef" className={`${f} block w-56`} /></label>
                <label>Mail thread of this order <select name="mailThread" defaultValue="" className={`${f} block w-72`}><option value="">–</option>{data.threads.map((t) => <option key={t.threadId} value={t.threadId}>{t.subject}</option>)}</select></label>
                <label>Upload (photo / PDF) <input name="file" type="file" accept="image/*,application/pdf" className="block text-xs" /></label>
              </div>
              <label>Remark / reason <input name="reason" required minLength={5} className={`${f} block w-full`} /></label>
              <button className="w-fit rounded bg-blue-600 px-3 py-1 font-semibold text-white">Send release to HO for approval</button>
              <span className="text-slate-500">Release qty left empty = stays on hold. A part qty splits the line: released qty back in supply, the rest on hold.</span>
            </div>
          )}
        </form>
      )}
      {data.requests.length > 0 && (
        <div>
          <b className="text-xs">Release requests</b>
          <ul className="mt-1 space-y-1 text-xs">
            {data.requests.map((r) => (
              <li key={r.id}>
                #{r.id} · {r.summary} · {r.by} {r.at.slice(0, 10)} · <b className={r.status === 'APPROVED' ? 'text-green-700' : r.status === 'REJECTED' ? 'text-red-700' : 'text-amber-700'}>{r.status === 'PENDING' ? 'with HO' : r.status.toLowerCase()}</b>
                {r.remark ? ` – ${r.remark}` : ''}{r.result ? ` – ${r.result}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
