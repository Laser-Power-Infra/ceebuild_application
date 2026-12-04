'use client';

import { useMemo, useState } from 'react';
import { addFoundManyForm, scrapManyForm } from '@/app/actions/stores';
import { AddEntryDialog } from '@/components/hub/AddEntryDialog';
import type { StoreLine } from '@/modules/satya/server/storePopups';

// "What is in the store" pop-ups (user 05-12-2026). Plain forms posting to server actions; rows added on screen.

const field = 'h-9 rounded border border-slate-300 bg-white px-2 text-sm';
type Sec = { key: string; label: string; kgPerM: number };

function SectionSelect({ name, sections }: { name: string; sections: Sec[] }) {
  return (
    <select name={name} required defaultValue="" className={`${field} w-48`}>
      <option value="" disabled>Section</option>
      {sections.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
    </select>
  );
}

export function StorePopups({ sections, lines, back }: { sections: Sec[]; lines: StoreLine[]; back: string }) {
  const [found, setFound] = useState([0]);
  const [extra, setExtra] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const s = q.trim().toUpperCase();
    return s ? lines.filter((l) => `${l.section} ${l.lengthMm} ${l.kind} ${l.location ?? ''}`.toUpperCase().includes(s)) : lines;
  }, [lines, q]);
  const next = (a: number[]) => [...a, (a.length ? Math.max(...a) : -1) + 1];
  return (
    <div className="flex flex-wrap gap-2" style={{ marginBottom: 12 }}>
      <AddEntryDialog title="Add section found in the store" label="+ Add section found">
        <form action={addFoundManyForm} className="grid gap-2 text-sm">
          <input type="hidden" name="_back" value={back} />
          {found.map((n) => (
            <div key={n} className="flex flex-wrap items-center gap-2 rounded border border-slate-200 p-2">
              <SectionSelect name={`sec_${n}`} sections={sections} />
              <input name={`len_${n}`} type="number" min={100} max={20000} required placeholder="Length mm" className={`${field} w-28`} />
              <input name={`qty_${n}`} type="number" min={1} required placeholder="Qty (pcs)" className={`${field} w-24`} />
              <select name={`kind_${n}`} defaultValue="UNCUT" className={field}>
                <option value="UNCUT">Uncut (full bar)</option>
                <option value="CUT">Cut / offcut</option>
              </select>
              <input name={`loc_${n}`} placeholder="Location (optional)" className={`${field} w-36`} />
              {found.length > 1 && <button type="button" className="text-rose-700" onClick={() => setFound(found.filter((x) => x !== n))}>✕</button>}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="h-9 rounded bg-slate-100 px-3 font-semibold" onClick={() => setFound(next(found))}>+ Add section</button>
            <input name="note" placeholder="Note (where found)" className={`${field} flex-1`} />
            <button className="h-9 rounded bg-blue-600 px-4 font-semibold text-white">Save all</button>
          </div>
          <p className="text-xs text-slate-500">Added as free stock (weight from length × kg/m of the section master). Assigning it to an order needs Puja&apos;s approval.</p>
        </form>
      </AddEntryDialog>

      <AddEntryDialog title="Scrap / not available" label="Scrap / not available" className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800">
        <form action={scrapManyForm} className="grid gap-3 text-sm">
          <input type="hidden" name="_back" value={back} />
          <div className="flex flex-wrap items-center gap-2">
            <select name="outReason" defaultValue="SCRAP" className={field}>
              <option value="SCRAP">Scrap</option>
              <option value="NOT_FOUND">Not available (wrong stock)</option>
              <option value="RUSTED">Rusted</option>
            </select>
            <input name="reason" placeholder="Remark" className={`${field} flex-1`} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search stock lines" className={`${field} w-48`} />
          </div>
          <div className="max-h-72 overflow-auto rounded border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-600">
                <tr><th className="p-1">To be marked as scrap</th><th className="p-1">Section</th><th className="p-1">Length mm</th><th className="p-1">Type</th><th className="p-1 text-right">In stock</th><th className="p-1">Pcs</th></tr>
              </thead>
              <tbody>
                {shown.map((l) => (
                  <tr key={`${l.source}-${l.id}`} className="border-t">
                    <td className="p-1"><input type="checkbox" name={`pick_${l.source}-${l.id}`} /></td>
                    <td className="p-1">{l.section}{l.location && <div className="text-xs text-slate-500">{l.location}</div>}</td>
                    <td className="p-1">{l.lengthMm}</td>
                    <td className="p-1">{l.kind}</td>
                    <td className="p-1 text-right">{l.pcs}</td>
                    <td className="p-1"><input name={`pcs_${l.source}-${l.id}`} type="number" min={1} max={l.pcs} placeholder={String(l.pcs)} className={`${field} w-20`} /></td>
                  </tr>
                ))}
                {!shown.length && <tr className="border-t"><td className="p-1"><input type="checkbox" disabled /></td><td className="p-1 text-slate-400" colSpan={5}>{lines.length ? 'No match' : 'No free stock line'}</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="grid gap-2">
            <b className="text-xs uppercase text-slate-600">Add a section that is scrap (not in the list)</b>
            {extra.map((n) => (
              <div key={n} className="flex flex-wrap items-center gap-2 rounded border border-slate-200 p-2">
                <SectionSelect name={`msec_${n}`} sections={sections} />
                <input name={`mlen_${n}`} type="number" min={1} placeholder="Length mm" className={`${field} w-28`} />
                <input name={`mqty_${n}`} type="number" min={1} placeholder="Qty" className={`${field} w-20`} />
                <input name={`mkg_${n}`} type="number" min={0.001} step="0.001" placeholder="Weight kg" className={`${field} w-28`} />
                <button type="button" className="text-rose-700" onClick={() => setExtra(extra.filter((x) => x !== n))}>✕</button>
              </div>
            ))}
            <button type="button" className="h-9 w-fit rounded bg-slate-100 px-3 font-semibold" onClick={() => setExtra(next(extra))}>+ Add section</button>
          </div>
          <button className="h-9 w-fit rounded bg-rose-600 px-4 font-semibold text-white">Save</button>
          <p className="text-xs text-slate-500">Ticked stock lines go to Head Office for approval – the stock stays until approved; nothing is deleted. Added sections are booked in the scrap yard (weight typed, else length × qty × kg/m). Assigned stock is released by Puja first.</p>
        </form>
      </AddEntryDialog>
    </div>
  );
}
