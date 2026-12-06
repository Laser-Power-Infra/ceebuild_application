import { notFound } from 'next/navigation';
import { pageRequires } from '@/lib/useCanEdit';
import { getOrder } from '@/modules/orders/server/query';
import { qapNotRequiredReason } from '@/modules/qa/server/qapScope';
import { STANDARD_MQP } from '@/lib/qa/qapScope';

export const metadata = { title: 'Standard MQP · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Standard MQP (Puja 06-12-2026): short quality plan annexed for reference on orders that need no QAP. Print = browser print. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await pageRequires('po.view');
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const order = await getOrder(n);
  if (!order) notFound();
  const reason = await qapNotRequiredReason(n).catch(() => null);
  return (
    <div className="mx-auto max-w-4xl space-y-3 bg-white p-6 text-sm">
      <div className="flex items-baseline justify-between">
        <h1 className="text-lg font-bold">Ceebuild – Standard Manufacturing Quality Plan (MQP)</h1>
        <span className="text-xs text-slate-500">For reference only</span>
      </div>
      <p>
        PO {order.poNumber} · {order.client ?? '–'}
        {order.state ? ` (${order.state})` : ''}
      </p>
      <p className="text-xs text-slate-600">{reason ?? 'Annexed for reference.'} Galvanised structures as per the approved drawings and the PO; standard makes as per IS 2062.</p>
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="bg-slate-100">
            {['Sl', 'Stage', 'Check', 'Reference', 'Record'].map((h) => (
              <th key={h} className="border border-slate-300 px-2 py-1 text-left">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {STANDARD_MQP.map((r, i) => (
            <tr key={r.stage}>
              <td className="border border-slate-300 px-2 py-1">{i + 1}</td>
              <td className="border border-slate-300 px-2 py-1">{r.stage}</td>
              <td className="border border-slate-300 px-2 py-1">{r.check}</td>
              <td className="border border-slate-300 px-2 py-1">{r.ref}</td>
              <td className="border border-slate-300 px-2 py-1">{r.record}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[11px] text-slate-500">No hold points. Use the browser&apos;s Print to save or annex as PDF.</p>
    </div>
  );
}
