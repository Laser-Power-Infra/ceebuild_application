import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { listMailCandidates, orderMailJobAlert } from '@/modules/orderMails/server/sync';
import { confirmMailForm, dismissMailForm } from '@/app/actions/orderMailSync';
import { Screen, PageHead, Card, Tbl, Chip } from '@/components/hub/ui';
import { BackButton } from '@/components/hub/BackButton';
import { Msg } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Mails to confirm · Ceebuild' };
export const dynamic = 'force-dynamic';

const dmy = (iso: string | null) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '–');

/**
 * Orders › Mails to confirm (rule 232, Puja 11-12-2026): mail threads that may belong to an order but not clearly –
 * several orders fit, or only words (utility / place / item) and no PO / MC / docket no. Confirm a candidate, choose
 * any order by PO no., or mark "Not an order mail" (reason; never raised again). Every decision is in edit_logs; a
 * confirmed thread's attachments are filed on the order. List total = Home tile "Mails to confirm".
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ v?: string; msg?: string }> }) {
  const role = await pageRequires('orders.view');
  const edit = can(role, 'orders.edit');
  const sp = await searchParams;
  const view = sp.v === 'decided' ? 'DECIDED' : 'PENDING';
  const [{ ready, rows }, alert] = await Promise.all([listMailCandidates(view), orderMailJobAlert().catch(() => null)]);
  const field = 'rounded border border-slate-300 px-2 py-1 text-xs';
  const back = `/orders/mails-to-confirm${view === 'DECIDED' ? '?v=decided' : ''}`;
  return (
    <Screen>
      <BackButton fallback="/orders" />
      <PageHead eyebrow="Orders" title={<>Mails to confirm · {ready ? rows.length : '–'}{view === 'DECIDED' ? ' (decided)' : ''}</>} />
      <Msg msg={sp.msg} />
      {alert && <p className="mb-2 rounded bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">{alert}</p>}
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <Link href="/orders/mails-to-confirm" className={`rounded-full border px-3 py-1 ${view === 'PENDING' ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>To confirm</Link>
        <Link href="/orders/mails-to-confirm?v=decided" className={`rounded-full border px-3 py-1 ${view === 'DECIDED' ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>Decided (last 500)</Link>
      </div>
      {!ready ? (
        <p className="text-xs text-amber-800">Not loaded – migration 20261219100000_order_mail_sync is not applied yet (set up by the app on its next start). Threads naming a PO / MC / docket no. are still linked to their order.</p>
      ) : (
        <Card>
          <Tbl
            head={view === 'PENDING' ? ['Mail', 'Why not linked', 'Candidate orders', 'Choose order / not an order mail'] : ['Mail', 'Decision', 'By / when']}
            empty={view === 'PENDING' ? 'Nothing to confirm – every mail was linked to its order by rule.' : 'No decision yet.'}
            rows={rows.map((r) =>
              view === 'PENDING'
                ? [
                    <div key="m" className="max-w-md text-xs">
                      <a className="lnk font-semibold" href={r.link} target="_blank" rel="noreferrer">{r.subject || '(no subject)'}</a>
                      <div className="text-slate-600">{r.sender ?? '–'} · {dmy(r.lastDate)}{r.msgCount ? ` · ${r.msgCount} mail(s)` : ''}</div>
                      {r.fileNames && <div className="text-slate-500">Files: {r.fileNames}</div>}
                    </div>,
                    <span key="w" className="text-xs">{r.why ?? '–'}</span>,
                    <div key="c" className="flex flex-col gap-1">
                      {r.candidates.length ? (
                        r.candidates.map((c) => (
                          <form key={c.orderId} action={confirmMailForm} className="flex flex-wrap items-center gap-1 text-xs">
                            <input type="hidden" name="_back" value={back} />
                            <input type="hidden" name="id" value={r.id} />
                            <input type="hidden" name="orderId" value={c.orderId} />
                            <Link className="lnk font-semibold" href={`/orders/${c.orderId}`}>PO {c.poNumber}</Link>
                            {c.client && <span className="text-slate-600">{c.client}</span>}
                            <Chip s={c.strong ? 'green' : 'amber'}>{c.score}</Chip>
                            <span className="text-slate-500">{c.reasons}</span>
                            {edit && <button className="rounded bg-green-600 px-2 py-0.5 font-semibold text-white">Confirm</button>}
                          </form>
                        ))
                      ) : (
                        <span className="text-xs text-slate-500">No open order fits.</span>
                      )}
                    </div>,
                    edit ? (
                      <div key="a" className="flex flex-col gap-2">
                        <form action={confirmMailForm} className="flex flex-wrap gap-1">
                          <input type="hidden" name="_back" value={back} />
                          <input type="hidden" name="id" value={r.id} />
                          <input name="poNumber" placeholder="PO no. of the order" className={`${field} w-40`} />
                          <input name="note" placeholder="Note (optional)" className={`${field} w-36`} />
                          <button className="rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white">Choose order</button>
                        </form>
                        <form action={dismissMailForm} className="flex flex-wrap gap-1">
                          <input type="hidden" name="_back" value={back} />
                          <input type="hidden" name="id" value={r.id} />
                          <input name="reason" placeholder="Why not an order mail" className={`${field} w-48`} />
                          <button className="rounded bg-slate-600 px-2 py-1 text-xs font-semibold text-white">Not an order mail</button>
                        </form>
                      </div>
                    ) : (
                      <span key="a" className="text-xs text-slate-500">Orders editors decide.</span>
                    ),
                  ]
                : [
                    <div key="m" className="max-w-md text-xs">
                      <a className="lnk font-semibold" href={r.link} target="_blank" rel="noreferrer">{r.subject || '(no subject)'}</a>
                      <div className="text-slate-600">{r.sender ?? '–'} · {dmy(r.lastDate)}</div>
                    </div>,
                    <span key="d" className="text-xs">
                      {r.status === 'CONFIRMED' ? (
                        <>
                          Linked to {r.orderId ? <Link className="lnk" href={`/orders/${r.orderId}`}>PO {r.poNumber ?? r.orderId}</Link> : 'an order'}
                        </>
                      ) : (
                        'Not an order mail'
                      )}
                      {r.decisionNote ? ` – ${r.decisionNote}` : ''}
                    </span>,
                    <span key="b" className="text-xs">{r.decidedByName ?? '–'} · {dmy(r.decidedAt)}</span>,
                  ],
            )}
          />
        </Card>
      )}
      <p className="mt-2 text-xs text-slate-500">
        A thread is linked by itself only when it names one order&apos;s PO no. / MC no. / docket no. / order ref and no other order comes close (settings MAIL_MATCH_* on Admin › Settings). Words alone (KESCo, Kanpur, APDCL, Badarpur, fencing …) never link a mail – they list it here with the orders that fit. A thread removed from an order by hand is never added back to that order by a rule.
      </p>
    </Screen>
  );
}
