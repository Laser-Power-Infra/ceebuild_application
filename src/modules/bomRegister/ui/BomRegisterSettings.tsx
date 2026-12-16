'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { previewPushLiveAction, saveRegisterSettingsAction, syncBomRegisterAction, testRegisterConnectionAction } from '@/app/actions/bomRegister';
import type { RegisterStatus } from '@/modules/bomRegister/server/sync';

const dmyhm = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

type R = { success: true; data: string | { status: string; text: string } } | { success: false; error: string };

/**
 * Admin › Integrations › "BOM Register (Google Sheet)" – rule 251: register sheet + tab (read back), push sheet (the
 * app writes ONLY its own columns there – a copy first, the live register after Puja's go-ahead), Test connection,
 * Preview push on the live register (nothing written), Sync now (push, then pull), last push / pull.
 */
export function BomRegisterSettings({ s }: { s: RegisterStatus }) {
  const router = useRouter();
  const [sheet, setSheet] = useState(s.sheetId ?? '');
  const [tab, setTab] = useState(s.tab);
  const [push, setPush] = useState(s.pushSheetId ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (what: string, fn: () => Promise<R>) => {
    setBusy(what);
    setMsg(null);
    const r = await fn();
    setBusy(null);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    const d = r.data;
    setMsg(typeof d === 'string' ? { ok: true, text: d } : { ok: d.status === 'OK', text: d.text || d.status });
    router.refresh();
  };
  const btn = 'rounded border px-3 py-1 text-xs font-semibold disabled:opacity-50';
  const line = (label: string, l: RegisterStatus['last'], kind: 'PULL' | 'PUSH') => (
    <p className="text-xs text-slate-600">
      {label}:{' '}
      {l ? (
        <>
          {dmyhm(l.at)} – <b className={l.status === 'OK' ? 'text-emerald-700' : 'text-rose-700'}>{l.status}</b>
          {l.status === 'OK' &&
            (kind === 'PULL'
              ? ` · ${l.rowsRead} rows read, ${l.inserted} new, ${l.updated} changed, ${l.removed} removed, ${l.validationRows} with validation values`
              : ` · ${l.updated} rows written, ${l.inserted} appended, ${l.removed} marked "REMOVED IN APP"`)}
          {l.error ? <span className="text-rose-700"> · {l.error}</span> : null}
        </>
      ) : (
        'never'
      )}
    </p>
  );
  return (
    <section className="mb-4 rounded-lg border border-slate-200 bg-white p-4 text-sm">
      <h2 className="mb-1 text-base font-semibold">BOM Register (Google Sheet)</h2>
      <p className="mb-3 text-xs text-slate-500">
        The app fills its own columns of the register (BOM, drawings, dispatched, balance) and reads the register back {s.enabled && s.schedule ? 'every 30 min' : '(automatic sync off – Admin › Scheduler)'}, on Sync now and after a BOM / dispatch change. The validation columns (App BOM issue, Check vs approved drawing, Approved length, Approved qty/set, Validated on) are never written by the app, and nothing in the sheet changes the BOM by itself.
      </p>
      {!s.ready && <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Not set up yet – apply migration 20261223090000_bom_register_link (set up by the app on its next start).</p>}
      {s.notConnected && <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">{s.notConnected}</p>}
      {s.problem && <p className="mb-2 rounded bg-rose-50 px-2 py-1 text-xs text-rose-800">{s.problem}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-xs">
          Register (read back) – sheet id or link
          <input value={sheet} onChange={(e) => setSheet(e.target.value)} className="w-96 rounded border border-slate-300 px-2 py-1 font-mono text-xs" />
        </label>
        <label className="flex flex-col text-xs">
          Tab name
          <input value={tab} onChange={(e) => setTab(e.target.value)} className="w-40 rounded border border-slate-300 px-2 py-1 text-xs" />
        </label>
        <label className="flex flex-col text-xs">
          Push to (app writes its columns) – blank = off; a COPY first
          <input value={push} onChange={(e) => setPush(e.target.value)} placeholder="copy of the register" className="w-96 rounded border border-slate-300 px-2 py-1 font-mono text-xs" />
        </label>
        <button type="button" disabled={!!busy || !s.ready} onClick={() => void run('save', () => saveRegisterSettingsAction(sheet, tab, push))} className={`${btn} border-slate-400`}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
      </div>
      <p className={`mt-1 text-xs ${s.pushIsLive ? 'text-amber-800' : 'text-slate-600'}`}>
        Push: {s.pushSheetId ? (s.pushIsLive ? <b>to the LIVE register</b> : <>to a separate sheet (copy) </>) : 'off'}
        {s.pushHref && (
          <a href={s.pushHref} target="_blank" rel="noreferrer" className="ml-1 text-blue-700 underline">
            open
          </a>
        )}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" disabled={!!busy} onClick={() => void run('test', () => testRegisterConnectionAction())} className={`${btn} border-blue-700 text-blue-700`}>
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        <button type="button" disabled={!!busy || !s.ready} onClick={() => void run('preview', () => previewPushLiveAction())} className={`${btn} border-blue-700 text-blue-700`}>
          {busy === 'preview' ? 'Checking…' : 'Preview push on the live register'}
        </button>
        <button type="button" disabled={!!busy || !s.ready} onClick={() => void run('sync', () => syncBomRegisterAction())} className={`${btn} border-blue-700 bg-blue-600 text-white`}>
          {busy === 'sync' ? 'Syncing…' : 'Sync now'}
        </button>
        {s.sheetHref && (
          <a href={s.sheetHref} target="_blank" rel="noreferrer" className="text-xs text-blue-700 underline">
            Open the register
          </a>
        )}
      </div>
      {msg && <p className={`mt-2 rounded px-2 py-1 text-xs ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{msg.text}</p>}
      <div className="mt-2">
        {line('Last push', s.lastPush, 'PUSH')}
        {line('Last pull', s.last, 'PULL')}
        <p className="text-xs text-slate-600">{s.rowsStored} rows held in the app</p>
      </div>
      {s.accounts.length > 0 && (
        <p className="mt-1 text-xs text-slate-600">
          Share the register as <b>Viewer</b> and the push sheet as <b>Editor</b> with: {s.accounts.map((a) => <span key={a} className="mr-2 font-mono">{a}</span>)}
        </p>
      )}
    </section>
  );
}
