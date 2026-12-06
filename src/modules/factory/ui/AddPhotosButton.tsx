'use client';

import { useRef, useState } from 'react';
import { addFactoryPhotosAction } from '@/app/actions/factoryPhotos';
import type { PhotoKind } from '@/lib/factory/photoRead';
import type { AddPhotosResult } from '@/modules/factory/server/photos';

/**
 * "Add photos" (Puja 06-12-2026): take / pick photos of the challan or weighbridge slip; they are stored and read once
 * (AI, cached per photo) and the read values are put into the entry form `formId` (highlighted) for the user to check
 * against the photo before saving. Nothing is saved to the entry by this button.
 */
export function AddPhotosButton({ kind, refKey, formId, label = 'Add photos', canEdit = true }: { kind: PhotoKind; refKey: string; formId: string; label?: string; canEdit?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<AddPhotosResult | null>(null);
  const [err, setErr] = useState('');
  const [filled, setFilled] = useState<string[]>([]);

  const fill = (prefill: Record<string, string>) => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return setErr('The entry form is not open – pick the vendor / challan first.');
    const done: string[] = [];
    for (const [name, value] of Object.entries(prefill)) {
      const el = form.elements.namedItem(name);
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
      el.value = value;
      el.style.background = '#fef9c3';
      el.title = 'Filled from the photo – check it';
      done.push(name);
    }
    setFilled(done);
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setErr('');
    setRes(null);
    setFilled([]);
    const fd = new FormData();
    fd.set('kind', kind);
    fd.set('ref', refKey);
    for (const f of Array.from(files)) fd.append('photos', f);
    const r = await addFactoryPhotosAction(fd);
    setBusy(false);
    if (input.current) input.current.value = '';
    if (!r.success) return setErr(r.error);
    setRes(r.data);
    if (Object.keys(r.data.prefill).length) fill(r.data.prefill);
  };

  if (!canEdit) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex h-8 items-center rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white disabled:opacity-60">
          {busy ? 'Reading…' : label}
        </button>
        <span className="text-xs text-slate-500">Photo of the challan / weighbridge slip – the app reads it and fills the form; check and save.</span>
        <input ref={input} type="file" accept="image/*,application/pdf" capture="environment" multiple hidden onChange={(e) => void upload(e.target.files)} />
      </div>
      {err && <p className="mt-1 text-xs text-rose-700">{err}</p>}
      {res && (
        <div className="mt-2 space-y-1 text-xs">
          <p className="font-semibold text-slate-700">{res.message}</p>
          {res.photos.map((p, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              {p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="text-blue-700 underline">{p.fileName}</a> : <span>{p.fileName}</span>}
              <span className="text-slate-600">{p.summary}{p.cached ? ' (read before)' : ''}</span>
            </div>
          ))}
          {filled.length > 0 && <p className="text-amber-800">Filled (yellow): {filled.join(', ')}. Weights per line are entered by you – the slip shows only the total.</p>}
        </div>
      )}
    </div>
  );
}
