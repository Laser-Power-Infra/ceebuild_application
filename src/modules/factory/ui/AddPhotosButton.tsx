'use client';

import { useRef, useState } from 'react';
import { addFactoryPhotosAction } from '@/app/actions/factoryPhotos';
import { mergePrefill, type PhotoKind } from '@/lib/factory/photoRead';
import { checkUpload, UPLOAD_ACCEPT, UPLOAD_MAX_MB, uploadFailText } from '@/lib/factory/uploadFile';
import type { AddPhotosResult, PhotoResult } from '@/modules/factory/server/photos';

/**
 * "Add photos" (Puja 06-12-2026): take / pick photos of the challan or weighbridge slip; they are stored and read once
 * (AI, cached per photo) and the read values are put into the entry form `formId` (highlighted) for the user to check
 * against the photo before saving. Nothing is saved to the entry by this button.
 * Puja 10-12-2026 (factory could not upload PDFs): "Take photo" opens the camera, "Photo / PDF from phone" the files
 * (the old single input had capture="environment", which on a phone opens only the camera – no PDF could be picked);
 * one file per request (each up to 20 MB, checked here first); every failure is shown next to the button.
 */
export function AddPhotosButton({ kind, refKey, formId, label = 'Add photos', canEdit = true }: { kind: PhotoKind; refKey: string; formId: string; label?: string; canEdit?: boolean }) {
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<AddPhotosResult | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  const [filled, setFilled] = useState<string[]>([]);

  const fill = (prefill: Record<string, string>): string | null => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return 'The entry form is not open – pick the vendor / challan first.';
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
    return null;
  };

  const upload = async (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    if (camera.current) camera.current.value = '';
    if (files.current) files.current.value = '';
    if (!picked.length) return;
    setErrs([]);
    setRes(null);
    setFilled([]);
    const bad: string[] = [];
    const photos: PhotoResult[] = [];
    const prefills: Record<string, string>[] = [];
    const ok = picked.filter((f) => {
      const c = checkUpload(f);
      if (!c.ok) bad.push(c.error);
      return c.ok;
    });
    for (let i = 0; i < ok.length; i++) {
      const f = ok[i];
      setBusy(ok.length > 1 ? `Uploading ${i + 1} of ${ok.length}…` : 'Uploading…');
      const fd = new FormData();
      fd.set('kind', kind);
      fd.set('ref', refKey);
      fd.append('photos', f);
      try {
        const r = await addFactoryPhotosAction(fd);
        if (!r.success) bad.push(`${f.name}: ${r.error}`);
        else {
          photos.push(...r.data.photos);
          prefills.push(r.data.prefill);
        }
      } catch (e) {
        bad.push(`${f.name}: ${uploadFailText(e)}`);
      }
    }
    setBusy('');
    if (photos.length) {
      const prefill = mergePrefill(prefills);
      const n = Object.keys(prefill).length;
      setRes({ photos, prefill, message: `${photos.length} file(s) saved${photos.some((p) => !p.url) ? ' (file storage not set up on this server – not kept)' : ''}. ${n ? `${n} field(s) read – check them against the photo, then save.` : 'Saved – could not read automatically, enter the values below, then save.'}` });
      if (n) {
        const e = fill(prefill);
        if (e) bad.push(e);
      }
    }
    setErrs(bad);
  };

  if (!canEdit) return null;
  const btn = 'inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold disabled:opacity-60';
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!!busy} onClick={() => camera.current?.click()} className={`${btn} bg-blue-600 text-white`} title={label}>
          {busy || 'Take photo'}
        </button>
        <button type="button" disabled={!!busy} onClick={() => files.current?.click()} className={`${btn} border border-blue-600 bg-white text-blue-700`}>
          Photo / PDF from phone
        </button>
        <span className="text-xs text-slate-500">{label}: challan / weighbridge slip (photo or PDF, up to {UPLOAD_MAX_MB} MB) – the app reads it and fills the form; check and save. If it cannot read it, the file is still saved – type the values.</span>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void upload(e.target.files)} />
        <input ref={files} type="file" accept={UPLOAD_ACCEPT} multiple hidden onChange={(e) => void upload(e.target.files)} />
      </div>
      {errs.length > 0 && (
        <div role="alert" className="mt-1 rounded bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-800">
          {errs.map((x, i) => <p key={i}>{x}</p>)}
        </div>
      )}
      {res && (
        <div className="mt-2 space-y-1 text-xs">
          <p className={`font-semibold ${Object.keys(res.prefill).length ? 'text-slate-700' : 'text-amber-800'}`}>{res.message}</p>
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
