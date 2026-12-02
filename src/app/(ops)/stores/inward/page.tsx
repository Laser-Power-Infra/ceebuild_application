import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { checklistOf, openPoView, pendingLotReviews, recentReceipts, rmVendors } from '@/modules/stores/server/inward';
import { todayIst } from '@/modules/stores/server/common';
import { decideLotForm, requeueNoteForm, saveChecklistForm, saveInwardForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, Msg, Page, Table, Tabs, td } from '@/modules/stores/ui/kit';

export const metadata = { title: 'RM inward · Ceebuild' };
export const dynamic = 'force-dynamic';

// RM inward (Puja 01-12-2026, spec 7B): vendor -> open PO -> section / length rows. No rejection at the factory
// (Puja decides). Receipt note to the vendor on every receipt (queued, auto-send flag OFF by default); a complaint
// notice (mail + WhatsApp) only when lengths are outside the agreed tolerance (existing vendor notices).

const NOTE_LABEL: Record<string, string> = { HELD_AUTO_SEND_OFF: 'Note held (auto-send OFF)', QUEUED: 'Note queued', SENT: 'Note sent', NO_NUMBER: 'No vendor WhatsApp', FAILED: 'Note failed' };

export default async function Page_({ searchParams }: { searchParams: Promise<{ tab?: string; vendor?: string; receipt?: string; msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'receipt.edit');
  const admin = role === 'Admin';
  const tab = sp.tab ?? 'entry';
  const vendorId = Number(sp.vendor) || 0;
  const back = `/stores/inward?tab=${tab}${vendorId ? `&vendor=${vendorId}` : ''}${sp.receipt ? `&receipt=${sp.receipt}` : ''}`;
  return (
    <Page title="RM inward" sub="Vendor → open PO → section / length rows · Puja decides rejections · receipt note to vendor on every receipt · complaint only outside tolerance">
      <Tabs base="/stores/inward" active={tab} tabs={[['entry', 'Inward entry'], ['receipts', 'Receipts & notes'], ['reviews', 'Puja decides (lots)'], ['checklist', 'Incoming checklist (IS)']]} />
      <Msg msg={sp.msg} />
      {tab === 'entry' && <Entry vendorId={vendorId} edit={edit} back={back} />}
      {tab === 'receipts' && <Receipts edit={edit} back={back} />}
      {tab === 'reviews' && <Reviews admin={admin} back={back} />}
      {tab === 'checklist' && <Checklist receiptId={Number(sp.receipt) || 0} edit={edit} back={back} />}
    </Page>
  );
}

async function Entry({ vendorId, edit, back }: { vendorId: number; edit: boolean; back: string }) {
  const vendors = await rmVendors();
  const groups = vendorId ? await openPoView(vendorId) : [];
  return (
    <>
      <form className="flex flex-wrap items-end gap-2" action="/stores/inward">
        <input type="hidden" name="tab" value="entry" />
        <label className="text-sm">
          Vendor{' '}
          <select name="vendor" defaultValue={vendorId || ''} className={field}>
            <option value="">– pick –</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <button className={btnGrey}>Show open POs</button>
      </form>
      {vendorId > 0 && !groups.length && <p className="text-sm text-slate-600">No open PO lines for this vendor (issued indent lines ordered to it with a balance).</p>}
      {groups.length > 0 && (
        <form action={saveInwardForm} className="space-y-3">
          <Back to={back} />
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
              <Table head={['Section', 'Ordered length', 'Ordered bars', 'Received before', 'Balance', 'Nos received', 'Measured length (mm)', 'Kg', 'Heat no.']}>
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
          <p className="text-xs text-slate-600">Every lot is saved as received – the factory never rejects. Lots outside the rules show “Proposed reject – Puja decides”. One GRN per indent; the cutting re-plan, reservation and vendor checks run as on the order&apos;s RM Receipt tab.</p>
          {edit ? <button className={btn}>Save inward</button> : <p className="text-sm text-slate-500">Read only.</p>}
        </form>
      )}
    </>
  );
}

async function Receipts({ edit, back }: { edit: boolean; back: string }) {
  const rs = await recentReceipts();
  return (
    <Table head={['Receipt', 'Supplier / order', 'Lots (section × length × nos)', 'Receipt note', 'Complaint (outside tolerance)', 'Checklist', 'TC', '']} min={1100}>
      {rs.map((r) => (
        <tr key={r.id}>
          <td className={td}><b>{r.receiptNo}</b><div className="text-xs text-slate-500">{r.date}</div></td>
          <td className={td}>{r.supplier}<div className="text-xs text-slate-500"><Link className="underline" href={`/orders/${r.orderId}`}>{r.poNumber}</Link></div></td>
          <td className={td}>
            {r.lots.map((l) => (
              <div key={l.id} className={l.state.pendingPuja ? 'text-amber-800' : ''}>
                {l.sectionLabel ?? l.sectionKey} × {l.measuredLengthMm} × {l.nos} <span className="text-xs">({l.state.label})</span>
              </div>
            ))}
          </td>
          <td className={td}>{r.note ? NOTE_LABEL[r.note] ?? r.note : '–'}</td>
          <td className={td}>{r.complaint ? `${r.complaint.noticeNo} (${r.complaint.status})` : 'none'}</td>
          <td className={td}><Link className="text-blue-700 underline" href={`/stores/inward?tab=checklist&receipt=${r.id}`}>{r.checks ? `${r.checks} checked` : 'Open'}</Link></td>
          <td className={td}><Link className="text-blue-700 underline" href={`/quality/tc?q=${encodeURIComponent(r.receiptNo)}`}>{r.tcs.length ? r.tcs.join(', ') : 'Add TC'}</Link></td>
          <td className={td}>
            {edit && !r.note && (
              <form action={requeueNoteForm}>
                <Back to={back} />
                <input type="hidden" name="receiptId" value={r.id} />
                <button className={btnGrey}>Queue note</button>
              </form>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}

async function Reviews({ admin, back }: { admin: boolean; back: string }) {
  const rv = await pendingLotReviews();
  if (!rv.length) return <p className="text-sm text-slate-600">No lot is waiting for Puja.</p>;
  return (
    <Table head={['Receipt', 'Lot', 'Why the rules would reject', 'Puja decides']} min={900}>
      {rv.map((r) => (
        <tr key={r.id}>
          <td className={td}>{r.lot?.receipt.receiptNo}<div className="text-xs text-slate-500">{r.lot?.receipt.supplier} · {r.lot?.receipt.order.poNumber}</div></td>
          <td className={td}>{r.lot ? `${r.lot.sectionLabel ?? r.lot.sectionKey} – ordered ${r.lot.orderedLengthMm}, measured ${r.lot.measuredLengthMm} mm × ${r.lot.nos}` : `lot #${r.lotId}`}</td>
          <td className={td}>{r.proposedReason ?? '–'}</td>
          <td className={td}>
            {admin ? (
              <form action={decideLotForm} className="flex flex-wrap gap-1">
                <Back to={back} />
                <input type="hidden" name="lotId" value={r.lotId} />
                <input name="remark" placeholder="Remark (needed to accept)" className={`${field} w-56`} />
                <button name="decision" value="REJECT" className="h-8 rounded bg-red-600 px-3 text-sm font-semibold text-white">Reject whole lot</button>
                <button name="decision" value="ACCEPT" className={btn}>Accept</button>
              </form>
            ) : (
              <span className="text-amber-800">Awaiting Puja</span>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}

async function Checklist({ receiptId, edit, back }: { receiptId: number; edit: boolean; back: string }) {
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
