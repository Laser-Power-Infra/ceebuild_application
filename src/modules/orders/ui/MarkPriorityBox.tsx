import { markKey, MAX_MARK_PRIORITY, PRIORITY_STAGES, stagePriorityLabel } from '@/lib/planning/markPriority';
import { MARK_PRIORITY_MIGRATION, orderMarkPriorityView } from '@/modules/production/server/markPriority';
import { markPriorityFormAction } from '@/app/actions/markPriority';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';

const field = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px 6px', fontSize: 13 } as const;
const btn = { border: '1px solid #c2410c', color: '#c2410c', background: '#fff', borderRadius: 6, padding: '2px 8px', fontSize: 13 } as const;
const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');

/**
 * Mark priority (backlog 3.9, Puja 09-12-2026): Admin gives a mark priority 1 (highest) … 5, for all stages or one stage,
 * with a reason; "Priority 1 for the marks of this inspection call / offer" does it for every mark offered to the client.
 * The daily plan / cutting optimizer, Stage entry lists, the machine plan, galvanising OUT, the inspection call, packing and
 * dispatch lists take P1 marks first; the order's own priority (High / Normal / Low, Admin's else the forecast) comes next
 * (one rule: stagePriority / sortStageRows in src/lib/planning/stagePriority.ts).
 */
export async function MarkPriorityBox({ orderId, canEdit, ok, err }: { orderId: number; canEdit: boolean; ok?: string | null; err?: string | null }) {
  const v = await orderMarkPriorityView(orderId).catch(() => null);
  if (!v || (!v.marks.length && !v.rows.length && !ok && !err)) return null;
  const byMark = new Map<string, typeof v.rows>();
  for (const r of v.rows) byMark.set(markKey(r.markNo), [...(byMark.get(markKey(r.markNo)) ?? []), r]);
  const listId = `mp-marks-${orderId}`;
  return (
    <details id="mark-priority" open={!!(ok || err || v.rows.length)} style={{ border: '1px solid #fed7aa', background: '#fff7ed', borderRadius: 10, padding: 12, margin: '12px 0' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
        Mark priority · {byMark.size} mark(s) with a priority{v.rows.some((r) => r.priority === 1) ? ` · ${new Set(v.rows.filter((r) => r.priority === 1).map((r) => markKey(r.markNo))).size} at P1` : ''}
      </summary>
      {ok && <p className="small" style={{ color: '#047857' }}>{ok}</p>}
      {err && <p className="small" style={{ color: '#b91c1c' }}>{err}</p>}
      {!v.ready && <p className="small" style={{ color: '#b45309' }}>Apply migration {MARK_PRIORITY_MIGRATION} first (set up by the app on its next start).</p>}
      <p className="small muted" style={{ margin: '4px 0 8px' }}>
        P1 marks are planned, cut and listed first on every stage – Daily plan, Stage entry (cutting, holing, notching, bending, welding, marking), Machine plan, Galvanising OUT, the new inspection call, packing and dispatch lists – with a red P1 badge. The order of a list is: the mark&apos;s priority for that stage, else its priority for all stages, else the order priority set by Admin (High / Normal / Low), else the order priority from the delivery forecast. Marks offered to the client in the first supply get P1 for all stages. Bars still nest for least wastage: priority decides which pieces go first, the left-over of each bar is filled across orders.
      </p>
      {byMark.size > 0 && (
        <table style={{ fontSize: 13, marginBottom: 8 }}>
          <thead>
            <tr>
              {['Mark', 'Priority', 'Stage', 'Reason', 'Set by', ...(canEdit ? [''] : [])].map((h) => (
                <th key={h} style={{ textAlign: 'left', paddingRight: 10 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {v.rows.map((r) => (
              <tr key={`${r.markNo}|${r.stage ?? ''}`}>
                <td style={{ paddingRight: 10 }}><b>{r.markNo}</b></td>
                <td style={{ paddingRight: 10 }}><PriorityBadge p={r.priority} /></td>
                <td style={{ paddingRight: 10 }}>{stagePriorityLabel(r.stage)}</td>
                <td style={{ paddingRight: 10 }}>{r.reason ?? '–'}</td>
                <td style={{ paddingRight: 10 }} className="small muted">{r.setByName ?? '–'} {dmy(r.setAt)}</td>
                {canEdit && (
                  <td>
                    <form action={markPriorityFormAction}>
                      <input type="hidden" name="orderId" value={orderId} />
                      <input type="hidden" name="markNo" value={r.markNo} />
                      <input type="hidden" name="stage" value={r.stage ?? ''} />
                      <input type="hidden" name="priority" value="" />
                      <button type="submit" className="small" style={{ ...btn, borderColor: '#cbd5e1', color: '#334155' }}>Clear</button>
                    </form>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canEdit && v.ready && (
        <>
          <form action={markPriorityFormAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <input type="hidden" name="orderId" value={orderId} />
            <span className="small">Set:</span>
            <input name="markNo" list={listId} required placeholder="mark" style={{ ...field, width: 110 }} />
            <datalist id={listId}>
              {v.marks.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <select name="priority" defaultValue="1" style={field}>
              {Array.from({ length: MAX_MARK_PRIORITY }, (_, i) => i + 1).map((p) => (
                <option key={p} value={p}>P{p}{p === 1 ? ' (first)' : ''}</option>
              ))}
              <option value="">Clear</option>
            </select>
            <select name="stage" defaultValue="" style={field}>
              <option value="">All stages</option>
              {PRIORITY_STAGES.map((s) => (
                <option key={s.key} value={s.key}>{s.label}</option>
              ))}
            </select>
            <input name="reason" placeholder="reason (e.g. offered to the client)" style={{ ...field, minWidth: 220 }} />
            <button type="submit" style={btn}>Save</button>
          </form>
          {v.calls.length > 0 && (
            <form action={markPriorityFormAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 6 }}>
              <input type="hidden" name="orderId" value={orderId} />
              <input type="hidden" name="op" value="call" />
              <span className="small">Inspection call / offer:</span>
              <select name="callId" required defaultValue={v.calls[0].id} style={field}>
                {v.calls.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} · {c.marks.length} mark(s)
                  </option>
                ))}
              </select>
              <input name="reason" placeholder="reason (default: offered to the client – call no.)" style={{ ...field, minWidth: 240 }} />
              <button type="submit" style={btn}>Priority 1 for the marks of this inspection call / offer</button>
            </form>
          )}
        </>
      )}
    </details>
  );
}
