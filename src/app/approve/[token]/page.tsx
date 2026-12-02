import { resolveToken } from '@/modules/controls/server/approvalQueue';
import { decideByTokenAction } from '@/app/actions/controls';
import { btn, btnOutline, field, fmtDt, fmtRs } from '@/modules/controls/ui/kit';

export const metadata = { title: 'Approve · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * One-tap approval from a WhatsApp link (no login): the random token in the link allows one decision on
 * one queue item for the named approver; it expires (approval_settings.token_ttl_hours) and is single-use.
 */
export default async function Page({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ r?: string }> }) {
  const { token } = await params;
  const { r } = await searchParams;
  const done = r?.startsWith('ok:') ? r.slice(3) : null;
  const failed = r?.startsWith('err:') ? r.slice(4) : null;
  const t = done ? null : await resolveToken(token).catch(() => ({ ok: false as const, error: 'Could not load the approval.' }));
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col gap-4 p-6">
      <h1 className="text-lg font-semibold text-slate-900">Ceebuild – approval</h1>
      {done && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">Done: {done}</p>}
      {failed && <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{failed}</p>}
      {t && !t.ok && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{t.error}</p>}
      {t && t.ok && !t.item && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">This approval is no longer pending.</p>}
      {t && t.ok && t.item && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <div className="text-xs text-slate-500">
            {t.item.sourceLabel} · for {t.approverName ?? 'the approver'}
          </div>
          <div className="mt-1 font-semibold text-slate-900">{t.item.title}</div>
          <div className="mt-1 text-slate-700">{t.item.detail}</div>
          {t.item.party && <div className="mt-1 text-slate-600">Party: {t.item.party}</div>}
          {t.item.amount !== null && <div className="mt-1 text-slate-600">Value: {fmtRs(t.item.amount)}</div>}
          <div className="mt-1 text-xs text-slate-400">
            Asked by {t.item.requestedBy ?? '–'}, {fmtDt(t.item.requestedAt)}
          </div>
          {t.item.decidable ? (
            <form action={decideByTokenAction} className="mt-3 flex flex-col gap-2">
              <input type="hidden" name="token" value={token} />
              <input name="remark" placeholder="Remark (needed to reject)" aria-label="Remark" className={field} />
              <div className="flex gap-2">
                <button name="decision" value="APPROVE" className={btn}>
                  Approve
                </button>
                <button name="decision" value="REJECT" className={btnOutline}>
                  Reject
                </button>
              </div>
            </form>
          ) : (
            <p className="mt-3 text-xs text-slate-600">This one is decided on its own screen – open the app: {t.item.href}</p>
          )}
        </section>
      )}
    </main>
  );
}
