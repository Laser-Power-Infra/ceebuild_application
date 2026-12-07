'use client';

import { fmtNum } from '@/components/ServerTable';
import { describeLotPattern } from '@/lib/planning/lotMapping';
import type { ReceiptLotView, ReceiptMappingView, ReceiptView } from '../columns';
import { DECISION_LABELS } from '../columns';
import { Badge, Card, Notice, SimpleTable, type Tone } from './parts';
import { useState } from 'react';
import { fieldCls, labelCls } from '@/components/Modal';
import { RequestApprovalButton } from '@/modules/approvalRequests/ui/RequestApprovalButton';

/** Production cannot decide a lot (Admin approval, Puja 28-11): request reject / accept with the decision wanted. */
function LotRequest({ lot, orderId }: { lot: ReceiptLotView; orderId: number }) {
  const [decision, setDecision] = useState(lot.lengthStatus === 'SHORT' ? 'ACCEPTED_REPLANNED' : 'REJECTED');
  return (
    <RequestApprovalButton
      type="LOT_DECISION"
      orderId={orderId}
      label="Request decision"
      payload={{ lotId: lot.id, lotLabel: `${lot.sectionLabel ?? lot.sectionKey} ${lot.measuredLengthMm} mm x ${lot.nos}` }}
      getPayload={() => ({ decision })}
      fields={
        <div>
          <label className={labelCls} htmlFor={`lr-${lot.id}`}>Decision wanted (whole lot)</label>
          <select id={`lr-${lot.id}`} className={fieldCls} value={decision} onChange={(e) => setDecision(e.target.value)}>
            <option value="REJECTED">Reject the lot</option>
            <option value="ACCEPTED_REPLANNED">Accept – re-planned (scrap above limit)</option>
            {lot.lengthStatus !== 'SHORT' && <option value="ACCEPTED">Accept</option>}
          </select>
        </div>
      }
    />
  );
}

export const DECISION_TONE: Record<string, Tone> = { PENDING: 'slate', ACCEPTED: 'green', ACCEPTED_REPLANNED: 'blue', REJECTED: 'red', DEBIT_NOTE: 'amber', VENDOR_HOLD: 'amber', DELETED: 'slate' };

const plannedText = (l: ReceiptLotView) => {
  const p = l.mapping?.planned;
  return p && p.cuts.length ? `${p.cuts.join(' + ')} on ${l.orderedLengthMm}` : '–';
};

/** Result screen of a receipt (Puja 28-11): per section, lot by lot, then what goes back / what is short / debit notes. */
export function LotMappingPanel({ receipts, mapping, orderId, canRequest = false }: { receipts: ReceiptView[]; mapping: ReceiptMappingView | null; orderId?: number; canRequest?: boolean }) {
  const lots = receipts.flatMap((r) => r.lots.map((l) => ({ ...l, receiptNo: r.receiptNo })));
  if (lots.length === 0) return null;
  const bySection = new Map<string, typeof lots>();
  for (const l of lots) bySection.set(l.sectionLabel ?? l.sectionKey, [...(bySection.get(l.sectionLabel ?? l.sectionKey) ?? []), l]);
  return (
    <Card title="Auto-mapping of received lots">
      <p className="mb-3 text-xs text-slate-500">
        Every lot is mapped against the open demand of its section (this order first, then other open orders). Short lots are re-nested; the decision is for the whole lot,
        never per bar. Accept – re-planned when the extra scrap is within {mapping?.scrapLimitPct ?? '–'}% (Planning Settings). Remnants of 300 mm and above go back to store.
      </p>
      {mapping?.error && <Notice tone="amber">{mapping.error}</Notice>}
      <div className="flex flex-col gap-4">
        {[...bySection].map(([section, list]) => (
          <div key={section}>
            <h4 className="mb-1 text-xs font-bold text-slate-700">{section}</h4>
            <SimpleTable
              head={['GRN', 'Lot length', 'Nos', 'Planned pattern', 'Re-planned pattern', 'Pcs +/–', 'Scrap kg', 'Scrap %', 'Decision', 'Reason', ...(canRequest ? [''] : [])]}
              align={['left', 'right', 'right', 'left', 'left', 'right', 'right', 'right', 'left', 'left', 'left']}
              rows={list.map((l) => [
                l.receiptNo,
                `${fmtNum(l.measuredLengthMm, 0)} (ord ${fmtNum(l.orderedLengthMm, 0)})`,
                fmtNum(l.nos, 0),
                plannedText(l),
                <span key="p" className="text-xs">
                  {l.mapping?.patterns.length ? l.mapping.patterns.map((p) => <div key={describeLotPattern(p)}>{describeLotPattern(p)}</div>) : '–'}
                  {l.mapping?.unusedBars ? <div className="text-amber-700">{l.mapping.unusedBars} bar(s) without demand</div> : null}
                </span>,
                l.mapping ? (
                  <span key="g" className={l.mapping.piecesGained < 0 ? 'text-rose-700' : l.mapping.piecesGained > 0 ? 'text-emerald-700' : ''}>
                    {l.mapping.piecesGained > 0 ? '+' : ''}
                    {l.mapping.piecesGained}
                  </span>
                ) : (
                  '–'
                ),
                l.mapping ? fmtNum(l.mapping.scrapKg, 1) : '–',
                l.mapping ? `${l.mapping.scrapPct}% (+${l.mapping.extraScrapPct})` : '–',
                <span key="d" className="flex flex-col gap-0.5">
                  <Badge tone={DECISION_TONE[l.decision]}>{DECISION_LABELS[l.decision]}</Badge>
                  {l.overrideRemark && <span className="text-[11px] text-slate-500">override by {l.overrideByName}</span>}
                </span>,
                <span key="r" className="block max-w-md text-xs text-slate-600">
                  {l.decisionReason ?? 'Pending mapping'}
                  {l.overrideRemark ? ` · Remark: ${l.overrideRemark}` : ''}
                </span>,
                ...(canRequest && orderId ? [<LotRequest key="rq" lot={l} orderId={orderId} />] : []),
              ])}
            />
          </div>
        ))}

        {mapping && mapping.rejected.length > 0 && (
          <div>
            <h4 className="mb-1 text-xs font-bold text-rose-700">Lengths that cannot be used (send back to the supplier)</h4>
            <SimpleTable
              head={['Section', 'Length (mm)', 'Nos', 'Wt (kg)']}
              align={['left', 'right', 'right', 'right']}
              rows={mapping.rejected.map((r) => [r.sectionLabel, fmtNum(r.lengthMm, 0), fmtNum(r.nos, 0), fmtNum(r.wtKg, 1)])}
            />
          </div>
        )}

        {mapping && mapping.debitNotes.length > 0 && (
          <div>
            <h4 className="mb-1 text-xs font-bold text-slate-700">Debit notes for accepted short lots</h4>
            <SimpleTable
              head={['Section', 'Ordered', 'Measured', 'Nos', 'Short kg', 'Amount (Rs, RM rate)']}
              align={['left', 'right', 'right', 'right', 'right', 'right']}
              rows={[
                ...mapping.debitNotes.map((d) => [d.sectionLabel, fmtNum(d.orderedLengthMm, 0), fmtNum(d.measuredLengthMm, 0), fmtNum(d.nos, 0), fmtNum(d.kg, 3), fmtNum(d.amount, 2)]),
                [<strong key="t">Total</strong>, '', '', '', fmtNum(mapping.debitNotes.reduce((a, d) => a + d.kg, 0), 3), fmtNum(mapping.debitNotes.reduce((a, d) => a + (d.amount ?? 0), 0), 2)],
              ]}
            />
          </div>
        )}

        {mapping && mapping.shortfall.length > 0 && (
          <div>
            <h4 className="mb-1 text-xs font-bold text-slate-700">
              Shortfall after mapping ({fmtNum(mapping.shortfall.reduce((a, s) => a + s.qty, 0), 0)} pcs) – proposed supplementary indent {fmtNum(mapping.proposedWtKg / 1000, 3)} MT
            </h4>
            <SimpleTable
              head={['Section', 'Mark', 'Piece length', 'Pcs still uncut']}
              align={['left', 'left', 'right', 'right']}
              rows={mapping.shortfall.slice(0, 200).map((s) => [s.sectionLabel, s.markNo, fmtNum(s.lengthMm, 0), fmtNum(s.qty, 0)])}
            />
            {mapping.proposed.length > 0 && (
              <div className="mt-2">
                <SimpleTable
                  head={['Section', 'Bar length (mm)', 'Type', 'For mark', 'Bars', 'Wt (kg)']}
                  align={['left', 'right', 'left', 'left', 'right', 'right']}
                  rows={mapping.proposed.map((p) => [p.sectionLabel, fmtNum(p.barLengthMm, 0), p.lineType, p.forMark ?? '–', fmtNum(p.bars, 0), fmtNum(p.wtKg, 1)])}
                />
                <p className="mt-1 text-xs text-slate-500">Exact order lengths, same rules as the main indent. Create it from the re-plan below (Supplementary indent).</p>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
