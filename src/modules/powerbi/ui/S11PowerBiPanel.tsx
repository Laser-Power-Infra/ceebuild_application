'use client';

import { useState } from 'react';
import { Play, Search } from 'lucide-react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { filterHeading } from '@/lib/ui/drill';
import { FormError } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { runPowerBiNowAction } from '@/app/actions/powerbi';
import type { S11Overview } from '../types';

const dt = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' }) : '–');
const tone = (s: string) => (s === 'OK' ? 'text-emerald-700' : s === 'RUNNING' ? 'text-sky-700' : s === 'NOT_CONFIGURED' ? 'text-amber-700' : 'font-bold text-rose-700');
const th = 'px-3 py-2';
const td = 'px-3 py-2 align-top';

export function S11PowerBiPanel({ data, isAdmin }: { data: S11Overview; isAdmin: boolean }) {
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const last = data.runs[0];
  const lastOk = data.runs.find((r) => r.kind === 'EXTRACT' && (r.status === 'OK' || r.status === 'PARTIAL'));
  const report = data.runs.find((r) => r.report)?.report;
  const rules = data.rules.length ? data.rules : data.ruleMapPending;

  const run = async (mode: 'EXTRACT' | 'DISCOVER') => {
    setBusy(true);
    setError('');
    const r = await runPowerBiNowAction(mode);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setMessage(`Run #${r.data.runId} started (${mode === 'DISCOVER' ? 'discovery' : 'extract'}). Reload the page in a few minutes for the result.`);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-500">
        S11 – Samrat&apos;s Power BI report &quot;CEEBUILD ORDER TO EXECUTION&quot; (Puja 01-12-2026). Workspace {data.ids.groupId}, dataset {data.ids.datasetId}, report{' '}
        {data.ids.reportId}. Each Power BI table is loaded as-is into the legacy store (view lg_s11_&lt;table&gt;, all versions, and lg_s11_&lt;table&gt;_latest); new rows are appended by key,
        a changed row is added as a new version, nothing is overwritten. Schedule: {data.schedule}. Google Sheet &quot;{data.sheetName}&quot; is written by n8n from the snapshot.
      </p>
      {!data.configured && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <b>Power BI access not configured.</b> Missing on the server: {data.missingEnv.join(', ')}. Needed from IT / Samrat: service principal (or delegated refresh token), workspace
          membership, Build permission on the dataset, tenant settings – see docs/S11_POWERBI.md. Runs are logged as NOT_CONFIGURED until then.
        </div>
      )}
      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>}
      <FormError error={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Kpi label="Access" value={data.configured ? (data.authMode === 'service_principal' ? 'Service principal' : 'Delegated') : 'Not configured'} tone={data.configured ? 'green' : 'amber'} />
        <Kpi label="Tables" value={fmtNum(data.tables.length, 0)} href="#pbi-tables" />
        <Kpi label="Rows in Power BI" value={fmtNum(data.tables.reduce((a, t) => a + (t.pbiRows ?? 0), 0), 0)} href="#pbi-tables" />
        <Kpi label="Last run" value={last ? `#${last.id} ${last.status}` : 'none'} tone={last && last.status !== 'OK' ? 'amber' : undefined} />
        <Kpi label="Last refresh" value={dt(lastOk?.finishedAt ?? null)} />
        {isAdmin && (
          <>
            <Button disabled={busy} onClick={() => run('EXTRACT')}>
              <Play /> Run now
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => run('DISCOVER')}>
              <Search /> Discover (tables, keys, datasources)
            </Button>
          </>
        )}
      </div>

      {/* Tile rule (Puja 06-12-2026): Tables / Rows open this list; its heading repeats both figures. */}
      <h3 id="pbi-tables" className="text-sm font-semibold text-slate-800">{filterHeading('Tables', data.tables.length, { figure: `${fmtNum(data.tables.reduce((a, t) => a + (t.pbiRows ?? 0), 0), 0)} rows in Power BI`, noun: ['table', 'tables'], filter: 'Power BI legacy data (S11)' })}</h3>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
            <tr>
              <th className={th}>Power BI table</th>
              <th className={th}>Report page</th>
              <th className={th}>Legacy table</th>
              <th className={`${th} text-right`}>Rows (PBI)</th>
              <th className={`${th} text-right`}>Cols</th>
              <th className={`${th} text-right`}>Last extract / added / versions</th>
              <th className={th}>Last refresh</th>
              <th className={th}>Key in use</th>
              <th className={th}>Proposed key</th>
              <th className={th}>Paged on</th>
              <th className={th}>Error</th>
            </tr>
          </thead>
          <tbody>
            {data.tables.length === 0 && (
              <tr>
                <td className={`${td} text-slate-400`} colSpan={11}>
                  No tables yet – discovery runs once access is given.
                </td>
              </tr>
            )}
            {data.tables.map((t) => (
              <tr key={t.table} className="border-t border-slate-100">
                <td className={`${td} font-semibold`}>{t.table}</td>
                <td className={`${td} text-xs`}>{t.page ?? <span className="text-slate-400">–</span>}</td>
                <td className={`${td} font-mono text-xs`}>{t.legacyTable ?? ''}</td>
                <td className={`${td} text-right tabular-nums`}>{fmtNum(t.pbiRows ?? 0, 0)}</td>
                <td className={`${td} text-right tabular-nums`}>{t.columns}</td>
                <td className={`${td} text-right tabular-nums`}>
                  {t.lastExtractRows === null ? '–' : `${fmtNum(t.lastExtractRows, 0)} / ${fmtNum(t.lastInserted ?? 0, 0)} / ${fmtNum(t.lastVersions ?? 0, 0)}`}
                </td>
                <td className={`${td} text-xs`}>{dt(t.lastRefresh)}</td>
                <td className={`${td} text-xs ${t.key === 'TBD' ? 'text-amber-700' : ''}`}>{t.key}</td>
                <td className={`${td} text-xs`} title={t.proposedWhy ?? ''}>
                  {t.proposedKey ?? <span className="text-slate-400">{t.proposedWhy ?? '–'}</span>}
                </td>
                <td className={`${td} text-xs`}>{t.paging ?? '–'}</td>
                <td className={`${td} text-xs text-rose-700`}>{t.lastError ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="text-sm font-semibold text-slate-800">Report pages → tables</h3>
      <div className="flex flex-wrap gap-1 text-xs">
        {data.pages.map((p) => (
          <span key={p.page} className={`rounded border px-2 py-1 ${p.table ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
            {p.page} → {p.table ? `${p.table} (${p.how})` : 'not matched'}
          </span>
        ))}
      </div>
      {data.unmatchedTables.length > 0 && <p className="text-xs text-slate-500">Tables not matched to a page: {data.unmatchedTables.join(', ')}</p>}

      <h3 className="text-sm font-semibold text-slate-800">Difference rules fed by S11</h3>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
            <tr>
              <th className={th}>Rule</th>
              <th className={th}>What</th>
              <th className={th}>Report page</th>
              <th className={th}>Power BI table</th>
              <th className={`${th} text-right`}>Rows</th>
              <th className={th}>State</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={`${r.rule}|${r.page}`} className="border-t border-slate-100">
                <td className={`${td} font-semibold`}>{r.rule}</td>
                <td className={`${td} text-xs`}>{r.what}</td>
                <td className={`${td} text-xs`}>{r.page}</td>
                <td className={`${td} text-xs`}>{r.table ?? <span className="text-slate-400">not found yet</span>}</td>
                <td className={`${td} text-right tabular-nums`}>{fmtNum(r.rows, 0)}</td>
                <td className={`${td} text-xs`}>{r.status === 'DATA_LOADED' ? 'Data loaded – rule logic to build' : 'Pending source S11'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="text-sm font-semibold text-slate-800">Runs</h3>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
            <tr>
              <th className={th}>Run</th>
              <th className={th}>Kind</th>
              <th className={th}>Status</th>
              <th className={th}>Started / finished</th>
              <th className={th}>By</th>
              <th className={`${th} text-right`}>Tables / added / versions</th>
              <th className={th}>Errors</th>
              <th className={th}>Datasources</th>
            </tr>
          </thead>
          <tbody>
            {data.runs.length === 0 && (
              <tr>
                <td className={`${td} text-slate-400`} colSpan={8}>
                  No runs yet.
                </td>
              </tr>
            )}
            {data.runs.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className={`${td} font-semibold`}>#{r.id}</td>
                <td className={`${td} text-xs`}>{r.kind}</td>
                <td className={`${td} text-xs ${tone(r.status)}`}>{r.status}</td>
                <td className={`${td} text-xs`}>
                  {dt(r.startedAt)}
                  <div className="text-slate-500">{dt(r.finishedAt)}</div>
                </td>
                <td className={`${td} text-xs`}>{r.triggeredBy}</td>
                <td className={`${td} text-right tabular-nums`}>
                  {r.tables} / {fmtNum(r.inserted, 0)} / {fmtNum(r.versions, 0)}
                </td>
                <td className={`${td} max-w-md text-xs`}>
                  {r.errors.length === 0 ? <span className="text-slate-400">none</span> : r.errors.map((e, i) => <div key={i}>{`${e.step}${e.table ? ` / ${e.table}` : ''}: ${e.message}`}</div>)}
                  {r.notes && <div className="text-slate-500">{r.notes}</div>}
                </td>
                <td className={`${td} text-xs`}>{r.datasources ? r.datasources.map((d, i) => <div key={i}>{`${d.datasourceType}: ${d.looksLike}`}</div>) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {report && (
        <details className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">Last discovery report (for Puja)</summary>
          <pre className="mt-2 max-h-[480px] overflow-auto whitespace-pre-wrap text-[11px] text-slate-700">{report}</pre>
        </details>
      )}
    </div>
  );
}
