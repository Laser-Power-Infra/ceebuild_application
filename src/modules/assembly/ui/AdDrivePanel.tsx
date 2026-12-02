'use client';

import { useCallback, useEffect, useState } from 'react';
import { CloudUpload, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { adDriveStateAction, markAdMailSentAction, removeAdDriveShareAction, requestAdDriveUploadAction, sendAdMailAction, updateAdMailDraftAction } from '@/app/actions/assembly';
import { Badge } from '@/modules/rm/ui/parts';
import type { AdDriveShareView, AdDriveState } from '../server/drive';

const tone = (s: string) => (s === 'UPLOADED' || s === 'SENT' ? 'green' : s === 'FAILED' ? 'red' : s === 'DRAFT' ? 'amber' : 'blue');

/**
 * WP4: current ADs (PDF + compressed copy) to the order's Drive folder through n8n, then the link mail
 * on the order's Drawings thread – a draft unless AD_LINK_MAIL_AUTO_SEND is on.
 */
export function AdDrivePanel({ orderId, edit, prefixes, refreshKey }: { orderId: number; edit: boolean; prefixes: string[]; refreshKey: number }) {
  const [st, setSt] = useState<AdDriveState | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<AdDriveShareView | null>(null);

  const load = useCallback(async () => {
    const r = await adDriveStateAction(orderId);
    if (r.success) setSt(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!st) return null;
  const act = async (fn: () => Promise<{ success: boolean; error?: string }>, ok: string) => {
    setError('');
    const r = await fn();
    if (!r.success) return setError(r.error ?? 'Failed');
    setMsg(ok);
    void load();
  };

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <b>Drive + link mail</b>
        <span className="text-[11px] text-slate-500">
          folder &quot;04 Production / assembly drawings&quot;, anyone with link = editor · mail on{' '}
          {st.thread ? (
            <a href={st.thread.link} target="_blank" rel="noreferrer" className="text-blue-700 underline">
              {st.thread.subject ?? 'Drawings thread'}
            </a>
          ) : (
            <span className="text-amber-700">no Drawings thread on the order (Mail threads tab)</span>
          )}{' '}
          · auto-send {st.autoSend ? 'ON' : 'OFF (draft)'}
        </span>
        <div className="flex-1" />
        {edit && (
          <Button size="sm" variant="outline" disabled={!prefixes.length || !st.uploadEnabled || !st.n8n} onClick={() => setAsking(true)} title={!st.uploadEnabled ? 'Execution settings AD_DRIVE_UPLOAD_ENABLED is false' : !st.n8n ? 'n8n not set up' : ''}>
            <CloudUpload /> Upload to Drive &amp; draft mail
          </Button>
        )}
      </div>
      {!st.uploadEnabled && <p className="text-[11px] text-slate-500">Drive upload is switched off (Execution settings AD_DRIVE_UPLOAD_ENABLED) – use &quot;Mark as sent to client&quot; with the in-app links.</p>}
      <FormError error={error} />
      {msg && <p className="text-[11px] font-bold text-emerald-700">{msg}</p>}
      {st.shares.map((s) => (
        <div key={s.id} className="rounded border border-slate-200 bg-white p-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-500">#{s.id} · {s.createdAt.slice(0, 10)} · {s.requestedBy}</span>
            <Badge tone={tone(s.status)}>{s.status}</Badge>
            {s.status === 'UPLOADED' && <Badge tone={tone(s.mailStatus)}>Mail {s.mailStatus}</Badge>}
            {s.folderUrl && (
              <a href={s.folderUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">
                Drive folder
              </a>
            )}
            <div className="flex-1" />
            {edit && s.status === 'UPLOADED' && s.mailStatus !== 'SENT' && (
              <>
                <Button size="sm" variant="outline" onClick={() => setDraft(s)}>
                  <Mail /> Draft / send
                </Button>
                <Button size="sm" variant="outline" onClick={() => void act(() => markAdMailSentAction(s.id), 'Marked as sent – logged in the approval register.')}>
                  Mark as sent
                </Button>
              </>
            )}
            {edit && s.mailStatus !== 'SENT' && (
              <button type="button" className="text-[11px] text-red-700 underline" onClick={() => void act(() => removeAdDriveShareAction(s.id), 'Removed.')}>
                remove
              </button>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px]">
            {s.files.map((f) =>
              f.url ? (
                <a key={f.fileId} href={f.url} target="_blank" rel="noreferrer" className="text-blue-700 underline">
                  {f.docNo} {f.rev}
                  {f.variant === 'LITE' ? ' (compressed)' : ''}
                </a>
              ) : (
                <span key={f.fileId} className="text-slate-500">
                  {f.docNo} {f.rev}
                  {f.variant === 'LITE' ? ' (compressed)' : ''}
                </span>
              ),
            )}
          </div>
          {(s.error || s.mailNote) && <p className={`text-[11px] ${s.error ? 'text-red-700' : 'text-slate-500'}`}>{s.error ?? s.mailNote}</p>}
        </div>
      ))}
      {asking && (
        <UploadDialog
          orderId={orderId}
          prefixes={prefixes}
          defaultTo={st.defaultTo.join(', ')}
          onClose={() => setAsking(false)}
          onDone={(note) => {
            setAsking(false);
            setMsg(note);
            void load();
          }}
        />
      )}
      {draft && (
        <DraftDialog
          share={draft}
          onClose={() => setDraft(null)}
          onDone={(note) => {
            setDraft(null);
            setMsg(note);
            void load();
          }}
        />
      )}
    </div>
  );
}

function UploadDialog({ orderId, prefixes, defaultTo, onClose, onDone }: { orderId: number; prefixes: string[]; defaultTo: string; onClose: () => void; onDone: (note: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<string[]>([...prefixes, '00']);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    const f = Object.fromEntries(new FormData(e.currentTarget).entries());
    const r = await requestAdDriveUploadAction(orderId, { ...f, prefixes: pick });
    setBusy(false);
    if (!r.success) return setError(r.error);
    onDone(`Drive upload #${r.data.id}: ${r.data.status}${'mailStatus' in r.data && r.data.mailStatus ? ` · mail ${r.data.mailStatus}` : ''} – ${r.data.note}`);
  };
  return (
    <Modal title="Upload assembly drawings to Drive" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          {['00', ...prefixes].map((p) => (
            <label key={p} className="flex items-center gap-1">
              <input type="checkbox" checked={pick.includes(p)} onChange={(e) => setPick(e.target.checked ? [...pick, p] : pick.filter((x) => x !== p))} /> AD-{p}
            </label>
          ))}
        </div>
        <label>
          <span className={labelCls}>Mail to (client)</span>
          <input name="sentTo" className={fieldCls} defaultValue={defaultTo} />
        </label>
        <label>
          <span className={labelCls}>cc</span>
          <input name="sentCc" className={fieldCls} />
        </label>
        <p className="text-[11px] text-slate-500">Full PDF and compressed copy of each drawing go to a new sub-folder of the order&apos;s Drive folder (anyone with link = editor, download allowed). The mail with the links is drafted on the Drawings thread.</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !pick.length}>
            {busy ? 'Uploading…' : 'Upload'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DraftDialog({ share, onClose, onDone }: { share: AdDriveShareView; onClose: () => void; onDone: (note: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const save = async (form: HTMLFormElement) => {
    const f = Object.fromEntries(new FormData(form).entries());
    const r = await updateAdMailDraftAction(share.id, f);
    if (!r.success) throw new Error(r.error);
  };
  const run = async (form: HTMLFormElement, send: boolean) => {
    setBusy(send ? 'send' : 'save');
    setError('');
    try {
      await save(form);
      if (send) {
        const r = await sendAdMailAction(share.id);
        if (!r.success) throw new Error(r.error);
        onDone(`Mailed to ${r.data.to.join(', ')} on the Drawings thread – logged in the approval register.`);
      } else onDone('Draft saved.');
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
  };
  return (
    <Modal title="Link mail on the Drawings thread" onClose={onClose}>
      <form onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3">
        {share.threadLink ? (
          <a href={share.threadLink} target="_blank" rel="noreferrer" className="text-xs text-blue-700 underline">
            Open the thread in Gmail
          </a>
        ) : (
          <p className="text-[11px] text-amber-700">No Drawings thread – the mail goes as a new mail.</p>
        )}
        <label>
          <span className={labelCls}>To</span>
          <input name="mailTo" className={fieldCls} defaultValue={share.mailTo ?? ''} />
        </label>
        <label>
          <span className={labelCls}>cc</span>
          <input name="mailCc" className={fieldCls} defaultValue={share.mailCc ?? ''} />
        </label>
        <label>
          <span className={labelCls}>Subject</span>
          <input name="mailSubject" className={fieldCls} defaultValue={share.mailSubject ?? ''} />
        </label>
        <label>
          <span className={labelCls}>Body</span>
          <textarea name="mailBody" rows={12} className={`${fieldCls} font-mono text-[11px]`} defaultValue={share.mailBody ?? ''} />
        </label>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="outline" disabled={!!busy} onClick={(e) => void run(e.currentTarget.form!, false)}>
            {busy === 'save' ? 'Saving…' : 'Save draft'}
          </Button>
          <Button type="button" disabled={!!busy} onClick={(e) => void run(e.currentTarget.form!, true)}>
            {busy === 'send' ? 'Sending…' : 'Send now'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
