'use client';

import { useState } from 'react';
import { postUpload, UPLOAD_MAX_MB } from '@/lib/factory/uploadFile';
import { FilePickButtons } from './FilePickButtons';

/**
 * A file field inside a server form (purchase entry: TC, invoice / e-way bill – Puja 10-12-2026 "TC not added"): the file
 * is uploaded on its own as soon as it is picked (one file per request, `url`), and the form then sends only
 * `<name>Key` / `<name>Name`. Before, the TC and the invoice photos went up in the one Save request – two phone photos
 * could pass the server's body limit and the whole entry failed, or a refused TC was only a note and the receipt was
 * saved without it. Errors show in red right here.
 */
export function StagedFileField({ name, label, url = '/api/rm-receipts/upload', hint }: { name: string; label: string; url?: string; hint?: string }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [file, setFile] = useState<{ key: string; name: string } | null>(null);
  const send = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setErr('');
    setBusy('Uploading…');
    try {
      setFile(await postUpload(url, f));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  return (
    <span className="inline-flex flex-col gap-1 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        <span>{label}</span>
        <FilePickButtons size="xs" busy={busy} onFiles={(fs) => void send(fs)} onError={setErr} takeLabel={file ? 'Replace – photo' : 'Take photo'} />
        {file && (
          <span className="text-xs text-emerald-700">
            ✓ {file.name}{' '}
            <button type="button" className="text-slate-500 underline" onClick={() => setFile(null)}>remove</button>
          </span>
        )}
      </span>
      <input type="hidden" name={`${name}Key`} value={file?.key ?? ''} />
      <input type="hidden" name={`${name}Name`} value={file?.name ?? ''} />
      {busy && <span className="text-xs text-slate-500">Uploading – wait for the ✓ before Save.</span>}
      {!busy && !file && !err && <span className="text-[11px] text-slate-500">{hint ?? `Photo or PDF, up to ${UPLOAD_MAX_MB} MB.`}</span>}
      {err && <span role="alert" className="rounded bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-800">{err}</span>}
    </span>
  );
}
