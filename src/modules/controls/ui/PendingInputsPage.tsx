import { listPendingInputs } from '../server/pendingInputs';
import { PI_STATUS_LABEL, type PiStatus } from '@/lib/controls/pendingInputs';
import { pendingInputRemindersAction, postPendingInputAction, removePendingInputAction, savePendingInputAction } from '@/app/actions/controls';
import { Back, Badge, btn, btnOutline, Card, field, Flash, fmtDt, PageHead, type Tone } from './kit';

const TONE: Record<string, Tone> = { OPEN: 'amber', ANSWERED: 'blue', ACCEPTED: 'green', RETURNED: 'red' };

/** Home › Pending inputs: 26 lines awaited from management / staff (sent 01-12 23:28). */
export async function PendingInputsPage({ role, status, msg, err }: { role: string; status?: string; msg?: string; err?: string }) {
  const st = status && ['OPEN', 'ANSWERED', 'ACCEPTED', 'RETURNED', 'ALL'].includes(status) ? status : 'ALL';
  const rows = await listPendingInputs({ status: st });
  const isAdmin = role === 'Admin';
  const canPost = ['Admin', 'User', 'Production'].includes(role);
  const here = `/home/pending-inputs${status ? `?status=${st}` : ''}`;
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Pending inputs">
        Inputs the app is waiting for (approval limits, tolerances, norms, accounts, data…). Puja sets the owner and due date; the owner answers in the thread (comment + attachment);
        Puja accepts or returns the answer. Reminders go to owners of overdue lines (n8n daily; WhatsApp only when switched on in the approval matrix settings).
      </PageHead>
      <Flash msg={msg} err={err} />
      <div className="flex flex-wrap items-center gap-2">
        {['ALL', 'OPEN', 'ANSWERED', 'RETURNED', 'ACCEPTED'].map((s) => (
          <a key={s} href={`/home/pending-inputs?status=${s}`} className={s === st ? btn : btnOutline}>
            {s === 'ALL' ? 'All' : PI_STATUS_LABEL[s as PiStatus]}
          </a>
        ))}
        <div className="flex-1" />
        {isAdmin && (
          <form action={pendingInputRemindersAction}>
            <Back to={here} />
            <button className={btnOutline}>Send due reminders now</button>
          </form>
        )}
      </div>
      {rows.length === 0 && <p className="text-sm text-slate-500">No lines (migration not applied yet, or none with this status).</p>}
      {rows.map((p) => {
        const overdue = !!p.dueDate && p.dueDate < today && (p.status === 'OPEN' || p.status === 'RETURNED');
        return (
          <Card
            key={p.id}
            id={`pi-${p.id}`}
            title={
              <span>
                #{p.lineNo} {p.title} <Badge tone={TONE[p.status] ?? 'slate'}>{PI_STATUS_LABEL[p.status as PiStatus] ?? p.status}</Badge> {overdue && <Badge tone="red">overdue</Badge>}
              </span>
            }
            actions={<span className="text-[11px] text-slate-400">{p.specRef}{p.category ? ` · ${p.category}` : ''}</span>}
          >
            {p.detail && <p className="mb-2 text-xs text-slate-600">{p.detail}</p>}
            <div className="mb-3 text-xs text-slate-700">
              Owner: <b>{p.ownerName ?? 'to be set by Puja'}</b>
              {p.ownerContact ? ` (${p.ownerContact})` : ''} · Due: {p.dueDate ?? '–'} · Reminders: {p.reminderCount}
              {p.lastReminderAt ? ` (last ${fmtDt(p.lastReminderAt)})` : ''}
            </div>
            {isAdmin && (
              <form action={savePendingInputAction} className="mb-3 grid gap-2 md:grid-cols-5">
                <Back to={`${here}#pi-${p.id}`} />
                <input type="hidden" name="id" value={p.id} />
                <input name="ownerName" defaultValue={p.ownerName ?? ''} placeholder="Owner" aria-label="Owner" className={field} />
                <input name="ownerContact" defaultValue={p.ownerContact ?? ''} placeholder="Mobile / e-mail" aria-label="Owner contact" className={field} />
                <input name="dueDate" type="date" defaultValue={p.dueDate ?? ''} aria-label="Due date" className={field} />
                <input name="title" defaultValue={p.title} aria-label="Title" className={field} />
                <button className={btnOutline}>Save owner / due</button>
              </form>
            )}
            <ul className="mb-3 flex flex-col gap-1">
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
              <form action={postPendingInputAction} className="flex flex-col gap-2">
                <Back to={`${here}#pi-${p.id}`} />
                <input type="hidden" name="id" value={p.id} />
                <textarea name="body" rows={2} placeholder="Comment / answer" aria-label="Comment" className={field} />
                <div className="flex flex-wrap items-center gap-2">
                  <input type="file" name="file" aria-label="Attachment" className="text-xs" />
                  <button name="action" value="COMMENT" className={btnOutline}>
                    Comment
                  </button>
                  <button name="action" value="ANSWER" className={btn}>
                    Submit answer
                  </button>
                  {isAdmin && (
                    <>
                      <button name="action" value="ACCEPT" className={btn}>
                        Accept
                      </button>
                      <button name="action" value="RETURN" className={btnOutline}>
                        Return
                      </button>
                    </>
                  )}
                </div>
              </form>
            )}
            {isAdmin && (
              <form action={removePendingInputAction} className="mt-2 text-right">
                <Back to={here} />
                <input type="hidden" name="id" value={p.id} />
                <button className="text-[11px] text-rose-700 hover:underline">Remove line</button>
              </form>
            )}
          </Card>
        );
      })}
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
