'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { uploadTcAction } from '@/app/actions/stores';
import { SAVED_NOT_READ, UPLOAD_MAX_MB, uploadFailText } from '@/lib/factory/uploadFile';
import { FilePickButtons } from '@/modules/factory/ui/FilePickButtons';

const fieldCls = 'h-8 rounded-lg border border-slate-300 px-2 text-sm';

/**
 * Attach a mill TC to one receipt (Puja 10-12-2026: "When the factory person adds the TC, it is not added").
 * Type what you have (TC no., heat nos …), then "Take photo" / "Photo / PDF from phone" saves at once – one file per
 * request, PDF or photo up to 20 MB, checked here first; "Save without file" keeps the typed values only. The file
 * becomes the receipt's mill TC and closes "TC not received"; Puja 11-12-2026: the file is read at once in the
 * background (always on, every value on the TC) – the box never waits; a file that cannot be read says so ("Saved –
 * could not read automatically, enter the values"). Every error shows in red in this box.
 * `compact` (RM inward "TC pending" rows): TC no. + heat nos only, and no page refresh (the row keeps the ✓ message).
 */
export function TcUploadBox({ receiptId, receiptNo, supersedes = [], compact = false }: { receiptId: number; receiptNo: string; supersedes?: { id: number; label: string }[]; compact?: boolean }) {
  const router = useRouter();
  const [v, setV] = useState({ tcNo: '', tcDate: '', mill: '', grade: '', poRef: '', invoiceNo: '', consignee: '', heats: '', supersedesId: '' });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((s) => ({ ...s, [k]: e.target.value }));

  const save = async (file: File | null) => {
    setErr('');
    setMsg('');
    if (!file && !v.tcNo.trim() && !v.heats.trim() && !v.supersedesId) return setErr('Take a photo of the TC or pick its PDF – or type the TC no. / heat nos and press Save without file.');
    setBusy(file ? 'Uploading…' : 'Saving…');
    const fd = new FormData();
    fd.set('receiptId', String(receiptId));
    for (const [k, val] of Object.entries(v)) if (val.trim()) fd.set(k, val.trim());
    if (file) fd.set('file', file);
    try {
      const r = await uploadTcAction(fd);
      if (!r.success) return setErr(r.error);
      setMsg(r.data.message);
      setV((s) => ({ ...s, supersedesId: '' }));
      if (!compact) router.refresh();
    } catch (e) {
      setErr(uploadFailText(e));
    } finally {
      setBusy('');
    }
  };

  const notRead = msg.includes(SAVED_NOT_READ) || /not read automatically/.test(msg);
  return (
    <div className={`rounded-lg border border-slate-200 bg-white ${compact ? 'p-1.5' : 'p-2'} text-sm`}>
      <div className="flex flex-wrap items-end gap-2">
        {!compact && <span className="text-xs font-semibold text-slate-700">Attach TC – {receiptNo}</span>}
        <input aria-label="TC no." value={v.tcNo} onChange={set('tcNo')} placeholder="TC no." maxLength={60} className={`${fieldCls} w-28`} />
        {!compact && (
          <>
            <input aria-label="TC date" type="date" value={v.tcDate} onChange={set('tcDate')} className={fieldCls} />
            <input aria-label="Mill / make" value={v.mill} onChange={set('mill')} placeholder="Mill / make" maxLength={100} className={`${fieldCls} w-32`} />
            <input aria-label="Grade" value={v.grade} onChange={set('grade')} placeholder="Grade (E250)" maxLength={20} className={`${fieldCls} w-24`} />
            <input aria-label="PO ref on TC" value={v.poRef} onChange={set('poRef')} placeholder="PO ref on TC" maxLength={60} className={`${fieldCls} w-28`} />
            <input aria-label="Invoice no." value={v.invoiceNo} onChange={set('invoiceNo')} placeholder="Invoice no." maxLength={60} className={`${fieldCls} w-28`} />
            <input aria-label="Consignee" value={v.consignee} onChange={set('consignee')} placeholder="Consignee" maxLength={120} className={`${fieldCls} w-28`} />
          </>
        )}
        <input aria-label="Heat nos" value={v.heats} onChange={set('heats')} placeholder="Heat nos (comma separated)" className={`${fieldCls} ${compact ? 'w-44' : 'w-56'}`} />
        {!compact && supersedes.length > 0 && (
          <select aria-label="New or corrected TC" value={v.supersedesId} onChange={set('supersedesId')} className={fieldCls}>
            <option value="">New TC</option>
            {supersedes.map((s) => <option key={s.id} value={s.id}>Corrected TC of {s.label}</option>)}
          </select>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <FilePickButtons size={compact ? 'xs' : 'sm'} busy={busy} onFiles={(fs) => void save(fs[0] ?? null)} onError={setErr} takeLabel="Take photo of TC" />
        <button type="button" disabled={!!busy} onClick={() => void save(null)} className={`inline-flex ${compact ? 'h-7 px-2 text-[11px]' : 'h-8 px-3 text-xs'} items-center rounded-lg border border-slate-400 bg-white font-semibold text-slate-700 disabled:opacity-60`}>
          Save without file
        </button>
        {!compact && <span className="text-[11px] text-slate-500">PDF or photo up to {UPLOAD_MAX_MB} MB – saved as soon as it is picked; every value on it is read automatically within a minute (else type the heat nos).</span>}
      </div>
      {err && <p role="alert" className="mt-1 rounded bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-800">{err}</p>}
      {msg && <p role="status" className={`mt-1 rounded px-2 py-1 text-xs font-semibold ${notRead ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>✓ {msg}{compact && <> · <a className="underline" href={`/quality/tc?q=${encodeURIComponent(receiptNo)}`}>check / type heats on Mill TCs</a></>}</p>}
    </div>
  );
}
