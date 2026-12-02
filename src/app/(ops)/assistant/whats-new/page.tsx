import { releaseNotes } from '@/modules/assistant/server/feedback';
import { FEEDBACK_TYPE_LABEL, type FeedbackType } from '@/lib/assistant/feedback';
import { fmtTime } from '@/lib/assistant/types';
import { Card } from '@/modules/rm/ui/parts';

export const metadata = { title: "What's new · Ceebuild" };
export const dynamic = 'force-dynamic';

/** Release notes: developer-feedback items released (Ask Ceebuild › Report / suggest → Admin → backlog). */
export default async function Page() {
  const notes = await releaseNotes().catch(() => []);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">What&apos;s new</h1>
        <p className="text-xs text-slate-500">Changes released from your reports and suggestions (Ask Ceebuild › Report / suggest).</p>
      </div>
      <Card title={`Release notes (${notes.length})`}>
        {!notes.length ? (
          <p className="text-sm text-slate-500">Nothing released yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {notes.map((n) => (
              <li key={n.id} className="border-b border-slate-100 pb-1">
                <b>{n.title}</b>{' '}
                <span className="text-xs text-slate-500">
                  · {FEEDBACK_TYPE_LABEL[n.type as FeedbackType] ?? n.type} · {n.module} · released {fmtTime(n.releasedAt)} · asked by {n.reportedBy ?? '–'}
                </span>
                <p className="whitespace-pre-wrap text-slate-700">{n.note}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
