import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { REWORK_COST_HEADS, REWORK_KINDS, type ReworkKind } from '@/lib/stores/trace';
import { clientReturns, ncrsForRework, orderChoices, reworkTab } from '@/modules/rework/server/items';
import { todayIst } from '@/modules/stores/server/common';
import { addReworkCostForm, addReworkItemForm, approveReworkForm, deleteReworkCostForm, deleteReworkItemForm, setReworkStatusForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, Msg, Tabs } from '@/modules/stores/ui/kit';
import { DrawingLink, StatusPill, TemplateHeader, TemplateTable } from '@/components/ui/templateF';
import { fmtRs } from '@/lib/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { AddEntryDialog } from '@/components/hub/AddEntryDialog';
import { StagePicker } from '@/modules/factory/ui/StagePicker';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';

const S = FACTORY_SCREENS['SAT-06'];
/** List names as in the UI template SAT-06. */
const TEMPLATE_LIST: Record<ReworkKind, string> = { REASSIGN_MODIFY: 'Reassign-modify', INTERNAL_NCR: 'Internal NCR rework', CLIENT_RETURN: 'Client return' };

export const metadata = { title: 'Rework · Ceebuild' };
export const dynamic = 'force-dynamic';

// Rework tab (Puja 01-12-2026, spec 7B): reassign · modify, internal NCR, client return; the rework cost is booked
// to the order (order cost progress / profit). Client returns keep their rework ORDER (order page "New rework").

export default async function Page_({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'production.edit');
  // User 04-12-2026: no account figures on factory screens. Rework cost (09-12-2026): Admin / Management / Office see
  // the cost column and book the cost to the order here; Factory logins still see no money.
  const office = isAdminRole(role) || hasAnyRole(role, ['User', 'Execution']);
  const money = office && can(role, 'money.view');
  const admin = isAdminRole(role);
  const tab = (REWORK_KINDS as readonly string[]).includes(sp.tab ?? '') ? (sp.tab as ReworkKind) : 'REASSIGN_MODIFY';
  const back = `/factory/rework?tab=${tab}`;
  const [data, orders, ncrs, returns] = await Promise.all([reworkTab(tab, money), orderChoices(), tab === 'INTERNAL_NCR' ? ncrsForRework() : Promise.resolve([]), tab === 'CLIENT_RETURN' ? clientReturns() : Promise.resolve([])]);
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <TemplateHeader screen="SAT-06" title={S.title} sub="Three lists: Reassign-modify, Internal NCR rework, Client return – the rework cost is booked to the order" help={S.help} />
      {/* Puja 06-12-2026: Rework is a stage of the one Stage entry screen. */}
      <StagePicker active="rework" />
      <Tabs base="/factory/rework" active={tab} tabs={REWORK_KINDS.map((k) => [k, TEMPLATE_LIST[k]])} />
      <Msg msg={sp.msg} />
      {tab === 'CLIENT_RETURN' && (
        <Card title="Client return rework orders (Rs 0 billing, cost to the parent order)">
          <TemplateTable
            exportName="client-return-rework-orders"
            maxHeight="40vh"
            columns={[
              { key: 'ref', label: 'Rework order' },
              { key: 'parent', label: 'Parent order' },
              { key: 'reason', label: 'Reason' },
              { key: 'status', label: 'Status', filter: true },
              { key: 'kg', label: 'Kg', align: 'right' },
            ]}
            rows={returns.map((r) => ({
              id: r.id,
              values: { ref: r.reworkNo, parent: r.parent, reason: r.reason, status: r.status.replace(/_/g, ' '), kg: r.totalWtKg === null ? null : Number(r.totalWtKg) },
              cells: {
                ref: <Link className="text-blue-700 underline" href={factoryOrderHref(r.orderId)}>{r.reworkNo}</Link>,
                status: <StatusPill status={r.status.replace(/_/g, ' ')} />,
              },
            }))}
          />
          <p className="mt-1 text-xs text-slate-600">A new client return is raised from the parent order page (Rework). Book in-house work on it below.</p>
        </Card>
      )}
      {edit && (
        // User 04-12-2026: every Production entry sub-screen adds its entry in a pop-up.
        <div>
        <AddEntryDialog title={`New ${TEMPLATE_LIST[tab].toLowerCase()} item`} label={`+ Add entry – ${TEMPLATE_LIST[tab].toLowerCase()}`}>
          <form action={addReworkItemForm} className="flex flex-wrap gap-2">
            <Back to={back} />
            <input type="hidden" name="kind" value={tab} />
            {tab === 'INTERNAL_NCR' && (
              <select name="ncrId" className={`${field} w-72`} defaultValue="">
                <option value="">NCR (disposition rework)</option>
                {ncrs.map((n) => <option key={n.id} value={n.id}>{n.ncrNo} · {n.markNo ?? ''} · {n.defect.slice(0, 40)}</option>)}
              </select>
            )}
            {tab === 'CLIENT_RETURN' ? (
              <select name="reworkOrderId" className={`${field} w-56`} required defaultValue="">
                <option value="">Rework order</option>
                {returns.map((r) => <option key={r.id} value={r.id}>{r.reworkNo}</option>)}
              </select>
            ) : (
              <select name="orderId" className={field} defaultValue="">
                <option value="">Order bearing the cost</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
              </select>
            )}
            {tab === 'REASSIGN_MODIFY' && (
              <select name="toOrderId" className={field} defaultValue="">
                <option value="">Reassign to order (optional)</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
              </select>
            )}
            <input name="markNo" placeholder="Mark" className={`${field} w-24`} />
            <input name="pieces" type="number" min={0} placeholder="Pcs" className={`${field} w-20`} />
            <input name="weightKg" type="number" step="0.001" placeholder="Kg" className={`${field} w-24`} />
            <input name="description" placeholder="What is to be done" className={`${field} w-80`} required />
            <button className={btn}>Add</button>
          </form>
        </AddEntryDialog>
        </div>
      )}
      <section className="rounded border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold uppercase text-slate-700">{TEMPLATE_LIST[tab]}</h2>
        <TemplateTable
          exportName={`rework-${tab.toLowerCase()}`}
          money={money}
          searchPlaceholder="Search ref, order, mark, reason"
          kgKey="kg"
          rsKey="cost"
          rootLabel={TEMPLATE_LIST[tab]}
          tiles={[
            { key: 'OPEN', label: 'Open', tone: 'due' },
            { key: 'IN_PROGRESS', label: 'In progress', tone: 'info' },
            { key: 'DONE', label: 'Done', tone: 'ok' },
            { key: 'AWAITING', label: 'Awaiting Puja', tone: 'due' },
          ]}
          columns={[
            { key: 'ref', label: 'Ref' },
            { key: 'order', label: 'Order', filter: true },
            { key: 'mark', label: 'Mark' },
            { key: 'reason', label: 'Reason' },
            { key: 'qty', label: 'Qty', align: 'right' },
            { key: 'kg', label: 'Kg', align: 'right' },
            { key: 'action', label: 'Action' },
            { key: 'cost', label: 'Cost to order', align: 'right', money: true },
            { key: 'status', label: 'Status', filter: true },
          ]}
          actionLabel="Update"
          rows={data.items.map((i) => {
            const awaiting = !!i.toOrderId && !i.approvedByName;
            return {
              id: i.id,
              tags: [i.status, ...(awaiting ? ['AWAITING'] : [])],
              tone: awaiting ? ('due' as const) : undefined,
              values: {
                ref: i.itemNo,
                order: i.order,
                mark: i.markNo ?? '',
                reason: i.reason ?? '',
                qty: i.pieces ?? null,
                kg: i.weightKg,
                action: i.description,
                cost: i.total,
                status: i.status.replace(/_/g, ' '),
              },
              cells: {
                ref: (
                  <>
                    <b>{i.itemNo}</b>
                    <div className="text-xs text-slate-500">{i.createdByName}</div>
                  </>
                ),
                order: (
                  <>
                    <Link className="text-blue-700 hover:underline" href={factoryOrderHref(i.orderId)}>{i.order}</Link>
                    {i.toOrder ? <div className="text-xs">→ {i.toOrder} {i.approvedByName ? `(approved ${i.approvedByName})` : <span className="text-amber-700">(awaiting Puja)</span>}</div> : null}
                  </>
                ),
                mark: i.markNo ? (
                  <span className="flex flex-col">
                    {i.markNo}
                    <DrawingLink orderId={i.orderId} mark={i.markNo} />
                  </span>
                ) : (
                  '–'
                ),
                status: <StatusPill status={i.status.replace(/_/g, ' ')} tone={i.status === 'DONE' ? 'ok' : i.status === 'CANCELLED' ? 'neutral' : i.status === 'IN_PROGRESS' ? 'info' : 'due'} />,
                cost: (
                  <>
                    {i.costs.map((c) => (
                      <div key={c.id} className="flex items-center justify-end gap-1 text-xs">
                        {c.date} {c.head} {fmtRs(c.amount)} {c.note ?? ''}
                        {office && (
                          <form action={deleteReworkCostForm}>
                            <Back to={back} />
                            <input type="hidden" name="costId" value={c.id} />
                            <button className="text-red-700 underline" title="Remove this cost">x</button>
                          </form>
                        )}
                      </div>
                    ))}
                    <div className="font-semibold">{fmtRs(i.total ?? 0)}</div>
                    {office && (
                      <form action={addReworkCostForm} className="mt-1 flex flex-wrap justify-end gap-1">
                        <Back to={back} />
                        <input type="hidden" name="itemId" value={i.id} />
                        <select name="head" className={field}>{REWORK_COST_HEADS.map((h) => <option key={h} value={h}>{h}</option>)}</select>
                        <input name="date" type="date" defaultValue={todayIst()} className={field} />
                        <input name="amount" type="number" step="0.01" placeholder="Rs" className={`${field} w-24`} />
                        <input name="note" placeholder="Note" className={`${field} w-28`} />
                        <button className={btnGrey}>Book</button>
                      </form>
                    )}
                  </>
                ),
              },
              action: (
                <div className="flex flex-col items-end gap-1">
                  {edit && (
                    <form action={setReworkStatusForm} className="flex gap-1">
                      <Back to={back} />
                      <input type="hidden" name="itemId" value={i.id} />
                      <select name="status" defaultValue={i.status} className={field}>
                        {/* Reassignment not yet approved: In progress / Done are refused by the server (items.ts). */}
                        {['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'].map((st) => <option key={st} value={st} disabled={awaiting && (st === 'IN_PROGRESS' || st === 'DONE')}>{st.replace('_', ' ')}{awaiting && (st === 'IN_PROGRESS' || st === 'DONE') ? ' (after Puja approves)' : ''}</option>)}
                      </select>
                      <button className={btnGrey}>Set</button>
                    </form>
                  )}
                  {awaiting && !admin && <span className="text-xs text-amber-800">Reassignment to {i.toOrder} waits for Puja – work starts after approval.</span>}
                  {admin && awaiting && (
                    <form action={approveReworkForm}>
                      <Back to={back} />
                      <input type="hidden" name="itemId" value={i.id} />
                      <button className={btn}>Approve reassignment</button>
                    </form>
                  )}
                  {(isAdminRole(role) || hasAnyRole(role, ['User'])) && (
                    <form action={deleteReworkItemForm}>
                      <Back to={back} />
                      <input type="hidden" name="itemId" value={i.id} />
                      <button className="text-xs text-red-700 underline">remove</button>
                    </form>
                  )}
                </div>
              ),
            };
          })}
        />
      </section>
      {money && data.byOrder.length > 0 && <p className="text-sm">Rework cost by order: {data.byOrder.map((o) => `${o.order} ${fmtRs(o.amount)}`).join(' · ')}</p>}
    </div>
  );
}
