'use client';

import { useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import {
  addExclusionAction,
  addVendorAckAction,
  attachCashBillAction,
  checkReceiptAction,
  createCashBuyAction,
  decideCashBuyAction,
  decideSuggestionAction,
  deleteAcceptanceRuleAction,
  purchaseExtrasAction,
  removeExclusionAction,
  saveAcceptanceRuleAction,
  saveRatingReviewAction,
  suggestVendorsAction,
  vendorRatingsAction,
  vendorSuggestionsAction,
} from '@/app/actions/purchaseExtras';
import { CATEGORY_LABEL, PURCHASE_CATEGORIES } from '@/lib/orderExec/purchase';
import { RATING_FACTORS, RATING_FACTOR_LABEL } from '@/lib/purchase/extras';
import { Badge, Card, dmy, inputCls, rs, run, td, th, useLoad } from '@/modules/orderExec/ui/shared';
import { KantaRecordCell } from '@/modules/factory/ui/KantaSlips';

type Act = <T>(p: Promise<import('@/lib/actionResult').ActionResult<T>>) => Promise<void>;

async function upload(kind: 'bill' | 'ack', file: File): Promise<{ key: string; name: string }> {
  const fd = new FormData();
  fd.append('file', file);
  const r = await fetch(`/api/record-files/${kind}`, { method: 'POST', body: fd });
  const j = (await r.json().catch(() => ({}))) as { key?: string; name?: string; error?: string };
  if (!r.ok || !j.key) throw new Error(j.error || 'Upload failed');
  return { key: j.key, name: j.name ?? file.name };
}

const TABS = [
  ['deliveries', 'Deliveries – committed / revised'],
  ['cash', 'Emergency & small cash'],
  ['rating', 'Vendor rating A–D'],
  ['rules', 'Acceptance rules'],
  ['mis', 'Monthly purchase MIS'],
  ['suggest', 'New vendors (AI)'],
] as const;

const RISK_TONE: Record<string, string> = { LATE: 'red', AT_RISK: 'red', SLIPPED: 'amber', OK: 'green', RECEIVED: 'green', NO_DATE: 'grey', AWAITING_APPROVAL: 'grey' };

/** Purchase extras on /planning/purchase (GAPS WP7). */
// Puja 06-12-2026: the extras are left-panel sub-items of RM Purchase Plan (?x=…); no button row.
export function PurchaseExtras({ role, tab: urlTab = null }: { role: string; tab?: string | null }) {
  const tab = (TABS.find(([k]) => k === urlTab)?.[0] ?? 'deliveries') as (typeof TABS)[number][0];
  const [month, setMonth] = useState(new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7));
  const { data, error, setError, reload } = useLoad(() => purchaseExtrasAction(month), [month]);
  const act: Act = async (p) => setError(await run(p, reload));
  const admin = can(role, 'purchase.approve');
  const canPropose = can(role, 'purchase.propose');
  return (
    <Card title={`Purchase extras – ${TABS.find(([k]) => k === tab)?.[1] ?? ''}`}>
      <FormError error={error} />
      {!data ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : tab === 'deliveries' ? (
        <Deliveries rows={data.deliveries} canEdit={canPropose} act={act} />
      ) : tab === 'cash' ? (
        <CashBuys data={data.cash} canPropose={canPropose} admin={admin} act={act} setError={setError} />
      ) : tab === 'rating' ? (
        <Ratings admin={admin} />
      ) : tab === 'rules' ? (
        <Rules data={data.rules} admin={admin} act={act} />
      ) : tab === 'mis' ? (
        <Mis mis={data.mis} month={month} setMonth={setMonth} />
      ) : (
        <Suggestions />
      )}
    </Card>
  );
}

type Data = Extract<Awaited<ReturnType<typeof purchaseExtrasAction>>, { success: true }>['data'];

function Deliveries({ rows, canEdit, act }: { rows: Data['deliveries']; canEdit: boolean; act: Act }) {
  const [ack, setAck] = useState<{ id: number; committedDate: string; revisedDate: string; revisionReason: string; ackMode: string; ackRef: string; fileKey: string; fileName: string } | null>(null);
  const [chk, setChk] = useState<{ id: number; orderedQty: string; receivedQty: string; lengthDevMm: string; weightDevPct: string; tcReceived: string; poRate: string; invoiceRate: string } | null>(null);
  const [res, setRes] = useState('');
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-500">
        Due = revised date, else the vendor&apos;s committed date, else the required (promised) date. Late / at-risk POs also show when the PO is due after the order&apos;s delivery date.
      </p>
      {ack && (
        <div className="flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
          <label>Committed <input type="date" className={inputCls} value={ack.committedDate} onChange={(e) => setAck({ ...ack, committedDate: e.target.value })} /></label>
          <label>Revised <input type="date" className={inputCls} value={ack.revisedDate} onChange={(e) => setAck({ ...ack, revisedDate: e.target.value })} /></label>
          <input className={`${inputCls} w-48`} placeholder="Reason for revision" value={ack.revisionReason} onChange={(e) => setAck({ ...ack, revisionReason: e.target.value })} />
          <select className={inputCls} value={ack.ackMode} onChange={(e) => setAck({ ...ack, ackMode: e.target.value })} aria-label="Mode">
            {['MAIL', 'WHATSAPP', 'PHONE', 'LETTER'].map((m) => <option key={m}>{m}</option>)}
          </select>
          <input className={`${inputCls} w-32`} placeholder="Ref (mail / msg)" value={ack.ackRef} onChange={(e) => setAck({ ...ack, ackRef: e.target.value })} />
          <input type="file" accept="image/*,application/pdf" className="text-xs" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const u = await upload('ack', f).catch((er: Error) => (setRes(er.message), null)); if (u) setAck({ ...ack, fileKey: u.key, fileName: u.name }); } }} />
          <Button size="sm" onClick={() => act(addVendorAckAction(ack.id, ack)).then(() => setAck(null))}>Save acknowledgement</Button>
          <button type="button" className="underline" onClick={() => setAck(null)}>cancel</button>
        </div>
      )}
      {chk && (
        <div className="flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
          {(['orderedQty', 'receivedQty', 'lengthDevMm', 'weightDevPct', 'poRate', 'invoiceRate'] as const).map((k) => (
            <input key={k} className={`${inputCls} w-28`} placeholder={{ orderedQty: 'Ordered qty', receivedQty: 'Received qty', lengthDevMm: 'Length dev mm', weightDevPct: 'Weight dev %', poRate: 'PO rate', invoiceRate: 'Invoice rate' }[k]} value={chk[k]} onChange={(e) => setChk({ ...chk, [k]: e.target.value })} />
          ))}
          <select className={inputCls} value={chk.tcReceived} onChange={(e) => setChk({ ...chk, tcReceived: e.target.value })} aria-label="TC">
            <option value="">TC n.a.</option>
            <option value="true">TC received</option>
            <option value="false">TC not received</option>
          </select>
          <Button
            size="sm"
            onClick={async () => {
              const r = await checkReceiptAction(chk.id, chk);
              setRes(r.success ? (r.data.accepted ? 'Accepted – within the acceptance rule.' : `Not accepted: ${r.data.failures.join('; ')}`) : r.error);
              if (r.success) setChk(null);
            }}
          >
            Check against the rule
          </Button>
          <button type="button" className="underline" onClick={() => setChk(null)}>cancel</button>
        </div>
      )}
      {res && <p className="text-xs font-semibold text-slate-700">{res}</p>}
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead>
            <tr>{['PO', 'Vendor', 'Items', 'Order', 'Required', 'Committed', 'Revised', 'Due', 'Risk', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`border-t border-slate-100 ${r.risk === 'LATE' || r.risk === 'AT_RISK' ? 'bg-rose-50' : ''}`}>
                <td className={td}>{r.proposalNo}</td>
                <td className={td}>{r.vendorName}</td>
                <td className={`${td} max-w-xs text-xs`}>{r.items}</td>
                <td className={`${td} text-xs`}>{r.poNumber ?? '–'}{r.orderDue ? <div className="text-[11px] text-slate-500">due {dmy(r.orderDue)}</div> : null}</td>
                <td className={td}>{dmy(r.required)}</td>
                <td className={td}>{dmy(r.committed)}</td>
                <td className={td}>{dmy(r.revised)}{r.revisions > 1 ? <div className="text-[11px] text-slate-500">{r.revisions} revisions</div> : null}{r.lastAck?.reason ? <div className="text-[11px] text-slate-500">{r.lastAck.reason}</div> : null}</td>
                <td className={td}>{dmy(r.due)}</td>
                <td className={td}><Badge tone={RISK_TONE[r.risk] ?? 'grey'}>{r.risk.replace('_', ' ')}</Badge>{r.slipDays ? <div className="text-[11px] text-slate-500">+{r.slipDays} d</div> : null}</td>
                <td className={`${td} whitespace-nowrap text-xs`}>
                  {canEdit && r.risk !== 'RECEIVED' && r.risk !== 'AWAITING_APPROVAL' && (
                    <button type="button" className="text-blue-700 underline" onClick={() => setAck({ id: r.id, committedDate: r.committed ?? '', revisedDate: '', revisionReason: '', ackMode: 'MAIL', ackRef: '', fileKey: '', fileName: '' })}>
                      + acknowledgement
                    </button>
                  )}
                  {canEdit && r.risk !== 'AWAITING_APPROVAL' && (
                    <div><button type="button" className="text-blue-700 underline" onClick={() => setChk({ id: r.id, orderedQty: '', receivedQty: '', lengthDevMm: '', weightDevPct: '', tcReceived: '', poRate: '', invoiceRate: '' })}>receipt check</button></div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="text-sm text-slate-500">No open PO.</p>}
      </div>
    </div>
  );
}

function CashBuys({ data, canPropose, admin, act, setError }: { data: Data['cash']; canPropose: boolean; admin: boolean; act: Act; setError: (s: string) => void }) {
  const empty = { kind: 'SMALL_CASH', buyDate: '', vendorName: '', category: 'CONSUMABLE', items: '', amount: '', reason: '', billFileKey: '', billFileName: '' };
  const [f, setF] = useState(empty);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-500">
        Small cash purchase: up to {rs(data.smallCashMaxRs)} with the bill photo. Emergency purchase: bought first, Puja approves within {data.approvalHours} h (red when overdue). Limits in Execution settings › Purchase.
      </p>
      {canPropose && (
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Kind">
            <option value="SMALL_CASH">Small cash purchase</option>
            <option value="EMERGENCY">Emergency purchase</option>
          </select>
          <input type="date" className={inputCls} value={f.buyDate} onChange={(e) => setF({ ...f, buyDate: e.target.value })} aria-label="Date" />
          <select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category">
            {PURCHASE_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
          <input className={`${inputCls} w-36`} placeholder="Vendor / shop" value={f.vendorName} onChange={(e) => setF({ ...f, vendorName: e.target.value })} />
          <input className={`${inputCls} w-56`} placeholder="Items" value={f.items} onChange={(e) => setF({ ...f, items: e.target.value })} />
          <input className={`${inputCls} w-24`} placeholder="Amount Rs" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          <input className={`${inputCls} w-48`} placeholder={f.kind === 'EMERGENCY' ? 'Reason (required)' : 'Reason'} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <label className="flex items-center gap-1">
            Bill
            <input type="file" accept="image/*,application/pdf" capture="environment" className="text-xs" onChange={async (e) => { const file = e.target.files?.[0]; if (file) { const u = await upload('bill', file).catch((er: Error) => (setError(er.message), null)); if (u) setF({ ...f, billFileKey: u.key, billFileName: u.name }); } }} />
          </label>
          {f.billFileKey && <Badge tone="green">bill attached</Badge>}
          <Button size="sm" onClick={() => act(createCashBuyAction(f)).then(() => setF(empty))}>Save</Button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead><tr>{['No.', 'Kind', 'Date', 'Vendor', 'Items', 'Amount', 'Reason', 'Bill / kanta slip', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id} className={`border-t border-slate-100 ${r.overdue ? 'bg-rose-50' : ''}`}>
                <td className={td}>{r.buyNo}</td>
                <td className={td}><Badge tone={r.kind === 'EMERGENCY' ? 'red' : 'blue'}>{r.kind === 'EMERGENCY' ? 'Emergency' : 'Small cash'}</Badge></td>
                <td className={td}>{dmy(r.buyDate)}</td>
                <td className={td}>{r.vendorName ?? ''}</td>
                <td className={`${td} max-w-xs text-xs`}>{r.items}</td>
                <td className={td}>{rs(r.amount)}</td>
                <td className={`${td} text-xs`}>{r.reason ?? ''}</td>
                <td className={`${td} text-xs`}>
                  {r.hasBill ? <a className="text-blue-700 underline" href={`/api/record-files/bill?id=${r.id}`} target="_blank" rel="noreferrer">bill</a> : canPropose ? (
                    <input type="file" accept="image/*,application/pdf" className="w-32 text-xs" onChange={async (e) => { const file = e.target.files?.[0]; if (file) { const u = await upload('bill', file).catch((er: Error) => (setError(er.message), null)); if (u) await act(attachCashBillAction(r.id, u.key, u.name)); } }} />
                  ) : <span className="text-rose-700">missing</span>}
                  {/* Rule 218 (Puja 10-12-2026): kanta slips (empty / loaded vehicle) next to the bill photo. */}
                  <div className="mt-0.5">
                    <KantaRecordCell stage="CASH_PURCHASE" refKind="CASH_PURCHASE" refId={r.id} canEdit={canPropose} title={`Kanta slips – ${r.buyNo}`} />
                  </div>
                </td>
                <td className={td}>
                  <Badge tone={r.status === 'APPROVED' ? 'green' : r.status === 'REJECTED' ? 'red' : 'amber'}>{r.status}</Badge>
                  {r.overdue && <div className="text-[11px] text-rose-700">approval overdue</div>}
                  {r.decidedByName && <div className="text-[11px] text-slate-500">{r.decidedByName}{r.decisionRemark ? `: ${r.decisionRemark}` : ''}</div>}
                  {admin && r.status === 'PENDING' && (
                    <div className="mt-1 flex gap-2 text-xs">
                      <button type="button" className="text-emerald-700 underline" onClick={() => act(decideCashBuyAction(r.id, true, ''))}>approve</button>
                      <button type="button" className="text-rose-700 underline" onClick={() => act(decideCashBuyAction(r.id, false, window.prompt('Reason for rejecting') ?? ''))}>reject</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.rows.length && <p className="text-sm text-slate-500">None yet.</p>}
      </div>
    </div>
  );
}

function Ratings({ admin }: { admin: boolean }) {
  const { data, error, setError, reload } = useLoad(() => vendorRatingsAction(), []);
  const [edit, setEdit] = useState<{ partyId: number; name: string; v: Record<string, string>; remarks: string } | null>(null);
  if (!data) return <p className="text-sm text-slate-500">{error || 'Loading…'}</p>;
  const w = RATING_FACTORS.map((f) => `${RATING_FACTOR_LABEL[f]} ${data.weights[f]}`).join(', ');
  return (
    <div className="flex flex-col gap-3">
      <FormError error={error} />
      <p className="text-xs text-slate-500">
        Factor scores 0–100 from actual supplies (on-time from PO received vs promised; quantity / dimensions / TC / price from receipt checks; quality in use from rejection %). Weights: {w}. Grade A ≥ {data.cut.a}, B ≥ {data.cut.b}, C ≥ {data.cut.c}, else D – a D review puts the vendor on hold.
      </p>
      {edit && (
        <div className="flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
          <b>{edit.name}</b>
          {RATING_FACTORS.map((f) => (
            <label key={f} className="flex flex-col">
              {RATING_FACTOR_LABEL[f]}
              <input className={`${inputCls} w-20`} value={edit.v[f] ?? ''} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, [f]: e.target.value } })} />
            </label>
          ))}
          <input className={`${inputCls} w-56`} placeholder="Remarks (required for D)" value={edit.remarks} onChange={(e) => setEdit({ ...edit, remarks: e.target.value })} />
          <Button size="sm" onClick={async () => { setError(await run(saveRatingReviewAction(edit.partyId, { ...edit.v, remarks: edit.remarks }), reload)); setEdit(null); }}>Save review</Button>
          <button type="button" className="underline" onClick={() => setEdit(null)}>cancel</button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead><tr>{['Vendor', 'Status', ...RATING_FACTORS.map((f) => RATING_FACTOR_LABEL[f]), 'From data', 'Last review', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.partyId} className="border-t border-slate-100">
                <td className={td}>{r.name}</td>
                <td className={td}><Badge tone={r.vendorStatus === 'ON_HOLD' ? 'red' : 'green'}>{r.vendorStatus}</Badge></td>
                {RATING_FACTORS.map((f) => <td key={f} className={`${td} text-xs`}>{r.suggested[f] ?? '–'}</td>)}
                <td className={td}>{r.suggestedGrade.grade ? <Badge tone={gradeTone(r.suggestedGrade.grade)}>{r.suggestedGrade.grade} · {r.suggestedGrade.score}</Badge> : '–'}</td>
                <td className={`${td} text-xs`}>{r.last ? <><Badge tone={gradeTone(r.last.grade)}>{r.last.grade} · {r.last.score}</Badge><div className="text-[11px] text-slate-500">{r.last.by}, {dmy(r.last.at)}</div></> : '–'}</td>
                <td className={`${td} text-xs`}>
                  {admin && <button type="button" className="text-blue-700 underline" onClick={() => setEdit({ partyId: r.partyId, name: r.name, v: Object.fromEntries(RATING_FACTORS.map((f) => [f, r.suggested[f] === null ? '' : String(r.suggested[f])])), remarks: '' })}>review</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
const gradeTone = (g: string | null) => (g === 'A' ? 'green' : g === 'B' ? 'blue' : g === 'C' ? 'amber' : 'red');

function Rules({ data, admin, act }: { data: Data['rules']; admin: boolean; act: Act }) {
  const empty = { category: 'RM', partyId: '', excessPctMax: '', shortPctMax: '', lengthAllowMm: '', weightTolPct: '', tcMandatory: false, ratePerPo: true, remarks: '' };
  const [f, setF] = useState(empty);
  const v = (n: number | null, u: string) => (n === null ? '–' : `${n}${u}`);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-500">Category defaults (amber = seeded, confirm) and vendor-specific limits (set from data after the stock take). An empty vendor field takes the category default. Receipt checks use these; the RM receipt module keeps its own vendor tolerances.</p>
      {admin && (
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category">
            {PURCHASE_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
          <select className={inputCls} value={f.partyId} onChange={(e) => setF({ ...f, partyId: e.target.value })} aria-label="Vendor">
            <option value="">Category default</option>
            {data.vendors.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {(['excessPctMax', 'shortPctMax', 'lengthAllowMm', 'weightTolPct'] as const).map((k) => (
            <input key={k} className={`${inputCls} w-28`} placeholder={{ excessPctMax: 'Excess max %', shortPctMax: 'Short max %', lengthAllowMm: 'Length +mm', weightTolPct: 'Weight ±%' }[k]} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          ))}
          <label className="flex items-center gap-1"><input type="checkbox" checked={f.tcMandatory} onChange={(e) => setF({ ...f, tcMandatory: e.target.checked })} /> TC mandatory</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={f.ratePerPo} onChange={(e) => setF({ ...f, ratePerPo: e.target.checked })} /> Rate as per PO</label>
          <input className={`${inputCls} w-40`} placeholder="Remarks" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
          <Button size="sm" onClick={() => act(saveAcceptanceRuleAction(f)).then(() => setF(empty))}>Save rule</Button>
        </div>
      )}
      <table className="min-w-full">
        <thead><tr>{['Category', 'Vendor', 'Excess', 'Short', 'Length allowance', 'Weight tol.', 'TC', 'Rate per PO', 'Remarks', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.id ?? 0} className={`border-t border-slate-100 ${r.pendingInput ? 'bg-amber-50' : ''}`}>
              <td className={td}>{r.category}</td>
              <td className={td}>{r.vendorName ?? <span className="text-slate-500">default</span>}</td>
              <td className={td}>{v(r.excessPctMax, ' %')}</td>
              <td className={td}>{v(r.shortPctMax, ' %')}</td>
              <td className={td}>{v(r.lengthAllowMm, ' mm')}</td>
              <td className={td}>{v(r.weightTolPct, ' %')}</td>
              <td className={td}>{r.tcMandatory ? 'mandatory' : '–'}</td>
              <td className={td}>{r.ratePerPo ? 'yes' : '–'}</td>
              <td className={`${td} text-xs`}>{r.remarks ?? ''}</td>
              <td className={`${td} text-xs`}>
                {admin && (
                  <button type="button" className="text-blue-700 underline" onClick={() => setF({ category: r.category, partyId: r.partyId ? String(r.partyId) : '', excessPctMax: r.excessPctMax?.toString() ?? '', shortPctMax: r.shortPctMax?.toString() ?? '', lengthAllowMm: r.lengthAllowMm?.toString() ?? '', weightTolPct: r.weightTolPct?.toString() ?? '', tcMandatory: r.tcMandatory, ratePerPo: r.ratePerPo, remarks: r.remarks ?? '' })}>edit</button>
                )}
                {admin && r.partyId && r.id && <button type="button" className="ml-2 text-rose-700 underline" onClick={() => act(deleteAcceptanceRuleAction(r.id))}>remove</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Mis({ mis, month, setMonth }: { mis: Data['mis']; month: string; setMonth: (m: string) => void }) {
  const tiles: [string, string][] = [
    ['POs proposed', String(mis.posProposed)],
    ['POs approved', `${mis.posApproved} · ${rs(mis.approvedValue)}`],
    ['POs rejected', String(mis.posRejected)],
    ['Received', `${mis.received} (${mis.onTimePct ?? '–'} % on time)`],
    ['Avg rejection', mis.avgRejectionPct === null ? '–' : `${mis.avgRejectionPct} %`],
    ['Avg approval time', mis.avgApprovalHours === null ? '–' : `${mis.avgApprovalHours} h`],
    ['Emergency purchases', `${mis.emergency.count} · ${rs(mis.emergency.amount)}`],
    ['Small cash', `${mis.smallCash.count} · ${rs(mis.smallCash.amount)}`],
  ];
  return (
    <div className="flex flex-col gap-3">
      <label className="text-xs">Month <input type="month" className={inputCls} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {tiles.map(([l, v]) => (
          <div key={l} className="rounded border border-slate-200 p-2">
            <div className="text-[11px] text-slate-500">{l}</div>
            <div className="text-sm font-semibold text-slate-800">{v}</div>
          </div>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <table className="min-w-full">
          <thead><tr>{['Category', 'POs', 'Value'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{mis.byCategory.map((c) => <tr key={c.category} className="border-t border-slate-100"><td className={td}>{c.category}</td><td className={td}>{c.pos}</td><td className={td}>{rs(c.value)}</td></tr>)}</tbody>
        </table>
        <table className="min-w-full">
          <thead><tr>{['Top vendors', 'POs', 'Value'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{mis.topVendors.map((c) => <tr key={c.vendor} className="border-t border-slate-100"><td className={td}>{c.vendor}</td><td className={td}>{c.pos}</td><td className={td}>{rs(c.value)}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

function Suggestions() {
  const { data, error, setError, reload } = useLoad(() => vendorSuggestionsAction(), []);
  const [f, setF] = useState({ category: 'RM', itemText: '', region: '' });
  const [busy, setBusy] = useState(false);
  const [ex, setEx] = useState({ name: '', gstin: '', reason: '' });
  if (!data) return <p className="text-sm text-slate-500">{error || 'Loading…'}</p>;
  const act: Act = async (p) => setError(await run(p, reload));
  return (
    <div className="flex flex-col gap-3">
      <FormError error={error} />
      <p className="text-xs text-slate-500">
        Only when you press Suggest: one AI call through the AI spend guard (budget / pause on /admin/ai-guard). Never client names; vendors already in the master and excluded vendors are never suggested; RM only mill-authorised dealers; GSTIN checked by format + check digit (verify on the GST portal before approval). Approve = vendor master entry on probation, vendor approval PENDING (no PO until documents and GSTIN are verified).
      </p>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category">
          {PURCHASE_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
        <input className={`${inputCls} w-56`} placeholder="Item (e.g. ISMC 100, M16 HDG bolts)" value={f.itemText} onChange={(e) => setF({ ...f, itemText: e.target.value })} />
        <input className={`${inputCls} w-40`} placeholder="Region (optional)" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} />
        <Button size="sm" disabled={busy} onClick={async () => { setBusy(true); await act(suggestVendorsAction(f)); setBusy(false); }}>{busy ? 'Asking…' : 'Suggest (1 AI call)'}</Button>
      </div>
      <table className="min-w-full">
        <thead><tr>{['Vendor', 'Category / item', 'Place', 'GSTIN', 'Mill auth.', 'Source', 'Status', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.id} className="border-t border-slate-100">
              <td className={td}>{r.name}{r.reason ? <div className="text-[11px] text-slate-500">{r.reason}</div> : null}</td>
              <td className={`${td} text-xs`}>{r.category}{r.itemText ? ` – ${r.itemText}` : ''}</td>
              <td className={`${td} text-xs`}>{[r.city, r.state].filter(Boolean).join(', ')}</td>
              <td className={`${td} text-xs`}>{r.gstin ? <>{r.gstin} <Badge tone={r.gstinOk ? 'green' : 'red'}>{r.gstinOk ? 'format ok' : 'invalid'}</Badge></> : '–'}</td>
              <td className={td}>{r.millAuthorised === null ? '–' : r.millAuthorised ? 'yes' : 'no'}</td>
              <td className={`${td} text-xs`}>{r.sourceUrl && /^https?:\/\//.test(r.sourceUrl) ? <a className="text-blue-700 underline" href={r.sourceUrl} target="_blank" rel="noreferrer noopener">listing</a> : '–'}</td>
              <td className={td}><Badge tone={r.status === 'PROBATION' ? 'blue' : r.status === 'SUGGESTED' ? 'amber' : 'grey'}>{r.status}</Badge>{r.probationTill ? <div className="text-[11px] text-slate-500">till {dmy(r.probationTill)}</div> : null}</td>
              <td className={`${td} whitespace-nowrap text-xs`}>
                {r.status === 'SUGGESTED' && (
                  <>
                    <button type="button" className="text-emerald-700 underline" onClick={() => act(decideSuggestionAction(r.id, 'APPROVE', { probationDays: window.prompt('Probation days', '90') ?? '90' }))}>approve</button>{' '}
                    <button type="button" className="text-rose-700 underline" onClick={() => act(decideSuggestionAction(r.id, 'REJECT', { remark: window.prompt('Reason') ?? '' }))}>reject</button>{' '}
                    <button type="button" className="text-slate-700 underline" onClick={() => act(decideSuggestionAction(r.id, 'EXCLUDE', { remark: window.prompt('Reason for excluding') ?? '' }))}>exclude</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="rounded border border-slate-200 p-2 text-xs">
        <b>Excluded vendors (never suggested)</b>
        <div className="mt-1 flex flex-wrap items-end gap-2">
          <input className={`${inputCls} w-48`} placeholder="Name" value={ex.name} onChange={(e) => setEx({ ...ex, name: e.target.value })} />
          <input className={`${inputCls} w-40`} placeholder="GSTIN" value={ex.gstin} onChange={(e) => setEx({ ...ex, gstin: e.target.value })} />
          <input className={`${inputCls} w-48`} placeholder="Reason" value={ex.reason} onChange={(e) => setEx({ ...ex, reason: e.target.value })} />
          <Button size="sm" onClick={() => act(addExclusionAction(ex)).then(() => setEx({ name: '', gstin: '', reason: '' }))}>Add</Button>
        </div>
        <ul className="mt-2">
          {data.excluded.map((e) => (
            <li key={e.id}>{e.name}{e.gstin ? ` (${e.gstin})` : ''}{e.reason ? ` – ${e.reason}` : ''} <button type="button" className="text-rose-700 underline" onClick={() => act(removeExclusionAction(e.id))}>remove</button></li>
          ))}
        </ul>
      </div>
    </div>
  );
}
