import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { COMPLAINT_SOURCES, STORE_CATEGORIES } from '@/lib/stores/storesMaster';
import { complaints, machineChoices, openCardChoices, recentMoves, reorder, storeItems } from '@/modules/stores/server/storesMaster';
import { getStoresSettings, listOutbox, todayIst, ymd } from '@/modules/stores/server/common';
import { orderChoices } from '@/modules/rework/server/items';
import {
  addComplaintForm,
  decideMinForm,
  deleteMoveForm,
  flushOutboxForm,
  issueItemForm,
  proposeMinForm,
  receiveItemForm,
  saveStoreItemForm,
  saveStoresSettingsForm,
  updateComplaintForm,
} from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, Msg, Table, Tabs, td } from '@/modules/stores/ui/kit';
import { StatusPill, TemplateHeader, TemplateTable, TemplateTiles } from '@/components/ui/templateF';
import { fmtRs } from '@/lib/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { TallyStockCard } from '@/modules/finance/ui/TallyCards';

export const metadata = { title: 'Stores · Ceebuild' };
export const dynamic = 'force-dynamic';

const S = FACTORY_SCREENS['FAC-03'];

// Stores (Puja 01-12-2026, spec 7B; UI template FAC-03): master of consumables / spares / earth & GI pipes / fasteners
// (248 items from purchases, importer scripts/import_store_items.ts), Satya proposes min stock -> Puja approves, issue
// against a machine / card, reorder list, fasteners inward, complaints register. Settings + WhatsApp outbox for Admin.

export default async function Page_({ searchParams }: { searchParams: Promise<{ tab?: string; status?: string; msg?: string; q?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'stock.edit');
  const money = can(role, 'money.view');
  const admin = role === 'Admin';
  const tab = sp.tab ?? 'items';
  const back = `/factory/stores?tab=${tab}`;
  const tabs: [string, string][] = [['items', 'Items & min stock'], ['issue', 'Issue'], ['inward', 'Purchase / fasteners inward'], ['reorder', 'Reorder list (pending indents)'], ['complaints', 'Complaints register']];
  tabs.push(['tally', 'Tally book stock']); // read-only Tally T13 stock summary (02-12-2026 r2)
  if (admin) tabs.push(['settings', 'Settings & WhatsApp outbox']);
  const today = todayIst();
  const [short, issues] = await Promise.all([reorder(), recentMoves('ISSUE')]);
  const issuedToday = issues.filter((m) => m.date === today);
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <TemplateHeader screen="FAC-03" title={S.title} sub="Stores master · min stock proposed by Satya → Puja approves · issue against machine / card" help={S.help} />
      <TemplateTiles
        money={money}
        active={tab === 'reorder' ? 'below' : tab === 'issue' ? 'issued' : null}
        hrefFor={{ below: '/factory/stores?tab=reorder', issued: '/factory/stores?tab=issue', indents: '/factory/stores?tab=reorder' }}
        tiles={[
          { key: 'below', label: 'Below min', count: short.length, countLabel: 'items', tone: short.length ? 'blocked' : 'ok' },
          { key: 'issued', label: 'Issued today', count: issuedToday.length, countLabel: 'issues', sub: issuedToday.length ? [...new Set(issuedToday.map((m) => m.item.name))].slice(0, 3).join(', ') : undefined, tone: 'info' },
          { key: 'indents', label: 'Pending indents', count: short.filter((r) => r.suggestQty > 0).length, countLabel: 'items to indent', rs: money ? short.reduce((t, r) => t + (r.lastRate ?? 0) * r.suggestQty, 0) : null, tone: short.length ? 'due' : 'ok' },
        ]}
      />
      <Tabs base="/factory/stores" active={tab} tabs={tabs} />
      <Msg msg={sp.msg} />
      {tab === 'items' && <Items edit={edit} admin={admin} money={money} back={back} />}
      {tab === 'issue' && <Issue edit={edit} back={back} />}
      {tab === 'inward' && <Inward edit={edit} money={money} back={back} />}
      {tab === 'reorder' && <Reorder money={money} rows={short} />}
      {tab === 'complaints' && <Complaints status={sp.status ?? 'OPEN'} edit={can(role, 'production.edit')} back={back} />}
      {tab === 'tally' && <TallyStockCard q={sp.q ?? ''} />}
      {tab === 'settings' && admin && <Settings back={back} />}
    </div>
  );
}

async function Items({ edit, admin, money, back }: { edit: boolean; admin: boolean; money: boolean; back: string }) {
  const items = await storeItems();
  return (
    <>
      {edit && (
        <form action={saveStoreItemForm} className="flex flex-wrap gap-2">
          <Back to={back} />
          <input name="name" placeholder="New item name" className={`${field} w-72`} required />
          <select name="category" className={field} defaultValue="">
            <option value="">Category (auto)</option>
            {STORE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input name="uom" placeholder="UOM" className={`${field} w-20`} />
          <input name="spec" placeholder="Spec" className={`${field} w-40`} />
          <input name="location" placeholder="Rack / bin" className={`${field} w-28`} />
          <button className={btn}>Add item</button>
        </form>
      )}
      <TemplateTable
        exportName="stores-items"
        money={money}
        searchPlaceholder="Search item, category, rack"
        rootLabel="All items"
        tiles={[
          { key: 'BELOW', label: 'Below min', tone: 'blocked' },
          { key: 'PROPOSED', label: 'Min proposed – awaiting Puja', tone: 'due' },
          { key: 'NONE', label: 'No min stock yet', tone: 'neutral' },
        ]}
        columns={[
          { key: 'item', label: 'Item' },
          { key: 'category', label: 'Category', filter: true },
          { key: 'uom', label: 'UOM', filter: true },
          { key: 'balance', label: 'Balance', align: 'right' },
          { key: 'use', label: 'Use / month', align: 'right' },
          { key: 'min', label: 'Min stock' },
          { key: 'rate', label: 'Last rate', align: 'right', money: true },
        ]}
        actionLabel="Propose / approve"
        rows={items.map((i) => {
          const below = i.min.state !== 'NONE' && i.minStock !== null && Number(i.minStock) > i.balance;
          return {
            id: i.id,
            tags: [...(below ? ['BELOW'] : []), ...(i.min.state === 'PROPOSED' ? ['PROPOSED'] : []), ...(i.min.state === 'NONE' ? ['NONE'] : [])],
            tone: below ? ('blocked' as const) : i.min.state === 'PROPOSED' ? ('due' as const) : undefined,
            values: { item: [i.name, i.location].filter(Boolean).join(' · '), category: i.category, uom: i.uom, balance: i.balance, use: i.monthlyUse || null, min: i.min.text, rate: money && i.lastRate !== null ? Number(i.lastRate) : null },
            cells: {
              item: <>{i.name}{i.location ? <div className="text-xs text-slate-500">{i.location}</div> : null}</>,
              balance: <b className={below ? 'text-rose-700' : ''}>{i.balance}</b>,
              min: i.min.state === 'PROPOSED' ? <StatusPill status={i.min.text} tone="due" /> : i.min.text,
              rate: money && i.lastRate !== null ? fmtRs(Number(i.lastRate)) : '–',
            },
            action:
              edit || (admin && i.proposalStatus === 'PROPOSED') ? (
                <div className="flex flex-wrap justify-end gap-1">
                  {edit && (
                    <form action={proposeMinForm} className="flex gap-1">
                      <Back to={back} />
                      <input type="hidden" name="itemId" value={i.id} />
                      <input name="proposedMin" type="number" step="0.001" min={0} placeholder="min" className={`${field} w-20`} />
                      <button className={btnGrey}>Propose</button>
                    </form>
                  )}
                  {admin && i.proposalStatus === 'PROPOSED' && (
                    <form action={decideMinForm} className="flex gap-1">
                      <Back to={back} />
                      <input type="hidden" name="itemId" value={i.id} />
                      <button name="decision" value="APPROVE" className={btn}>Approve {Number(i.proposedMin)}</button>
                      <button name="decision" value="REJECT" className={btnGrey}>Reject</button>
                    </form>
                  )}
                </div>
              ) : undefined,
          };
        })}
      />
    </>
  );
}

async function Issue({ edit, back }: { edit: boolean; back: string }) {
  const [items, machines, moves, cards] = await Promise.all([storeItems(), machineChoices(), recentMoves('ISSUE'), openCardChoices()]);
  return (
    <>
      {edit && (
        <form action={issueItemForm} className="flex flex-wrap items-end gap-2">
          <Back to={back} />
          <label className="text-xs font-semibold text-slate-600">
            Item
            <select name="itemId" className={`${field} block w-72`} required defaultValue="">
              <option value="">Choose item</option>
              {items.filter((i) => i.balance > 0).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.balance} {i.uom})</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Qty
            <input name="qty" type="number" step="0.001" min={0} className={`${field} block w-24`} required />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Machine
            <select name="machineId" className={`${field} block`} defaultValue="">
              <option value="">–</option>
              {machines.map((m) => <option key={m.id} value={m.id}>{m.code} {m.name}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Card
            <input name="cardNo" list="open-cards" placeholder="Open card no." className={`${field} block w-40`} />
            <datalist id="open-cards">
              {cards.map((c) => <option key={c.id} value={c.cardNo}>{[c.stage, c.machineCode].filter(Boolean).join(' · ')}</option>)}
            </datalist>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Issued to
            <input name="issuedTo" className={`${field} block w-32`} />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Date
            <input name="date" type="date" defaultValue={todayIst()} className={`${field} block`} />
          </label>
          <button className={btn}>Issue</button>
        </form>
      )}
      <MovesTable moves={moves} back={back} money={false} canDelete={false} machines={machines} name="stores-issues" />
    </>
  );
}

async function Inward({ edit, money, back }: { edit: boolean; money: boolean; back: string }) {
  const [items, moves, orders, machines] = await Promise.all([storeItems(), recentMoves(), orderChoices(), machineChoices()]);
  return (
    <>
      {edit && (
        <form action={receiveItemForm} className="flex flex-wrap gap-2">
          <Back to={back} />
          <select name="kind" className={field} defaultValue="FASTENER_INWARD">
            <option value="FASTENER_INWARD">Fasteners inward</option>
            <option value="PURCHASE">Purchase receipt</option>
            <option value="OPENING">Opening balance</option>
          </select>
          <select name="itemId" className={`${field} w-64`} required defaultValue="">
            <option value="">Item</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <input name="qty" type="number" step="0.001" min={0} placeholder="Qty" className={`${field} w-24`} required />
          <input name="date" type="date" defaultValue={todayIst()} className={field} required />
          <input name="vendorName" placeholder="Vendor" className={`${field} w-36`} />
          <input name="invoiceNo" placeholder="Invoice" className={`${field} w-28`} />
          {money && <input name="rate" type="number" step="0.01" placeholder="Rate" className={`${field} w-24`} />}
          <input name="fastenerSize" placeholder="Fastener size (M16x60)" className={`${field} w-40`} />
          <input name="fastenerGrade" placeholder="Grade (4.6 / 8.8)" className={`${field} w-28`} />
          <input name="lotNo" placeholder="Lot / heat" className={`${field} w-28`} />
          <select name="orderId" className={field} defaultValue="">
            <option value="">For order (optional)</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}</option>)}
          </select>
          <button className={btn}>Receive</button>
        </form>
      )}
      <MovesTable moves={moves} back={back} money={money} canDelete={edit} machines={machines} name="stores-moves" />
    </>
  );
}

function MovesTable({
  moves,
  back,
  money,
  canDelete,
  machines,
  name,
}: {
  moves: Awaited<ReturnType<typeof recentMoves>>;
  back: string;
  money: boolean;
  canDelete: boolean;
  machines: { id: number; code: string }[];
  name: string;
}) {
  const mc = new Map(machines.map((m) => [m.id, m.code]));
  return (
    <TemplateTable
      exportName={name}
      money={money}
      searchPlaceholder="Search item, machine, card, issued to"
      columns={[
        { key: 'date', label: 'Date' },
        { key: 'item', label: 'Item' },
        { key: 'dir', label: 'In / out', filter: true },
        { key: 'qty', label: 'Qty', align: 'right' },
        { key: 'kind', label: 'Kind', filter: true },
        { key: 'machine', label: 'Machine', filter: true },
        { key: 'card', label: 'Card' },
        { key: 'to', label: 'Issued to / vendor' },
        { key: 'fastener', label: 'Fastener' },
        { key: 'rate', label: 'Rate', align: 'right', money: true },
        { key: 'by', label: 'By', filter: true },
      ]}
      rows={moves.map((m) => ({
        id: m.id,
        values: {
          date: m.date,
          item: m.item.name,
          dir: m.direction,
          qty: m.qty,
          kind: m.kind.replace(/_/g, ' '),
          machine: m.machineId ? (mc.get(m.machineId) ?? `#${m.machineId}`) : '',
          card: m.cardNo ?? '',
          to: [m.issuedTo, m.vendorName, m.invoiceNo].filter(Boolean).join(' · '),
          fastener: [m.fastenerSize, m.fastenerGrade, m.lotNo].filter(Boolean).join(' · '),
          rate: money ? m.rate : null,
          by: m.createdByName ?? '',
        },
        cells: { qty: `${m.qty} ${m.item.uom}` },
        action: canDelete ? (
          <form action={deleteMoveForm}>
            <Back to={back} />
            <input type="hidden" name="moveId" value={m.id} />
            <button className="text-xs text-red-700 underline">remove</button>
          </form>
        ) : undefined,
      }))}
    />
  );
}

function Reorder({ money, rows }: { money: boolean; rows: Awaited<ReturnType<typeof reorder>> }) {
  return (
    <>
      <p className="text-xs text-slate-600">Items below their approved min stock – the stores indent to raise (suggested qty = max(min stock, monthly use) − balance).</p>
      <TemplateTable
        exportName="stores-reorder"
        money={money}
        empty="Nothing below its approved min stock."
        columns={[
          { key: 'item', label: 'Item' },
          { key: 'balance', label: 'Balance', align: 'right' },
          { key: 'min', label: 'Min stock', align: 'right' },
          { key: 'short', label: 'Short by', align: 'right' },
          { key: 'suggest', label: 'Suggested qty', align: 'right' },
          { key: 'rate', label: 'Last rate', align: 'right', money: true },
        ]}
        rows={rows.map((r) => ({
          id: r.id,
          tone: 'blocked' as const,
          values: { item: r.name, balance: r.balance, min: r.minStock, short: r.shortBy, suggest: r.suggestQty, rate: money ? r.lastRate : null },
          cells: { balance: `${r.balance} ${r.uom}`, short: <b className="text-rose-700">{r.shortBy}</b> },
        }))}
      />
    </>
  );
}

async function Complaints({ status, edit, back }: { status: string; edit: boolean; back: string }) {
  const [rows, orders] = await Promise.all([complaints(status), orderChoices()]);
  return (
    <>
      <form action="/factory/stores" className="flex gap-2">
        <input type="hidden" name="tab" value="complaints" />
        <select name="status" defaultValue={status} className={field}>
          {['OPEN', 'IN_PROGRESS', 'CLOSED', 'ALL'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
        <button className={btnGrey}>Show</button>
      </form>
      {edit && (
        <form action={addComplaintForm} className="flex flex-wrap gap-2">
          <Back to={`${back}&status=${status}`} />
          <input name="date" type="date" defaultValue={todayIst()} className={field} required />
          <select name="source" className={field} defaultValue="CLIENT">
            {COMPLAINT_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <input name="partyName" placeholder="Party" className={`${field} w-40`} />
          <select name="orderId" className={field} defaultValue="">
            <option value="">Order</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}</option>)}
          </select>
          <input name="subject" placeholder="Subject" className={`${field} w-64`} required />
          <input name="details" placeholder="Details" className={`${field} w-64`} />
          <input name="ownerName" placeholder="Owner" className={`${field} w-28`} />
          <input name="targetDate" type="date" className={field} />
          <button className={btn}>Register</button>
        </form>
      )}
      <TemplateTable
        exportName="complaints"
        searchPlaceholder="Search no., party, subject"
        tiles={[
          { key: 'OVERDUE', label: 'Overdue', tone: 'blocked' },
          { key: 'OPEN', label: 'Open', tone: 'due' },
          { key: 'IN_PROGRESS', label: 'In progress', tone: 'info' },
          { key: 'CLOSED', label: 'Closed', tone: 'ok' },
        ]}
        columns={[
          { key: 'no', label: 'No.' },
          { key: 'date', label: 'Date' },
          { key: 'source', label: 'Source / party', filter: true },
          { key: 'subject', label: 'Subject' },
          { key: 'owner', label: 'Owner', filter: true },
          { key: 'target', label: 'Target' },
          { key: 'age', label: 'Age (days)', align: 'right' },
          { key: 'status', label: 'Status', filter: true },
        ]}
        actionLabel="Status / action"
        rows={rows.map((c) => ({
          id: c.id,
          tags: [c.status, ...(c.age.overdue ? ['OVERDUE'] : [])],
          tone: c.age.overdue ? ('blocked' as const) : undefined,
          values: { no: c.complaintNo, date: ymd(c.raisedDate), source: [c.source, c.partyName].filter(Boolean).join(' · '), subject: [c.subject, c.details].filter(Boolean).join(' – '), owner: c.ownerName ?? '', target: ymd(c.targetDate) ?? '', age: c.age.days, status: c.age.overdue ? 'Overdue' : c.status.replace(/_/g, ' ') },
          cells: {
            source: <>{c.source}<div className="text-xs text-slate-500">{c.partyName}</div></>,
            subject: <>{c.subject}<div className="text-xs text-slate-500">{c.details}</div></>,
            status: <StatusPill status={c.age.overdue ? 'Overdue' : c.status.replace(/_/g, ' ')} tone={c.age.overdue ? 'blocked' : c.status === 'CLOSED' ? 'ok' : c.status === 'IN_PROGRESS' ? 'info' : 'due'} />,
          },
          action: edit ? (
            <form action={updateComplaintForm} className="flex flex-wrap justify-end gap-1">
              <Back to={`${back}&status=${status}`} />
              <input type="hidden" name="complaintId" value={c.id} />
              <select name="status" defaultValue={c.status} className={field}>
                {['OPEN', 'IN_PROGRESS', 'CLOSED'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
              </select>
              <input name="actionTaken" defaultValue={c.actionTaken ?? ''} placeholder="Action taken" className={`${field} w-56`} />
              <button className={btnGrey}>Save</button>
            </form>
          ) : (
            <span className="text-xs">{c.actionTaken ?? ''}</span>
          ),
        }))}
      />
    </>
  );
}

async function Settings({ back }: { back: string }) {
  const [s, outbox] = await Promise.all([getStoresSettings(), listOutbox()]);
  return (
    <>
      <Card title="Stores settings (Admin)">
        <form action={saveStoresSettingsForm} className="grid max-w-3xl grid-cols-2 gap-2 text-sm">
          <Back to={back} />
          <label><input type="checkbox" name="receiptNoteAutoSend" defaultChecked={s.receiptNoteAutoSend} /> Send receipt notes to vendors (WhatsApp) – OFF = held, logged only</label>
          <label><input type="checkbox" name="scrapVoiceAutoSend" defaultChecked={s.scrapVoiceAutoSend} /> Scrap voice note to MD – OFF = n8n gets &quot;would send&quot;</label>
          <label>MD WhatsApp no. <span className="text-amber-700">{s.mdWhatsapp ? '' : '(pending input – Minmoy)'}</span><input name="mdWhatsapp" defaultValue={s.mdWhatsapp ?? ''} className={`${field} w-full`} /></label>
          <label>MD name<input name="mdName" defaultValue={s.mdName} className={`${field} w-full`} /></label>
          <label>Scrap ready threshold (kg)<input name="scrapReadyThresholdKg" type="number" defaultValue={Number(s.scrapReadyThresholdKg)} className={`${field} w-full`} /></label>
          <label>Weekly voice note day (0 Sun … 6 Sat)<input name="scrapVoiceWeekday" type="number" min={0} max={6} defaultValue={s.scrapVoiceWeekday} className={`${field} w-full`} /></label>
          <label>Own vehicle capacity (kg)<input name="ownVehicleCapacityKg" type="number" defaultValue={Number(s.ownVehicleCapacityKg)} className={`${field} w-full`} /></label>
          <label>Weighbridge difference flagged above (%)<input name="weighbridgeTolPct" type="number" step="0.01" defaultValue={Number(s.weighbridgeTolPct)} className={`${field} w-full`} /></label>
          <label>Zinc % fallback (no thickness band)<input name="galvZincFallbackPct" type="number" step="0.001" defaultValue={s.galvZincFallbackPct === null ? '' : Number(s.galvZincFallbackPct)} className={`${field} w-full`} /></label>
          <label>Default steel grade for TCs<input name="tcDefaultGrade" defaultValue={s.tcDefaultGrade} className={`${field} w-full`} /></label>
          <label className="col-span-2"><input type="checkbox" name="tcAiEnabled" defaultChecked={s.tcAiEnabled} /> Read heat nos from mill TCs with AI (Gemini, paid – cached per file)</label>
          <div><button className={btn}>Save settings</button></div>
        </form>
      </Card>
      <Card title="WhatsApp outbox (receipt notes, scrap voice notes)">
        <form action={flushOutboxForm} className="mb-2">
          <Back to={back} />
          <button className={btnGrey}>Send queued now</button> <span className="text-xs text-slate-600">Only QUEUED messages are sent (auto-send ON). HELD messages are never sent.</span>
        </form>
        <Table head={['#', 'Kind', 'To', 'Status', 'Message', 'When']} min={900}>
          {outbox.map((o) => (
            <tr key={o.id}>
              <td className={td}>{o.id}</td>
              <td className={td}>{o.kind}</td>
              <td className={td}>{o.toName}<div className="text-xs text-slate-500">{o.toNumber ?? 'no number'}</div></td>
              <td className={td}>{o.status.replace(/_/g, ' ')}{o.error ? <div className="text-xs text-red-700">{o.error}</div> : null}</td>
              <td className={`${td} whitespace-pre-wrap`}>{o.body}</td>
              <td className={td}>{o.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
