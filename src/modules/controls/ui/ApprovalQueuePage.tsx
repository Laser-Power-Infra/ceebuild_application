import { approvalsReport, loadApprovalQueue, poSplittingCheck } from '../server/approvalQueue';
import { decideQueueAction, makeLinkAction, submitApprovalAction } from '@/app/actions/controls';
import { Back, Badge, btn, btnOutline, Card, field, Flash, fmtDt, fmtRs, PageHead, td, th } from './kit';

const lastMonth = () => {
  const d = new Date(Date.now() + 5.5 * 3600000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

/** Home › Approval queue: every pending approval in the app, routed by the approval matrix. */
export async function ApprovalQueuePage({ role, money, month, msg, err }: { role: string; money: boolean; month?: string; msg?: string; err?: string }) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : lastMonth();
  const [q, split, report] = await Promise.all([loadApprovalQueue(), poSplittingCheck().catch(() => null), approvalsReport(m).catch(() => [])]);
  const here = `/home/approvals${month ? `?month=${m}` : ''}`;
  const isAdmin = role === 'Admin';
  const canAct = role === 'Admin' || role === 'User';
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Approval queue">
        One list of everything waiting for approval: Production requests, BOM checks, manual prices, held offers, unlock requests, maker-checker changes and approvals sent by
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
      <Card title={`Pending (${q.items.length})`}>
        {q.items.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing waiting for approval.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr>
                  <th className={th}>Type</th>
                  <th className={th}>What</th>
                  <th className={th}>Order / party</th>
                  {money && <th className={`${th} text-right`}>Value</th>}
                  <th className={th}>Asked by / when</th>
                  <th className={th}>Approver</th>
                  <th className={th}>Decide</th>
                </tr>
              </thead>
              <tbody>
                {q.items.map((i) => (
                  <tr key={i.key} className={`border-t border-slate-100 ${i.escalated ? 'bg-amber-50/60' : ''}`}>
                    <td className={td}>
                      <div className="font-medium text-slate-800">{i.sourceLabel}</div>
                      <div className="text-[11px] text-slate-400">{i.approvalType}</div>
                    </td>
                    <td className={`${td} max-w-md`}>
                      <a href={i.href} className="font-medium text-blue-700 hover:underline">
                        {i.title}
                      </a>
                      <div className="text-slate-600">{i.detail}</div>
                    </td>
                    <td className={td}>
                      {i.orderId ? <a className="text-blue-700 hover:underline" href={`/orders/${i.orderId}`}>{i.order ?? `Order #${i.orderId}`}</a> : (i.order ?? '–')}
                      {i.party && <div className="text-slate-500">{i.party}</div>}
                    </td>
                    {money && <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{fmtRs(i.amount)}</td>}
                    <td className={td}>
                      {i.requestedBy ?? '–'}
                      <div className="text-slate-400">{fmtDt(i.requestedAt)}</div>
                      <div className="text-slate-400">{i.waitedHours} h waiting</div>
                    </td>
                    <td className={td}>
                      <div className="font-medium">{i.approver ?? '–'}</div>
                      {i.escalated && <Badge tone="amber">{i.escalatedWhy ?? 'Escalated'}</Badge>}
                      {i.limitNote && <div className="text-[11px] text-amber-700">{i.limitNote}</div>}
                    </td>
                    <td className={td}>
                      {i.decidable && canAct ? (
                        <form action={decideQueueAction} className="flex min-w-56 flex-col gap-1">
                          <Back to={here} />
                          <input type="hidden" name="key" value={i.key} />
                          <input name="remark" aria-label="Remark" placeholder="Remark (needed to reject)" className={field} />
                          <div className="flex gap-1">
                            <button name="decision" value="APPROVE" className={btn}>
                              Approve
                            </button>
                            <button name="decision" value="REJECT" className={btnOutline}>
                              Reject / send back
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
                          <button className="text-[11px] text-blue-700 hover:underline">WhatsApp link</button>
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
