import Link from 'next/link';
import { getTakeover } from '@/modules/finance/server/takeover';
import { takeoverDateAction, readyListUploadAction } from '@/app/actions/takeover';

// Admin -> Company profile: takeover date + takeover ready-stock list (Puja 05-12-2026). Saving either re-runs the
// monthly mass balance and the contractor bill checks.

const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '–');
const field = 'h-8 rounded border border-slate-300 bg-white px-2 text-sm';
const btn = 'h-8 rounded bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700';

export async function TakeoverCard({ canEdit, msg, err }: { canEdit: boolean; msg?: string; err?: string }) {
  let t: Awaited<ReturnType<typeof getTakeover>> | null = null;
  let missing: string | null = null;
  try {
    t = await getTakeover();
  } catch (e) {
    missing = (e as Error).message;
  }
  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-base font-bold">Takeover date & ready stock</h2>
      <p className="text-xs text-slate-600">Used by the contractor bill check: output above the RM consumed is taken from the ready stock made before the takeover (no labour due on it). Saving the date or uploading the list re-runs the monthly mass balance and the contractor bill checks automatically.</p>
      {msg && <div className="mt-2 rounded bg-green-50 p-2 text-sm text-green-800">{msg}</div>}
      {err && <div className="mt-2 rounded bg-red-50 p-2 text-sm text-red-800">{err}</div>}
      {missing ? (
        <div className="mt-2 rounded bg-red-50 p-2 text-sm text-red-800">{missing}</div>
      ) : t ? (
        <>
          {t.provisional && <div className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900"><b>Provisional</b> – {t.takeoverDate ? 'ready-stock list pending' : `takeover date not known: start ${dmy(t.provisionalStart)} (earliest Tally data)`}{!t.list.lots ? '; opening ready stock unknown – ready-stock use from the monthly mass balance only' : ''}.</div>}
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <form action={takeoverDateAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="back" value="/admin/company" />
              <label className="text-xs font-semibold text-slate-600">
                Takeover date
                <input type="date" name="takeoverDate" defaultValue={t.takeoverDate ?? ''} disabled={!canEdit} className={`${field} block`} />
              </label>
              {canEdit && <button className={btn}>Save date</button>}
              <span className="text-xs text-slate-600">Now: {t.takeoverDate ? dmy(t.takeoverDate) : 'not known'} · checks start {dmy(t.startDate)}</span>
            </form>
            <form action={readyListUploadAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="back" value="/admin/company" />
              <label className="text-xs font-semibold text-slate-600">
                Takeover ready-stock list (Excel / CSV: Mark, Section, Length, Pcs, kg, PO)
                <input type="file" name="file" accept=".xlsx,.xls,.csv" disabled={!canEdit} className="block text-sm" />
              </label>
              {canEdit && <button className={btn}>Upload list</button>}
              <span className="text-xs text-slate-600">{t.list.lots ? `${t.list.lots} lines · ${Math.round(t.list.kg).toLocaleString('en-IN')} kg · ${t.list.fileName ?? ''} (${t.list.by ?? ''})` : 'No list uploaded'}</span>
            </form>
          </div>
          <p className="mt-3 text-xs text-slate-600">
            Last run: {t.lastRun ? `#${t.lastRun.id} ${new Date(t.lastRun.at).toLocaleString('en-IN')} · ${t.lastRun.reason ?? ''} · ${t.lastRun.by ?? ''}` : 'none yet'} · <Link className="text-blue-700 underline" href="/finance/ready-stock">Mass balance & bill checks →</Link>
          </p>
        </>
      ) : null}
    </div>
  );
}
