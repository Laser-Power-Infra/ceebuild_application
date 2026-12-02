'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { SetupTab } from './SetupTab';

/**
 * ORD-02 "Order set-up / contract review" on its own route /orders/:id/setup (UI templates rev 1).
 * Same content as Order → Overview → Order set-up (SetupTab), with the breadcrumb and Back.
 */
export function OrderSetupPage({ orderId, poNumber, client, role }: { orderId: number; poNumber: string; client: string | null; role: string }) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Breadcrumb">
        <button type="button" onClick={() => router.back()} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50">
          <ArrowLeft className="h-3 w-3" /> Back
        </button>
        <Link href="/orders" className="text-slate-500 hover:underline">
          Orders
        </Link>
        <span className="text-slate-400">›</span>
        <Link href={`/orders/${orderId}`} className="text-slate-500 hover:underline">
          PO {poNumber}
        </Link>
        <span className="text-slate-400">›</span>
        <span className="font-semibold text-slate-700">Set-up / contract review</span>
        <Link href="/orders/setup" className="ml-auto text-blue-700 underline">
          All open orders
        </Link>
      </div>
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Order set-up / contract review</h1>
        <p className="text-xs text-slate-500">
          PO {poNumber}
          {client ? ` · ${client}` : ''} – AI reads PO → rows per parameter. Compile deviation letter; Puja approves → settings lock → kick-off.
        </p>
      </div>
      <SetupTab orderId={orderId} role={role} />
    </div>
  );
}
