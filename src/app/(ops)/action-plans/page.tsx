import Link from 'next/link';
import { listOrderActions } from '@/modules/orders/server/actionPlan';
import { saveOrderActionForm } from '@/app/actions/stores';
import { Msg } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Action plans · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Per-order action plans (user 05-12-2026): standard actions per order + added ones; overdue in red. */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; msg?: string }> }) {
  const sp = await searchParams;
  const orderId = Number(sp.order) || null;
  const { rows, setUp } = await listOrderActions(orderId);
  const orders = [...new Map(rows.map((r) => [r.orderId, r.poNumber])).entries()];
  const back = `/action-plans${orderId ? `?order=${orderId}` : ''}`;
  const fld = 'h-8 rounded border border-slate-300 bg-white px-1 text-xs';
  return (
    <main className="space-y-3 p-3 text-slate-900">
      <h1 className="text-xl font-bold">Action plans{orderId ? ` – ${orders.find((o) => o[0] === orderId)?.[1] ?? ''}` : ''}</h1>
      <Msg msg={sp.msg} />
      {!setUp && <p className="text-sm text-amber-800">Not set up on the server yet (migration 20261205180000_order_actions).</p>}
      <form action="/action-plans" className="flex gap-2 text-sm">
        <select name="order" defaultValue={orderId ?? ''} className={fld}><option value="">All orders</option>{orders.map(([id, po]) => <option key={id} value={id}>{po}</option>)}</select>
        <button className="h-8 rounded bg-slate-800 px-3 text-xs font-semibold text-white">Show</button>
        <span className="self-center text-xs text-slate-600">{rows.filter((r) => r.overdue).length} overdue · {rows.filter((r) => r.status === 'OPEN').length} open</span>
      </form>
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-left"><tr>{['Order', 'Action', 'Owner', 'Target', 'Status', 'Link', 'Remarks', ''].map((h) => <th key={h} className="p-1">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={`border-t align-top ${r.overdue ? 'bg-rose-50' : r.status === 'DONE' ? 'text-slate-400' : ''}`}>
              <td className="p-1"><Link className="text-blue-700 underline" href={`/action-plans?order=${r.orderId}`}>{r.poNumber}</Link></td>
              <td className="p-1">{r.action}{r.code ? '' : <span className="text-slate-500"> (added)</span>}</td>
              <td className="p-1">{r.owner ?? '–'}</td>
              <td className={`p-1 ${r.overdue ? 'font-semibold text-rose-700' : ''}`}>{r.targetDate ?? '–'}{r.overdue ? ' – overdue' : ''}</td>
              <td className="p-1">{r.status}</td>
              <td className="p-1">{r.link ? <Link className="text-blue-700 underline" href={r.link}>open</Link> : '–'}</td>
              <td className="p-1">{r.remarks ?? ''}</td>
              <td className="p-1">
                <form action={saveOrderActionForm} className="flex flex-wrap gap-1">
                  <input type="hidden" name="_back" value={back} />
                  <input type="hidden" name="id" value={r.id} />
                  <select name="status" defaultValue={r.status} className={fld}><option>OPEN</option><option>DONE</option><option>DROPPED</option></select>
                  <input type="date" name="targetDate" defaultValue={r.targetDate ?? ''} className={fld} />
                  <input name="remarks" defaultValue={r.remarks ?? ''} placeholder="remark" className={`${fld} w-28`} />
                  <button className="h-8 rounded bg-blue-600 px-2 text-xs font-semibold text-white">Save</button>
                </form>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={8} className="p-2 text-slate-500">No action.</td></tr>}
        </tbody>
      </table>
      {orderId && setUp && (
        <form action={saveOrderActionForm} className="flex flex-wrap gap-1 text-sm">
          <input type="hidden" name="_back" value={back} />
          <input type="hidden" name="orderId" value={orderId} />
          <input name="action" required placeholder="New action" className={`${fld} w-64`} />
          <input name="owner" placeholder="Owner" className={`${fld} w-28`} />
          <input type="date" name="targetDate" className={fld} />
          <input name="link" placeholder="Link (optional)" className={`${fld} w-48`} />
          <button className="h-8 rounded bg-green-600 px-3 text-xs font-semibold text-white">Add action</button>
        </form>
      )}
    </main>
  );
}
