import { isAdminRole } from '@/lib/auth/session';
import { backdatedEntries, listLocks, listMakerChecker, listSyncAlerts, loggedTables, recordTimeline, searchChangeLog } from '../server/audit';
import { MAKER_CHECKER_KINDS, MAKER_CHECKER_LABEL, MAKER_CHECKER_TARGETS, TIMELINE_KINDS } from '@/lib/controls/audit';
import { ackSyncAlertAction, lockRecordAction, proposeChangeAction, requestUnlockAction, withdrawChangeAction } from '@/app/actions/controls';
import { Back, Badge, btn, btnOutline, Card, field, Flash, fmtDt, PageHead, td, th } from './kit';

export interface AuditParams {
  view?: string;
  table?: string;
  recordId?: string;
  user?: string;
  q?: string;
  from?: string;
  to?: string;
  kind?: string;
  id?: string;
  msg?: string;
  err?: string;
}

const TABS = [
  { key: 'log', label: 'Change log' },
  { key: 'timeline', label: 'Record timeline' },
  { key: 'locks', label: 'Locks & unlock requests' },
  { key: 'maker-checker', label: 'Maker-checker' },
  { key: 'backdated', label: 'Back-dated entries' },
  { key: 'alerts', label: 'Sync alerts' },
];

function LogTable({ rows }: { rows: { id: number; tableName: string; recordId: number; fieldName: string; oldValue: string | null; newValue: string | null; userName: string | null; createdAt: string }[] }) {
  if (!rows.length) return <p className="text-sm text-slate-500">No changes found.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full">
        <thead>
          <tr>
            {['When', 'Who', 'Table / record', 'Field', 'Old', 'New'].map((h) => (
              <th key={h} className={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-slate-100">
              <td className={`${td} whitespace-nowrap`}>{fmtDt(r.createdAt)}</td>
              <td className={td}>{r.userName ?? '–'}</td>
              <td className={`${td} whitespace-nowrap`}>
                <a className="text-blue-700 hover:underline" href={`/admin/audit?view=log&table=${encodeURIComponent(r.tableName)}&recordId=${r.recordId}`}>
                  {r.tableName} #{r.recordId}
                </a>
              </td>
              <td className={td}>{r.fieldName}</td>
              <td className={`${td} max-w-xs break-words text-slate-500`}>{r.oldValue ?? '–'}</td>
              <td className={`${td} max-w-sm break-words`}>{r.newValue ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Masters & Admin › Audit trail & protection. */
export async function AuditPage({ role, p }: { role: string; p: AuditParams }) {
  const view = TABS.some((t) => t.key === p.view) ? p.view! : 'log';
  const isAdmin = isAdminRole(role);
  const qs = new URLSearchParams(Object.entries(p).filter(([k, v]) => v && k !== 'msg' && k !== 'err') as [string, string][]).toString();
  const here = `/admin/audit${qs ? `?${qs}` : ''}`;
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Audit trail & protection">
        Full change log (every edit is kept, soft delete only), audit timeline per order / invoice / vendor PO, approved-record locks with unlock requests through the approval matrix,
        maker-checker for rates, vendor bank / GST, payment plan, credit limits and price overrides, back-dated entries and app / Tally sync failures (spec 7D).
      </PageHead>
      <Flash msg={p.msg} err={p.err} />
      {/* Tabs = left-panel sub-items (Admin > Audit trail, Puja 06-12-2026). */}
      <h2 className="text-sm font-semibold text-slate-800">{TABS.find((t) => t.key === view)?.label}</h2>
      {view === 'log' && <LogView p={p} />}
      {view === 'timeline' && <TimelineView p={p} here={here} isAdmin={isAdmin} />}
      {view === 'locks' && <LocksView here={here} isAdmin={isAdmin} />}
      {view === 'maker-checker' && <MakerCheckerView here={here} />}
      {view === 'backdated' && <BackdatedView />}
      {view === 'alerts' && <AlertsView here={here} />}
    </div>
  );
}

async function LogView({ p }: { p: AuditParams }) {
  const rid = Number(p.recordId);
  const [rows, tables] = await Promise.all([
    searchChangeLog({ table: p.table || undefined, recordId: Number.isInteger(rid) && rid > 0 ? rid : null, user: p.user || undefined, q: p.q || undefined, from: p.from || undefined, to: p.to || undefined, take: 300 }),
    loggedTables(),
  ]);
  return (
    <Card title={`Changes (latest ${rows.length})`}>
      <form className="mb-3 grid gap-2 md:grid-cols-7">
        <input type="hidden" name="view" value="log" />
        <select name="table" defaultValue={p.table ?? ''} aria-label="Table" className={field}>
          <option value="">All tables</option>
          {tables.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <input name="recordId" defaultValue={p.recordId ?? ''} placeholder="Record id" className={field} />
        <input name="user" defaultValue={p.user ?? ''} placeholder="User" className={field} />
        <input name="q" defaultValue={p.q ?? ''} placeholder="Text in field / value" className={field} />
        <input name="from" type="date" defaultValue={p.from ?? ''} aria-label="From" className={field} />
        <input name="to" type="date" defaultValue={p.to ?? ''} aria-label="To" className={field} />
        <button className={btn}>Filter</button>
      </form>
      <LogTable rows={rows} />
    </Card>
  );
}

async function TimelineView({ p, here, isAdmin }: { p: AuditParams; here: string; isAdmin: boolean }) {
  const kind = p.kind && TIMELINE_KINDS[p.kind] ? p.kind : 'order';
  const id = Number(p.id);
  const tl = Number.isInteger(id) && id > 0 ? await recordTimeline(kind, id).catch((e: Error) => ({ error: e.message })) : null;
  const table = kind === 'order' ? 'orders' : kind === 'invoice' ? 'invoices' : 'rm_indents';
  return (
    <Card title="Audit timeline per order / invoice / vendor PO (indent)">
      <form className="mb-3 flex flex-wrap gap-2">
        <input type="hidden" name="view" value="timeline" />
        <select name="kind" defaultValue={kind} aria-label="Record type" className={`${field} max-w-48`}>
          {Object.entries(TIMELINE_KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <input name="id" defaultValue={p.id ?? ''} placeholder="Record id (e.g. order id)" className={`${field} max-w-48`} />
        <button className={btn}>Show</button>
      </form>
      {tl && 'error' in tl && <p className="text-sm text-rose-700">{tl.error}</p>}
      {tl && !('error' in tl) && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <b>{tl.label}</b>
            {tl.lock ? <Badge tone="red">Locked – {tl.lock.reason ?? ''} ({tl.lock.lockedBy})</Badge> : <Badge tone="green">Not locked</Badge>}
          </div>
          <div className="mb-3 grid gap-2 md:grid-cols-2">
            {isAdmin && !tl.lock && (
              <form action={lockRecordAction} className="flex gap-2">
                <Back to={here} />
                <input type="hidden" name="table" value={table} />
                <input type="hidden" name="recordId" value={id} />
                <input type="hidden" name="label" value={tl.label} />
                <input name="reason" placeholder="Lock reason (e.g. approved by Puja)" className={field} />
                <button className={btnOutline}>Lock</button>
              </form>
            )}
            {tl.lock && (
              <form action={requestUnlockAction} className="flex gap-2">
                <Back to={here} />
                <input type="hidden" name="table" value={table} />
                <input type="hidden" name="recordId" value={id} />
                <input name="reason" placeholder="Why must it be unlocked?" className={field} />
                <button className={btnOutline}>Request unlock</button>
              </form>
            )}
          </div>
          <LogTable rows={[...tl.rows].reverse()} />
        </>
      )}
    </Card>
  );
}

async function LocksView({ here, isAdmin }: { here: string; isAdmin: boolean }) {
  const { locks, requests } = await listLocks();
  return (
    <>
      <Card title={`Locked records (${locks.filter((l) => l.locked).length})`}>
        <p className="mb-2 text-xs text-slate-500">
          Modules call <code>assertNotLocked(table, id)</code> before changing an approved record; an unlock goes through the approval matrix (type UNLOCK) and every version stays in the change log.
        </p>
        <table className="min-w-full">
          <thead>
            <tr>
              {['Record', 'Reason', 'Locked', 'Status'].map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {locks.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                <td className={td}>{l.label ?? `${l.tableName} #${l.recordId}`}</td>
                <td className={td}>{l.reason ?? '–'}</td>
                <td className={td}>
                  {l.lockedByName}, {fmtDt(l.lockedAt)}
                </td>
                <td className={td}>{l.locked ? <Badge tone="red">Locked</Badge> : <Badge tone="green">Unlocked by {l.unlockedByName}</Badge>}</td>
              </tr>
            ))}
            {locks.length === 0 && (
              <tr>
                <td className={td} colSpan={4}>
                  No locked records yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {isAdmin && (
          <form action={lockRecordAction} className="mt-3 grid gap-2 border-t border-slate-100 pt-3 md:grid-cols-5">
            <Back to={here} />
            <input name="table" required placeholder="Table (e.g. invoices)" className={field} />
            <input name="recordId" required placeholder="Record id" className={field} />
            <input name="label" placeholder="Label (e.g. Invoice 123)" className={field} />
            <input name="reason" required placeholder="Reason" className={field} />
            <button className={btn}>Lock record</button>
          </form>
        )}
      </Card>
      <Card title="Unlock requests">
        <table className="min-w-full">
          <thead>
            <tr>
              {['#', 'Record', 'Reason', 'Asked by', 'Status'].map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {requests.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className={td}>{r.id}</td>
                <td className={td}>{r.label ?? `${r.tableName} #${r.recordId}`}</td>
                <td className={td}>{r.reason}</td>
                <td className={td}>
                  {r.requestedByName}, {fmtDt(r.requestedAt)}
                </td>
                <td className={td}>
                  <Badge tone={r.status === 'PENDING' ? 'amber' : r.status === 'APPROVED' ? 'green' : 'red'}>{r.status}</Badge>
                  {r.decidedByName && (
                    <div className="text-slate-500">
                      {r.decidedByName} {r.remark ? `– ${r.remark}` : ''}
                    </div>
                  )}
                  {r.status === 'PENDING' && (
                    <a className="text-blue-700 hover:underline" href="/approvals">
                      Approval queue
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

async function MakerCheckerView({ here }: { here: string }) {
  const rows = await listMakerChecker('ALL');
  return (
    <>
      <Card title="Propose a change (maker)">
        <p className="mb-2 text-xs text-slate-500">
          The change is applied only when a second person approves it in the approval queue (maker ≠ checker). Applied automatically for{' '}
          {Object.entries(MAKER_CHECKER_TARGETS)
            .map(([t, v]) => `${t} (${Object.keys(v.columns).join(', ')})`)
            .join('; ')}
          ; other tables are recorded and the change is made on their screen after approval (modules can register their own applier).
        </p>
        <form action={proposeChangeAction} className="grid gap-2 md:grid-cols-4">
          <Back to={here} />
          <select name="kind" aria-label="Kind" className={field}>
            {MAKER_CHECKER_KINDS.map((k) => (
              <option key={k} value={k}>
                {MAKER_CHECKER_LABEL[k]}
              </option>
            ))}
          </select>
          <input name="table" required placeholder="Table (e.g. party_master)" className={field} />
          <input name="recordId" placeholder="Record id" className={field} />
          <input name="label" placeholder="Label (e.g. Avirup Steel)" className={field} />
          <input name="field" required placeholder="Field (e.g. gst_no)" className={field} />
          <input name="oldValue" placeholder="Current value (filled automatically when known)" className={field} />
          <input name="newValue" required placeholder="New value" className={field} />
          <input name="amount" placeholder="Value Rs (for limits, optional)" className={field} />
          <input name="reason" required placeholder="Reason" className={`${field} md:col-span-3`} />
          <button className={btn}>Propose</button>
        </form>
      </Card>
      <Card title="Changes">
        <table className="min-w-full">
          <thead>
            <tr>
              {['#', 'Kind', 'Record', 'Change', 'Maker', 'Checker', 'Status', ''].map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className={td}>{r.id}</td>
                <td className={td}>{MAKER_CHECKER_LABEL[r.kind as keyof typeof MAKER_CHECKER_LABEL] ?? r.kind}</td>
                <td className={td}>{r.label ?? `${r.tableName}${r.recordId ? ` #${r.recordId}` : ''}`}</td>
                <td className={`${td} max-w-sm break-words`}>
                  {Object.entries((r.changes ?? {}) as Record<string, { old: string | null; new: string | null }>)
                    .map(([k, v]) => `${k}: ${v?.old ?? '–'} → ${v?.new ?? '–'}`)
                    .join('; ')}
                  {r.reason && <div className="text-slate-500">Reason: {r.reason}</div>}
                </td>
                <td className={td}>
                  {r.makerName}
                  <div className="text-slate-400">{fmtDt(r.madeAt)}</div>
                </td>
                <td className={td}>{r.checkerName ? `${r.checkerName}, ${fmtDt(r.checkedAt)}` : '–'}</td>
                <td className={td}>
                  <Badge tone={r.status === 'PENDING' ? 'amber' : r.status === 'APPLIED' ? 'green' : r.status === 'REJECTED' ? 'red' : 'slate'}>{r.status}</Badge>
                  {r.result && <div className="text-slate-500">{r.result}</div>}
                </td>
                <td className={td}>
                  {r.status === 'PENDING' && (
                    <form action={withdrawChangeAction}>
                      <Back to={here} />
                      <input type="hidden" name="id" value={r.id} />
                      <button className="text-[11px] text-rose-700 hover:underline">Withdraw</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

async function BackdatedView() {
  const r = await backdatedEntries();
  return (
    <Card title={`Back-dated entries (keyed in more than ${r.days} days after their date, last 60 days)`}>
      {r.warnings.length > 0 && <p className="mb-2 text-xs text-amber-700">{r.warnings.join(' · ')}</p>}
      {r.rows.length === 0 ? (
        <p className="text-sm text-slate-500">None.</p>
      ) : (
        <table className="min-w-full">
          <thead>
            <tr>
              {['Entry', 'Business date', 'Keyed in', 'Days late', 'By', 'Order'].map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.rows.map((x) => (
              <tr key={`${x.table}:${x.id}`} className="border-t border-slate-100 bg-amber-50/40">
                <td className={td}>
                  {x.label} #{x.id}
                </td>
                <td className={td}>{x.entryDate}</td>
                <td className={td}>{fmtDt(x.createdAt)}</td>
                <td className={td}>
                  <Badge tone="amber">{x.daysLate} d</Badge>
                </td>
                <td className={td}>{x.by ?? '–'}</td>
                <td className={td}>{x.orderId ? <a className="text-blue-700 hover:underline" href={`/orders/${x.orderId}`}>#{x.orderId}</a> : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

async function AlertsView({ here }: { here: string }) {
  const rows = await listSyncAlerts();
  return (
    <Card title="App / Tally / n8n sync alerts">
      <p className="mb-2 text-xs text-slate-500">
        n8n posts failures to <code>POST /api/n8n/sync-failure</code> {'{ system, status, message }'}; WhatsApp goes out only when switched on (Approval matrix › switches).
      </p>
      <table className="min-w-full">
        <thead>
          <tr>
            {['When', 'System', 'Status', 'Message', 'WhatsApp', 'Acknowledged'].map((h) => (
              <th key={h} className={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id} className={`border-t border-slate-100 ${a.status === 'FAILED' && !a.acknowledgedAt ? 'bg-rose-50/60' : ''}`}>
              <td className={td}>{fmtDt(a.receivedAt)}</td>
              <td className={td}>{a.system}</td>
              <td className={td}>
                <Badge tone={a.status === 'FAILED' ? 'red' : 'green'}>{a.status}</Badge>
              </td>
              <td className={`${td} max-w-md break-words`}>{a.message ?? '–'}</td>
              <td className={td}>{a.whatsappStatus ?? '–'}</td>
              <td className={td}>
                {a.acknowledgedAt ? (
                  `${a.acknowledgedByName}, ${fmtDt(a.acknowledgedAt)}`
                ) : (
                  <form action={ackSyncAlertAction}>
                    <Back to={here} />
                    <input type="hidden" name="id" value={a.id} />
                    <button className={btnOutline}>Acknowledge</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td className={td} colSpan={6}>
                No alerts.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Card>
  );
}
