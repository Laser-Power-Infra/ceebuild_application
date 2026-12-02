'use client';

import { useEffect, useState } from 'react';
import { supplyHoldAction } from '@/app/actions/assembly';
import { HOLD_NOTE, type HoldSummary } from '@/lib/assembly/partNo';

// Red note on the RM indent / dispatch screens: BOM lines on DISCLAIMER are excluded from supply
// (no RM indent, not dispatched) until the client confirms in writing on the assembly drawings.
export function SupplyHoldNote({ orderId, context }: { orderId: number; context: 'indent' | 'dispatch' }) {
  const [h, setH] = useState<HoldSummary | null>(null);
  useEffect(() => {
    void supplyHoldAction(orderId).then((r) => setH(r.success ? r.data : null));
  }, [orderId]);
  if (!h?.lines) return null;
  return (
    <div className="mb-2 rounded border border-red-300 bg-red-50 p-2 text-xs text-red-800">
      <b>{HOLD_NOTE}</b>: {h.lines} BOM line(s), {h.qty} pcs / {h.kg} kg {context === 'indent' ? 'are left out of the RM indent' : 'are not to be dispatched'} until the client confirms in writing (Drawings &amp; mapping → assembly drawings → “Client confirmed…”). Supply: {h.supplyQty} of {h.totalQty} pcs.
      <div className="mt-1">{h.items.slice(0, 10).join(' · ')}{h.items.length > 10 ? ' …' : ''}</div>
    </div>
  );
}
