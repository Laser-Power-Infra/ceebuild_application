import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import { traceOrder } from '@/modules/registers/server/dispatchDocs';

export const metadata = { title: 'Order trace – BOM to dispatch · Ceebuild' };
export const dynamic = 'force-dynamic';

const kg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const td = 'border-t border-slate-100 p-1';

/**
 * Order trace (user 05-12-2026): each executed order mapped section-wise BOM → indent → material received (incoming
 * supplier invoices) → production → dispatched, and every dispatched section traced back to the supplier invoices it
 * came from (FIFO, actual invoice rate) for order cost tracking. Default window: the last 2 years.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; from?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const money = can(role, 'money.view');
  const orders = await prisma.order.findMany({ where: { orderType: { not: 'REWORK' } }, orderBy: { poDate: 'desc' }, take: 400, select: { id: true, poNumber: true, client: true } });
  const orderId = Number(sp.order) || null;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? '') ? sp.from! : new Date(Date.now() - 2 * 365 * 86400_000).toISOString().slice(0, 10);
  const t = orderId ? await traceOrder(orderId, from) : null;
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h1 className="text-lg font-semibold">Order trace – BOM → indent → received → production → dispatch</h1>
        <p className="text-xs text-slate-600">Dispatched sections are traced back to the incoming supplier invoices (oldest first). Sections come from the invoice / dispatch copies read by OCR – attach them on the Dispatch and Invoice registers.</p>
      </div>
      <form className="flex flex-wrap items-end gap-2 text-sm" method="get">
        <label className="flex flex-col text-xs">Order
          <select name="order" defaultValue={orderId ?? ''} className="rounded border border-slate-300 px-2 py-1 text-sm">
            <option value="">— choose —</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}{o.client ? ` – ${o.client}` : ''}</option>)}
          </select>
        </label>
        <label className="flex flex-col text-xs">From
          <input type="date" name="from" defaultValue={from} className="rounded border border-slate-300 px-2 py-1 text-sm" />
        </label>
        <button className="rounded bg-slate-800 px-3 py-1 text-white">Show</button>
      </form>
      {t && (
        <>
          {t.notes.map((n) => <p key={n} className="text-xs text-amber-800">{n}</p>)}
          <section>
            <h2 className="mb-1 font-semibold">Section-wise execution map (kg)</h2>
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500"><th className="p-1">Section</th><th className="p-1 text-right">BOM</th><th className="p-1 text-right">Indent</th><th className="p-1 text-right">Received</th><th className="p-1 text-right">Produced (cut)</th><th className="p-1 text-right">Dispatched (black)</th><th className="p-1">Gap</th></tr></thead>
              <tbody>
                {t.map.map((r) => (
                  <tr key={r.sectionKey}>
                    <td className={td}>{r.sectionKey}</td>
                    <td className={`${td} text-right`}>{kg(r.bomKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.indentKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.receivedKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.producedKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.dispatchedKg)}</td>
                    <td className={`${td} ${r.gap ? 'text-rose-700' : 'text-emerald-700'}`}>{r.gap ?? 'OK'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <h2 className="mb-1 font-semibold">Dispatch → incoming supplier invoices</h2>
            {!t.lines.length ? <p className="text-xs text-slate-500">No section-wise dispatch lines in this period.</p> : (
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500"><th className="p-1">Dispatch</th><th className="p-1">Date</th><th className="p-1">Section</th><th className="p-1 text-right">kg (black)</th><th className="p-1">From supplier invoices</th>{money && <th className="p-1 text-right">RM cost (Rs)</th>}<th className="p-1">Note</th></tr></thead>
                <tbody>
                  {t.lines.map((l, i) => (
                    <tr key={i}>
                      <td className={td}>{l.ref}</td>
                      <td className={td}>{l.date}</td>
                      <td className={td}>{l.sectionKey ?? '–'}</td>
                      <td className={`${td} text-right`}>{kg(l.kg)}</td>
                      <td className={td}>{l.from.map((f) => `${f.supplier ?? '–'} inv ${f.invoiceNo ?? '–'} (${f.receiptNo})${money && f.rate !== null ? ` @ Rs ${f.rate}/kg` : ''} × ${kg(f.kg)} kg`).join('; ') || '–'}</td>
                      {money && <td className={`${td} text-right`}>{l.cost === null ? '–' : l.cost.toLocaleString('en-IN')}</td>}
                      <td className={`${td} text-amber-800`}>{l.note ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
