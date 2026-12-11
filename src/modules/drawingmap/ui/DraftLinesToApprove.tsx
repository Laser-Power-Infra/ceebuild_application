'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { orderApprovalLinesAction } from '@/app/actions/drawingmap';
import { Card } from '@/modules/rm/ui/parts';
import type { ApprovalLine } from '@/modules/drawingmap/server/validation';
import { ApprovalQueue } from './ApprovalQueue';

/** Anchor of the card (IndentTab "Validate lines", the /plan "Approve" links, My tasks). */
export const VALIDATE_LINES_ID = 'validate-lines';

/**
 * Lines to approve of the order's draft primary indent, on its RM Indent tab (Puja 11-12-2026, rule 230): drafts are not
 * on "Indent lines to approve", but the issue needs every line approved – so they are approved here, before the issue.
 * Same table, Accept / Fix line / Run auto-approve, server functions and permission (indent.approve) as the old queue.
 * Nothing is issued, changed or deleted by opening it.
 */
export function DraftLinesToApprove({ orderId, indentId, role, reloadKey, onChanged }: { orderId: number; indentId: number; role: string; reloadKey?: number; onChanged?: () => void }) {
  const [data, setData] = useState<{ indentId: number | null; indentNo: string | null; lines: ApprovalLine[] } | null>(null);
  const [error, setError] = useState('');
  const scrolled = useRef(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await orderApprovalLinesAction(orderId);
      if (r.success) setData(r.data);
      else setError(r.error);
    } catch (e) {
      setError(`Not loaded – ${e instanceof Error ? e.message : 'the server did not answer'}. Reload and try again.`);
    }
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);
  // Opened from a link with #validate-lines: bring the card into view once its lines are in.
  useEffect(() => {
    if (!data || scrolled.current || typeof window === 'undefined' || window.location.hash !== `#${VALIDATE_LINES_ID}`) return;
    scrolled.current = true;
    document.getElementById(VALIDATE_LINES_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [data]);

  const mine = data !== null && data.indentId === indentId;
  return (
    <div id={VALIDATE_LINES_ID}>
      <Card title={`Lines to approve${data && mine ? ` · ${data.lines.length} line(s) on ${data.indentNo} (Draft – not issued)` : ''}`}>
        {error ? (
          <p className="text-xs text-rose-700">{error}</p>
        ) : !data ? (
          <p className="text-xs text-slate-500">Loading the lines to approve…</p>
        ) : !mine ? (
          <p className="text-xs text-slate-600">
            {data.indentNo ? `Lines are approved on the order's latest draft ${data.indentNo}.` : 'No line to approve on this draft (the order is cancelled, or an indent is already issued on this BOM).'}
          </p>
        ) : data.lines.length === 0 ? (
          <p className="text-xs text-emerald-700">Every BOM line is approved – the draft can be issued.</p>
        ) : (
          <ApprovalQueue
            lines={data.lines}
            canApprove={can(role, 'indent.approve')}
            orderId={orderId}
            // The tab's reload bumps reloadKey, which re-reads these lines; on its own the card re-reads them itself.
            onChanged={() => (onChanged ? onChanged() : void load())}
          />
        )}
        <p className="mt-2 text-xs text-slate-500">
          Accept, or Fix line with a reason (logged). The indent is issued only when every line is approved; a line with a drawing flag is fixed first. Drafts are approved here, on the order – they are not on
          &quot;Indent lines to approve&quot; (Puja 11-12-2026).
        </p>
      </Card>
    </div>
  );
}
