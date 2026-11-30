'use client';

import { useCallback, useEffect, useState } from 'react';
import { quotedVsApprovedAction } from '@/app/actions/drawingmap';
import { Badge, Card, Notice, type Tone } from '@/modules/rm/ui/parts';
import type { DiffKind } from '@/lib/quotedVsApproved';
import type { QuoteCheckView } from '@/modules/costing/server/quotedVsApproved';

const KIND: Record<DiffKind, { label: string; tone: Tone }> = {
  ADDED: { label: 'Mark added', tone: 'red' },
  MISSING: { label: 'Mark missing', tone: 'red' },
  SECTION: { label: 'Section changed', tone: 'amber' },
  LENGTH: { label: 'Length changed', tone: 'amber' },
  QTY: { label: 'Qty changed', tone: 'amber' },
  SAME: { label: 'Same', tone: 'green' },
};

const n = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: d }));
const rs = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `Rs ${v > 0 ? '+' : ''}${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);

/**
 * Quoted vs approved drawing (Puja 30-11, P2): the item BOM the offer was priced on vs the order BOM
 * from the approved drawing – marks added / missing, section / length / qty changes, weight per set
 * and the price impact. Flags "Scope difference" / "Price difference" (also on the Control Tower).
 */
export function QuotedVsApprovedPanel({ orderId }: { orderId: number }) {
  const [v, setV] = useState<(QuoteCheckView & { money: boolean }) | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const load = useCallback(async () => {
    const r = await quotedVsApprovedAction(orderId);
    if (r.success) setV(r.data as QuoteCheckView & { money: boolean });
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Notice tone="red">{error}</Notice>;
  if (!v) return null;
  const r = v.result;
  const rows = r ? (all ? r.rows : r.rows.filter((x) => !x.kinds.includes('SAME'))) : [];
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          Quoted vs approved drawing
          {r?.scopeDifference && <Badge tone="red">Scope difference</Badge>}
          {r?.priceDifference && v.money && <Badge tone="red">Price difference</Badge>}
          {r && !r.scopeDifference && !r.priceDifference && <Badge tone="green">Matches the quoted BOM</Badge>}
        </span>
      }
    >
      <div className="flex flex-col gap-2 p-3 text-xs">
        <div className="text-slate-600">
          Quoted on:{' '}
          {v.quoted.length
            ? v.quoted.map((q) => `${q.itemName ?? `item #${q.itemId}`} – item BOM #${q.itemBomId}${q.drawingRef ? ` (${q.drawingRef})` : ''}${v.money && q.ratePerKg !== null ? `, Rs ${n(q.ratePerKg, 2)}/kg (${q.rateBasis})` : ''}`).join('; ')
            : 'no item BOM'}
          {v.approved && (
            <>
              {' '}· Approved: BOM upload #{v.approved.uploadId} {v.approved.fileName} ({v.approved.status.toLowerCase()})
            </>
          )}
        </div>
        {v.message && <Notice tone="amber">{v.message}</Notice>}
        {r && (
          <>
            <div className="flex flex-wrap gap-4">
              <span>Weight / set: quoted <b>{n(r.quotedWtPerSetKg, 1)}</b> kg · approved <b>{n(r.approvedWtPerSetKg, 1)}</b> kg</span>
              <span>Total: quoted {n(r.quotedWtKg)} kg · approved {n(r.approvedWtKg)} kg · difference <b>{r.deltaKg > 0 ? '+' : ''}{n(r.deltaKg)}</b> kg</span>
              {v.money && (
                <span>
                  Price impact <b>{rs(r.priceImpactRs)}</b> (weight {rs(r.weightImpactRs)}, section rates {rs(r.sectionRateImpactRs)})
                  {r.unpriced > 0 && <span className="text-amber-800"> · {r.unpriced} line(s) not valued (rate / kg/m missing)</span>}
                </span>
              )}
            </div>
            <div className="text-slate-700">{r.summary}</div>
            {r.byDrawing.length > 1 && (
              <div className="text-slate-600">
                Per drawing (kg/set quoted → approved):{' '}
                {r.byDrawing
                  .filter((d) => Math.abs(d.diffKg) > 0.0005)
                  .map((d) => `${d.drawingNo ?? 'no drawing'} ${n(d.quotedWtPerSetKg, 1)} → ${n(d.approvedWtPerSetKg, 1)}`)
                  .join('; ') || 'no difference'}
              </div>
            )}
            <label className="flex items-center gap-1 text-slate-600">
              <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show matching marks too ({r.counts.same})
            </label>
            {rows.length > 0 && (
              <div className="max-h-[24rem] overflow-auto">
                <table className="min-w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
                    <tr>
                      {['Drawing', 'Mark', 'Difference', 'Quoted section', 'Approved section', 'Quoted L', 'Approved L', 'Quoted qty/set', 'Approved qty/set', 'Quoted kg/set', 'Approved kg/set', 'Δ kg', ...(v.money ? ['Price impact'] : []), 'Note'].map((h) => (
                        <th key={h} className="px-1.5 py-1">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((x) => (
                      <tr key={x.key} className="border-t border-slate-100 align-top">
                        <td className="px-1.5 py-1">{x.drawingNo ?? '–'}</td>
                        <td className="px-1.5 py-1 font-semibold">{x.mark}</td>
                        <td className="px-1.5 py-1">
                          <span className="flex flex-wrap gap-1">{x.kinds.map((k) => <Badge key={k} tone={KIND[k].tone}>{KIND[k].label}</Badge>)}</span>
                        </td>
                        <td className="px-1.5 py-1">{x.quoted?.section ?? '–'}</td>
                        <td className="px-1.5 py-1">{x.approved?.section ?? '–'}</td>
                        <td className="px-1.5 py-1 text-right tabular-nums">{n(x.quoted?.lengthMm)}</td>
                        <td className="px-1.5 py-1 text-right tabular-nums">{n(x.approved?.lengthMm)}</td>
                        <td className="px-1.5 py-1 text-right tabular-nums">{n(x.quoted?.qtyPerSet, 3)}</td>
                        <td className="px-1.5 py-1 text-right tabular-nums">{n(x.approved?.qtyPerSet, 3)}</td>
                        <td className="px-1.5 py-1 text-right tabular-nums">{n(x.quoted?.wtPerSetKg, 2)}</td>
                        <td className="px-1.5 py-1 text-right tabular-nums">{n(x.approved?.wtPerSetKg, 2)}</td>
                        <td className="px-1.5 py-1 text-right tabular-nums">{x.deltaKg > 0 ? '+' : ''}{n(x.deltaKg, 1)}</td>
                        {v.money && <td className="px-1.5 py-1 text-right tabular-nums">{x.weightImpactRs === null && x.sectionRateImpactRs === null ? '–' : rs((x.weightImpactRs ?? 0) + (x.sectionRateImpactRs ?? 0))}</td>}
                        <td className="px-1.5 py-1 text-slate-500">{x.note ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
