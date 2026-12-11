import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { exceptionsToClear } from '@/modules/exceptions/server/list';
import { EXCEPTION_KINDS, EXCEPTION_LABELS } from '@/lib/exceptions/rules';
import { decideExceptionForm } from '@/app/actions/exceptions';
import { Screen, PageHead, Card, Tbl, Chip } from '@/components/hub/ui';
import { BackButton } from '@/components/hub/BackButton';
import { Msg } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Exceptions to clear · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Home › Exceptions to clear (management 11-12-2026, HO / Admin): every block of the five types that had no screen –
 * late entry, store-lot NABL report, supply hold, interim value, deleted stock entry. Requests are approved / rejected
 * here (remark needed to reject, all through approval_requests + edit_logs); the rest open their form.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ k?: string; msg?: string }> }) {
  const role = await pageRequires('overview.view');
  const admin = isAdminRole(role);
  const sp = await searchParams;
  const { rows: all, warnings } = await exceptionsToClear(role);
  const k = (EXCEPTION_KINDS as readonly string[]).includes(sp.k ?? '') ? sp.k : null;
  const rows = k ? all.filter((r) => r.kind === k) : all;
  const field = 'rounded border border-slate-300 px-2 py-1 text-xs';
  return (
    <Screen>
      <BackButton fallback="/home" />
      <PageHead eyebrow="Home" title={<>Exceptions to clear · {rows.length}{k ? ` (${EXCEPTION_LABELS[k as keyof typeof EXCEPTION_LABELS]})` : ''}</>} />
      <Msg msg={sp.msg} />
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <Link href="/home/exceptions" className={`rounded-full border px-3 py-1 ${!k ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>All · {all.length}</Link>
        {EXCEPTION_KINDS.map((x) => (
          <Link key={x} href={`/home/exceptions?k=${x}`} className={`rounded-full border px-3 py-1 ${k === x ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>
            {EXCEPTION_LABELS[x]} · {all.filter((r) => r.kind === x).length}
          </Link>
        ))}
      </div>
      {warnings.length > 0 && <p className="mb-2 text-xs text-amber-800">{warnings.join(' · ')} – those exceptions are not in the list (never counted as 0).</p>}
      <Card>
        <Tbl
          head={['Type', 'Order / lot', 'Reason', 'Raised by', 'Date', 'Resolve']}
          empty="Nothing to clear."
          rows={rows.map((r) => [
            <span key="t" className="text-xs font-semibold">{r.kindLabel}</span>,
            <span key="o" className="text-xs">
              {r.orderId ? <Link className="lnk" href={`/orders/${r.orderId}`}>{r.order}</Link> : null}
              <div>{r.lot}</div>
            </span>,
            <span key="r" className="text-xs">{r.reason}</span>,
            <span key="b" className="text-xs">{r.raisedBy ?? '–'}</span>,
            <span key="d" className="text-xs">{r.date ? r.date.split('-').reverse().join('-') : '–'}</span>,
            r.requestId ? (
              admin ? (
                <form key="f" action={decideExceptionForm} className="flex flex-col gap-1">
                  <input type="hidden" name="_back" value={`/home/exceptions${k ? `?k=${k}` : ''}`} />
                  <input type="hidden" name="requestId" value={r.requestId} />
                  <input name="remark" placeholder="Remark (needed to reject)" className={`${field} w-56`} />
                  <span className="flex gap-1">
                    <button name="decision" value="APPROVE" className="rounded bg-green-600 px-2 py-1 text-xs font-semibold text-white">Resolve – approve</button>
                    <button name="decision" value="REJECT" className="rounded bg-red-600 px-2 py-1 text-xs font-semibold text-white">Reject</button>
                  </span>
                  <Link className="lnk text-xs" href={r.href} target={r.href.startsWith('/api/') ? '_blank' : undefined}>{r.kind === 'LATE_ENTRY' ? 'Proof' : 'Details'} →</Link>
                </form>
              ) : (
                <Chip key="f" s="amber">Request #{r.requestId} – Admin decides</Chip>
              )
            ) : (
              <Link key="f" href={r.href} className="inline-flex rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white">Resolve →</Link>
            ),
          ])}
        />
      </Card>
      <p className="mt-2 text-xs text-slate-500">Every resolution is kept with who, when, reason and attachment (approval requests + audit log). Late entry: Puja approves – posts tagged &quot;Late entry&quot;. Supply hold: release on the order&apos;s Holds tab, HO approves. Store lot NABL: Mill TCs › Store lots. Interim values: Settings › Interim values. Deleted stock: Factory › Stock › Deleted.</p>
    </Screen>
  );
}
