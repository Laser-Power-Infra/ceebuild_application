import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { listRolling, type RollingRowView } from '@/modules/purchase/server/rolling';
import { rmVendors } from '@/modules/stores/server/inward';
import { saveRollingForm, rollingFixForm } from '@/app/actions/rolling';
import { btn, btnGrey, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';
import { FLAG_TEXT, dmy, weekOf } from '@/lib/rm/rolling';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';

export const metadata = { title: 'Rolling, delivery & unloading plan · Purchase' };
export const dynamic = 'force-dynamic';

/**
 * Rolling, delivery & unloading plan (Puja 08-12-2026). Purchase enters the mill's expected rolling of the RM orders
 * already placed (supplier + section). The orders waiting on that section get RM expected = arrival and earliest start =
 * arrival + 1 day; the production forecast and the ready-for-inspection date follow. When the RM comes in on RM inward
 * the row is marked received and draft cards are made for approval. ?f=week (Home tile) / ?f=delayed filter the list.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string; f?: string; edit?: string; from?: string; all?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'purchase.edit');
  const [d, vendors] = await Promise.all([listRolling({ all: sp.all === '1' }), rmVendors()]);
  const w = weekOf(d.today);
  const list = d.rows.filter((r) => (sp.f === 'week' ? r.status === 'PLANNED' && r.arrival <= w.to : sp.f === 'delayed' ? r.flag === 'DELAYED_AMBER' || r.flag === 'DELAYED_RED' : true));
  const editing = sp.edit ? d.rows.find((r) => String(r.id) === sp.edit && r.status === 'PLANNED') : undefined;
  const aanchal = vendors.find((v) => /^aanchal/i.test(v.name));
  const back = sp.from && sp.from.startsWith('/') && !sp.from.startsWith('//') ? sp.from : null;
  const here = `/purchase/rolling${sp.f ? `?f=${sp.f}` : ''}`;
  const filterLabel = sp.f === 'week' ? `RM due this week (to ${dmy(w.to)})` : sp.f === 'delayed' ? 'Rolling delayed' : null;
  return (
    <Screen>
      <PageHead
        eyebrow="Purchase · Purchase orders"
        title="Rolling, delivery & unloading plan"
        action={back ? <Link className="secondary" href={back}>← Back</Link> : <Link className="secondary" href="/purchase/home">Purchase home</Link>}
      />
      <Msg msg={sp.msg} />
      {!d.ready && <p className="small" style={{ color: 'var(--bad)' }}>Not set up yet: the migration 20261213090000_rm_rolling_plan has to be applied (set up by the app on its next start).</p>}
      {d.ready && edit && (
        <Card title={editing ? `Change: ${editing.section} from ${editing.vendor}` : 'Add the mill plan'} icon="purchase">
          <form action={saveRollingForm} className="flex flex-wrap items-end gap-2 text-sm">
            <input type="hidden" name="_back" value={here} />
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <label className="flex flex-col">
              Supplier
              <select name="vendorId" className={field} defaultValue={String(editing?.vendorId ?? aanchal?.id ?? '')} required>
                <option value="">choose</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col">
              Section & size
              <input name="section" className={`${field} w-40`} placeholder="Flat 50x8" defaultValue={editing?.section ?? ''} required />
            </label>
            <label className="flex flex-col">
              Rolling date
              <input type="date" name="rolling" className={field} defaultValue={editing?.rolling ?? ''} required />
            </label>
            <label className="flex flex-col">
              Dispatch (expected)
              <input type="date" name="dispatch" className={field} defaultValue={editing?.dispatch ?? ''} />
            </label>
            <label className="flex flex-col">
              Delivery / arrival
              <input type="date" name="arrival" className={field} defaultValue={editing?.arrival ?? ''} />
            </label>
            <label className="flex flex-col">
              Unloading
              <input type="date" name="unloading" className={field} defaultValue={editing?.unloading ?? ''} />
            </label>
            <label className="flex flex-col">
              Unloading plan
              <input name="unloadingNote" className={`${field} w-40`} placeholder="crane / bay / vehicle" defaultValue={editing?.unloadingNote ?? ''} />
            </label>
            <label className="flex flex-col">
              Qty MT
              <input name="qtyMt" type="number" step="0.001" min="0" className={`${field} w-24`} defaultValue={editing?.qtyMt ?? ''} />
            </label>
            <label className="flex flex-col">
              Note
              <input name="note" className={`${field} w-48`} defaultValue={editing?.note ?? ''} />
            </label>
            <button className={btn}>{editing ? 'Save change' : 'Add'}</button>
            {editing && (
              <Link className={btnGrey} href={here}>
                Cancel
              </Link>
            )}
          </form>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            Blank dates fill themselves: dispatch = rolling + {d.settings.dispatchDays} day(s); arrival = rolling + the supplier&apos;s transit days (else {d.settings.transitDays}); unloading = arrival. The indents waiting on this section get RM expected = arrival and earliest start = the day after unloading.
          </p>
        </Card>
      )}
      {d.ready && (
        <Card
          title={`${filterLabel ? `${filterLabel} · ` : ''}${list.length} row(s)`}
          icon="purchase"
          right={
            <span className="flex gap-3 small">
              <Lnk href="/purchase/rolling">All open</Lnk>
              <Lnk href="/purchase/rolling?f=week">Due this week</Lnk>
              <Lnk href="/purchase/rolling?f=delayed">Delayed</Lnk>
              <Lnk href="/purchase/rolling?all=1">With received / cancelled</Lnk>
            </span>
          }
        >
          <Tbl
            head={['Supplier', 'Section', 'Rolling', 'Dispatch', 'Delivery / arrival', 'Unloading', 'Qty MT', 'Indents waiting (RM expected · earliest start)', 'Status', '']}
            rows={list.map((r) => row(r, edit, here))}
            empty={filterLabel ? `Nothing ${filterLabel.toLowerCase()}.` : 'No rolling plan yet. Add the mill plan above.'}
          />
        </Card>
      )}
    </Screen>
  );
}

function row(r: RollingRowView, edit: boolean, here: string) {
  const chip = r.flag === 'DELAYED_RED' ? 'red' : r.flag === 'DELAYED_AMBER' ? 'amber' : r.flag === 'ON_PLAN' ? 'green' : 'grey';
  return [
    r.vendor,
    <b key="s">{r.section}</b>,
    dmy(r.rolling),
    dmy(r.dispatch),
    dmy(r.arrival),
    <span key="u">
      {dmy(r.unloading)}
      {r.unloadingNote ? <div className="small muted">{r.unloadingNote}</div> : null}
    </span>,
    r.qtyMt ?? (r.openKg != null ? <span key="q" className="muted" title="open balance of the linked lines">{(r.openKg / 1000).toFixed(1)}</span> : '–'),
    r.status !== 'PLANNED' ? (
      <span key="o" className="muted small">{r.statusReason ?? '–'}</span>
    ) : r.indents.length ? (
      <span key="o" className="small">
        {r.indents.map((o) => (
          <div key={o.indentNo}>
            <Lnk href={indentRegisterHref(o.indentNo)}>{o.indentNo}</Lnk> · {o.balanceBars} bars{o.balanceKg != null ? ` (${(o.balanceKg / 1000).toFixed(1)} MT)` : ''}
          </div>
        ))}
        <div className="muted">RM expected {dmy(r.arrival)} · earliest start {dmy(r.earliestStart)}</div>
      </span>
    ) : (
      <span key="o" className="small" style={{ color: 'var(--warn, #b45309)' }}>No open PO line of this supplier for this section – place / record the order first.</span>
    ),
    <span key="st" className="flex flex-col gap-1">
      <Chip s={chip}>{FLAG_TEXT[r.flag]}</Chip>
      {r.status === 'PLANNED' && r.statusReason ? <span className="small muted">{r.statusReason}</span> : null}
    </span>,
    edit && r.status === 'PLANNED' ? (
      <span key="f" className="flex flex-col gap-1 small">
        <Lnk href={`/purchase/rolling?edit=${r.id}`}>Change</Lnk>
        <form action={rollingFixForm} className="flex gap-1">
          <input type="hidden" name="_back" value={here} />
          <input type="hidden" name="id" value={r.id} />
          <input type="hidden" name="action" value="NEW_DATE" />
          <input type="date" name="date" className={`${field} w-32`} required />
          <input name="reason" className={`${field} w-24`} placeholder="why" />
          <button className={btnGrey}>New date</button>
        </form>
        <form action={rollingFixForm} className="flex gap-1">
          <input type="hidden" name="_back" value={here} />
          <input type="hidden" name="id" value={r.id} />
          <input type="hidden" name="action" value="RECEIVED" />
          <button className={btnGrey}>Mark received</button>
        </form>
        <form action={rollingFixForm} className="flex gap-1">
          <input type="hidden" name="_back" value={here} />
          <input type="hidden" name="id" value={r.id} />
          <input type="hidden" name="action" value="CANCEL" />
          <input name="reason" className={`${field} w-24`} placeholder="reason" required />
          <button className={btnGrey}>Cancel</button>
        </form>
      </span>
    ) : (
      ''
    ),
  ];
}
