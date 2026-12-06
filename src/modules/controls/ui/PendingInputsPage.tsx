import { isAdminRole } from '@/lib/auth/session';
import { hasAnyRole } from '@/lib/auth/session';
import { listPendingInputs } from '../server/pendingInputs';
import { lastRemindedByOwner } from '../server/pendingReminder';
import { PI_STATUS_LABEL, type PiStatus } from '@/lib/controls/pendingInputs';
import { pendingInputRemindersAction, postPendingInputAction, removePendingInputAction, savePendingInputAction } from '@/app/actions/controls';
import { Back, Badge, btn, btnOutline, Card, field, Flash, fmtDt, PageHead, type Tone } from './kit';
import { TemplateTable } from '@/components/ui/template/TemplateTable';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { pendingInputTone } from '@/lib/ui/officeTemplates';
import { filterLine } from '@/lib/ui/drillFilter';

const TONE: Record<string, Tone> = { OPEN: 'amber', ANSWERED: 'blue', ACCEPTED: 'green', RETURNED: 'red' };

/** Home › Pending inputs: 26 lines awaited from management / staff (sent 01-12 23:28). */
export async function PendingInputsPage({ role, status, mine, msg, err }: { role: string; status?: string; mine?: string | null; msg?: string; err?: string }) {
  const st = status && ['OPEN', 'ANSWERED', 'ACCEPTED', 'RETURNED', 'ALL', 'OVERDUE'].includes(status) ? status : 'ALL';
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const [all, reminded] = await Promise.all([listPendingInputs({ status: 'ALL' }), lastRemindedByOwner()]);
  const byStatus = st === 'ALL' ? all : st === 'OVERDUE' ? all.filter((p) => pendingInputTone(p, today) === 'red') : all.filter((p) => p.status === st);
  // "Mine": lines whose owner is the signed-in person (first name match, e.g. "Satya" ↔ "Satya Nayak").
  const isMine = (owner: string | null) => {
    if (!mine || !owner) return false;
    const a = owner.toLowerCase();
    const b = mine.toLowerCase();
    return a === b || a.split(/\s+/)[0] === b.split(/\s+/)[0];
  };
  const rows = mine ? byStatus.filter((p) => isMine(p.ownerName)) : byStatus;
  const isAdmin = isAdminRole(role);
  const canPost = hasAnyRole(role, ['Admin', 'User', 'Production', 'Execution', 'QC']);
  const here = `/home/pending-inputs${status ? `?status=${st}` : ''}`;
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Pending inputs">
        One line per missing detail / decision / action / awaited reply. Inputs the app is waiting for (approval limits, tolerances, norms, accounts, data…). Puja sets the owner and due date; the owner answers in the thread (comment + attachment);
        Puja accepts or returns the answer. Reminders: one WhatsApp / mail per owner listing all their open lines with age and a link (scheduler job &quot;pending-inputs-reminder&quot;; send time, minimum age, repeat days and
        escalation to the manager in Admin › Settings, PENDING_REMIND_*; off until switched on). An accepted value updates the linked setting.
      </PageHead>
      <Flash msg={msg} err={err} />
      <TemplateTiles
        page="Pending inputs"
        active={st}
        tiles={[
          { key: 'ALL', label: 'All', count: all.length, tone: 'grey', href: '/home/pending-inputs?status=ALL' },
          ...(['OPEN', 'ANSWERED', 'RETURNED', 'ACCEPTED'] as const).map((k) => ({
            key: k,
            label: PI_STATUS_LABEL[k],
            count: all.filter((p) => p.status === k).length,
            tone: (k === 'ACCEPTED' ? 'green' : k === 'RETURNED' ? 'red' : k === 'ANSWERED' ? 'blue' : 'amber') as 'green' | 'red' | 'blue' | 'amber',
            href: `/home/pending-inputs?status=${k}`,
          })),
          { key: 'OVERDUE', label: 'Overdue', count: all.filter((p) => pendingInputTone(p, today) === 'red').length, tone: 'red', href: '/home/pending-inputs?status=OVERDUE' },
        ]}
      />
      {st !== 'ALL' && (
        <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Breadcrumb">
          <a href="/home/pending-inputs" className={btnOutline}>
            ← Back
          </a>
          <b className="text-slate-800">{filterLine({ tile: st === 'OVERDUE' ? 'Overdue' : PI_STATUS_LABEL[st as PiStatus], n: byStatus.length, noun: ['line', 'lines'], filter: st === 'OVERDUE' ? 'open lines past their due date' : 'pending inputs with this status' })}</b>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {mine ? (
          <a href={`/home/pending-inputs?status=${st}`} className={btnOutline}>
            Mine ({rows.length}) – show everyone&apos;s
          </a>
        ) : (
          <a href={`/home/pending-inputs?status=${st}&mine=1`} className={btnOutline}>
            Show only mine
          </a>
        )}
      </div>
      {isAdmin && (
        <div className="flex justify-end">
          <form action={pendingInputRemindersAction}>
            <Back to={here} />
            <button className={btnOutline}>Run reminders now (all due owners)</button>
          </form>
        </div>
      )}
      <TemplateTable
        exportName="pending_inputs"
        empty="No lines (migration not applied yet, or none with this status)."
        actionLabel="Accept / Return"
        columns={[
          { key: 'no', label: '#', align: 'right' },
          { key: 'type', label: 'Type', filter: 'select' },
          { key: 'question', label: 'Question' },
          { key: 'needed', label: 'Needed for', filter: 'select' },
          { key: 'owner', label: 'Owner (set by Puja)', filter: 'select' },
          { key: 'due', label: 'Due' },
          { key: 'status', label: 'Status', filter: 'select' },
          { key: 'thread', label: 'Comment + attachment thread', sort: false },
        ]}
        rows={rows.map((p) => ({
          key: String(p.id),
          id: `pi-${p.id}`,
          tone: pendingInputTone(p, today),
          values: {
            no: p.lineNo,
            type: p.category,
            question: `${p.title}${p.detail ? ` – ${p.detail}` : ''}`,
            needed: [p.specRef, p.settingLabel].filter(Boolean).join(' · '),
            owner: p.ownerName,
            due: p.dueDate,
            status: PI_STATUS_LABEL[p.status as PiStatus] ?? p.status,
            thread: p.comments.map((c) => `${c.byName ?? ''}: ${c.body ?? ''}`).join(' | '),
          },
          cells: {
            question: (
              <div className="max-w-sm">
                <div className="font-medium text-slate-900">{p.title}</div>
                {p.detail && <div className="text-[11px] text-slate-600">{p.detail}</div>}
                {p.settingLabel && (
                  <div className="mt-0.5 text-[11px] text-indigo-700">
                    Linked setting: {p.settingLabel}
                    {p.appliedAt && <span className="text-slate-500"> – applied {fmtDt(p.appliedAt)} by {p.appliedByName ?? '–'}</span>}
                  </div>
                )}
              </div>
            ),
            owner: (
              <div className="min-w-32">
                <b>{p.ownerName ?? 'to be set by Puja'}</b>
                {p.ownerContact && <div className="text-[11px] text-slate-500">{p.ownerContact}</div>}
                <div className="text-[11px] text-slate-400">
                  Reminders: {p.reminderCount}
                  {p.lastReminderAt ? ` (last ${fmtDt(p.lastReminderAt)})` : ''}
                </div>
                {p.ownerName && reminded[p.ownerName] && (
                  <div className="text-[11px] text-slate-500" title={reminded[p.ownerName].detail ?? ''}>
                    Last reminded: {fmtDt(reminded[p.ownerName].at)} – {reminded[p.ownerName].status.replace('_', ' ').toLowerCase()}
                  </div>
                )}
                {isAdmin && p.ownerName && (p.status === 'OPEN' || p.status === 'RETURNED') && (
                  <form action={pendingInputRemindersAction} className="mt-1">
                    <Back to={`${here}#pi-${p.id}`} />
                    <input type="hidden" name="ownerName" value={p.ownerName} />
                    <button className="text-[11px] text-blue-700 underline">Remind now</button>
                  </form>
                )}
                {isAdmin && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[11px] text-blue-700">Set owner / due</summary>
                    <form action={savePendingInputAction} className="mt-1 flex w-56 flex-col gap-1">
                      <Back to={`${here}#pi-${p.id}`} />
                      <input type="hidden" name="id" value={p.id} />
                      <input name="ownerName" defaultValue={p.ownerName ?? ''} placeholder="Owner" aria-label="Owner" className={field} />
                      <input name="ownerContact" defaultValue={p.ownerContact ?? ''} placeholder="Mobile / e-mail" aria-label="Owner contact" className={field} />
                      <input name="dueDate" type="date" defaultValue={p.dueDate ?? ''} aria-label="Due date" className={field} />
                      <input name="title" defaultValue={p.title} aria-label="Question" className={field} />
                      <input name="settingKey" defaultValue={p.settingKey ?? ''} placeholder="Linked setting key (optional)" aria-label="Linked setting key" className={field} />
                      <button className={btnOutline}>Save owner / due</button>
                    </form>
                  </details>
                )}
              </div>
            ),
            due: <span className={pendingInputTone(p, today) === 'red' ? 'font-semibold text-rose-700' : ''}>{p.dueDate ?? '–'}</span>,
            status: (
              <span className="flex flex-col items-start gap-1">
                <Badge tone={TONE[p.status] ?? 'slate'}>{PI_STATUS_LABEL[p.status as PiStatus] ?? p.status}</Badge>
                {pendingInputTone(p, today) === 'red' && <Badge tone="red">overdue</Badge>}
              </span>
            ),
            thread: (
              <div className="min-w-64 max-w-md">
                <ul className="mb-1 flex flex-col gap-1">
                  {p.comments.map((c) => (
                    <li key={c.id} className="rounded-md bg-slate-50 px-2 py-1 text-xs">
                      <span className="font-semibold text-slate-800">{c.byName ?? '–'}</span> <span className="text-slate-400">{fmtDt(c.createdAt)}</span>{' '}
                      {c.kind !== 'COMMENT' && <Badge tone={c.kind === 'ACCEPT' ? 'green' : c.kind === 'RETURN' ? 'red' : c.kind === 'ANSWER' ? 'blue' : 'slate'}>{c.kind.toLowerCase()}</Badge>}
                      {c.body && <div className="whitespace-pre-wrap text-slate-700">{c.body}</div>}
                      {c.fileKey && (
                        <a className="text-blue-700 hover:underline" href={`/api/attachments/${encodeURIComponent(c.fileKey)}`} target="_blank" rel="noreferrer">
                          Attachment: {c.fileName ?? 'file'}
                        </a>
                      )}
                    </li>
                  ))}
                  {p.comments.length === 0 && <li className="text-xs text-slate-400">No comments yet.</li>}
                </ul>
                {canPost && (
                  <form action={postPendingInputAction} className="flex flex-col gap-1">
                    <Back to={`${here}#pi-${p.id}`} />
                    <input type="hidden" name="id" value={p.id} />
                    <textarea name="body" rows={2} placeholder="Comment / answer" aria-label="Comment" className={field} />
                    <div className="flex flex-wrap items-center gap-1">
                      <input type="file" name="file" aria-label="Attachment" className="max-w-44 text-xs" />
                      <button name="action" value="COMMENT" className={btnOutline}>
                        Comment
                      </button>
                      <button name="action" value="ANSWER" className={btn}>
                        Submit answer
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ),
          },
          action: isAdmin ? (
            <div className="flex min-w-40 flex-col gap-1">
              <form action={postPendingInputAction} className="flex flex-col gap-1">
                <Back to={`${here}#pi-${p.id}`} />
                <input type="hidden" name="id" value={p.id} />
                <input name="body" placeholder="Remark (needed to return)" aria-label="Remark" className={field} />
                {p.settingKey && p.status !== 'ACCEPTED' && (
                  <textarea name="value" rows={2} defaultValue={p.lastAnswer ?? ''} placeholder="Value for the linked setting" aria-label="Value for the linked setting" className={field} />
                )}
                <div className="flex gap-1">
                  <button name="action" value="ACCEPT" className={btn}>
                    Accept
                  </button>
                  <button name="action" value="RETURN" className={btnOutline}>
                    Return
                  </button>
                </div>
              </form>
              <form action={removePendingInputAction}>
                <Back to={here} />
                <input type="hidden" name="id" value={p.id} />
                <button className="text-[11px] text-rose-700 hover:underline">Remove line</button>
              </form>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400">Puja accepts / returns</span>
          ),
        }))}
      />
      {isAdmin && (
        <Card title="Add a line">
          <form action={savePendingInputAction} className="grid gap-2 md:grid-cols-5">
            <Back to={here} />
            <input name="title" required placeholder="Input awaited" className={`${field} md:col-span-2`} />
            <input name="ownerName" placeholder="Owner" className={field} />
            <input name="dueDate" type="date" aria-label="Due date" className={field} />
            <button className={btn}>Add</button>
            <input name="detail" placeholder="Detail" className={`${field} md:col-span-5`} />
          </form>
        </Card>
      )}
    </div>
  );
}
