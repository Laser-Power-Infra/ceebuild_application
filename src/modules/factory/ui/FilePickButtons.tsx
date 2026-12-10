'use client';

import { useRef } from 'react';
import { checkUpload, UPLOAD_ACCEPT } from '@/lib/factory/uploadFile';

/**
 * "Take photo" (camera) + "Photo / PDF from phone" (files) – Puja 10-12-2026: a single input with capture="environment"
 * opens only the camera on a phone, so a PDF or a gallery photo could never be picked (galvanising fix d843fc08; the
 * same for the mill TC, invoice, receipt photos and QA records). Every picked file is checked here first (PDF / photo,
 * 20 MB – src/lib/factory/uploadFile.ts): good files go to `onFiles`, the plain reason of each refused one to `onError`.
 */
export function FilePickButtons({ onFiles, onError, busy = '', disabled = false, multiple = false, takeLabel = 'Take photo', pickLabel = 'Photo / PDF from phone', size = 'sm' }: { onFiles: (files: File[]) => void; onError: (text: string) => void; busy?: string; disabled?: boolean; multiple?: boolean; takeLabel?: string; pickLabel?: string; size?: 'xs' | 'sm' }) {
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const picked = (list: FileList | null) => {
    const all = Array.from(list ?? []);
    if (camera.current) camera.current.value = '';
    if (files.current) files.current.value = '';
    if (!all.length) return;
    const ok: File[] = [];
    const bad: string[] = [];
    for (const f of all) {
      const c = checkUpload(f);
      if (c.ok) ok.push(f);
      else bad.push(c.error);
    }
    if (bad.length) onError(bad.join(' '));
    if (ok.length) onFiles(ok);
  };
  const off = disabled || !!busy;
  const h = size === 'xs' ? 'h-7 px-2 text-[11px]' : 'h-8 px-3 text-xs';
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button type="button" disabled={off} onClick={() => camera.current?.click()} className={`inline-flex items-center rounded-lg font-semibold disabled:opacity-60 ${h} bg-blue-600 text-white`}>
        {busy || takeLabel}
      </button>
      <button type="button" disabled={off} onClick={() => files.current?.click()} className={`inline-flex items-center rounded-lg font-semibold disabled:opacity-60 ${h} border border-blue-600 bg-white text-blue-700`}>
        {pickLabel}
      </button>
      <input type="file" ref={camera} accept="image/*" capture="environment" hidden onChange={(e) => picked(e.target.files)} />
      <input type="file" ref={files} accept={UPLOAD_ACCEPT} multiple={multiple} hidden onChange={(e) => picked(e.target.files)} />
    </span>
  );
}
