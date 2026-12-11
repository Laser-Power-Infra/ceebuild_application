import Link from 'next/link';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { pageRequires } from '@/lib/useCanEdit';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { orderMcMap } from '@/modules/orders/server/mfgClearance';
import { McTag } from '@/modules/orders/ui/McTag';
import { BomChip } from '@/components/BomChip';
import { bomStatusFor } from '@/lib/bom/statusDb';
import type { BomStatus } from '@/lib/bom/chip';




type Row = {
  id: number;
  poNumber: string;
  docketNo: string | null;
  client: string | null;
  state: string | null;
  project: string | null;
  bomLines: number;
  cards: number;
  entries: number;
};

/**
 * BOM & drawings of the live orders for the factory (Puja 07-12-2026: "drawings and BOM of current under production to
 * be visible immediately"). The Factory menu had no way to the order page, so Satya / Kalyan / Avijit could not reach
 * the order's "Full mapping" (BOM → approved drawing → production drawing → indent / job card, GA and assembly).
 * Live orders with a BOM; orders under production (cards or entries) first. Links only – nothing is edited here.
 */
export async function BomDrawingsView() {
  await pageRequires('orders.view');
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT o.id, o.po_number AS "poNumber", o.docket_no AS "docketNo", o.client, o.state, o.project,
      (SELECT count(*)::int FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id) AND NOT p.scope_removed) AS "bomLines",
      (SELECT count(*)::int FROM production_card_line l WHERE l.order_id = o.id) AS cards,
      (SELECT count(*)::int FROM production_entries e WHERE e.order_id = o.id) AS entries
    FROM orders o
    WHERE o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id)
    ORDER BY o.id DESC`);
  const inProd = (r: Row) => r.cards > 0 || r.entries > 0;
  const sorted = [...rows].sort((a, b) => Number(inProd(b)) - Number(inProd(a)));
  const mc = await orderMcMap(rows.map((r) => r.id)); // manufacturing clearance per order (Puja 10-12-2026)
  // Puja 10-12-2026: BOM status + link per order (one read for the list).
  const bom = await bomStatusFor(rows.map((r) => r.id)).catch(() => new Map<number, BomStatus>());
  const td = 'px-2 py-1.5 align-top';
  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-lg font-semibold">BOM &amp; drawings (orders)</h1>
        <p className="text-xs text-slate-600">
          Live orders with a BOM – orders under production first. <b>BOM &amp; drawings</b> opens the order&apos;s full mapping (BOM → approved drawing → production drawing → indent / job card, GA and
          assembly drawings). <b>Part &amp; approved drawings</b> opens Section release step 3 for the order.
        </p>
      </div>
      <div className="overflow-auto rounded border bg-white">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              {['PO / docket', 'Client · state · project', 'BOM lines', 'Production', 'Open'].map((h) => (
                <th key={h} className="px-2 py-1.5">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r, i) => (
              <tr key={r.id} className={`border-t ${i % 2 ? 'bg-slate-50/60' : ''}`}>
                <td className={td}>
                  <div className="font-semibold">{r.poNumber}</div>
                  <div className="text-slate-500">{r.docketNo ?? ''}</div>
                  <McTag mc={mc.get(r.id)} orderId={r.id} />
                  <BomChip orderId={r.id} status={bom.get(r.id)} />
                </td>
                <td className={td}>
                  {orderClientLabel({ client: r.client, state: r.state, project: r.project })}
                </td>
                <td className={`${td} tabular-nums`}>{r.bomLines}</td>
                <td className={td}>
                  {inProd(r) ? (
                    <span className="rounded bg-green-50 px-2 py-0.5 text-green-800">Under production · {r.cards} card line(s) · {r.entries} entr{r.entries === 1 ? 'y' : 'ies'}</span>
                  ) : (
                    <span className="text-slate-500">Not started</span>
                  )}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  <Link className="mr-3 font-semibold text-blue-700 hover:underline" href={`/orders/${r.id}?tab=mapping`}>BOM &amp; drawings</Link>
                  <Link className="text-blue-700 hover:underline" href={`/factory/production-plan?tab=bom&step=order&order=${r.id}`}>Part &amp; approved drawings</Link>
                </td>
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td className={td} colSpan={5}>No live order with a BOM.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
