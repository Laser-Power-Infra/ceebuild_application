import { currentRole } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { ALL_FILES, JOBS, JOB_KEYS, MAINT_FROM_MIGRATION, listMaintFiles, listMigrations, listRuns } from '@/modules/maintenance/server/maintenance';

export const metadata = { title: 'Maintenance · Admin · Ceebuild' };
export const dynamic = 'force-dynamic';

type SP = Promise<Record<string, string | string[] | undefined>>;
const ACTION = '/api/admin/maintenance';
const ist = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '–');
const btn = 'rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40';
const card = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm';

/**
 * Admin maintenance (Puja 06-12-2026): pending DB migrations and the legacy data jobs, run from the app because the
 * server's DB is not reachable from outside. Dry run first (report), then apply (tables copied first), Undo per run.
 */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await currentRole();
  if (!isAdminRole(role)) return <p className="p-6 text-sm text-slate-700">Admin only.</p>;
  const sp = await searchParams;
  const msg = typeof sp.msg === 'string' ? sp.msg : null;
  const err = typeof sp.err === 'string' ? sp.err : null;
  const [migs, files, runs] = await Promise.all([listMigrations(), listMaintFiles(), listRuns()]);
  const pending = migs.filter((m) => m.state === 'PENDING');
  const running = runs.some((r) => r.status === 'RUNNING');
  const have = new Set(files.map((f) => f.name));
  return (
    <div className="flex flex-col gap-4 p-4">
      {running && <meta httpEquiv="refresh" content="10" />}
      <div>
        <h1 className="text-lg font-bold text-slate-900">Maintenance – DB migrations and legacy data jobs</h1>
        <p className="text-xs text-slate-600">
          Admin only. Order: 1 migrations → 2 upload files → 3 each job: dry run, check the report, apply. Every apply first copies the tables it can change (bk_maint&lt;run&gt;_…) and can be undone. Every step is in the change log.
        </p>
      </div>
      {msg && <p className="rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900">{msg}</p>}
      {err && <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{err}</p>}

      <section className={card}>
        <h2 className="mb-2 text-sm font-bold">1. Migrations from {MAINT_FROM_MIGRATION} – {pending.length} pending</h2>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500"><th className="py-1">Migration</th><th>State</th><th>How / when</th><th /></tr>
          </thead>
          <tbody>
            {migs.map((m, i) => (
              <tr key={m.name} className="border-t border-slate-100">
                <td className="py-1 font-mono">{m.name}</td>
                <td>{m.state === 'APPLIED' ? <span className="text-green-700">applied</span> : <span className="font-semibold text-red-700">pending</span>}</td>
                <td className="text-slate-500">{m.how ? `${m.how}${m.at ? `, ${ist(m.at)}` : ''}` : '–'}</td>
                <td className="flex justify-end gap-2 py-1">
                  {m.state === 'PENDING' && (
                    <>
                      <form method="post" action={ACTION}>
                        <input type="hidden" name="op" value="migrate" />
                        <input type="hidden" name="name" value={m.name} />
                        <button className={`${btn} bg-blue-600`} disabled={migs.slice(0, i).some((x) => x.state === 'PENDING')} title="Apply in order (earlier ones first)">Apply</button>
                      </form>
                      <form method="post" action={ACTION}>
                        <input type="hidden" name="op" value="mark" />
                        <input type="hidden" name="name" value={m.name} />
                        <button className={`${btn} bg-slate-500`} title="Already applied by hand on the server – record only">Mark applied</button>
                      </form>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-bold">2. Input files (Power BI exports, galvanising masters)</h2>
        {/* One form: a box next to each expected file (any file name, saved under that name) + the common box. */}
        <form method="post" action={ACTION} encType="multipart/form-data" className="flex flex-col gap-2">
          <input type="hidden" name="op" value="upload" />
          <ul className="flex flex-col gap-1 text-xs">
            {ALL_FILES.map((f) => {
              const x = files.find((y) => y.name === f);
              return (
                <li key={f} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{f}</span> – {x ? <span className="text-green-700">uploaded {ist(x.at)} by {x.by ?? '–'} ({Math.round(x.size / 1024)} KB)</span> : <span className="text-red-700">not uploaded</span>}
                  <input type="file" name={`slot:${f}`} accept=".xlsx,.xls,.csv" className="text-xs" title={`Saved as ${f}, whatever the file is called`} />
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
            <span className="text-xs text-slate-600">Or several at once:</span>
            <input type="file" name="files" multiple accept=".xlsx,.xls,.csv" className="text-xs" />
            <button className={`${btn} bg-blue-600`}>Upload</button>
          </div>
          <span className="text-[11px] text-slate-500">A box next to a file saves under that name. In the common box the name is matched by letters / digits ("GI master (1).xlsx" is fine). Power BI: Google Drive folder "Ceebuild Power BI Legacy Data"; galvanising: Satya's mail 01-12-2026.</span>
        </form>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-bold">3. Jobs</h2>
        {pending.length > 0 && <p className="mb-2 text-xs text-amber-800">Apply the pending migrations first – the jobs need them.</p>}
        <div className="flex flex-col gap-3">
          {JOB_KEYS.map((k) => {
            const j = JOBS[k];
            // Optional files (JW_LEGACY): any one of them is enough.
            const missing0 = j.files.filter((f) => !have.has(f));
            const missing = (j as { optional?: boolean }).optional && missing0.length < j.files.length ? [] : missing0;
            const lastDry = runs.find((r) => r.job === k && r.mode === 'DRY' && r.status === 'OK');
            return (
              <div key={k} className="rounded-lg border border-slate-200 p-3">
                <div className="text-sm font-semibold">{j.label}</div>
                {missing.length > 0 && <div className="text-xs text-red-700">Upload first: {missing.join((j as { optional?: boolean }).optional ? ' or ' : ', ')}</div>}
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <form method="post" action={ACTION} className="flex items-center gap-2">
                    <input type="hidden" name="op" value="run" />
                    <input type="hidden" name="job" value={k} />
                    <input type="hidden" name="mode" value="DRY" />
                    {k === 'SUPPLIED_BACKFILL' && <input type="date" name="from" className="rounded border px-1 text-xs" title="Window from (default: 2 years back)" />}
                    {(j as { input?: string }).input && <textarea name="input" rows={2} className="w-72 rounded border px-1 font-mono text-xs" placeholder={(j as { input?: string }).input} title={(j as { input?: string }).input} />}
                    <button className={`${btn} bg-slate-700`} disabled={running || missing.length > 0}>Dry run</button>
                  </form>
                  <form method="post" action={ACTION} className="flex items-center gap-2">
                    <input type="hidden" name="op" value="run" />
                    <input type="hidden" name="job" value={k} />
                    <input type="hidden" name="mode" value="APPLY" />
                    {k === 'SUPPLIED_BACKFILL' && <input type="date" name="from" className="rounded border px-1 text-xs" title="Window from (default: 2 years back)" />}
                    {(j as { input?: string }).input && <textarea name="input" rows={2} className="w-72 rounded border px-1 font-mono text-xs" placeholder={(j as { input?: string }).input} title={(j as { input?: string }).input} />}
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" name="confirm" value="yes" /> I have checked the dry-run report{lastDry ? ` (#${lastDry.id})` : ''}
                    </label>
                    <button className={`${btn} bg-red-600`} disabled={running || missing.length > 0 || pending.length > 0}>Apply</button>
                  </form>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-bold">Runs {running && <span className="text-xs font-normal text-blue-700">(a run is in progress – this page refreshes every 10 s)</span>}</h2>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500"><th className="py-1">#</th><th>Job</th><th>Mode</th><th>Status</th><th>By / when</th><th>Summary</th><th /></tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className="border-t border-slate-100 align-top">
                <td className="py-1">{r.id}</td>
                <td>{JOBS[r.job]?.label ?? r.job}</td>
                <td>{r.mode === 'APPLY' ? <b className="text-red-700">APPLY</b> : 'dry run'}</td>
                <td>
                  {r.status === 'OK' ? <span className="text-green-700">OK</span> : r.status === 'RUNNING' ? <span className="text-blue-700">running…</span> : <span className="text-red-700">FAILED</span>}
                  {r.undoneAt && <div className="text-amber-700">undone {ist(r.undoneAt)}</div>}
                </td>
                <td>{r.byName ?? '–'}<div className="text-slate-500">{ist(r.startedAt)} → {ist(r.finishedAt)}</div></td>
                <td className="max-w-[520px]">
                  {r.error && <div className="whitespace-pre-wrap text-red-700">{r.error}</div>}
                  {r.summary && (
                    <details>
                      <summary className="cursor-pointer text-blue-700">{r.summary.length} line(s)</summary>
                      <ul className="mt-1 list-disc pl-4">
                        {r.summary.map((s, i) => (
                          <li key={i}>{Object.values(s).filter((v) => v !== '' && v != null).join(' · ')}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {r.undoNote && <div className="mt-1 text-amber-800">{r.undoNote}</div>}
                </td>
                <td className="flex flex-col items-end gap-1 py-1">
                  {r.hasReport && <a className="text-blue-700 underline" href={`${ACTION}/report/${r.id}`}>Report (xlsx)</a>}
                  {r.files.length > 0 && (
                    <details className="text-right">
                      <summary className="cursor-pointer text-blue-700">{r.files.length} file(s)</summary>
                      <ul className="mt-1 flex flex-col items-end gap-0.5">
                        {r.files.map((f) => (
                          <li key={f}>
                            <a className="text-blue-700 underline" href={`${ACTION}/file/${r.id}?name=${encodeURIComponent(f)}`} target="_blank" rel="noreferrer">{f}</a>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {r.mode === 'APPLY' && r.status !== 'RUNNING' && !r.undoneAt && (
                    <form method="post" action={ACTION} className="flex items-center gap-1">
                      <input type="hidden" name="op" value="undo" />
                      <input type="hidden" name="id" value={r.id} />
                      <label className="flex items-center gap-1"><input type="checkbox" name="confirm" value="yes" /> sure</label>
                      <button className={`${btn} bg-amber-600`}>Undo</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {!runs.length && (
              <tr><td colSpan={7} className="py-2 text-slate-500">No runs yet.</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
