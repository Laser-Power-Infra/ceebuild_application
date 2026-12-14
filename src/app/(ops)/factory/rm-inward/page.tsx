import { isAdminRole } from '@/lib/auth/session';
import { BomChip } from '@/components/BomChip';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { currentRole } from '@/lib/useCanEdit';
import { can, isFactoryLogin } from '@/lib/auth/permissions';
import { ManualInwardForm } from '@/modules/stores/ui/ManualInwardForm';
import { checklistOf, inwardEmptyReason, openPoView, pendingLotReviews, recentReceipts, rmVendors, type InwardEmptyReason } from '@/modules/stores/server/inward';
import { todayIst } from '@/modules/stores/server/common';
import { boManualReceiveForm, boReceiptsFactoryForm, decideLotForm, requeueNoteForm, saveChecklistForm, saveInwardForm } from '@/app/actions/stores';
import { purchaseLines } from '@/modules/purchase/server/section';
import { Back, btn, btnGrey, Card, field, Msg, Table, Tabs, td } from '@/modules/stores/ui/kit';
import { StatusPill, TemplateHeader, TemplateTable } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { receiptNablMap } from '@/modules/tmpl/server/rm';
import { fillReceiptHeatsForm, setReceiptNablForm } from '@/app/actions/tmpl';
import { QapStageChecks } from '@/modules/qa/ui/QapStageChecks';
import { AddPhotosButton } from '@/modules/factory/ui/AddPhotosButton';
import { KantaRecordCell, KantaSlipsFormField } from '@/modules/factory/ui/KantaSlips';
import { movementsByRef } from '@/modules/factory/server/kantaSlips';
import { kantaBrief } from '@/lib/factory/kantaSlip';
import { BlockNote } from '@/components/hub/BlockNote';
import { fixHref } from '@/lib/ui/fixHref';
import { isBackfillNo } from '@/lib/inspection/inspectionBackfill';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';

const S = FACTORY_SCREENS['FAC-02'];
/** Rules of the UI template FAC-02, shown on the page. */
const RULES = [
  'No rejection at factory – Puja decides.',
  'WhatsApp to vendor on every receipt: indented vs received lengths, no client names.',
  'TC flags internal only; corrected mill TC auto-approves if only clerical fields changed.',
  'Open-market purchase: tick "Open market" on the receipt – NABL TC to be arranged and attached to the order.',
];

export const metadata = { title: 'RM Inward · Ceebuild' };
export const dynamic = 'force-dynamic';

// RM inward (Puja 01-12-2026, spec 7B): vendor -> open PO -> section / length rows. No rejection at the factory
// (Puja decides). Receipt note to the vendor on every receipt (queued, auto-send flag OFF by default); a complaint
// notice (mail + WhatsApp) only when lengths are outside the agreed tolerance (existing vendor notices).

const NOTE_LABEL: Record<string, string> = { HELD_AUTO_SEND_OFF: 'Note held (auto-send OFF)', QUEUED: 'Note queued', SENT: 'Note sent', NO_NUMBER: 'No vendor WhatsApp', FAILED: 'Note failed' };

export default async function Page_({ searchParams }: { searchParams: Promise<{ tab?: string; vendor?: string; receipt?: string; msg?: string; manual?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'receipt.edit');
  const admin = isAdminRole(role);
  const tab = sp.tab ?? 'entry';
  const vendorId = Number(sp.vendor) || 0;
  const back = `/factory/rm-inward?tab=${tab}${vendorId ? `&vendor=${vendorId}` : ''}${sp.receipt ? `&receipt=${sp.receipt}` : ''}`;
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <TemplateHeader screen="FAC-02" title={S.title} sub="Vendor → open PO → section / length rows" help={S.help}>
        <Link href="/quality/tc" className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">TC upload / Mill TCs</Link>
      </TemplateHeader>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
        {RULES.map((r) => <li key={r}>• {r}</li>)}
      </ul>
      <Tabs base="/factory/rm-inward" active={tab} tabs={[['entry', 'Inward entry'], ['receipts', 'Receipts & notes'], ['reviews', 'Puja decides (lots)'], ['checklist', 'Incoming checklist (IS)']]} />
      <Msg msg={sp.msg} />
      {tab === 'entry' && <Entry vendorId={vendorId} edit={edit} back={back} manual={sp.manual === '1'} officeLogin={!isFactoryLogin(role)} />}
      {tab === 'receipts' && <Receipts edit={edit} back={back} role={role} />}
      {tab === 'reviews' && <Reviews admin={admin} back={back} />}
      {tab === 'checklist' && <Checklist receiptId={Number(sp.receipt) || 0} edit={edit} back={back} role={role} />}
    </div>
  );
}

async function Entry({ vendorId, edit, back, manual, officeLogin }: { vendorId: number; edit: boolean; back: string; manual: boolean; officeLogin: boolean }) {
  const vendors = await rmVendors();
  const groups = vendorId ? await openPoView(vendorId) : [];
  return (
    <>
      <form className="flex flex-wrap items-end gap-2" action="/factory/rm-inward">
        <input type="hidden" name="tab" value="entry" />
        <label className="text-sm">
          Vendor{' '}
          <select name="vendor" defaultValue={vendorId || ''} className={field}>
            <option value="">– pick –</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <button className={btnGrey}>Show open POs</button>
        {/* User 14-12-2026: manual entry – party, section, length, bars, kg typed by hand, no open PO line needed. */}
        {edit && <Link href={manual ? `/factory/rm-inward?tab=entry${vendorId ? `&vendor=${vendorId}` : ''}` : `/factory/rm-inward?tab=entry&manual=1${vendorId ? `&vendor=${vendorId}` : ''}`} className={btn} style={{ background: manual ? '#475569' : '#b45309', color: '#fff', textDecoration: 'none' }}>{manual ? 'Close manual entry' : '+ Manual entry'}</Link>}
      </form>
      {edit && <BoReceive back={`/factory/rm-inward?tab=entry${vendorId ? `&vendor=${vendorId}` : ''}`} />}
      {manual && edit && <ManualInwardForm lang="en" back={`/factory/rm-inward?tab=entry${vendorId ? `&vendor=${vendorId}` : ''}`} showOrderNo={officeLogin} vendorId={vendorId} />}
      {vendorId > 0 && !groups.length && <WhyEmpty why={await inwardEmptyReason(vendorId)} vendor={vendors.find((v) => v.id === vendorId)?.name ?? 'this vendor'} />}
      {groups.length > 0 && !manual && (
        <form id="rm-inward-form" action={saveInwardForm} className="space-y-3">
          <Back to={back} />
          {/* Puja 06-12-2026: one Add photos button – challan / weighbridge slip read by the app, the form pre-filled. */}
          <AddPhotosButton kind="RM_INWARD" refKey={`vendor:${vendorId}`} formId="rm-inward-form" canEdit={edit} />
          {/* Puja 09-12-2026: kanta slips of the vehicle with load and without load; net goes into the remarks, vehicle when empty. */}
          <KantaSlipsFormField stage="RM_INWARD" formId="rm-inward-form" vehicleField="vehicleNo" noteField="remarks" canEdit={edit} />
          <input type="hidden" name="vendorId" value={vendorId} />
          <div className="flex flex-wrap gap-2">
            <input name="receiptNo" placeholder="GRN / receipt no." className={field} required />
            <input name="date" type="date" defaultValue={todayIst()} className={field} required />
            <input name="vehicleNo" placeholder="Vehicle no." className={field} />
            <input name="invoiceNo" placeholder="Vendor invoice no." className={field} />
            <input name="remarks" placeholder="Remarks" className={`${field} w-64`} />
          </div>
          {groups.map((g) => (
            <Card key={g.poRef} title={`PO ${g.poRef}`}>
              <Table head={['Section', 'Length (ordered)', 'Ordered bars', 'Received before', 'Balance', 'Pcs received', 'Length measured (mm)', 'Weight (weighbridge) kg', 'Heat no. (from TC)']}>
                {g.lines.map((l) => (
                  <tr key={l.lineId}>
                    <td className={td}>{l.sectionLabel}<div className="text-xs text-slate-500">{l.indentNo}</div></td>
                    <td className={td}>{l.barLengthMm} mm</td>
                    <td className={td}>{l.orderedBars}</td>
                    <td className={td}>{l.receivedBars}</td>
                    <td className={`${td} font-semibold`}>{l.balanceBars}</td>
                    <td className={td}><input name={`nos_${l.lineId}`} type="number" min={0} className={`${field} w-20`} /></td>
                    <td className={td}><input name={`len_${l.lineId}`} type="number" min={100} defaultValue={l.barLengthMm} className={`${field} w-24`} /></td>
                    <td className={td}><input name={`kg_${l.lineId}`} type="number" step="0.001" className={`${field} w-24`} /></td>
                    <td className={td}><input name={`heat_${l.lineId}`} className={`${field} w-28`} /></td>
                  </tr>
                ))}
              </Table>
            </Card>
          ))}
          <p className="text-xs text-slate-600">Heat no.: type it from the TC, or upload the TC on Mill TCs – the heat nos are read from it (AI, cached per file) and the receipt&apos;s incoming checklist (IS check boxes) opens from Receipts &amp; notes. Every lot is saved as received – the factory never rejects. Lots outside the rules show “Proposed reject – Puja decides”. One GRN per indent; the cutting re-plan, reservation and vendor checks run as on the order&apos;s RM Receipt tab.</p>
          {edit ? <button className={btn}>Save inward</button> : <p className="text-sm text-slate-500">Read only.</p>}
        </form>
      )}
    </>
  );
}

/**
 * "No open PO" explained in plain words, each reason with a Fix button (Puja 08-12-2026: Aanchal showed "No open PO
 * lines" with live orders). Draft indent = issue it first (Fix 18); all received = nothing left to receive;
 * nothing ordered yet = mark the line ordered / enter the Tally PO no. on the indent.
 */
function WhyEmpty({ why, vendor }: { why: InwardEmptyReason; vendor: string }) {
  const fix = 'inline-flex h-7 items-center rounded bg-amber-600 px-2 text-xs font-semibold text-white hover:bg-amber-700';
  const none = !why.drafts.length && !why.received.lines && !why.notOrdered.length;
  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-semibold">Nothing to receive from {vendor} right now. Why:</p>
      <ul className="space-y-2">
        {why.drafts.map((d) => (
          <li key={d.indentId} className="flex flex-wrap items-center gap-2">
            <span>
              Indent <b>{d.indentNo}</b> ({worksOrderNo(d.orderId)}) has {d.lines} line{d.lines === 1 ? '' : 's'} for {vendor}
              {d.withPo ? ` (${d.withPo} with PO no.)` : ''} but is still a <b>Draft</b>. Issue the indent, then come back here.
            </span>
            <Link href={`/orders/${d.orderId}?tab=indent`} className={fix}>Fix – issue indent</Link>
            <BomChip orderId={d.orderId} />
          </li>
        ))}
        {why.received.lines > 0 && (
          <li className="flex flex-wrap items-center gap-2">
            <span>
              {why.received.lines} line{why.received.lines === 1 ? ' is' : 's are'} already received in full{why.received.lastDate ? ` (last receipt ${why.received.lastDate.split('-').reverse().join('-')})` : ''}.
            </span>
            <Link href="/factory/rm-inward?tab=receipts" className={fix}>See receipts</Link>
          </li>
        )}
        {why.notOrdered.map((r) => (
          <li key={r.indentNo} className="flex flex-wrap items-center gap-2">
            <span>
              Indent <b>{r.indentNo}</b> ({worksOrderNo(r.orderId)}) has {r.lines} line{r.lines === 1 ? '' : 's'} of the same sections with no supplier / PO no. yet. Record the Tally PO no. and supplier on Purchase.
            </span>
            <Link href="/purchase/section" className={fix}>Fix – record Tally PO</Link>
          </li>
        ))}
        {none && (
          <li className="flex flex-wrap items-center gap-2">
            <span>No indent line is ordered to {vendor}. If this truck has no indent, enter it as an open-market purchase.</span>
            <Link href="/receive?home=purchase&tab=enter" className={fix}>Fix – purchase entry</Link>
          </li>
        )}
      </ul>
    </div>
  );
}

async function Receipts({ edit, back, role }: { edit: boolean; back: string; role: string }) {
  const rs = await recentReceipts();
  const [nabl, kanta] = await Promise.all([receiptNablMap(rs.map((r) => r.id)), movementsByRef('RM_RECEIPT', rs.map((r) => r.id)).catch(() => ({}) as Awaited<ReturnType<typeof movementsByRef>>)]);
  return (
    <TemplateTable
      exportName="rm-inward-receipts"
      searchPlaceholder="Search receipt, supplier, order, section, heat"
      kgKey="kg"
      rootLabel="All receipts"
      tiles={[
        { key: 'PUJA', label: 'Lots – Puja decides', tone: 'due' },
        { key: 'NO_TC', label: 'TC not uploaded', tone: 'due' },
        { key: 'CHECK_OPEN', label: 'Checklist open', tone: 'due' },
        { key: 'COMPLAINT', label: 'Complaint (outside tolerance)', tone: 'blocked' },
        { key: 'NABL', label: 'Open market – NABL TC to be arranged', tone: 'due' },
        { key: 'NO_HEAT', label: 'Heat no. missing', tone: 'due' },
      ]}
      columns={[
        { key: 'receipt', label: 'Receipt' },
        { key: 'date', label: 'Date' },
        { key: 'supplier', label: 'Vendor', filter: true },
        { key: 'order', label: 'Order (WO)', filter: true },
        { key: 'lots', label: 'Section × length × pcs' },
        { key: 'kg', label: 'Weight kg', align: 'right' },
        { key: 'kanta', label: 'Kanta slips' },
        { key: 'heat', label: 'Heat no.' },
        { key: 'note', label: 'Receipt note (vendor WhatsApp)', filter: true },
        { key: 'complaint', label: 'Complaint (outside tolerance)' },
        { key: 'checklist', label: 'Incoming checklist' },
        { key: 'qap', label: 'QAP checks (receipt)' },
        { key: 'tc', label: 'TC' },
        { key: 'nabl', label: 'Open market / NABL TC', filter: true },
      ]}
      rows={rs.map((r) => {
        const kg = r.lots.reduce((t, l) => t + (l.wtKg === null ? 0 : Number(l.wtKg)), 0);
        const puja = r.lots.some((l) => l.state.pendingPuja);
        const nb = nabl.get(r.id);
        const noHeat = r.lots.some((l) => !l.heatNo);
        const nablText = nb?.openMarket ? (nb.nablStatus === 'ATTACHED' ? `NABL TC attached (${nb.nablRef ?? ''})` : nb.nablStatus === 'NOT_NEEDED' ? 'Open market – NABL not needed' : 'Open market – NABL TC TO BE ARRANGED') : 'Mill purchase';
        return {
          id: r.id,
          // Rule 227: an inspection-backfill receipt (BF-IC…) has no TC / heat / incoming check to chase – no due tags.
          tags: isBackfillNo(r.receiptNo) ? [] : [...(puja ? ['PUJA'] : []), ...(!r.tcs.length ? ['NO_TC'] : []), ...(!r.checks ? ['CHECK_OPEN'] : []), ...(r.complaint ? ['COMPLAINT'] : []), ...(nb?.openMarket && nb.nablStatus === 'TO_BE_ARRANGED' ? ['NABL'] : []), ...(noHeat ? ['NO_HEAT'] : [])],
          tone: puja ? ('due' as const) : undefined,
          values: {
            receipt: r.receiptNo,
            date: r.date,
            supplier: r.supplier,
            order: worksOrderNo(r.orderId),
            lots: r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}`).join('; '),
            kg: kg || null,
            kanta: (kanta[r.id] ?? []).map((m) => kantaBrief(m.net)).join(' | ') || 'No kanta slip',
            heat: [...new Set(r.lots.map((l) => l.heatNo).filter(Boolean))].join(', '),
            note: r.note ? (NOTE_LABEL[r.note] ?? r.note) : '',
            complaint: r.complaint ? `${r.complaint.noticeNo} (${r.complaint.status})` : 'none',
            checklist: r.checks ? `${r.checks} checked` : 'Open',
            qap: '',
            tc: r.tcs.length ? r.tcs.join(', ') : 'Add TC',
            nabl: nablText,
          },
          cells: {
            receipt: <b>{r.receiptNo}</b>,
            // Rule 218: the receipt's kanta slips (from any receipt screen) + attach later.
            kanta: <KantaRecordCell stage="RM_INWARD" refKind="RM_RECEIPT" refId={r.id} canEdit={edit} title={`Kanta slips – receipt ${r.receiptNo}`} />,
            order: <><Link className="text-blue-700 underline" href={factoryOrderHref(r.orderId)}>{worksOrderNo(r.orderId)}</Link> <BomChip orderId={r.orderId} /></>,
            lots: (
              <>
                {r.lots.map((l) => (
                  <div key={l.id} className={l.state.pendingPuja ? 'text-amber-800' : ''}>
                    {l.sectionLabel ?? l.sectionKey} × {l.measuredLengthMm} × {l.nos} <span className="text-xs">({l.state.label})</span>
                  </div>
                ))}
              </>
            ),
            note: r.note ? (
              <>
                <StatusPill status={NOTE_LABEL[r.note] ?? r.note} tone={r.note === 'SENT' ? 'ok' : r.note === 'FAILED' || r.note === 'NO_NUMBER' ? 'blocked' : 'due'} />
                {(r.note === 'FAILED' || r.note === 'NO_NUMBER') && <BlockNote text="Vendor WhatsApp no. missing / wrong" clears="the number is set in the vendor master, then Queue note" href={fixHref(role, '/admin/vendors')} label="Vendor master" who="Admin" />}
                {r.note === 'HELD_AUTO_SEND_OFF' && <BlockNote text="Auto-send is OFF" clears="Admin switches it on in Stores settings" href={fixHref(role, '/factory/stores?tab=settings')} label="Stores settings" who="Admin" />}
              </>
            ) : '–',
            complaint: r.complaint ? (
              <>
                <StatusPill status={`${r.complaint.noticeNo} (${r.complaint.status})`} tone="blocked" />
                <BlockNote text="Lengths outside tolerance" clears="the vendor notice is closed" href={fixHref(role, `/orders/${r.orderId}?tab=receipt`)} label="Vendor notice" who="Purchase" />
              </>
            ) : 'none',
            checklist: <Link className="text-blue-700 underline" href={`/factory/rm-inward?tab=checklist&receipt=${r.id}`}>{r.checks ? `${r.checks} checked` : 'Open'}</Link>,
            qap: (
              <QapStageChecks
                button
                orderId={r.orderId}
                role={role}
                stage="RECEIPT"
                lots={r.lots.filter((l) => l.decision !== 'REJECTED').map((l) => ({ lotType: 'RM_LOT' as const, id: l.id }))}
                title={`QAP checks – receipt ${r.receiptNo} (${worksOrderNo(r.orderId)})`}
              />
            ),
            tc: <Link className="text-blue-700 underline" href={`/quality/tc?q=${encodeURIComponent(r.receiptNo)}`}>{r.tcs.length ? r.tcs.join(', ') : 'Add TC'}</Link>,
            heat: (
              <span>
                {[...new Set(r.lots.map((l) => l.heatNo).filter(Boolean))].join(', ') || '–'}
                {edit && noHeat && r.tcs.length > 0 && (
                  <form action={fillReceiptHeatsForm} className="mt-1">
                    <Back to={back} />
                    <input type="hidden" name="receiptId" value={r.id} />
                    <button className="text-xs font-semibold text-blue-700 underline" title="Fill the missing heat nos from the TC heats (matched by section)">Fill from TC</button>
                  </form>
                )}
              </span>
            ),
            nabl: edit ? (
              <form action={setReceiptNablForm} className="flex flex-wrap items-center gap-1 text-xs">
                <Back to={back} />
                <input type="hidden" name="receiptId" value={r.id} />
                <label className="flex items-center gap-1"><input type="checkbox" name="openMarket" defaultChecked={nb?.openMarket ?? false} /> Open market</label>
                <select name="nablStatus" defaultValue={nb?.nablStatus ?? 'TO_BE_ARRANGED'} className="rounded border border-slate-300 px-1 py-0.5">
                  <option value="TO_BE_ARRANGED">NABL TC to be arranged</option>
                  <option value="ATTACHED">NABL TC attached</option>
                  <option value="NOT_NEEDED">Not needed</option>
                </select>
                <input name="nablRef" defaultValue={nb?.nablRef ?? ''} placeholder="NABL report no." className="w-28 rounded border border-slate-300 px-1 py-0.5" />
                <button className="rounded border border-slate-300 px-1.5 py-0.5 font-semibold">Save</button>
              </form>
            ) : (
              <>
                <StatusPill status={nablText} tone={nb?.openMarket && nb.nablStatus === 'TO_BE_ARRANGED' ? 'due' : 'neutral'} />
                {nb?.openMarket && nb.nablStatus === 'TO_BE_ARRANGED' && <BlockNote text="NABL TC to be arranged" clears="the NABL report is attached on the order's QA records" href={fixHref(role, `/orders/${r.orderId}?tab=qa`)} label="QA records" who="Stores / QC" />}
              </>
            ),
          },
          action:
            edit && !r.note ? (
              <form action={requeueNoteForm}>
                <Back to={back} />
                <input type="hidden" name="receiptId" value={r.id} />
                <button className={btnGrey}>Queue note</button>
              </form>
            ) : undefined,
        };
      })}
    />
  );
}

async function Reviews({ admin, back }: { admin: boolean; back: string }) {
  const rv = await pendingLotReviews();
  return (
    <TemplateTable
      exportName="rm-lots-puja-decides"
      empty="No lot is waiting for Puja."
      columns={[
        { key: 'receipt', label: 'Receipt' },
        { key: 'lot', label: 'Lot' },
        { key: 'why', label: 'Why the rules would reject' },
      ]}
      actionLabel="Puja decides"
      rows={rv.map((r) => ({
        id: r.id,
        tone: 'due' as const,
        values: {
          receipt: [r.lot?.receipt.receiptNo, r.lot?.receipt.supplier, r.lot ? worksOrderNo(r.lot.receipt.orderId) : null].filter(Boolean).join(' · '),
          lot: r.lot ? `${r.lot.sectionLabel ?? r.lot.sectionKey} – ordered ${r.lot.orderedLengthMm}, measured ${r.lot.measuredLengthMm} mm × ${r.lot.nos}` : `lot #${r.lotId}`,
          why: r.proposedReason ?? '',
        },
        cells: { receipt: <>{r.lot?.receipt.receiptNo}<div className="text-xs text-slate-500">{r.lot?.receipt.supplier} · {r.lot ? worksOrderNo(r.lot.receipt.orderId) : '–'}</div></> },
        action: admin ? (
          <form action={decideLotForm} className="flex flex-wrap justify-end gap-1">
            <Back to={back} />
            <input type="hidden" name="lotId" value={r.lotId} />
            <input name="remark" placeholder="Remark (needed to accept)" className={`${field} w-56`} />
            <button name="decision" value="REJECT" className="h-8 rounded bg-red-600 px-3 text-sm font-semibold text-white">Reject whole lot</button>
            <button name="decision" value="ACCEPT" className={btn}>Accept</button>
          </form>
        ) : (
          <BlockNote inline text="Awaiting Puja" clears="Puja accepts or rejects the lot on this tab" who="Admin decides" />
        ),
      }))}
    />
  );
}

async function Checklist({ receiptId, edit, back, role }: { receiptId: number; edit: boolean; back: string; role: string }) {
  if (!receiptId) return <p className="text-sm text-slate-600">Open a receipt’s checklist from “Receipts &amp; notes”.</p>;
  const c = await checklistOf(receiptId);
  const res = new Map(c.results.map((r) => [r.code, r]));
  const tone = c.state.state === 'COMPLETE' ? 'text-green-700' : c.state.state === 'FINDINGS' ? 'text-red-700' : 'text-amber-700';
  return (
    <form action={saveChecklistForm} className="space-y-2">
      <Back to={back} />
      <input type="hidden" name="receiptId" value={receiptId} />
      <p className="text-sm">
        Receipt <b>{c.receipt.receiptNo}</b> · {c.receipt.supplier} · <span className={`font-semibold ${tone}`}>{c.state.state}</span>
        {c.state.notOk.length > 0 && ' – findings go to Puja; nothing is rejected at the factory.'}
      </p>
      {c.state.notOk.length > 0 && <BlockNote text={`${c.state.notOk.length} check(s) Not OK`} clears="Puja decides the lot" href={fixHref(role, '/factory/rm-inward?tab=reviews')} label="Puja decides (lots)" />}
      <Table head={['Check', 'IS ref', 'Result', 'Remark']} min={800}>
        {c.items.map((i) => (
          <tr key={i.code}>
            <td className={td}>{i.label}{i.mandatory ? '' : <span className="text-xs text-slate-500"> (optional)</span>}</td>
            <td className={td}>{i.isRef}</td>
            <td className={td}>
              <select name={`r_${i.code}`} defaultValue={res.get(i.code)?.result ?? ''} className={field}>
                <option value="">–</option>
                <option value="OK">OK</option>
                <option value="NOT_OK">Not OK</option>
                <option value="NA">N/A</option>
              </select>
            </td>
            <td className={td}><input name={`m_${i.code}`} defaultValue={res.get(i.code)?.remark ?? ''} className={`${field} w-72`} /></td>
          </tr>
        ))}
      </Table>
      {edit && <button className={btn}>Save checklist</button>}
    </form>
  );
}

/** Bought-out received (user 14-12-2026): open bought-out lines (from the BOMs) – type "received now", added to the qty received to date. */
async function BoReceive({ back }: { back: string }) {
  const lines = (await purchaseLines().catch(() => [])).filter((l) => l.src === 'BO' && !l.orderCancelled && l.status !== 'CANCELLED');
  const [orders, vendors] = await Promise.all([prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true }, orderBy: { id: 'desc' } }), rmVendors().catch(() => [])]);
  return (
    <details style={{ margin: '10px 0', border: '1px solid #CBD5E1', borderRadius: 8, padding: 8 }}>
      <summary className="text-sm font-semibold" style={{ cursor: 'pointer' }}>Bought-out received ({lines.length} lines) · manual entry</summary>
      {lines.length > 0 && <form action={boReceiptsFactoryForm} className="space-y-2" style={{ marginTop: 8 }}>
        <input type="hidden" name="_back" value={back} />
        <table className="text-sm">
          <thead><tr><th className={td}>WO</th><th className={td}>Item · mark</th><th className={td}>Qty</th><th className={td}>Received</th><th className={td}>Received now</th></tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key}>
                <td className={td}>{worksOrderNo(l.orderId)}</td>
                <td className={td}>{l.item}{l.markNo ? ` · ${l.markNo}` : ''}</td>
                <td className={td}>{l.qty} {l.qtyUnit}</td>
                <td className={td}>{l.receivedQty || 0}</td>
                <td className={td}><input name={`rcv_${l.id}`} type="number" min={0.001} step="any" className={field} style={{ width: 90 }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <input name="rcvNote" placeholder="Challan / bill no." className={field} />{' '}
        <button className={btn}>Save bought-out received</button>
      </form>}
      {/* User 14-12-2026: manual bought-out entry – item not on the BOM bought-out list, typed by hand. */}
      <form action={boManualReceiveForm} className="flex flex-wrap items-end gap-2" style={{ marginTop: 12, borderTop: '1px dashed #CBD5E1', paddingTop: 8 }}>
        <input type="hidden" name="_back" value={back} />
        <b className="text-sm" style={{ width: '100%' }}>Manual bought-out entry (item not in the list)</b>
        <label className="text-sm">Item<br /><input name="itemName" required placeholder="Hinge 1x4 / Kabja" className={field} /></label>
        <label className="text-sm">Spec / size<br /><input name="spec" className={field} /></label>
        <label className="text-sm">Qty<br /><input name="qty" type="number" min={0.001} step="any" required className={field} style={{ width: 90 }} /></label>
        <label className="text-sm">Unit<br /><select name="uom" className={field} defaultValue="NOS">{['NOS', 'SET', 'KG', 'MTR', 'PKT'].map((u) => <option key={u}>{u}</option>)}</select></label>
        <label className="text-sm">Party<br /><input name="vendorName" list="bo-party-list" className={field} /><datalist id="bo-party-list">{vendors.map((v) => <option key={v.id} value={v.name} />)}</datalist></label>
        <label className="text-sm">Invoice / challan<br /><input name="invoiceNo" className={field} /></label>
        <label className="text-sm">For WO<br /><select name="orderId" className={field} defaultValue=""><option value="">–</option>{orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}</select></label>
        <label className="text-sm">Date<br /><input name="date" type="date" required defaultValue={new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)} className={field} /></label>
        <label className="text-sm">Remarks<br /><input name="remarks" className={field} /></label>
        <button className={btn}>Save manual bought-out</button>
      </form>
    </details>
  );
}
