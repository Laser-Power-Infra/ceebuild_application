import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { COMPLAINT_SOURCES, STORE_CATEGORIES } from '@/lib/stores/storesMaster';
import { complaints, machineChoices, recentMoves, reorder, storeItems } from '@/modules/stores/server/storesMaster';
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
import { Back, btn, btnGrey, Card, field, Msg, Page, Table, Tabs, td } from '@/modules/stores/ui/kit';
import { TallyStockCard } from '@/modules/finance/ui/TallyCards';

export const metadata = { title: 'Stores · Ceebuild' };
export const dynamic = 'force-dynamic';

// Stores (Puja 01-12-2026, spec 7B): master of consumables / spares / earth & GI pipes / fasteners (248 items from
// purchases, importer scripts/import_store_items.ts), Satya proposes min stock -> Puja approves, issue against a
// machine / card, reorder list, fasteners inward, complaints register. Settings + WhatsApp outbox for Admin.

export default async function Page_({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; cat?: string; status?: string; msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'stock.edit');
  const money = can(role, 'money.view');
  const admin = role === 'Admin';
  const tab = sp.tab ?? 'items';
  const back = `/stores?tab=${tab}`;
  const tabs: [string, string][] = [['items', 'Items & min stock'], ['issue', 'Issue'], ['inward', 'Purchase / fasteners inward'], ['reorder', 'Reorder list'], ['complaints', 'Complaints register']];
  tabs.push(['tally', 'Tally book stock']); // read-only Tally T13 stock summary (02-12-2026 r2)
  if (admin) tabs.push(['settings', 'Settings & WhatsApp outbox']);
  return (
    <Page title="Stores" sub="Satya proposes min stock · Puja approves · issue against machine / card · reorder list">
      <Tabs base="/stores" active={tab} tabs={tabs} />
      <Msg msg={sp.msg} />
      {tab === 'items' && <Items q={sp.q ?? ''} cat={sp.cat ?? ''} edit={edit} admin={admin} money={money} back={back} />}
      {tab === 'issue' && <Issue edit={edit} back={back} />}
      {tab === 'inward' && <Inward edit={edit} money={money} back={back} />}
      {tab === 'reorder' && <Reorder money={money} />}
      {tab === 'complaints' && <Complaints status={sp.status ?? 'OPEN'} edit={can(role, 'production.edit')} back={back} />}
      {tab === 'tally' && <TallyStockCard q={sp.q ?? ''} />}
      {tab === 'settings' && admin && <Settings back={back} />}
    </Page>
  );
}

async function Items({ q, cat, edit, admin, money, back }: { q: string; cat: string; edit: boolean; admin: boolean; money: boolean; back: string }) {
  const items = await storeItems({ q, category: cat || undefined });
  return (
    <>
      <form action="/stores" className="flex flex-wrap gap-2">
        <input type="hidden" name="tab" value="items" />
        <input name="q" defaultValue={q} placeholder="Search item" className={field} />
        <select name="cat" defaultValue={cat} className={field}>
          <option value="">All categories</option>
          {STORE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button className={btnGrey}>Filter</button>
        <span className="self-center text-xs text-slate-600">{items.length} item(s)</span>
      </form>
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
      <Table head={['Item', 'Category', 'UOM', 'Balance', 'Use / month', 'Min stock', ...(money ? ['Last rate'] : []), 'Propose / approve']} min={1000}>
        {items.map((i) => (
          <tr key={i.id} className={i.min.state === 'APPROVED' && Number(i.minStock) > i.balance ? 'bg-red-50' : ''}>
            <td className={td}>{i.name}{i.location ? <div className="text-xs text-slate-500">{i.location}</div> : null}</td>
            <td className={td}>{i.category}</td>
            <td className={td}>{i.uom}</td>
            <td className={`${td} font-semibold`}>{i.balance}</td>
            <td className={td}>{i.monthlyUse || '–'}</td>
            <td className={td}>{i.min.text}</td>
            {money && <td className={td}>{i.lastRate ? `Rs ${Number(i.lastRate)}` : '–'}</td>}
            <td className={td}>
              <div className="flex flex-wrap gap-1">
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
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

async function Issue({ edit, back }: { edit: boolean; back: string }) {
  const [items, machines, moves] = await Promise.all([storeItems(), machineChoices(), recentMoves('ISSUE')]);
  return (
    <>
      {edit && (
        <form action={issueItemForm} className="flex flex-wrap gap-2">
          <Back to={back} />
          <select name="itemId" className={`${field} w-72`} required defaultValue="">
            <option value="">Item</option>
            {items.filter((i) => i.balance > 0).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.balance} {i.uom})</option>)}
          </select>
          <input name="qty" type="number" step="0.001" min={0} placeholder="Qty" className={`${field} w-24`} required />
          <select name="machineId" className={field} defaultValue="">
            <option value="">Machine</option>
            {machines.map((m) => <option key={m.id} value={m.id}>{m.code} {m.name}</option>)}
          </select>
          <input name="cardNo" placeholder="or production card no." className={`${field} w-40`} />
          <input name="issuedTo" placeholder="Issued to" className={`${field} w-32`} />
          <input name="date" type="date" defaultValue={todayIst()} className={field} />
          <button className={btn}>Issue</button>
        </form>
      )}
      <MovesTable moves={moves} back={back} money={false} canDelete={false} />
    </>
  );
}

async function Inward({ edit, money, back }: { edit: boolean; money: boolean; back: string }) {
  const [items, moves, orders] = await Promise.all([storeItems(), recentMoves(), orderChoices()]);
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
      <MovesTable moves={moves} back={back} money={money} canDelete={edit} />
    </>
  );
}

function MovesTable({ moves, back, money, canDelete }: { moves: Awaited<ReturnType<typeof recentMoves>>; back: string; money: boolean; canDelete: boolean }) {
  return (
    <Table head={['Date', 'Item', 'In / out', 'Qty', 'Kind', 'Machine / card / vendor', 'Fastener', ...(money ? ['Rate'] : []), 'By', '']} min={1000}>
      {moves.map((m) => (
        <tr key={m.id}>
          <td className={td}>{m.date}</td>
          <td className={td}>{m.item.name}</td>
          <td className={td}>{m.direction}</td>
          <td className={td}>{m.qty} {m.item.uom}</td>
          <td className={td}>{m.kind.replace(/_/g, ' ')}</td>
          <td className={td}>{[m.machineId ? `machine #${m.machineId}` : null, m.cardNo, m.vendorName, m.invoiceNo, m.issuedTo].filter(Boolean).join(' · ')}</td>
          <td className={td}>{[m.fastenerSize, m.fastenerGrade, m.lotNo].filter(Boolean).join(' · ') || '–'}</td>
          {money && <td className={td}>{m.rate ?? '–'}</td>}
          <td className={td}>{m.createdByName}</td>
          <td className={td}>
            {canDelete && (
              <form action={deleteMoveForm}>
                <Back to={back} />
                <input type="hidden" name="moveId" value={m.id} />
                <button className="text-xs text-red-700 underline">remove</button>
              </form>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}

async function Reorder({ money }: { money: boolean }) {
  const rows = await reorder();
  if (!rows.length) return <p className="text-sm text-slate-600">Nothing below its approved min stock.</p>;
  return (
    <Table head={['Item', 'Balance', 'Min stock', 'Short by', 'Suggested qty', ...(money ? ['Last rate'] : [])]} min={700}>
      {rows.map((r) => (
        <tr key={r.id}>
          <td className={td}>{r.name}</td>
          <td className={td}>{r.balance} {r.uom}</td>
          <td className={td}>{r.minStock}</td>
          <td className={`${td} font-semibold text-red-700`}>{r.shortBy}</td>
          <td className={td}>{r.suggestQty}</td>
          {money && <td className={td}>{r.lastRate ?? '–'}</td>}
        </tr>
      ))}
    </Table>
  );
}

async function Complaints({ status, edit, back }: { status: string; edit: boolean; back: string }) {
  const [rows, orders] = await Promise.all([complaints(status), orderChoices()]);
  return (
    <>
      <form action="/stores" className="flex gap-2">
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
      <Table head={['No.', 'Date', 'Source / party', 'Subject', 'Owner', 'Target', 'Age', 'Status / action']} min={1100}>
        {rows.map((c) => (
          <tr key={c.id} className={c.age.overdue ? 'bg-red-50' : ''}>
            <td className={td}>{c.complaintNo}</td>
            <td className={td}>{ymd(c.raisedDate)}</td>
            <td className={td}>{c.source}<div className="text-xs text-slate-500">{c.partyName}</div></td>
            <td className={td}>{c.subject}<div className="text-xs text-slate-500">{c.details}</div></td>
            <td className={td}>{c.ownerName ?? '–'}</td>
            <td className={td}>{ymd(c.targetDate) ?? '–'}</td>
            <td className={td}>{c.age.days} d{c.age.overdue ? ' · overdue' : ''}</td>
            <td className={td}>
              {edit ? (
                <form action={updateComplaintForm} className="flex flex-wrap gap-1">
                  <Back to={`${back}&status=${status}`} />
                  <input type="hidden" name="complaintId" value={c.id} />
                  <select name="status" defaultValue={c.status} className={field}>
                    {['OPEN', 'IN_PROGRESS', 'CLOSED'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                  </select>
                  <input name="actionTaken" defaultValue={c.actionTaken ?? ''} placeholder="Action taken" className={`${field} w-56`} />
                  <button className={btnGrey}>Save</button>
                </form>
              ) : (
                `${c.status} ${c.actionTaken ?? ''}`
              )}
            </td>
          </tr>
        ))}
      </Table>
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
