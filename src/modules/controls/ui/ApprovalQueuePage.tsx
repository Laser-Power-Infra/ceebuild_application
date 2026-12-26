import { approvalsReport, loadApprovalQueue, poSplittingCheck } from '../server/approvalQueue';
import { isApprover } from '@/lib/auth/permissions';
import { decideQueueAction, makeLinkAction, submitApprovalAction } from '@/app/actions/controls';
import { Back, Badge, btn, btnOutline, Card, field, Flash, fmtDt, fmtRs, PageHead, td, th } from './kit';
import { TemplateTable } from '@/components/ui/template/TemplateTable';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { ageText, escalatesAt, heldUpFor } from '@/lib/ui/officeTemplates';
import { filterLine } from '@/lib/ui/drillFilter';

const sumRs = (xs: { amount: number | null }[]) => xs.reduce((a, x) => a + (x.amount ?? 0), 0) || null;

const lastMonth = () => {
  const d = new Date(Date.now() + 5.5 * 3600000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

/** Home › Approval queue: every pending approval in the app, routed by the approval matrix. */
export async function ApprovalQueuePage({ role, money, month, msg, err, view }: { role: string; money: boolean; month?: string; msg?: string; err?: string; view?: string }) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : lastMonth();
  const [q, split, report] = await Promise.all([loadApprovalQueue(), poSplittingCheck().catch(() => null), approvalsReport(m).catch(() => [])]);
  const here = `/approvals${month ? `?month=${m}` : ''}`;
  const items = !view ? q.items : view === 'escalated' ? q.items.filter((i) => i.escalated) : q.items.filter((i) => i.sourceLabel === view);
  const isAdmin = isApprover(role);
  const canAct = isApprover(role) || role === 'User';
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Approval queue">
        Single queue of everything needing approval, plus WhatsApp approve / return link. Production requests, BOM checks, manual prices, held offers, unlock requests, maker-checker changes and approvals sent by
        other modules (POs, payment plans, reassignments, credit, social posts). The approval matrix (Masters &amp; Admin › Approval matrix) decides who approves, the value limit,
        the backup and when it escalates. Decisions are logged (Audit Log) and counted in the monthly report.
      </PageHead>
      <Flash msg={msg} err={err} />
      {q.away && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          &quot;Puja away&quot; is on – her approvals go to <b>{q.awayDelegate ?? 'the backup'}</b>.
        </p>
      )}
      {q.warnings.length > 0 && <p className="text-xs text-amber-700">{q.warnings.join(' · ')}</p>}
      <TemplateTiles
        page="Approval queue"
        money={money}
        active={view === 'escalated' ? 'esc' : (view ?? 'all')}
        tiles={[
          { key: 'all', label: 'Pending', count: q.items.length, rs: sumRs(q.items), tone: q.items.length ? 'amber' : 'green', href: '/approvals' },
          { key: 'esc', label: 'Escalated', count: q.items.filter((i) => i.escalated).length, rs: sumRs(q.items.filter((i) => i.escalated)), tone: q.items.some((i) => i.escalated) ? 'red' : 'green', href: '/approvals?view=escalated' },
          ...[...new Set(q.items.map((i) => i.sourceLabel))].map((l) => ({ key: l, label: l, count: q.items.filter((i) => i.sourceLabel === l).length, rs: sumRs(q.items.filter((i) => i.sourceLabel === l)), tone: 'blue' as const, href: `/approvals?view=${encodeURIComponent(l)}` })),
        ]}
      />
      {view && (
        <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Breadcrumb">
          <a href="/approvals" className={btnOutline}>
            ← Back
          </a>
          <b className="text-slate-800">
            {filterLine({ tile: view === 'escalated' ? 'Escalated' : view, figure: money && sumRs(items) ? `₹${Math.round(sumRs(items) ?? 0).toLocaleString('en-IN')}` : null, n: items.length, noun: ['approval', 'approvals'], filter: 'pending in the approval queue' })}
          </b>
        </div>
      )}
      <Card title={`Pending (${items.length})`}>
        <TemplateTable
          exportName="approval_queue"
          empty="Nothing waiting for approval."
          actionLabel="Approve / Return"
          columns={[
            { key: 'type', label: 'Type', filter: 'select' },
            { key: 'ref', label: 'Ref' },
            ...(money ? [{ key: 'value', label: 'Value', align: 'right' } as const] : []),
            { key: 'by', label: 'Requested by', filter: 'select' },
            { key: 'reason', label: 'Reason' },
            { key: 'held', label: 'What is held up', filter: 'select' },
            { key: 'age', label: 'Age', align: 'right' },
            { key: 'esc', label: 'Escalates at' },
          ]}
          rows={items.map((i) => {
            const escAt = escalatesAt(i.requestedAt, i.escalationHours);
            return {
              key: i.key,
              tone: i.escalated ? 'red' : escAt && escAt < new Date(Date.now() + 4 * 3_600_000).toISOString() ? 'amber' : undefined,
              values: {
                type: i.sourceLabel,
                ref: `${i.title} ${i.order ?? ''} ${i.party ?? ''}`.trim(),
                value: i.amount,
                by: i.requestedBy,
                reason: i.detail,
                held: heldUpFor(i.approvalType, i.sourceLabel),
                age: i.waitedHours,
                esc: escAt,
              },
              cells: {
                type: (
                  <div>
                    <div className="font-medium text-slate-800">{i.sourceLabel}</div>
                    <div className="text-[11px] text-slate-400">{i.approvalType}</div>
                  </div>
                ),
                ref: (
                  <div className="max-w-xs">
                    <a href={i.href} className="font-medium text-blue-700 hover:underline">
                      {i.title}
                    </a>
                    {i.orderId ? (
                      <div>
                        <a className="text-blue-700 hover:underline" href={`/orders/${i.orderId}`}>
                          {i.order ?? `Order #${i.orderId}`}
                        </a>
                      </div>
                    ) : i.order ? (
                      <div>{i.order}</div>
                    ) : null}
                    {i.party && <div className="text-slate-500">{i.party}</div>}
                  </div>
                ),
                value: <span className="whitespace-nowrap">{fmtRs(i.amount)}</span>,
                by: (
                  <div>
                    {i.requestedBy ?? '–'}
                    <div className="text-slate-400">{fmtDt(i.requestedAt)}</div>
                  </div>
                ),
                reason: <div className="max-w-sm text-slate-600">{i.detail || '–'}</div>,
                age: ageText(i.waitedHours),
                esc: (
                  <div>
                    {i.escalated ? <Badge tone="red">{i.escalatedWhy ?? 'Escalated'}</Badge> : escAt ? fmtDt(escAt) : <span className="text-slate-400">no matrix tier</span>}
                    <div className="text-[11px] text-slate-500">Approver: {i.approver ?? '–'}</div>
                    {i.limitNote && <div className="text-[11px] text-amber-700">{i.limitNote}</div>}
                  </div>
                ),
              },
              action: (
                <div>
                  {i.decidable && canAct ? (
                    <form action={decideQueueAction} className="flex min-w-56 flex-col gap-1">
                      <Back to={here} />
                      <input type="hidden" name="key" value={i.key} />
                      <input name="remark" aria-label="Remark" placeholder="Remark (needed to return)" className={field} />
                      <label className="flex items-center gap-1 text-[11px] text-slate-600">
                        <input type="checkbox" name="onBehalf" value="PUJA" /> On behalf of Puja (her approval taken – recorded in her name)
                      </label>
                      <div className="flex gap-1">
                        <button name="decision" value="APPROVE" className={btn}>
                          Approve
                        </button>
                        <button name="decision" value="REJECT" className={btnOutline}>
                          Return
                        </button>
                      </div>
                    </form>
                  ) : (
                    <a href={i.href} className={btnOutline}>
                      Open
                    </a>
                  )}
                  {isAdmin && (
                    <form action={makeLinkAction} className="mt-1">
                      <Back to={here} />
                      <input type="hidden" name="key" value={i.key} />
                      <button className="text-[11px] text-blue-700 hover:underline">Send WhatsApp approve / return link</button>
                    </form>
                  )}
                </div>
              ),
            };
          })}
        />
        <p className="mt-2 text-[11px] text-slate-500">
          Approval powers (type, value limit, approver, backup, escalation time; &quot;Puja away&quot; mode):{' '}
          <a className="text-blue-700 underline" href="/admin/approval-matrix">
            Admin › Approval powers
          </a>
        </p>
      </Card>

      <Card title="No PO splitting">
        {!split ? (
          <p className="text-sm text-slate-500">Not loaded.</p>
        ) : split.note ? (
          <p className="text-sm text-amber-700">{split.note}</p>
        ) : split.groups.length === 0 ? (
          <p className="text-sm text-slate-500">No split purchases found (same party, each PO under {fmtRs(split.limit)}, together above it, inside the window).</p>
        ) : (
          <ul className="list-disc pl-5 text-xs text-rose-800">
            {split.groups.map((g) => (
              <li key={g.party + g.from}>
                <b>{g.party}</b>: {g.keys.length} POs {g.from} – {g.to}{money ? `, together ${fmtRs(g.total)} (limit ${fmtRs(split.limit)})` : ''} – {g.keys.join(', ')}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title={`Monthly approvals report – ${m}`}
        actions={
          <form className="flex items-center gap-1">
            <input type="month" name="month" defaultValue={m} aria-label="Month" className={field} />
            <button className={btnOutline}>Show</button>
          </form>
        }
      >
        {report.length === 0 ? (
          <p className="text-sm text-slate-500">No decisions in {m}.</p>
        ) : (
          <table className="min-w-full">
            <thead>
              <tr>
                {['Type', 'Approved', 'Rejected', 'Escalated', 'By WhatsApp link', 'Avg hours', 'By approver'].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.map((r) => (
                <tr key={r.approvalType} className="border-t border-slate-100">
                  <td className={td}>{r.approvalType}</td>
                  <td className={td}>{r.approved}</td>
                  <td className={td}>{r.rejected}</td>
                  <td className={td}>{r.escalated}</td>
                  <td className={td}>{r.viaLink}</td>
                  <td className={td}>{r.avgHours ?? '–'}</td>
                  <td className={td}>{Object.entries(r.byApprover).map(([k, v]) => `${k}: ${v}`).join(', ') || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {canAct && (
        <Card title="Send something for approval">
          <form action={submitApprovalAction} className="grid gap-2 md:grid-cols-6">
            <Back to={here} />
            <select name="approvalType" aria-label="Type" className={field} defaultValue="PO">
              {['PO', 'PAYMENT_PLAN', 'REASSIGNMENT', 'CREDIT_OVER_LIMIT', 'SOCIAL_POST', 'CAPEX', 'OTHER'].map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            <input name="title" required placeholder="What (e.g. PO to Avirup, 3 MT flats)" className={`${field} md:col-span-2`} />
            <input name="party" placeholder="Party" className={field} />
            {money ? <input name="amount" placeholder="Value Rs" className={field} /> : <span />}
            <button className={btn}>Send</button>
            <textarea name="detail" placeholder="Details" className={`${field} md:col-span-6`} rows={2} />
          </form>
        </Card>
      )}
    </div>
  );
}
