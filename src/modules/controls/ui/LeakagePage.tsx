import { isAdminRole } from '@/lib/auth/session';
import { hasAnyRole } from '@/lib/auth/session';
import { leakageSummaryFor, listCycleCount, listFlags, loadTolerances } from '../server/leakage';
import {
  closeFlagAction,
  explainFlagAction,
  manualReadingAction,
  prepareCycleCountAction,
  recordCountAction,
  runLeakageChecksAction,
  saveToleranceAction,
} from '@/app/actions/controls';
import { Back, Badge, btn, btnOutline, Card, field, Flash, fmtDt, PageHead, td, th, type Tone } from './kit';

const TONE: Record<string, Tone> = { OPEN: 'amber', EXPLAINED: 'blue', CLOSED: 'green', ESCALATED: 'red' };
const thisMonth = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7);

/** Masters & Admin › Leakage & control checks. */
export async function LeakagePage({ role, status, month, msg, err }: { role: string; status?: string; month?: string; msg?: string; err?: string }) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : thisMonth();
  const st = status ?? 'ACTIVE';
  const [tols, flags, counts, summary] = await Promise.all([loadTolerances(), listFlags(st), listCycleCount(m), leakageSummaryFor(m).catch(() => null)]);
  const isAdmin = isAdminRole(role);
  const canAct = hasAnyRole(role, ['Admin', 'User', 'Production', 'Execution', 'QC']);
  const here = `/admin/leakage?status=${st}&month=${m}`;
  const label = new Map(tols.map((t) => [t.code, t.label]));
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Leakage & control checks">
        Automatic variance flags against the tolerances below (agreed 01-12, to be confirmed): RM yield, scrap weight / rate, zinc vs norm, galvanising out / in, weighbridge,
        contractor bill, PO rate vs last, freight vs master, consumables per MT, diesel, monthly cycle count. The responsible person gives the reason within the set working days;
        Puja closes or escalates. Repeat flags per party feed vendor / contractor rating; the monthly summary goes to the MIS.
      </PageHead>
      <Flash msg={msg} err={err} />
      {summary && (
        <Card title={`Summary ${summary.period} (MIS)`}>
          <div className="flex flex-wrap gap-4 text-xs text-slate-700">
            <span>Flags: <b>{summary.total}</b></span>
            <span>Open: <b>{summary.open}</b></span>
            <span>Reason overdue: <b className="text-rose-700">{summary.overdue}</b></span>
            <span>Closed: <b>{summary.closed}</b></span>
            <span>Escalated: <b>{summary.escalated}</b></span>
            <span>By check: {summary.byCheck.map((b) => `${label.get(b.code) ?? b.code} ${b.count}`).join(', ') || '–'}</span>
            <span>Repeat parties: {summary.repeatParties.map((p) => `${p.party} (${p.count})`).join(', ') || '–'}</span>
          </div>
        </Card>
      )}

      <Card
        title={`Flags (${flags.length})`}
        actions={
          <div className="flex items-center gap-1">
            {['ACTIVE', 'OPEN', 'EXPLAINED', 'ESCALATED', 'CLOSED', 'ALL'].map((s) => (
              <a key={s} href={`/admin/leakage?status=${s}&month=${m}`} className={s === st ? btn : btnOutline}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </a>
            ))}
            {isAdmin && (
              <form action={runLeakageChecksAction}>
                <Back to={here} />
                <button className={btn}>Run checks now</button>
              </form>
            )}
          </div>
        }
      >
        {flags.length === 0 ? (
          <p className="text-sm text-slate-500">No flags.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr>
                  {['Check', 'Record / party', 'Variance', 'Responsible / due', 'Reason', 'Status', 'Puja'].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {flags.map((f) => (
                  <tr key={f.id} className={`border-t border-slate-100 ${f.overdue ? 'bg-rose-50/60' : ''}`}>
                    <td className={td}>
                      <div className="font-medium">{label.get(f.checkCode) ?? f.checkCode}</div>
                      <div className="text-slate-400">{fmtDt(f.createdAt)}</div>
                    </td>
                    <td className={td}>
                      {f.orderId ? <a className="text-blue-700 hover:underline" href={`/orders/${f.orderId}`}>{f.refLabel ?? `Order #${f.orderId}`}</a> : (f.refLabel ?? '–')}
                      {f.partyName && <div className="text-slate-500">{f.partyName}</div>}
                    </td>
                    <td className={`${td} max-w-sm`}>
                      <b>
                        {f.variance !== null && f.variance > 0 ? '+' : ''}
                        {f.variance ?? '–'}
                        {f.unit === 'pp' ? ' pts' : '%'}
                      </b>
                      <div className="text-slate-500">{f.detail}</div>
                    </td>
                    <td className={td}>
                      {f.responsibleName ?? '–'}
                      <div className={f.overdue ? 'font-semibold text-rose-700' : 'text-slate-400'}>reason by {f.reasonDue ?? '–'}</div>
                    </td>
                    <td className={`${td} min-w-56`}>
                      {f.reason ? (
                        <div>
                          {f.reason}
                          <div className="text-slate-400">{f.reasonByName}</div>
                        </div>
                      ) : canAct && (f.status === 'OPEN' || f.status === 'ESCALATED') ? (
                        <form action={explainFlagAction} className="flex gap-1">
                          <Back to={here} />
                          <input type="hidden" name="id" value={f.id} />
                          <input name="reason" placeholder="Reason" aria-label="Reason" className={field} />
                          <button className={btnOutline}>Save</button>
                        </form>
                      ) : (
                        '–'
                      )}
                    </td>
                    <td className={td}>
                      <Badge tone={TONE[f.status] ?? 'slate'}>{f.status}</Badge>
                      {f.escalatedTo && <div className="text-slate-500">to {f.escalatedTo}</div>}
                      {f.closeRemark && <div className="text-slate-500">{f.closeRemark}</div>}
                    </td>
                    <td className={td}>
                      {isAdmin && f.status !== 'CLOSED' && (
                        <form action={closeFlagAction} className="flex min-w-48 flex-col gap-1">
                          <Back to={here} />
                          <input type="hidden" name="id" value={f.id} />
                          <input name="remark" placeholder="Remark" aria-label="Remark" className={field} />
                          <div className="flex gap-1">
                            <button name="decision" value="CLOSE" className={btn}>
                              Close
                            </button>
                            <button name="decision" value="ESCALATE" className={btnOutline}>
                              Escalate
                            </button>
                          </div>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {canAct && (
        <Card title="Enter a reading (checks without app data: RM yield, scrap, weighbridge, contractor bill, freight, consumables, diesel)">
          <form action={manualReadingAction} className="grid gap-2 md:grid-cols-7">
            <Back to={here} />
            <select name="checkCode" aria-label="Check" className={`${field} md:col-span-2`}>
              {tols.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.label}
                </option>
              ))}
            </select>
            <input name="actual" required placeholder="Actual" className={field} />
            <input name="expected" required placeholder="Expected / norm" className={field} />
            <input name="refLabel" placeholder="Reference (vehicle, bill no…)" className={field} />
            <input name="partyName" placeholder="Party" className={field} />
            <button className={btn}>Check</button>
          </form>
          <p className="mt-2 text-[11px] text-slate-500">n8n / other modules: POST /api/n8n/leakage-reading {'{ checkCode, actual, expected, … }'}.</p>
        </Card>
      )}

      <Card
        title={`Cycle count ${m} (random store items)`}
        actions={
          <div className="flex items-center gap-1">
            <form className="flex items-center gap-1">
              <input type="hidden" name="status" value={st} />
              <input type="month" name="month" defaultValue={m} aria-label="Month" className={field} />
              <button className={btnOutline}>Show</button>
            </form>
            {(isAdmin || role === 'User') && (
              <form action={prepareCycleCountAction}>
                <Back to={here} />
                <input type="hidden" name="month" value={m} />
                <button className={btn}>Pick items</button>
              </form>
            )}
          </div>
        }
      >
        {counts.length === 0 ? (
          <p className="text-sm text-slate-500">Not prepared for {m}.</p>
        ) : (
          <table className="min-w-full">
            <thead>
              <tr>
                {['Item', 'Location', 'System qty', 'Counted', ''].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.id} className={`border-t border-slate-100 ${c.countedQty !== null && c.countedQty !== c.systemQty ? 'bg-rose-50/60' : ''}`}>
                  <td className={td}>
                    {c.section} {c.lengthMm} mm <span className="text-slate-400">(stock #{c.stockId})</span>
                  </td>
                  <td className={td}>{c.location ?? '–'}</td>
                  <td className={td}>{c.systemQty}</td>
                  <td className={td}>
                    {c.countedQty ?? '–'}
                    {c.countedByName && <div className="text-slate-400">{c.countedByName}, {fmtDt(c.countedAt)}</div>}
                  </td>
                  <td className={td}>
                    {canAct && (
                      <form action={recordCountAction} className="flex gap-1">
                        <Back to={here} />
                        <input type="hidden" name="id" value={c.id} />
                        <input name="counted" type="number" min={0} placeholder="Counted" aria-label="Counted" className={`${field} w-24`} />
                        <input name="remark" placeholder="Remark" aria-label="Remark" className={field} />
                        <button className={btnOutline}>Save</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Tolerances">
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
                {['Check', 'Threshold', 'Compare', 'Responsible', 'Sample', 'Confirmed / active', 'Note', ''].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tols.map((t) => (
                <tr key={t.code} className="border-t border-slate-100">
                  <td className={td} colSpan={8}>
                    <form action={saveToleranceAction} className="grid items-center gap-2 md:grid-cols-[2fr_1fr_1fr_1.5fr_0.7fr_1fr_2fr_auto]">
                      <Back to={here} />
                      <input type="hidden" name="code" value={t.code} />
                      <span className="font-medium">
                        {t.label} {!t.confirmed && <Badge tone="amber">to confirm</Badge>}
                      </span>
                      <span className="flex items-center gap-1">
                        <input name="threshold" defaultValue={t.threshold ?? ''} aria-label="Threshold" className={field} disabled={!isAdmin} />
                        {t.unit === 'pp' ? 'pts' : '%'}
                      </span>
                      <select name="compare" defaultValue={t.compare} aria-label="Compare" className={field} disabled={!isAdmin}>
                        <option value="OVER">above</option>
                        <option value="UNDER">below</option>
                        <option value="ABS">either side</option>
                      </select>
                      <input name="responsibleName" defaultValue={t.responsibleName ?? ''} aria-label="Responsible" className={field} disabled={!isAdmin} />
                      <input name="sampleSize" defaultValue={t.sampleSize ?? ''} aria-label="Sample size" className={field} disabled={!isAdmin} />
                      <span className="flex flex-col text-[11px]">
                        <label>
                          <input type="checkbox" name="confirmed" defaultChecked={t.confirmed} disabled={!isAdmin} /> confirmed
                        </label>
                        <label>
                          <input type="checkbox" name="active" defaultChecked={t.active} disabled={!isAdmin} /> active
                        </label>
                      </span>
                      <input name="note" defaultValue={t.note ?? ''} aria-label="Note" className={field} disabled={!isAdmin} />
                      {isAdmin && <button className={btnOutline}>Save</button>}
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
