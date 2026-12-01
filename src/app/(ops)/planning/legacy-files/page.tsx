import { listLegacyFiles, type LegacyFilters } from '@/modules/legacyFiles/server/query';
import { LEGACY_TYPE_LABEL, type LegacyType } from '@/lib/legacyFiles';

export const metadata = { title: 'Legacy files · Ceebuild' };
export const dynamic = 'force-dynamic';

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

// Step 14 (Puja 30-11): the legacy drawings (WorkOnGrid / AppSheet) and job cards (register "Print
// Button", Google Drive) copied into app storage by scripts/legacy_download_files.ts. Read-only.
export default async function Page({ searchParams }: { searchParams: Promise<LegacyFilters> }) {
  const f = await searchParams;
  const data = await listLegacyFiles(f);
  const qs = (extra: Record<string, string>) => new URLSearchParams(Object.entries({ ...f, ...extra }).filter(([, v]) => v) as [string, string][]).toString();
  const types: LegacyType[] = ['DRAWING', 'JOB_CARD'];
  const sum = (t: LegacyType, s?: string) => data.summary.filter((x) => x.type === t && (!s || x.status === s));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Legacy files (drawings &amp; job cards)</h1>
        <p className="text-xs text-slate-500">
          Every legacy drawing and job card from Puja&apos;s download list (30-11-2026), copied from the old WorkOnGrid / AppSheet / Google Drive links into app storage. The old links are no longer needed; a file opens here (signed in only).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {types.map((t) => {
          const all = sum(t);
          const ok = sum(t, 'OK');
          const n = (r: typeof all) => r.reduce((s, x) => s + x.count, 0);
          return (
            <div key={t} className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="font-semibold text-slate-800">{LEGACY_TYPE_LABEL[t]}s</div>
              <div className="text-slate-600">
                {n(all)} listed · <span className="text-emerald-700">{n(ok)} stored</span> ({mb(ok.reduce((s, x) => s + x.bytes, 0))}) ·{' '}
                <a href={`?${qs({ type: t, status: 'FAILED' })}`} className="font-semibold text-red-700 hover:underline">{n(all) - n(ok)} failed</a>
              </div>
            </div>
          );
        })}
      </div>

      {data.failReasons.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold text-red-900">Failures by reason</span>
            <a href="/api/legacy-files/export?status=FAILED" className="rounded border border-red-300 bg-white px-2 py-0.5 font-semibold text-red-800 hover:bg-red-100">Download failure log (xlsx)</a>
          </div>
          <ul className="list-inside list-disc text-red-900">
            {data.failReasons.map((r) => (
              <li key={r.type + r.reason}>
                {LEGACY_TYPE_LABEL[r.type]}: {r.reason || 'unknown'} – {r.count}
              </li>
            ))}
          </ul>
        </div>
      )}

      <form className="flex flex-wrap items-end gap-2 text-xs" method="get">
        <label className="flex flex-col gap-0.5">
          Type
          <select name="type" defaultValue={f.type ?? ''} className="rounded border border-slate-300 px-2 py-1">
            <option value="">All</option>
            <option value="DRAWING">Drawings</option>
            <option value="JOB_CARD">Job cards</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          Status
          <select name="status" defaultValue={f.status ?? ''} className="rounded border border-slate-300 px-2 py-1">
            <option value="">All</option>
            <option value="OK">Stored</option>
            <option value="FAILED">Failed</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          Project
          <select name="project" defaultValue={f.project ?? ''} className="max-w-xs rounded border border-slate-300 px-2 py-1">
            <option value="">All projects</option>
            {data.projects.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          Mark
          <input name="mark" defaultValue={f.mark ?? ''} className="w-28 rounded border border-slate-300 px-2 py-1" placeholder="e.g. SC-1" />
        </label>
        <label className="flex flex-col gap-0.5">
          Search
          <input name="q" defaultValue={f.q ?? ''} className="w-44 rounded border border-slate-300 px-2 py-1" placeholder="file name / legacy id" />
        </label>
        <button className="rounded bg-slate-800 px-3 py-1 font-semibold text-white">Filter</button>
        <a href="?" className="px-2 py-1 text-slate-600 hover:underline">Clear</a>
        <a href={`/api/legacy-files/export?${qs({})}`} className="ml-auto rounded border border-slate-300 px-2 py-1 font-semibold text-slate-700 hover:bg-slate-50">Export (xlsx)</a>
      </form>

      <div className="text-xs text-slate-500">
        {data.total} file{data.total === 1 ? '' : 's'}
        {data.total > data.pageSize ? ` – first ${data.pageSize} shown, narrow the filters` : ''}
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              {['Project', 'App order', 'Mark', 'Type', 'Legacy id', 'File', 'Status', 'Size', 'Old link'].map((h) => (
                <th key={h} className="whitespace-nowrap px-2 py-1.5 font-bold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="px-2 py-1">{r.project ?? ''}</td>
                <td className="px-2 py-1">{r.order ? <a href={`/orders/${r.order.id}`} className="text-blue-700 hover:underline">{r.order.poNumber}</a> : ''}</td>
                <td className="px-2 py-1">{r.mark ?? ''}</td>
                <td className="px-2 py-1">{LEGACY_TYPE_LABEL[r.type as LegacyType] ?? r.type}</td>
                <td className="px-2 py-1">{r.legacyId}</td>
                <td className="px-2 py-1">
                  {r.status === 'OK' ? (
                    <a href={`/api/legacy-files/${r.id}`} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">{r.s3Key?.split('/').pop()}</a>
                  ) : (
                    <span className="text-slate-500">{r.saveAs}</span>
                  )}
                </td>
                <td className="px-2 py-1">{r.status === 'OK' ? <span className="text-emerald-700">Stored</span> : <span className="font-semibold text-red-700">Failed: {r.failReason}</span>}</td>
                <td className="whitespace-nowrap px-2 py-1 text-right">{r.bytes ? `${Math.max(1, Math.round(r.bytes / 1024))} KB` : ''}</td>
                <td className="px-2 py-1">
                  <a href={r.sourceUrl} target="_blank" rel="noreferrer" className="text-slate-500 hover:underline">old link</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
