'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { saveRegisterSettingsAction, syncBomRegisterAction, testRegisterConnectionAction } from '@/app/actions/bomRegister';
import type { RegisterStatus } from '@/modules/bomRegister/server/sync';

const dmyhm = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Admin › Integrations › "BOM Register (Google Sheet)" – rule 248: sheet id / link, tab name, Test connection (reads,
 * saves nothing), Sync now, last sync (time, rows, error). Read-only link: the app never writes to the sheet.
 */
export function BomRegisterSettings({ s }: { s: RegisterStatus }) {
  const router = useRouter();
  const [sheet, setSheet] = useState(s.sheetId ?? '');
  const [tab, setTab] = useState(s.tab);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (what: string, fn: () => Promise<{ success: true; data: string | { status: string; text: string } } | { success: false; error: string }>) => {
    setBusy(what);
    setMsg(null);
    const r = await fn();
    setBusy(null);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    const d = r.data;
    setMsg(typeof d === 'string' ? { ok: true, text: d } : { ok: d.status === 'OK', text: d.text || d.status });
    router.refresh();
  };
  return (
    <section className="mb-4 rounded-lg border border-slate-200 bg-white p-4 text-sm">
      <h2 className="mb-1 text-base font-semibold">BOM Register (Google Sheet)</h2>
      <p className="mb-3 text-xs text-slate-500">
        Read-only: the app reads the sheet {s.enabled && s.schedule ? 'every 30 min' : '(automatic sync off – Admin › Scheduler)'} and on Sync now, and shows it beside the BOM on each order. It never writes to the sheet and never changes the BOM by itself.
      </p>
      {!s.ready && <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Not set up yet – apply migration 20261221090000_bom_register_link (Admin › Maintenance › Migrations).</p>}
      {s.notConnected && <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">{s.notConnected}</p>}
      {s.problem && <p className="mb-2 rounded bg-rose-50 px-2 py-1 text-xs text-rose-800">{s.problem}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-xs">
          Sheet id or link
          <input value={sheet} onChange={(e) => setSheet(e.target.value)} className="w-96 rounded border border-slate-300 px-2 py-1 font-mono text-xs" />
        </label>
        <label className="flex flex-col text-xs">
          Tab name
          <input value={tab} onChange={(e) => setTab(e.target.value)} className="w-40 rounded border border-slate-300 px-2 py-1 text-xs" />
        </label>
        <button type="button" disabled={!!busy || !s.ready} onClick={() => void run('save', () => saveRegisterSettingsAction(sheet, tab))} className="rounded border border-slate-400 px-3 py-1 text-xs font-semibold disabled:opacity-50">
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void run('test', () => testRegisterConnectionAction())} className="rounded border border-blue-700 px-3 py-1 text-xs font-semibold text-blue-700 disabled:opacity-50">
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        <button type="button" disabled={!!busy || !s.ready} onClick={() => void run('sync', () => syncBomRegisterAction())} className="rounded border border-blue-700 bg-blue-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
          {busy === 'sync' ? 'Syncing…' : 'Sync now'}
        </button>
        {s.sheetHref && (
          <a href={s.sheetHref} target="_blank" rel="noreferrer" className="text-xs text-blue-700 underline">
            Open the sheet
          </a>
        )}
      </div>
      {msg && <p className={`mt-2 rounded px-2 py-1 text-xs ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{msg.text}</p>}
      <p className="mt-2 text-xs text-slate-600">
        Last sync:{' '}
        {s.last ? (
          <>
            {dmyhm(s.last.at)} – <b className={s.last.status === 'OK' ? 'text-emerald-700' : 'text-rose-700'}>{s.last.status}</b>
            {s.last.status === 'OK' ? ` · ${s.last.rowsRead} rows read, ${s.last.inserted} inserted, ${s.last.updated} updated, ${s.last.removed} removed` : ''}
            {s.last.error ? <span className="text-rose-700"> · {s.last.error}</span> : null}
          </>
        ) : (
          'never'
        )}{' '}
        · {s.rowsStored} rows held
      </p>
      {s.accounts.length > 0 && (
        <p className="mt-1 text-xs text-slate-600">
          Share the sheet as <b>Viewer</b> with: {s.accounts.map((a) => <span key={a} className="mr-2 font-mono">{a}</span>)}
        </p>
      )}
    </section>
  );
}
