import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { prisma } from '@/lib/prisma';
import { lateEntryLines } from '@/modules/exceptions/server/lateEntry';
import { requestLateEntryForm } from '@/app/actions/exceptions';
import { ENTRY_MAX_BACK_DAYS, SHIFT_CODES, entryMinDate } from '@/lib/planning/entryDetails';
import { Screen, PageHead, Card, Tbl, Chip } from '@/components/hub/ui';
import { BackButton } from '@/components/hub/BackButton';
import { Msg } from '@/modules/stores/ui/kit';
import { maskOrderRefs } from '@/lib/orders/worksOrder';

export const metadata = { title: 'Late entry (older than 60 days) · Ceebuild' };
export const dynamic = 'force-dynamic';

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * Late production entry (management 11-12-2026): a stage entry dated more than 60 days back is sent as a request with
 * a reason and proof (kanta slip / challan / invoice); Puja approves or rejects in Exceptions to clear; approved = it
 * posts through the normal entry, tagged "Late entry".
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ card?: string; msg?: string }> }) {
  const role = await pageRequires('production.view');
  const edit = can(role, 'production.edit');
  const sp = await searchParams;
  const card = sp.card ? await lateEntryLines(sp.card) : null;
  const latest = entryMinDate(istToday(), ENTRY_MAX_BACK_DAYS + 1);
  const [machines, mine] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } }),
    prisma.approvalRequest.findMany({ where: { type: 'LATE_ENTRY' }, orderBy: { id: 'desc' }, take: 30 }),
  ]);
  const field = 'rounded border border-slate-300 px-2 py-1 text-sm';
  const back = `/production/late-entry${card ? `?card=${encodeURIComponent(card.cardNo)}` : ''}`;
  return (
    <Screen>
      <BackButton fallback="/receive?home=production" />
      <PageHead eyebrow="Stage entry" title="Late entry – older than 60 days" />
      <Msg msg={sp.msg} />
      <Card title="1. Card">
        <form action="/production/late-entry" className="flex flex-wrap gap-2">
          <input name="card" defaultValue={sp.card ?? ''} placeholder="Card no. (PC-…)" className={field} required />
          <button className="rounded bg-slate-700 px-3 py-1 text-sm font-semibold text-white">Show lines</button>
        </form>
        {card && !card.found && <p className="mt-2 text-sm text-rose-700">Card {card.cardNo} not found.</p>}
      </Card>
      {card?.found && (
        <Card title={`2. Entry on ${card.cardNo} – sent to Puja with the proof`}>
          {!edit ? (
            <p className="text-sm text-slate-600">View only – the Factory login sends late entries.</p>
          ) : (
            <form action={requestLateEntryForm} encType="multipart/form-data" className="grid gap-2 text-sm">
              <input type="hidden" name="_back" value={back} />
              <label>Order · mark <select name="cardLineId" required className={`${field} block w-full`}>{card.lines.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
              <div className="flex flex-wrap gap-2">
                <label>Stage <select name="operation" required className={`${field} block`}>{card.ops.map((o) => <option key={o.operation} value={o.operation}>{o.operation.toLowerCase()}</option>)}</select></label>
                <label>Machine <select name="machineId" className={`${field} block`} defaultValue=""><option value="">card&apos;s machine</option>{machines.map((m) => <option key={m.id} value={m.id}>{m.code} ({m.operation.toLowerCase()})</option>)}</select></label>
                <label>Pcs done <input name="qty" type="number" min={1} required className={`${field} block w-24`} /></label>
                <label>Production date <input name="date" type="date" max={latest} required className={`${field} block`} /></label>
                <label>Shift <select name="shift" className={`${field} block`}>{SHIFT_CODES.map((s) => <option key={s}>{s}</option>)}</select></label>
                <label>Operator <input name="operatorName" className={`${field} block w-40`} /></label>
              </div>
              <label>Reason (why it was not entered in time) <input name="reason" required minLength={5} className={`${field} block w-full`} /></label>
              <div className="flex flex-wrap items-end gap-2">
                <label>Proof <select name="proofKind" required defaultValue="" className={`${field} block`}><option value="" disabled>–</option><option value="KANTA_SLIP">Kanta slip</option><option value="CHALLAN">Challan</option><option value="INVOICE">Invoice</option></select></label>
                <label>Proof file (photo / PDF) <input name="file" type="file" accept="image/*,application/pdf" required className="block text-sm" /></label>
              </div>
              <button className="w-fit rounded bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white">Send to Puja</button>
              <p className="text-xs text-slate-500">Dates within {ENTRY_MAX_BACK_DAYS} days are entered on Stage entry directly. Approved = booked like a normal entry with the tag &quot;Late entry&quot;; legacy imports are not affected.</p>
            </form>
          )}
        </Card>
      )}
      <Card title="Late entry requests">
        <Tbl
          head={['#', 'Entry', 'Reason', 'By', 'Status']}
          empty="No late entry asked yet."
          rows={mine.map((r) => [
            r.id,
            // Rule 241: the stored summary names the PO – shown with the works order no. instead.
            <span key="s" className="text-xs">{maskOrderRefs(r.summary, { poNumber: (r.payload as { poNumber?: string } | null)?.poNumber }, r.orderId) /* party-ok: the PO is replaced by the WO no. */}</span>,
            <span key="r" className="text-xs">{r.reason}</span>,
            <span key="b" className="text-xs">{r.requestedByName} · {r.requestedAt.toISOString().slice(0, 10)}</span>,
            <span key="t" className="text-xs">
              <Chip s={r.status === 'APPROVED' ? 'green' : r.status === 'REJECTED' ? 'red' : 'amber'}>{r.status === 'PENDING' ? 'With Puja' : r.status.toLowerCase()}</Chip>
              {r.remark ? <div>{r.remark}</div> : null}
              {r.result ? <div className="text-slate-500">{r.result}</div> : null}
            </span>,
          ])}
        />
        <p className="mt-2 text-xs"><Link className="lnk" href="/home/exceptions?k=LATE_ENTRY">Exceptions to clear (Admin) →</Link></p>
      </Card>
    </Screen>
  );
}
