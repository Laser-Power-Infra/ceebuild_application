import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { REWORK_COST_HEADS, REWORK_KIND_LABEL, REWORK_KINDS, type ReworkKind } from '@/lib/stores/trace';
import { clientReturns, ncrsForRework, orderChoices, reworkTab } from '@/modules/rework/server/items';
import { todayIst } from '@/modules/stores/server/common';
import { addReworkCostForm, addReworkItemForm, approveReworkForm, deleteReworkCostForm, deleteReworkItemForm, setReworkStatusForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, Msg, Page, Table, Tabs, td } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Rework · Ceebuild' };
export const dynamic = 'force-dynamic';

// Rework tab (Puja 01-12-2026, spec 7B): reassign · modify, internal NCR, client return; the rework cost is booked
// to the order (order cost progress / profit). Client returns keep their rework ORDER (order page "New rework").

export default async function Page_({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'production.edit');
  const money = can(role, 'money.view');
  const office = role === 'Admin' || role === 'User';
  const admin = role === 'Admin';
  const tab = (REWORK_KINDS as readonly string[]).includes(sp.tab ?? '') ? (sp.tab as ReworkKind) : 'REASSIGN_MODIFY';
  const back = `/production/rework?tab=${tab}`;
  const [data, orders, ncrs, returns] = await Promise.all([reworkTab(tab, money), orderChoices(), tab === 'INTERNAL_NCR' ? ncrsForRework() : Promise.resolve([]), tab === 'CLIENT_RETURN' ? clientReturns() : Promise.resolve([])]);
  return (
    <Page title="Rework" sub="Reassign · modify · internal NCR · client return – rework cost booked to the order">
      <Tabs base="/production/rework" active={tab} tabs={REWORK_KINDS.map((k) => [k, REWORK_KIND_LABEL[k]])} />
      <Msg msg={sp.msg} />
      {tab === 'CLIENT_RETURN' && (
        <Card title="Client return rework orders (Rs 0 billing, cost to the parent order)">
          <Table head={['Rework order', 'Parent order', 'Reason', 'Status', 'Kg']} min={700}>
            {returns.map((r) => (
              <tr key={r.id}>
                <td className={td}><Link className="text-blue-700 underline" href={`/orders/${r.order.id}`}>{r.reworkNo}</Link></td>
                <td className={td}>{r.parentOrder.poNumber}</td>
                <td className={td}>{r.reason}</td>
                <td className={td}>{r.status.replace(/_/g, ' ')}</td>
                <td className={td}>{r.totalWtKg === null ? '–' : Number(r.totalWtKg)}</td>
              </tr>
            ))}
          </Table>
          <p className="mt-1 text-xs text-slate-600">A new client return is raised from the parent order page (Rework). Book in-house work on it below.</p>
        </Card>
      )}
      {edit && (
        <Card title={`New ${REWORK_KIND_LABEL[tab].toLowerCase()} item`}>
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
                {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}</option>)}
              </select>
            )}
            {tab === 'REASSIGN_MODIFY' && (
              <select name="toOrderId" className={field} defaultValue="">
                <option value="">Reassign to order (optional)</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}</option>)}
              </select>
            )}
            <input name="markNo" placeholder="Mark" className={`${field} w-24`} />
            <input name="pieces" type="number" min={0} placeholder="Pcs" className={`${field} w-20`} />
            <input name="weightKg" type="number" step="0.001" placeholder="Kg" className={`${field} w-24`} />
            <input name="description" placeholder="What is to be done" className={`${field} w-80`} required />
            <button className={btn}>Add</button>
          </form>
        </Card>
      )}
      <Table head={['Item', 'Order', 'Mark / pcs / kg', 'What', 'Status', ...(money ? ['Cost to order'] : []), '']} min={1100}>
        {data.items.map((i) => (
          <tr key={i.id}>
            <td className={td}><b>{i.itemNo}</b><div className="text-xs text-slate-500">{i.createdByName}</div></td>
            <td className={td}>{i.poNumber}{i.toPoNumber ? <div className="text-xs">→ {i.toPoNumber} {i.approvedByName ? `(approved ${i.approvedByName})` : <span className="text-amber-700">(awaiting Puja)</span>}</div> : null}</td>
            <td className={td}>{i.markNo ?? '–'} · {i.pieces ?? '–'} pcs · {i.weightKg ?? '–'} kg</td>
            <td className={td}>{i.description}</td>
            <td className={td}>
              {edit ? (
                <form action={setReworkStatusForm} className="flex gap-1">
                  <Back to={back} />
                  <input type="hidden" name="itemId" value={i.id} />
                  <select name="status" defaultValue={i.status} className={field}>
                    {['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                  </select>
                  <button className={btnGrey}>Set</button>
                </form>
              ) : (
                i.status
              )}
              {admin && i.toOrderId && !i.approvedByName && (
                <form action={approveReworkForm} className="mt-1">
                  <Back to={back} />
                  <input type="hidden" name="itemId" value={i.id} />
                  <button className={btn}>Approve reassignment</button>
                </form>
              )}
            </td>
            {money && (
              <td className={td}>
                {i.costs.map((c) => (
                  <div key={c.id} className="flex items-center gap-1 text-xs">
                    {c.date} {c.head} Rs {c.amount} {c.note ?? ''}
                    {office && (
                      <form action={deleteReworkCostForm}>
                        <Back to={back} />
                        <input type="hidden" name="costId" value={c.id} />
                        <button className="text-red-700 underline">x</button>
                      </form>
                    )}
                  </div>
                ))}
                <div className="font-semibold">Rs {i.total ?? 0}</div>
                {office && (
                  <form action={addReworkCostForm} className="mt-1 flex flex-wrap gap-1">
                    <Back to={back} />
                    <input type="hidden" name="itemId" value={i.id} />
                    <select name="head" className={field}>{REWORK_COST_HEADS.map((h) => <option key={h} value={h}>{h}</option>)}</select>
                    <input name="date" type="date" defaultValue={todayIst()} className={field} />
                    <input name="amount" type="number" step="0.01" placeholder="Rs" className={`${field} w-24`} />
                    <input name="note" placeholder="Note" className={`${field} w-28`} />
                    <button className={btnGrey}>Book</button>
                  </form>
                )}
              </td>
            )}
            <td className={td}>
              {office && (
                <form action={deleteReworkItemForm}>
                  <Back to={back} />
                  <input type="hidden" name="itemId" value={i.id} />
                  <button className="text-xs text-red-700 underline">remove</button>
                </form>
              )}
            </td>
          </tr>
        ))}
      </Table>
      {money && data.byOrder.length > 0 && <p className="text-sm">Rework cost by order: {data.byOrder.map((o) => `${o.poNumber} Rs ${o.amount}`).join(' · ')}</p>}
    </Page>
  );
}
