'use client';

import { useEffect, useState } from 'react';
import { orderStockCoverAction } from '@/app/actions/production';
import type { OrderCoverView } from '@/lib/production/stockPlanReduce';
import { Badge, Card } from '@/modules/rm/ui/parts';

/**
 * Stock first (Puja 10-12-2026): per mark of the order – "From stock: N pcs" with the allocation, source row and who
 * approved it when, whether the uncut plan was reduced, and the plan left to cut (cutting jobs · open cards); issued
 * indent excess for Puja / Purchase. Nothing mapped = nothing shown.
 */
export function StockCoverPanel({ orderId, reloadToken = 0 }: { orderId: number; reloadToken?: number }) {
  const [data, setData] = useState<OrderCoverView | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    void orderStockCoverAction(orderId).then((r) => {
      if (!live) return;
      if (r.success) setData(r.data);
      else setError(r.error || 'Could not read the stock mapping.');
    });
    return () => {
      live = false;
    };
  }, [orderId, reloadToken]);

  if (error) return <p className="text-xs text-red-700">From stock: {error}</p>;
  if (!data || (!data.marks.length && !data.excess.length)) return null;
  const total = data.marks.reduce((a, m) => a + m.fromStockPcs, 0);
  return (
    <Card title={`From stock – ${total.toLocaleString('en-IN')} pcs mapped to this order`}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1 pr-3">Mark</th>
              <th className="py-1 pr-3">From stock</th>
              <th className="py-1 pr-3">Allocation · source row · approved</th>
              <th className="py-1 pr-3">Uncut plan</th>
              <th className="py-1">Plan left to cut</th>
            </tr>
          </thead>
          <tbody>
            {data.marks.map((m) => (
              <tr key={m.mark} className="border-t border-slate-100 align-top">
                <td className="py-1.5 pr-3 font-semibold text-slate-900">{m.mark}</td>
                <td className="py-1.5 pr-3 font-semibold">{m.fromStockPcs} pcs</td>
                <td className="py-1.5 pr-3">
                  {m.items.map((x) => (
                    <div key={x.ref}>
                      {x.pcs} pcs · {x.ref} · {x.source} · {x.status}
                      {x.approvedBy || x.approvedOn ? ` by ${x.approvedBy ?? '–'} on ${x.approvedOn ?? '–'}` : ''}
                    </div>
                  ))}
                </td>
                <td className="py-1.5 pr-3">
                  {m.items.map((x) => (
                    <div key={x.ref}>
                      <Badge tone={x.plan === 'plan reduced' ? 'green' : x.plan === 'waiting for Puja' ? 'slate' : 'amber'}>{x.plan}</Badge>
                    </div>
                  ))}
                </td>
                <td className="py-1.5">
                  cutting jobs {m.jobsLeft} · open cards {m.cardsLeft}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.excess.length > 0 && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
          <div className="font-semibold">Issued indent – excess (Puja / Purchase: amend with the supplier if still to buy)</div>
          {data.excess.map((e, i) => (
            <div key={i}>
              {e.indent}: {e.text}
              {e.at ? ` (${e.at})` : ''}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
