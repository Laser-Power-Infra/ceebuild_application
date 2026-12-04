import { clientReportData, orderForToken } from '@/modules/orders/server/clientReport';

export const metadata = { title: 'Execution status · Ceebuild Company (P) Ltd.', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Client read-only execution status (user 05-12-2026): one order, through an expiring link, no login. Never rates,
 * values, costs, margins, other orders or other clients. Ceebuild branding only.
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const orderId = await orderForToken(token);
  if (!orderId) return <main className="mx-auto max-w-xl p-6 text-slate-800">This link has expired or is not valid. Please ask Ceebuild for a new one.</main>;
  const d = await clientReportData(orderId);
  const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
  return (
    <main className="mx-auto max-w-3xl space-y-4 bg-white p-6 text-slate-900">
      <div className="flex items-center justify-between">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ceebuild-logo.png" alt="Ceebuild Company (P) Ltd." style={{ height: 36 }} />
        <div className="text-right text-sm"><b>Execution status</b><div>as on {dmy(d.asOn)}</div></div>
      </div>
      <h1 className="text-lg font-bold">Order {d.poNumber}{d.project ? ` – ${d.project}` : ''}</h1>
      <p className="text-sm">Ordered <b>{d.orderedMt} MT</b> · dispatched <b>{d.dispatchedMt} MT</b> · balance <b>{d.unexecutedMt} MT</b></p>
      {d.items.length > 0 && <div className="text-sm"><b>Items</b><ul className="list-disc pl-5">{d.items.map((i, n) => <li key={n}>{i}</li>)}</ul></div>}
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left"><tr><th className="p-1">Stage (balance)</th><th className="p-1">Done</th></tr></thead>
        <tbody>{d.stages.map((s) => <tr key={s.label} className="border-t"><td className="p-1">{s.label}</td><td className="p-1">{s.donePct !== null ? `${s.donePct}%` : s.text ?? '–'}</td></tr>)}</tbody>
      </table>
      <div className="text-sm"><b>Inspection</b>{d.inspections.length ? <ul className="list-disc pl-5">{d.inspections.map((c, n) => <li key={n}>{c.callNo ?? 'Call'} – {dmy(c.date)} – {c.status.toLowerCase()}</li>)}</ul> : <p>No inspection call yet.</p>}</div>
      <div className="text-sm"><b>Dispatches</b>{d.dispatches.length ? <ul className="list-disc pl-5">{d.dispatches.map((x, n) => <li key={n}>{dmy(x.date)} – {x.mt} MT</li>)}</ul> : <p>No dispatch yet.</p>}</div>
      {d.pendingFromClient.length > 0 && <div className="rounded border border-amber-300 bg-amber-50 p-2 text-sm"><b>Pending from your side</b><ul className="list-disc pl-5">{d.pendingFromClient.map((x, n) => <li key={n}>{x}</li>)}</ul></div>}
      <p className="text-xs text-slate-500">Ceebuild Company (P) Ltd. · read-only status of this order.</p>
    </main>
  );
}
