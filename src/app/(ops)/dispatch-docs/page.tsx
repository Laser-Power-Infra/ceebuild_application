import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';

// Server page: plain helpers only (no 'use client' module helpers, see /expense 19-12-2026).
const card = 'rounded-xl border border-slate-200 bg-white p-4';
const th = 'border-b border-slate-300 bg-slate-100 px-2 py-2 text-left text-xs font-bold uppercase tracking-wide text-slate-800';
const td = 'border-b border-slate-200 px-2 py-1.5 align-middle text-[13px] text-slate-900';
const btn = 'inline-block rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50';
const dmy = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : '–');
const kg = (n: unknown) => (n == null ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 1 }));

export const metadata = { title: 'Dispatch Docs · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Dispatch Docs (Puja 21-12-2026): every dispatch of every order with its documents – delivery challan, packing list and
 * guarantee certificate (as the UPCL NC26Y-00008 set), one by one or all together as one A4 PDF. Data from the dispatch
 * entry (vehicle, transporter, LR, marks) and its DI (consignee, billing / delivery address, contact persons, project).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = String((await searchParams).q ?? '').trim().slice(0, 100);
  const where: Prisma.DispatchWhereInput = q
    ? {
        OR: [
          { challanNo: { contains: q, mode: 'insensitive' } },
          { vehicleNo: { contains: q.replace(/\s+/g, ''), mode: 'insensitive' } },
          { vehicleNo: { contains: q, mode: 'insensitive' } },
          { invoiceNo: { contains: q, mode: 'insensitive' } },
          { lrNo: { contains: q, mode: 'insensitive' } },
          { order: { poNumber: { contains: q, mode: 'insensitive' } } },
          { order: { client: { contains: q, mode: 'insensitive' } } },
          { di: { diNo: { contains: q, mode: 'insensitive' } } },
        ],
      }
    : {};
  const rows = await prisma.dispatch
    .findMany({
      where,
      orderBy: [{ dispatchDate: 'desc' }, { id: 'desc' }],
      take: 300,
      select: {
        id: true,
        orderId: true,
        dispatchDate: true,
        challanNo: true,
        vehicleNo: true,
        transporter: true,
        lrNo: true,
        wtKg: true,
        order: { select: { poNumber: true, client: true } },
        di: { select: { diNo: true } },
        _count: { select: { lines: true } },
      },
    })
    .catch((e) => {
      console.error('[dispatch-docs]', e);
      return [];
    });
  const doc = (id: number, extra: string) => `/api/dispatch/challan?id=${id}${extra}`;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Dispatch Docs</h1>
        <p className="text-xs text-slate-700">
          Delivery challan, packing list and guarantee certificate for every dispatch of every order. Open one document, or all three together as one PDF. Vehicle, transporter, LR and marks
          come from the dispatch entry; consignee, billing / delivery address and contact persons come from the DI. To make a new dispatch, use Execution › Dispatch.
        </p>
      </div>
      <form className={`${card} flex flex-wrap items-center gap-2`} method="get">
        <input
          name="q"
          defaultValue={q}
          placeholder="Search PO no., client, DI, challan, vehicle, LR, invoice"
          aria-label="Search dispatches"
          className="min-w-[280px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
        <button type="submit" className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700">
          Search
        </button>
        {q && (
          <a href="/dispatch-docs" className="text-xs font-semibold text-slate-600 hover:underline">
            Clear
          </a>
        )}
      </form>
      <div className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">
          Dispatches ({rows.length}
          {rows.length === 300 ? ', latest 300 – search to narrow' : ''})
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Order (PO)</th>
                <th className={th}>Client</th>
                <th className={th}>DI</th>
                <th className={th}>Challan</th>
                <th className={th}>Vehicle · Transporter · LR</th>
                <th className={`${th} text-right`}>Wt kg</th>
                <th className={th}>Documents</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td className={td} colSpan={8}>
                    {q ? `No dispatch matches “${q}”.` : 'No dispatches yet.'}
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={`${td} whitespace-nowrap`}>{dmy(r.dispatchDate)}</td>
                  <td className={td}>
                    <a className="font-semibold text-blue-700 hover:underline" href={`/orders/${r.orderId}?tab=dispatch`}>
                      {r.order.poNumber}
                    </a>
                  </td>
                  <td className={td}>{r.order.client ?? '–'}</td>
                  <td className={td}>{r.di?.diNo ?? '–'}</td>
                  <td className={`${td} font-mono`}>{r.challanNo ?? <span className="text-slate-500">made on first open</span>}</td>
                  <td className={td}>
                    {[r.vehicleNo, r.transporter, r.lrNo ? `LR ${r.lrNo}` : null].filter(Boolean).join(' · ') || '–'}
                    {r._count.lines === 0 && <span className="ml-1 rounded bg-amber-100 px-1.5 text-[10px] font-bold text-amber-800">no mark-wise lines</span>}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{kg(r.wtKg)}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1">
                      <a className={btn} href={doc(r.id, '&only=challan')} target="_blank" rel="noopener">
                        Delivery challan
                      </a>
                      <a className={btn} href={doc(r.id, '&only=packing')} target="_blank" rel="noopener">
                        Packing list
                      </a>
                      <a className={btn} href={doc(r.id, '&only=guarantee')} target="_blank" rel="noopener">
                        Guarantee certificate
                      </a>
                      <a className={`${btn} border-blue-400 bg-blue-50`} href={doc(r.id, '&format=pdf')} target="_blank" rel="noopener" title="Challan + packing list + guarantee certificate, one A4 PDF">
                        All 3 (PDF)
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
