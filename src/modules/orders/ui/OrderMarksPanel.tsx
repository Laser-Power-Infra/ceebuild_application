'use client';

import { useEffect, useState } from 'react';
import { orderMarkDetailAction } from '@/app/actions/orderMarks';
import type { OrderMarkDetail } from '@/modules/orders/server/markDetail';

const f = (v: number | null | undefined, d = 0) => (v == null ? '–' : Number(v.toFixed(d)).toLocaleString('en-IN'));

/** Order › Overview: what was ordered (PO lines) and every mark with its quantity and where it stands (Puja 20-12-2026). */
export function OrderMarksPanel({ orderId, onOpenBom }: { orderId: number; onOpenBom?: () => void }) {
  const [d, setD] = useState<OrderMarkDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let live = true;
    orderMarkDetailAction(orderId).then((r) => {
      if (!live) return;
      if (r.success) setD(r.data as OrderMarkDetail);
      else setErr(r.error ?? 'Could not load');
    });
    return () => {
      live = false;
    };
  }, [orderId]);
  if (err) return <p className="text-sm text-red-700">Order quantity: {err}</p>;
  if (!d) return <p className="text-sm text-slate-500">Loading order quantity and marks…</p>;
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3">
      <button type="button" onClick={() => setOpen((x) => !x)} className="text-left text-sm font-semibold" aria-expanded={open}>
        {open ? '▾' : '▸'} Order quantity &amp; marks · {d.marks.length} BOM line(s) · {f(d.totals.qty)} pcs · {f(d.totals.kg / 1000, 3)} MT
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-3">
          <div className="overflow-x-auto">
            <h4 className="mb-1 text-xs font-semibold text-slate-600">As ordered (PO lines)</h4>
            {d.lines.length ? (
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left">
                  <tr><th className="p-1">Item</th><th className="p-1">Unit</th><th className="p-1 text-right">Qty</th><th className="p-1 text-right">Rate</th></tr>
                </thead>
                <tbody>
                  {d.lines.map((l, i) => (
                    <tr key={i} className="border-t"><td className="p-1">{l.item}</td><td className="p-1">{l.uom ?? '–'}</td><td className="p-1 text-right tabular-nums">{l.qty ?? '–'}</td><td className="p-1 text-right tabular-nums">{l.rate ?? '–'}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-xs text-slate-500">No PO lines on this order.</p>
            )}
          </div>
          <div className="overflow-x-auto">
            <h4 className="mb-1 text-xs font-semibold text-slate-600">
              Marks (BOM {d.bom ? `#${d.bom.uploadId} · ${d.bom.status ?? ''}` : '– none'})
              {onOpenBom && (
                <button type="button" onClick={onOpenBom} className="ml-2 text-blue-700 underline">open BOM</button>
              )}
            </h4>
            {d.marks.length ? (
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left">
                  <tr>
                    <th className="p-1">Mark</th><th className="p-1">Description</th><th className="p-1">Section</th><th className="p-1 text-right">Length mm</th><th className="p-1 text-right">Qty</th><th className="p-1 text-right">kg</th>
                    <th className="p-1 text-right">Made</th><th className="p-1 text-right">Galvanised</th><th className="p-1 text-right">Stage OK</th><th className="p-1 text-right">Dispatched</th><th className="p-1 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {d.marks.map((m, i) => (
                    <tr key={i} className={`border-t ${m.saleItem ? 'text-slate-500' : ''}`}>
                      <td className="p-1 font-medium">{m.mark}</td>
                      <td className="p-1">{m.description ?? '–'}{m.saleItem ? ' (sale item, per piece)' : ''}</td>
                      <td className="p-1">{m.section ?? '–'}</td>
                      <td className="p-1 text-right tabular-nums">{f(m.lengthMm)}</td>
                      <td className="p-1 text-right tabular-nums">{f(m.qty)}</td>
                      <td className="p-1 text-right tabular-nums">{f(m.kg, 1)}</td>
                      <td className="p-1 text-right tabular-nums">{f(m.cut)}</td>
                      <td className="p-1 text-right tabular-nums">{f(m.galvanised)}</td>
                      <td className="p-1 text-right tabular-nums">{f(m.accepted)}</td>
                      <td className="p-1 text-right tabular-nums">{f(m.dispatched)}</td>
                      <td className={`p-1 text-right tabular-nums ${m.balance > 0 ? 'text-amber-700' : 'text-green-700'}`}>{f(m.balance)}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold">
                    <td className="p-1" colSpan={4}>Total</td>
                    <td className="p-1 text-right tabular-nums">{f(d.totals.qty)}</td>
                    <td className="p-1 text-right tabular-nums">{f(d.totals.kg, 1)}</td>
                    <td className="p-1 text-right tabular-nums">{f(d.totals.cut)}</td>
                    <td className="p-1 text-right tabular-nums">{f(d.totals.galvanised)}</td>
                    <td className="p-1" />
                    <td className="p-1 text-right tabular-nums">{f(d.totals.dispatched)}</td>
                    <td className="p-1 text-right tabular-nums">{f(d.totals.balance)}</td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <p className="text-xs text-slate-500">No BOM on this order yet.</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
