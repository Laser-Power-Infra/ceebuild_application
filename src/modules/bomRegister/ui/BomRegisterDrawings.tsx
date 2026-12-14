'use client';

import { useEffect, useState } from 'react';
import { registerDrawingsAction } from '@/app/actions/bomRegister';
import type { RegisterDrawingsView } from '@/modules/bomRegister/server/view';
import { DrawingLinks } from './BomRegisterPanel';

/** Order › Drawings & mapping: the BOM Register's drawing links (approved / production / legacy) by mark – rule 251. */
export function BomRegisterDrawings({ orderId }: { orderId: number }) {
  const [v, setV] = useState<RegisterDrawingsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void registerDrawingsAction(orderId).then((r) => (r.success ? setV(r.data) : setErr(r.error)));
  }, [orderId]);
  if (err) return <p className="rounded bg-rose-50 px-2 py-1 text-xs text-rose-800">BOM Register drawings: {err}</p>;
  if (!v || (!v.state && v.marks.length === 0)) return null;
  return (
    <details className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
      <summary className="cursor-pointer font-semibold text-slate-800">
        BOM Register – drawing links by mark ({v.state ?? `${v.marks.length} row(s)`})
        {v.sheetHref && (
          <a href={v.sheetHref} target="_blank" rel="noreferrer" className="ml-2 font-normal text-blue-700 underline">
            open the register
          </a>
        )}
      </summary>
      {!v.state && (
        <table className="mt-2 min-w-full border-collapse">
          <thead>
            <tr className="bg-slate-50 text-left text-slate-600">
              {['Mark', 'Section', 'Approved drawing', 'Production drawing', 'Legacy drawing'].map((h) => (
                <th key={h} className="border-b border-slate-200 px-2 py-1 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {v.marks.map((m, i) => (
              <tr key={`${m.mark}-${i}`}>
                <td className="border-b border-slate-100 px-2 py-1 font-semibold">{m.mark}</td>
                <td className="border-b border-slate-100 px-2 py-1">{m.section ?? '–'}</td>
                <td className="border-b border-slate-100 px-2 py-1">
                  <DrawingLinks ids={m.approved} label="Approved" />
                </td>
                <td className="border-b border-slate-100 px-2 py-1">
                  <DrawingLinks ids={m.production} page={m.pdPage} label="PD" />
                </td>
                <td className="border-b border-slate-100 px-2 py-1">
                  {m.legacyUrl ? (
                    <a href={m.legacyUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">
                      {m.legacyLabel ?? 'Legacy'}
                    </a>
                  ) : (
                    <span className="text-slate-400">–</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}
