import { Back, btn, btnGrey, Card, field, Table, td } from '@/modules/stores/ui/kit';
import { WIP_STAGES, stageLabel } from '@/lib/stores/wip';
import { markChoices, wipStock, listCounts, employeeIssues } from '@/modules/stores/server/wip';
import { storeItems } from '@/modules/stores/server/storesMaster';
import { orderChoices } from '@/modules/rework/server/items';
import { todayIst } from '@/modules/stores/server/common';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { decideCountForm, enterCountForm, receiveWipForm, syncIndentItemsForm } from '@/app/actions/stores';

// Stores additions (Puja 05-12-2026): semi-finished / finished product receipt with the stage completed and the work
// left; physical count confirmed by Satya; "Add items from all indents"; issues by employee code -> client orders.

const lbl = 'text-xs font-semibold text-slate-600';

export function SyncIndentItems({ back }: { back: string }) {
  return (
    <form action={syncIndentItemsForm} className="flex flex-wrap items-center gap-2">
      <Back to={back} />
      <button className={btnGrey}>Add items from all indents</button>
      <span className="text-xs text-slate-600">Every section / item of every indent made so far (RM bar indents, bought-out BOM lines, ERP indents) that is not yet in this master is added – RM sections as RM_SECTION in kg.</span>
    </form>
  );
}

export async function WipTab({ edit, back, orderId }: { edit: boolean; back: string; orderId: number | null }) {
  const [orders, rows, marks] = await Promise.all([orderChoices(), wipStock(), orderId ? markChoices(orderId) : Promise.resolve([])]);
  return (
    <>
      {edit && (
        <Card title="Receive semi-finished / finished product into the store">
          <form method="get" action="/factory/stores" className="mb-2 flex flex-wrap items-end gap-2">
            <input type="hidden" name="tab" value="wip" />
            <label className={lbl}>
              1. Order
              <select name="order" defaultValue={orderId ?? ''} className={`${field} block w-64`}>
                <option value="">Choose order</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
              </select>
            </label>
            <button className={btnGrey}>Show marks</button>
          </form>
          {orderId ? (
            <form action={receiveWipForm} className="space-y-2">
              <Back to={`${back}&order=${orderId}`} />
              <input type="hidden" name="orderId" value={orderId} />
              <div className="flex flex-wrap items-end gap-2">
                <label className={lbl}>
                  2. Type
                  <select name="itemKind" className={`${field} block`} defaultValue="SEMI_FINISHED">
                    <option value="SEMI_FINISHED">Semi-finished (work pending)</option>
                    <option value="FINISHED">Finished product</option>
                  </select>
                </label>
                <label className={lbl}>
                  Mark no.
                  <input name="markNo" list="wip-marks" className={`${field} block w-32`} required />
                  <datalist id="wip-marks">{marks.map((m) => <option key={m.markNo!} value={m.markNo!}>{[m.partNo, m.description ?? m.section].filter(Boolean).join(' · ')}</option>)}</datalist>
                </label>
                <label className={lbl}>Pieces<input name="pcs" type="number" min={1} step={1} className={`${field} block w-24`} required /></label>
                <label className={lbl}>kg (optional)<input name="kg" type="number" min={0} step="0.001" className={`${field} block w-24`} /></label>
                <label className={lbl}>Date<input name="date" type="date" defaultValue={todayIst()} className={`${field} block`} /></label>
                <label className={lbl}>Rack / bin<input name="location" className={`${field} block w-28`} /></label>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className={lbl}>
                  3. Stage completed till (semi-finished)
                  <select name="stageDone" className={`${field} block`} defaultValue="">
                    <option value="">–</option>
                    {WIP_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                </label>
              </div>
              <div className={lbl}>
                4. Work still to be done – tick the stages (none ticked = every stage after the one completed)
                <div className="mt-1 flex flex-wrap gap-3 font-normal">
                  {WIP_STAGES.map((s) => (
                    <label key={s.key} className="text-sm"><input type="checkbox" name={`left_${s.key}`} /> {s.label}</label>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className={lbl}>Work left in words (optional)<input name="workLeft" className={`${field} block w-96`} placeholder="e.g. 2 holes to drill, re-galvanising" /></label>
                <label className={lbl}>Remarks<input name="remarks" className={`${field} block w-64`} /></label>
                <button className={btn}>Receive into store</button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-slate-600">Choose the order first – its marks then show in the Mark no. list.</p>
          )}
        </Card>
      )}
      <Card title={`Semi-finished / finished stock in the store (${rows.length})`}>
        <Table head={['Order', 'Mark', 'Part no.', 'Type', 'Pcs in store', 'kg', 'Stage completed', 'Work left', 'Last receipt']}>
          {rows.map((r) => (
            <tr key={r.itemId}>
              <td className={td}>{r.orderId ? worksOrderNo(r.orderId) : '–'}</td>
              <td className={td}><b>{r.markNo ?? r.name}</b></td>
              <td className={td}>{r.partNo ?? '–'}</td>
              <td className={td}>{r.kind === 'FINISHED' ? 'Finished' : 'Semi-finished'}</td>
              <td className={td}>{r.balance}</td>
              <td className={td}>{r.kg ?? '–'}</td>
              <td className={td}>{r.kind === 'FINISHED' ? 'All done' : stageLabel(r.stageDone)}</td>
              <td className={td}>{r.kind === 'FINISHED' ? '–' : [r.stagesLeft.map(stageLabel).join(', '), r.workLeft].filter(Boolean).join(' · ') || '–'}</td>
              <td className={td}>{r.lastDate ?? '–'}</td>
            </tr>
          ))}
        </Table>
        {!rows.length && <p className="text-xs text-slate-600">Nothing yet.</p>}
        <p className="mt-2 text-xs text-slate-600">Issue them out from the Issue tab (against a card / machine / employee) when they go back to production or to dispatch.</p>
      </Card>
    </>
  );
}

export async function CountTab({ edit, confirm, back }: { edit: boolean; confirm: boolean; back: string }) {
  const [items, counts] = await Promise.all([storeItems(), listCounts()]);
  if (counts === null) return <p className="rounded bg-red-50 p-2 text-sm text-red-800">Stores tables missing – apply migration 20261207130000_stores_wip_counts on the server.</p>;
  return (
    <>
      {edit && (
        <form action={enterCountForm} className="flex flex-wrap items-end gap-2">
          <Back to={back} />
          <label className={lbl}>
            Item
            <select name="itemId" className={`${field} block w-72`} required defaultValue="">
              <option value="">Choose item</option>
              {items.map((i) => <option key={i.id} value={i.id}>{i.name} (book {i.balance} {i.uom})</option>)}
            </select>
          </label>
          <label className={lbl}>Physical qty<input name="physicalQty" type="number" step="0.001" min={0} className={`${field} block w-28`} required /></label>
          <label className={lbl}>Date<input name="date" type="date" defaultValue={todayIst()} className={`${field} block`} /></label>
          <label className={lbl}>Remarks<input name="remarks" className={`${field} block w-48`} /></label>
          <button className={btn}>Save count</button>
        </form>
      )}
      <Table head={['Date', 'Item', 'Book', 'Physical', 'Difference', 'Status', 'Counted by', confirm ? 'Tanmay' : '']}>
        {counts.map((c) => (
          <tr key={c.id}>
            <td className={td}>{c.date}</td>
            <td className={td}>{c.item}</td>
            <td className={td}>{c.book} {c.uom}</td>
            <td className={td}>{c.physical} {c.uom}</td>
            <td className={td}><b className={c.diff < 0 ? 'text-rose-700' : c.diff > 0 ? 'text-emerald-700' : ''}>{c.diff > 0 ? '+' : ''}{c.diff}</b></td>
            <td className={td}>{c.status}{c.confirmedBy ? ` · ${c.confirmedBy}` : ''}</td>
            <td className={td}>{c.by ?? ''}</td>
            <td className={td}>
              {confirm && c.status === 'ENTERED' ? (
                <form action={decideCountForm} className="flex gap-1">
                  <Back to={back} />
                  <input type="hidden" name="countId" value={c.id} />
                  <button className={btn} name="decision" value="confirm">Confirm</button>
                  <button className={btnGrey} name="decision" value="reject">Recount</button>
                </form>
              ) : null}
            </td>
          </tr>
        ))}
      </Table>
      <p className="text-xs text-slate-600">Tanmay&apos;s confirmation makes the book follow the floor (an adjustment of the difference, logged). Recount = the count is set aside.</p>
    </>
  );
}

export async function EmployeeIssues() {
  const rows = await employeeIssues();
  if (!rows?.length) return null;
  return (
    <Card title="Issues by employee code → orders (WO no.)">
      <Table head={['Date', 'Item', 'Qty', 'Employee', 'Orders worked on that day']}>
        {rows.map((r) => (
          <tr key={r.moveId}>
            <td className={td}>{r.date}</td>
            <td className={td}>{r.item}</td>
            <td className={td}>{r.qty} {r.uom}</td>
            <td className={td}>{r.empCode} {r.name ?? ''}</td>
            <td className={td}>{r.orders.length ? r.orders.join(', ') : <span className="text-slate-500">not mapped (no production entry by this operator that day)</span>}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}
