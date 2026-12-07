'use client';

import { useEffect, useState } from 'react';
import { supplyHoldAction } from '@/app/actions/assembly';
import { HOLD_NOTE, type HoldSummary } from '@/lib/assembly/partNo';
import { splitItemReason } from '@/lib/ui/alertTable';
import { AlertTable, type AlertColumn } from '@/components/ui/AlertTable';

type HoldRow = { item: string; reason: string };
const HOLD_COLS: AlertColumn<HoldRow>[] = [
  { key: 'item', header: 'Item', sortable: true, render: (r) => <span className="font-semibold">{r.item}</span> },
  { key: 'reason', header: 'Reason', sortable: true },
];

/** Supply-hold (DISCLAIMER) lines as an alert table: Item | Reason (display only – HoldSummary.items split at the first ': '). */
export function SupplyHoldTable({ h, text, exportName, className }: { h: HoldSummary; text: string; exportName: string; className?: string }) {
  return (
    <AlertTable
      tone="red"
      className={className}
      title={`${HOLD_NOTE} – ${h.lines} BOM line${h.lines === 1 ? '' : 's'}, ${h.qty} pcs / ${h.kg} kg`}
      note={text}
      rows={h.items.map(splitItemReason)}
      columns={HOLD_COLS}
      exportName={exportName}
    />
  );
}

// Red note on the RM indent / dispatch screens: BOM lines on DISCLAIMER are excluded from supply
// (no RM indent, not dispatched) until the client confirms in writing on the assembly drawings.
export function SupplyHoldNote({ orderId, context }: { orderId: number; context: 'indent' | 'dispatch' }) {
  const [h, setH] = useState<HoldSummary | null>(null);
  useEffect(() => {
    void supplyHoldAction(orderId).then((r) => setH(r.success ? r.data : null));
  }, [orderId]);
  if (!h?.lines) return null;
  return (
    <SupplyHoldTable
      h={h}
      className="mb-2"
      exportName={`supply_hold_${orderId}`}
      text={`${h.lines} BOM line(s), ${h.qty} pcs / ${h.kg} kg ${context === 'indent' ? 'are left out of the RM indent' : 'are not to be dispatched'} until the client confirms in writing (Drawings & mapping → assembly drawings → “Client confirmed…”). Supply: ${h.supplyQty} of ${h.totalQty} pcs.`}
    />
  );
}
