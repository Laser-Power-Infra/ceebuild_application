import Link from 'next/link';
import type { enquiryDrawingOptions } from '@/modules/itemMaster/server/enquiryOptions';
import { CHOICE_LABEL, type Choice } from '@/modules/itemMaster/server/enquiryOptions';
import { MATCH_LABELS } from '@/lib/costing/drawings';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { ChooseOption, OtherChoice } from './forms';

type Data = Awaited<ReturnType<typeof enquiryDrawingOptions>>;

const inr = (n: number | null) => (n === null ? '–' : `Rs ${Math.round(n).toLocaleString('en-IN')}`);

/** Pre-approved drawing options per enquiry item (Puja 01-12-2026 §6). */
export function EnquiryOptionsPanel({ intakeId, data, canEdit, money }: { intakeId: number; data: Data; canEdit: boolean; money: boolean }) {
  return (
    <section className={`${card} overflow-x-auto`}>
      <h2 className="text-sm font-semibold text-slate-900">Pre-approved drawing options</h2>
      <p className="text-[11px] text-slate-600">
        Utility {data.utility ?? '–'} · state {data.states.join(' / ') || '–'}. The chosen drawing&apos;s BOM goes into costing; if none fits, a new BOM is made and enters the{' '}
        <Link className="text-blue-800 hover:underline" href="/costing/items">item master</Link> once confirmed. Est. cost/set = rough cost at today&apos;s Costing Master rates (RM + fabrication + galvanising for HDG), before VA, freight and finance.
      </p>
      {data.items.length === 0 && <p className="mt-2 text-[13px] text-slate-700">No items yet.</p>}
      {data.items.map((it) => (
        <div key={it.itemId} className="mt-3 border-t border-slate-200 pt-2">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-semibold">{it.name ?? `Item ${it.itemId}`}</span>
            <span className="text-slate-600">
              {it.itemType ?? 'type not read'} · {it.qty ?? '–'} {it.uom ?? ''} · finish {it.finish ?? 'not specified'}
            </span>
            {it.mandatory && <Badge tone="blue">{it.mandatory.utility} – state-specific mandatory</Badge>}
            {it.flag && <Badge tone="red">No pre-approved drawing – quote subject to approval, or regret</Badge>}
            {it.choice && (
              <Badge tone="green">
                {CHOICE_LABEL[it.choice.choice as Choice] ?? it.choice.choice}
                {it.choice.note ? `: ${it.choice.note}` : ''} ({it.choice.by})
              </Badge>
            )}
            {canEdit && <OtherChoice intakeId={intakeId} itemId={it.itemId} flagged={!!it.flag} />}
          </div>
          {it.options.length > 0 && (
            <table className="mt-1 w-full min-w-[1100px] border-collapse">
              <thead>
                <tr>
                  {['Drawing / rev', 'Item code', 'Match', 'Approval ref', 'BOM wt/set kg', 'Marks', 'Orders supplied', 'Complaints', ...(money ? ['Est. cost/set'] : []), 'Differences', ''].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {it.options.map((o) => (
                  <tr key={o.drawing.id} className={it.choice?.drawingId === o.drawing.id ? 'bg-emerald-50' : ''}>
                    <td className={`${td} font-semibold`}>
                      {o.drawing.drawingNo} rev {o.drawing.revision}
                      <div className="text-[11px] font-normal text-slate-600">{[o.drawing.utility, o.drawing.state, o.drawing.itemType].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className={td}>{o.drawing.itemCode ?? '–'}</td>
                    <td className={td}>
                      <Badge tone={o.level === 'UTILITY_ITEM' ? 'green' : o.level === 'STATE_ITEM' ? 'blue' : 'amber'}>{MATCH_LABELS[o.level]}</Badge>
                    </td>
                    <td className={td}>{[o.drawing.approvalLetterNo, o.drawing.approvalDate].filter(Boolean).join(' dt ') || '–'}</td>
                    <td className={td}>{o.drawing.setWtKg}</td>
                    <td className={td}>{o.drawing.marks}</td>
                    <td className={td}>{o.drawing.ordersSupplied}</td>
                    <td className={`${td} ${o.drawing.complaints ? 'font-semibold text-rose-800' : ''}`}>{o.drawing.complaints}</td>
                    {money && <td className={td}>{o.drawing.estCostPerSet === null ? <span className="text-amber-800">RM rate missing</span> : inr(o.drawing.estCostPerSet)}</td>}
                    <td className={`${td} text-[11px]`}>{o.differences.length ? o.differences.join('; ') : <span className="text-emerald-800">none</span>}</td>
                    <td className={td}>{canEdit && <ChooseOption intakeId={intakeId} itemId={it.itemId} drawingId={o.drawing.id} chosen={it.choice?.drawingId === o.drawing.id} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {it.options.length === 0 && !it.flag && <p className="mt-1 text-[12px] text-slate-600">No approved drawing for this item type – make a new BOM on the costing page.</p>}
        </div>
      ))}
    </section>
  );
}
