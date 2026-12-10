'use client';

import { useEffect, useState } from 'react';
import { fieldCls, labelCls } from '@/components/Modal';
import { copiesForAction } from '@/app/actions/registers';
import type { SectionLine } from '@/lib/registers/dispatchTrace';
import { checkUpload, UPLOAD_ACCEPT, uploadFailText } from '@/lib/factory/uploadFile';

// Invoice / dispatch / galvanising / annealing challan copies (user 05-12-2026): upload → OCR reads it once (cached
// per file) → the fields and section-wise lines are proposed; the user checks them before saving.

export type CopyRegisterKey = 'dispatch' | 'invoice' | 'galv' | 'outside' | 'legacy' | 'packing' | 'tsale' | 'scrap' | 'tscrap';
export interface CopyResult { docId: number; fileName: string; docType: string; cached: boolean; fields: Record<string, string>; lines: SectionLine[]; note: string | null }

const TYPES: Record<CopyRegisterKey, { value: string; label: string }[]> = {
  dispatch: [
    { value: 'INVOICE_COPY', label: 'Invoice copy' },
    { value: 'EWAY_BILL', label: 'E-way bill' },
    { value: 'LR_COPY', label: 'LR / consignment note' },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
    { value: 'PACKING_LIST', label: 'Packing list' },
    { value: 'LOADING_PHOTO', label: 'Loading photo' },
    { value: 'POD', label: 'Proof of delivery' },
  ],
  invoice: [
    { value: 'INVOICE_COPY', label: 'Invoice copy' },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
    { value: 'PACKING_LIST', label: 'Packing list' },
    { value: 'CHALLAN_COPY', label: 'Delivery challan' },
  ],
  packing: [
    { value: 'PACKING_LIST', label: 'Signed packing list' },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
  ],
  tsale: [
    { value: 'INVOICE_COPY', label: 'Sales bill copy' },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
    { value: 'CHALLAN_COPY', label: 'Delivery challan' },
    { value: 'PACKING_LIST', label: 'Packing list' },
  ],
  scrap: [
    { value: 'INVOICE_COPY', label: 'Scrap bill copy' },
    { value: 'CHALLAN_COPY', label: 'Scrap challan' },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
  ],
  tscrap: [
    { value: 'INVOICE_COPY', label: 'Scrap bill copy' },
    { value: 'CHALLAN_COPY', label: 'Scrap challan' },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
  ],
  galv: [
    { value: 'CHALLAN_COPY', label: 'Our challan copy (out)' },
    { value: 'PARTY_CHALLAN', label: "Galvaniser's return challan (in)" },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
  ],
  legacy: [
    { value: 'INVOICE_COPY', label: 'Invoice / dispatch copy' },
    { value: 'EWAY_BILL', label: 'E-way bill' },
    { value: 'LR_COPY', label: 'LR / consignment note' },
  ],
  outside: [
    { value: 'CHALLAN_COPY', label: 'Our challan copy (out)' },
    { value: 'PARTY_CHALLAN', label: "Party's return challan (in)" },
    { value: 'WEIGHMENT_SLIP', label: 'Weighment slip' },
  ],
};

async function post(form: FormData): Promise<CopyResult> {
  // Puja 10-12-2026: type / size checked before sending (20 MB, PDF or photo); a failed request says why in plain words.
  const f = form.get('file');
  if (f instanceof File) {
    const c = checkUpload(f);
    if (!c.ok) throw new Error(c.error);
  }
  let res: Response;
  try {
    res = await fetch('/api/register-copies', { method: 'POST', body: form });
  } catch (e) {
    throw new Error(uploadFailText(e));
  }
  const j = (await res.json().catch(() => ({}))) as CopyResult & { error?: string };
  if (!res.ok || j.error) throw new Error(j.error || uploadFailText(null, res.status));
  return j;
}

/** Upload box inside an entry form: reads the copy and hands back the proposed fields / lines. */
export function CopyUpload({ register, orderId, onRead }: { register: CopyRegisterKey; orderId: number | null; onRead: (r: CopyResult) => void }) {
  const [type, setType] = useState(TYPES[register][0].value);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setMsg('Reading the copy…');
    try {
      const fd = new FormData();
      fd.set('register', register);
      fd.set('docType', type);
      if (orderId) fd.set('orderId', String(orderId));
      fd.set('file', f);
      const r = await post(fd);
      onRead(r);
      setMsg(r.note ?? `${r.fileName}: ${Object.keys(r.fields).length} field(s) and ${r.lines.length} line(s) read${r.cached ? ' (already read before – no new OCR)' : ''}. Check them before saving.`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="col-span-full rounded border border-sky-200 bg-sky-50 p-2">
      <p className={labelCls}>Attach copy – OCR fills the fields below (check before saving)</p>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Copy type" className={`${fieldCls} w-56`} value={type} onChange={(e) => setType(e.target.value)}>
          {TYPES[register].map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
        <input aria-label="Copy file" type="file" accept={UPLOAD_ACCEPT} disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} className="text-xs" />
      </div>
      {msg && <p className="mt-1 text-xs text-slate-700">{msg}</p>}
    </div>
  );
}

/** Section-wise lines read from the copy: shown, removable, saved with the entry. */
export function SectionLinesTable({ lines, onChange }: { lines: SectionLine[]; onChange: (l: SectionLine[]) => void }) {
  if (!lines.length) return null;
  return (
    <div>
      <p className={labelCls}>Section-wise lines read from the copy ({lines.length})</p>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-slate-500"><th className="p-1">Section</th><th className="p-1">Mark</th><th className="p-1">Description</th><th className="p-1 text-right">Pcs</th><th className="p-1 text-right">kg</th><th /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-slate-100">
              <td className={`p-1 ${l.sectionKey ? '' : 'text-rose-700'}`}>{l.sectionLabel ?? l.sectionKey ?? 'not read'}</td>
              <td className="p-1">{l.markNo ?? '–'}</td>
              <td className="p-1">{l.description ?? '–'}</td>
              <td className="p-1 text-right">{l.pcs ?? '–'}</td>
              <td className="p-1 text-right">{l.wtKg ?? '–'}</td>
              <td className="p-1"><button type="button" className="text-rose-600" onClick={() => onChange(lines.filter((_, j) => j !== i))}>remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Copies of one saved entry, with "Attach" (OCR read is kept on the copy; saved fields are not overwritten). */
export function CopiesCell({ register, entryId, canAttach }: { register: CopyRegisterKey; entryId: number; canAttach: boolean }) {
  const [rows, setRows] = useState<{ id: number; kind: string; fileName: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [type, setType] = useState(TYPES[register][0].value);
  const load = () => void copiesForAction(register, [entryId]).then((r) => r.success && setRows(r.data));
  useEffect(load, [register, entryId]); // eslint-disable-line react-hooks/exhaustive-deps
  const attach = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setErr('');
    try {
      const fd = new FormData();
      fd.set('register', register);
      fd.set('entryId', String(entryId));
      fd.set('docType', type);
      fd.set('file', f);
      await post(fd);
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-0.5 text-xs" onClick={(e) => e.stopPropagation()}>
      {(rows ?? []).map((r) => (
        <a key={r.id} className="text-blue-700 hover:underline" href={`/api/register-copies?id=${r.id}`} target="_blank" rel="noreferrer">{r.kind.replace(/_/g, ' ').toLowerCase()}</a>
      ))}
      {rows && !rows.length && !canAttach && <span className="text-slate-400">–</span>}
      {canAttach && TYPES[register].length > 1 && (
        <select aria-label="Copy type" className="h-6 rounded border border-slate-300 px-1 text-[11px]" value={type} disabled={busy} onChange={(e) => setType(e.target.value)}>
          {TYPES[register].map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      )}
      {canAttach && (
        <label className="cursor-pointer text-slate-600 hover:text-blue-700">
          {busy ? 'Reading…' : '+ attach'}
          <input type="file" accept={UPLOAD_ACCEPT} className="hidden" disabled={busy} onChange={(e) => void attach(e.target.files?.[0])} />
        </label>
      )}
      {err && <span className="text-rose-700">{err}</span>}
    </div>
  );
}
