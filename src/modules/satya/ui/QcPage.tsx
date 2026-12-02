'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { fieldCls } from '@/components/Modal';
import { Card } from '@/modules/rm/ui/parts';
import { QaComplianceTab } from '@/modules/qa/ui/QaComplianceTab';
import { NcrRegister } from '@/modules/qa/ui/NcrRegister';

/**
 * QC tab of Satya's app (spec 7A): the existing QA screens composed with an order filter – the order's
 * compliance view (TO BE ARRANGED flags lot-wise, hold points 4.1 / 7.1, fab-lot releases, records),
 * NCR register (F-10), and links to the stage / galvanising registers, calibration and check lines.
 */
export function QcPage({ role, orderId, orders }: { role: string; orderId: number | null; orders: { id: number; poNumber: string; party: string }[] }) {
  const router = useRouter();
  return (
    <div className="space-y-4">
      <Card
        title="Order"
        actions={
          <div className="flex flex-wrap gap-3 text-xs font-semibold">
            <Link className="text-blue-700 underline" href="/execution?view=quality">Stage / galv / inspection registers</Link>
            <Link className="text-blue-700 underline" href="/execution/galvanising">Galvanising lots</Link>
            <Link className="text-blue-700 underline" href="/production/instruments">Calibration (F-09)</Link>
            <Link className="text-blue-700 underline" href="/production/qa-checks">QA check lines</Link>
            <Link className="text-blue-700 underline" href="/production/stages">Plan stage inspection / post-galv checks</Link>
          </div>
        }
      >
        <select className={`${fieldCls} max-w-md`} value={orderId ?? ''} onChange={(e) => router.push(e.target.value ? `/production/qc?order=${e.target.value}` : '/production/qc')}>
          <option value="">All orders (NCR register)</option>
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {o.poNumber} – {o.party}
            </option>
          ))}
        </select>
      </Card>
      {orderId ? <QaComplianceTab orderId={orderId} role={role} /> : null}
      <Card title={`NCR register (F-10)${orderId ? ' – this order' : ' – all orders'}`}>
        <NcrRegister orderId={orderId ?? undefined} role={role} />
      </Card>
    </div>
  );
}
