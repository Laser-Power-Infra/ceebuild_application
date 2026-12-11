'use client';

import { useEffect, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { validationQueueAction } from '@/app/actions/drawingmap';
import { Badge, Card } from '@/modules/rm/ui/parts';
import type { ValidationQueueRow } from '../types';
import { McTag } from '@/modules/orders/ui/McTag';
import { useOrderMc } from '@/modules/orders/ui/useOrderMc';
import { worksOrderNo } from '@/lib/orders/worksOrder';

/**
 * /planning/validation – production's (Satya's) list: orders whose part list waits for validation
 * before the draft indent can be issued. Each opens the order's RM Indent tab, Lines to approve (Puja 11-12-2026,
 * rule 230: drafts are approved there, not on "Indent lines to approve"). Orders by works order no. WO-<id> only
 * (rule 241, Puja 11-12-2026).
 */
export function ValidationQueuePage() {
  const [rows, setRows] = useState<ValidationQueueRow[] | null>(null);
  const [error, setError] = useState('');
  const mc = useOrderMc((rows ?? []).map((r) => r.orderId)); // manufacturing clearance per order (Puja 10-12-2026)
  useEffect(() => {
    void validationQueueAction().then((r) => (r.success ? setRows(r.data) : setError(r.error)));
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Part Validation</h1>
        <p className="text-xs text-slate-500">
          Part list per order (mark, section, length, qty, drawing ref) with the approved and production drawings. Confirm every line – Accepted, or Correction with remark – before the indent can be issued to
          purchase.
        </p>
      </div>
      <Card>
        {!rows ? (
          <p className="text-sm text-slate-500">{error || 'Loading…'}</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-emerald-700">Nothing waiting: every draft indent is validated.</p>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                {['Works order', 'Draft indent', 'Lines validated', 'Re-check', 'Waiting since'].map((h) => (
                  <th key={h} className="px-3 py-2 font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.orderId} className="border-t border-slate-100">
                  <td className="px-3 py-2">
                    <a href={`/orders/${r.orderId}?tab=indent#validate-lines`} className="font-semibold text-blue-700 hover:underline" title="Lines to approve on the order's RM Indent tab">
                      {worksOrderNo(r.orderId)}
                    </a>
                    <div><McTag mc={mc.get(r.orderId)} orderId={r.orderId} /></div>
                    <div className="mt-0.5"><BomChip orderId={r.orderId} /></div>
                  </td>
                  <td className="px-3 py-2">{r.indentNo ?? '–'}</td>
                  <td className="px-3 py-2">
                    <Badge tone={r.done === r.lines ? 'green' : 'amber'}>
                      {r.done} / {r.lines}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">{r.recheck ? <Badge tone="red">{r.recheck}</Badge> : '–'}</td>
                  <td className="px-3 py-2">{r.since ? new Date(r.since).toLocaleDateString('en-IN') : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
