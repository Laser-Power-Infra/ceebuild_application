'use client';

import { useState } from 'react';
import { linkLooseCopyAction } from '@/app/actions/registers';

/** Copies read from mail / uploaded but not matched by no.: pick the record (missing-copy list of this order) to link. */
export function LooseCopies({ copies, records }: { copies: { id: number; kind: string; fileName: string; driveUrl: string | null; readNo: string | null }[]; records: { key: string; label: string }[] }) {
  const [pick, setPick] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<Record<number, string>>({});
  const link = async (id: number) => {
    const [register, entryId] = (pick[id] ?? '').split(':');
    if (!register) return setMsg((m) => ({ ...m, [id]: 'Pick the record.' }));
    const r = await linkLooseCopyAction(id, register, Number(entryId));
    setMsg((m) => ({ ...m, [id]: r.success ? `Linked (${r.data.lines} line(s) saved).` : r.error }));
  };
  return (
    <table className="w-full text-xs">
      <thead><tr className="text-left text-slate-500"><th className="p-1">Copy</th><th className="p-1">No. read</th><th className="p-1">Link to</th><th /></tr></thead>
      <tbody>
        {copies.map((c) => (
          <tr key={c.id} className="border-t border-slate-100">
            <td className="p-1"><a className="text-blue-700 hover:underline" href={`/api/register-copies?id=${c.id}`} target="_blank" rel="noreferrer">{c.kind.replace(/_/g, ' ').toLowerCase()} – {c.fileName}</a>{c.driveUrl && <> · <a className="text-blue-700 hover:underline" href={c.driveUrl} target="_blank" rel="noreferrer">Drive</a></>}</td>
            <td className="p-1">{c.readNo ?? '–'}</td>
            <td className="p-1">
              <select className="rounded border border-slate-300 px-1 py-0.5" value={pick[c.id] ?? ''} onChange={(e) => setPick((p) => ({ ...p, [c.id]: e.target.value }))}>
                <option value="">— record —</option>
                {records.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
            </td>
            <td className="p-1"><button type="button" className="text-blue-700 underline" onClick={() => void link(c.id)}>link</button> <span className="text-slate-600">{msg[c.id] ?? ''}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
