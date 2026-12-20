import { sparesList, sparesMachineCost } from '@/modules/stores/server/spares';
import { decideSpareMoqForm, saveSpareRowForm } from '@/app/actions/stores';
import { raiseStoresIndentForm } from '@/app/actions/tmpl';
import { fmtRs } from '@/lib/ui/templateF';
import { Back, btn, btnGrey, Card, field, Table, td } from './kit';

const dmy = (s: string) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(2, 4)}` : '–');

/**
 * Common spares & consumables (Puja 05-12-2026): auto-filled from past purchases (stores inward + Tally T05 non-steel
 * lines), with boxes for current stock, MOQ, machines used on (multi) and usage. Saving a row puts it on the spares
 * master; machines on the item drive the consumable cost per machine below.
 */
export async function SparesTab({ edit, admin, money, q, win, minBuys }: { edit: boolean; admin: boolean; money: boolean; q: string; win: number; minBuys: number }) {
  const [d, cost] = await Promise.all([sparesList({ windowMonths: win, minBuys }), money ? sparesMachineCost(12) : Promise.resolve([])]);
  const back = `/factory/stores?tab=spares&win=${d.windowMonths}&buys=${d.minBuys}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  const qq = q.trim().toUpperCase();
  const rows = qq ? d.rows.filter((r) => `${r.name} ${r.category} ${r.vendors.join(' ')}`.toUpperCase().includes(qq)) : d.rows;
  const mName = new Map(d.machines.map((m) => [m.id, m.code]));
  const proposed = d.rows.filter((r) => r.moqStatus === 'PROPOSED');
  return (
    <div className="space-y-3">
      {!d.ready && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">Spares list table not yet on the server – the list shows, saving needs migration 20261207180000_store_item_spares (after a DB backup).</p>}
      <form method="get" action="/factory/stores" className="flex flex-wrap items-end gap-2 text-xs">
        <input type="hidden" name="tab" value="spares" />
        <label>Search<input name="q" defaultValue={q} placeholder="item, category, vendor" className={`${field} block w-56`} /></label>
        <label>Purchases of last (months)<input name="win" type="number" min={3} max={60} defaultValue={d.windowMonths} className={`${field} block w-24`} /></label>
        <label>Bought at least (times)<input name="buys" type="number" min={1} max={10} defaultValue={d.minBuys} className={`${field} block w-24`} /></label>
        <button className={btnGrey}>Show</button>
      </form>
      <p className="text-xs text-slate-600">
        <b>{rows.length}</b> item(s) bought {d.minBuys}+ times in {d.windowMonths} months ({d.appLines} stores inward + {d.tallyLines} Tally purchase lines; steel, zinc, fasteners and tax / freight lines left out) plus everything already saved on the list.
        {' '}MOQ formula (R82, Costing Master CONSUMABLE_MOQ):{' '}
        {d.limits ? `${d.limits.moqMonths} month(s) of need, reorder at ${d.limits.reorderWeeks} week(s), change over ${d.limits.deviationPct} % goes to Puja` : <b className="text-amber-700">not set in Costing Master – MOQ entries go to Puja</b>}
        {' '}· load {d.avgMt !== null ? `${d.avgMt} MT/month (average dispatched)` : 'not known (no dispatches)'}.
        {' '}Current stock goes as a physical count (Tanmay confirms).
      </p>
      {admin && proposed.length > 0 && (
        <Card title={`MOQ awaiting Puja (${proposed.length})`} tone="border-amber-300">
          <ul className="space-y-1 text-xs">
            {proposed.map((r) => (
              <li key={r.key} className="flex flex-wrap items-center gap-2">
                <b>{r.name}</b> proposed {r.moqProposed} {r.uom} (formula {r.formulaMoq ?? '–'}, current {r.moq ?? '–'})
                <form action={decideSpareMoqForm} className="flex gap-1">
                  <Back to={back} />
                  <input type="hidden" name="itemId" value={r.itemId ?? ''} />
                  <button name="decision" value="APPROVE" className={btn}>Approve</button>
                  <button name="decision" value="REJECT" className={btnGrey}>Reject</button>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Table min={1500} head={['Item', 'Bought', 'Last purchase', 'Stock (book)', 'Current stock (count)', 'Use / 100 MT', 'Formula MOQ · reorder', 'MOQ', 'Machines used on', 'Used for', '']}>
        {rows.length === 0 && (
          <tr><td className={td} colSpan={11}>No purchase bought {d.minBuys}+ times in the window – lower "Bought at least" or load Tally T05.</td></tr>
        )}
        {rows.map((r, i) => {
          const f = `sp-${i}`;
          return (
            <tr key={r.key} className={r.reorder ? 'bg-rose-50' : r.moqStatus === 'PROPOSED' ? 'bg-amber-50' : ''}>
              <td className={td}>
                <b>{r.name}</b>
                <div className="text-[11px] text-slate-500">
                  {r.category} · {r.uom} · {r.confirmed ? <span className="text-emerald-700">on spares master</span> : r.inMaster ? 'in stores master' : <span className="text-amber-700">from purchases only</span>}
                  {' '}· {r.sources.join(' + ') || 'no purchase in window'}
                </div>
              </td>
              <td className={`${td} text-right tabular-nums`}>
                {r.buys}× · {r.qtyBought}
                {money && r.valueBought > 0 && <div className="text-[11px] text-slate-500">{fmtRs(r.valueBought)}</div>}
              </td>
              <td className={td}>
                {dmy(r.lastDate)}
                <div className="text-[11px] text-slate-500">{[r.lastVendor, money && r.lastRate !== null ? fmtRs(r.lastRate) : null].filter(Boolean).join(' · ')}</div>
              </td>
              <td className={`${td} text-right tabular-nums ${r.reorder ? 'font-semibold text-rose-700' : ''}`}>{r.balance ?? '–'}{r.reorder && <div className="text-[11px]">at / below reorder</div>}</td>
              <td className={td}><input form={f} name="currentStock" type="number" step="0.001" min={0} placeholder="count" disabled={!edit} className={`${field} w-24`} aria-label={`Current stock of ${r.name}`} /></td>
              <td className={`${td} text-right tabular-nums`}>{r.usePer100Mt ?? '–'}</td>
              <td className={`${td} text-right tabular-nums`}>{r.formulaMoq ?? '–'} · {r.reorderLevel ?? '–'}</td>
              <td className={td}>
                <input form={f} name="moq" type="number" step="0.001" min={0} defaultValue={r.moq ?? r.formulaMoq ?? ''} disabled={!edit} className={`${field} w-24`} aria-label={`MOQ of ${r.name}`} />
                {r.moqStatus === 'PROPOSED' && <div className="text-[11px] text-amber-700">{r.moqProposed} with Puja</div>}
                {r.moqStatus === 'REJECTED' && <div className="text-[11px] text-rose-700">last proposal rejected</div>}
              </td>
              <td className={td}>
                <details>
                  <summary className="cursor-pointer text-xs">{r.machineIds.length ? r.machineIds.map((m) => mName.get(m) ?? `#${m}`).join(', ') : 'Choose machines'}</summary>
                  <div className="mt-1 grid max-h-48 grid-cols-2 gap-x-3 overflow-auto rounded border border-slate-200 bg-white p-2 text-xs">
                    {d.machines.map((m) => (
                      <label key={m.id} className="flex items-center gap-1 whitespace-nowrap">
                        <input form={f} type="checkbox" name="machineIds" value={m.id} defaultChecked={r.machineIds.includes(m.id)} disabled={!edit} /> {m.code}
                        <span className="text-slate-400">{m.name}</span>
                      </label>
                    ))}
                  </div>
                </details>
              </td>
              <td className={td}><input form={f} name="usedFor" defaultValue={r.usedFor ?? ''} placeholder="e.g. cutting 50x6 angle" disabled={!edit} className={`${field} w-40`} /></td>
              <td className={td}>
                {edit && (
                  <div className="flex flex-col gap-1">
                    <form id={f} action={saveSpareRowForm}>
                      <Back to={back} />
                      <input type="hidden" name="itemId" value={r.itemId ?? ''} />
                      <input type="hidden" name="name" value={r.name} />
                      <input type="hidden" name="uom" value={r.uom} />
                      <input type="hidden" name="formulaMoq" value={r.formulaMoq ?? ''} />
                      <input type="hidden" name="lastRate" value={r.lastRate ?? ''} />
                      <input type="hidden" name="lastVendor" value={r.lastVendor ?? ''} />
                      <button className={btn}>Save</button>
                    </form>
                    {r.itemId && r.reorder && (
                      <form action={raiseStoresIndentForm}>
                        <Back to="/factory/stores?tab=indents" />
                        <input type="hidden" name="itemId" value={r.itemId} />
                        <input type="hidden" name="qty" value={r.moq ?? r.formulaMoq ?? ''} />
                        <input type="hidden" name="reason" value="Spares list – at / below reorder level" />
                        <button className={btnGrey}>Indent MOQ</button>
                      </form>
                    )}
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
      {money && (
        <Card title="Consumable cost by machine – last 12 months (issues; an issue without a machine is split over the item's machines)">
          {cost.length === 0 ? (
            <p className="text-xs text-slate-500">No issues with a known rate yet.</p>
          ) : (
            <Table min={500} head={['Machine', 'Total', 'Issued to it', 'Split from item tags', 'Items']}>
              {cost.map((c) => (
                <tr key={String(c.machineId)} className={c.machineId === null ? 'text-amber-800' : ''}>
                  <td className={td}>{c.machine}</td>
                  <td className={`${td} text-right`}>{fmtRs(c.rs)}</td>
                  <td className={`${td} text-right`}>{fmtRs(c.direct)}</td>
                  <td className={`${td} text-right`}>{fmtRs(c.split)}</td>
                  <td className={`${td} text-right`}>{c.items}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </div>
  );
}
