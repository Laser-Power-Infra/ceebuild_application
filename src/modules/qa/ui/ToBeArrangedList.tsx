'use client';

import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { QaFlag } from '@/lib/qa/flags';
import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';

export interface FlagGroup {
  key: string;
  lotType: QaLotType;
  lotId: number | null;
  lotLabel: string;
  flags: QaFlag[];
}

/**
 * Lot-wise list of open "TO BE ARRANGED" items (Puja 01-12-2026): shown on the order's compliance
 * view and on the inspection call screen. Production is never blocked by these; the inspection
 * offer is, for the lots holding the called marks.
 */
export function ToBeArrangedList({ groups, title, note }: { groups: FlagGroup[]; title?: string; note?: string }) {
  if (!groups.length) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
        <CheckCircle2 className="h-4 w-4" /> Nothing to be arranged: all tests and records are in.
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50">
      <p className="flex items-center gap-2 px-4 pt-3 text-sm font-bold text-amber-900">
        <AlertTriangle className="h-4 w-4" /> {title ?? 'To be arranged before the next inspection offer'} ({groups.reduce((a, g) => a + g.flags.length, 0)})
      </p>
      {note && <p className="px-4 text-xs text-amber-800">{note}</p>}
      <table className="mt-2 min-w-full text-sm">
        <thead className="text-left text-xs text-amber-800">
          <tr>
            <th className="px-4 py-1">Lot</th>
            <th className="px-4 py-1">To be arranged</th>
            <th className="px-4 py-1">QAP</th>
            <th className="px-4 py-1">Marks</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) =>
            g.flags.map((f, i) => (
              <tr key={`${g.key}-${f.code}`} className="border-t border-amber-200 align-top">
                <td className="px-4 py-1.5 text-xs">{i === 0 ? <><b>{LOT_TYPE_LABEL[g.lotType]}</b><br />{g.lotLabel}</> : ''}</td>
                <td className="px-4 py-1.5">
                  <span className="rounded bg-amber-200 px-1.5 py-0.5 text-xs font-bold text-amber-900">{f.label}</span>
                  {f.detail && <div className="text-xs text-amber-800">{f.detail}</div>}
                </td>
                <td className="px-4 py-1.5 text-xs">{f.qapSl}</td>
                <td className="px-4 py-1.5 text-xs">{f.marks.length ? f.marks.slice(0, 12).join(', ') + (f.marks.length > 12 ? ` +${f.marks.length - 12}` : '') : '–'}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Small red-amber badge for a lot / card: "NABL TEST TO BE ARRANGED". */
export function ArrangeBadge({ label = 'NABL TEST TO BE ARRANGED' }: { label?: string }) {
  return <span className="ml-1 whitespace-nowrap rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">{label}</span>;
}
