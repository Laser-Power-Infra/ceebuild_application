'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { BomChip, refreshBomStatus } from '@/components/BomChip';
import { confirmBomAction } from '@/app/actions/bom';
import { askPujaPlanExtraAction, generateReceiptPlanAction, planFromReceiptsAction } from '@/app/actions/dailyPlan';
import { decideLotAction } from '@/app/actions/rm';
import { defaultWindow } from '@/lib/planning/receiptPlan';
import { patternText } from '@/lib/planning/dailyPlan';
import type { BomIssueRow, LotDecisionRow, ReceiptPlanPreview } from '../dailyPlanTypes';
import { McTag } from '@/modules/orders/ui/McTag';
import { useOrderMc } from '@/modules/orders/ui/useOrderMc';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';
import { NO_CUT_FILTER, cutFilterOn, cutMatch, cutMatchAny, sectionOnly, shownOf, type CutFilter, type CutRow } from '@/lib/factory/cutFilter';

// Plan from received material (Puja 06-12-2026): vendor + receipt dates -> one combined plan, order-wise cards for
// the next working day; Draft-BOM orders are "Provisional" with their BOM issues and "Validate BOM" right here.

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kg = (v: number | null | undefined) => (v === null || v === undefined ? '–' : Math.round(v).toLocaleString('en-IN'));
const field = 'h-9 rounded border border-slate-300 bg-white px-2 text-sm';
const btn = 'h-9 rounded px-3 text-sm font-semibold disabled:opacity-50';
type Msg = (tone: 'red' | 'green' | 'amber', text: string) => void;

/** BOM issue rows (read-only: rows are fixed or accepted with a reason on the order's BOM tab, never here). */
export function BomIssueTable({ rows, more }: { rows: BomIssueRow[]; more: number }) {
  return (
    <table className="mt-1 w-full text-xs">
      <thead className="bg-rose-50 text-left text-rose-900"><tr><th className="p-1">Row</th><th>Mark</th><th>Section</th><th>Length mm</th><th>Qty</th><th>Issue</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.pieceId} className="border-t">
            <td className="p-1">{r.rowNo}</td>
            <td>{r.markNo ?? '–'}</td>
            <td>{r.section ?? '–'}</td>
            <td>{r.lengthMm ?? '–'}</td>
            <td>{r.qty ?? '–'}</td>
            <td className="text-rose-800">{r.issues}</td>
          </tr>
        ))}
        {more > 0 && <tr><td colSpan={6} className="p-1 text-slate-500">+ {more} more row(s) – see the BOM tab.</td></tr>}
      </tbody>
    </table>
  );
}

/**
 * "Validate BOM" (✓ Correct BOM). Rows with open issues (after the ones accepted with a reason – Puja 10-12-2026):
 * Satya / Office resolve them in "To validate this BOM" on the BOM tab (link here), an Admin may override with a note
 * (logged). A row without a quantity blocks everyone – the server says so.
 */
export function ValidateBom({ orderId, uploadId, flaggedRows, admin, onDone }: { orderId: number; uploadId: number | null; flaggedRows: number; admin: boolean; onDone: (ok: boolean, text: string) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!uploadId) return <a className="text-blue-700 underline" href={`/orders/${orderId}?tab=bom`}>No BOM – upload</a>;
  if (flaggedRows > 0 && !admin)
    return (
      <a className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 underline" href={`/orders/${orderId}?tab=bom`} title="Open the BOM tab: fix each row or accept it with a reason, then press ✓ Correct BOM.">
        Resolve {flaggedRows} row(s) on the BOM tab →
      </a>
    );
  const blocked = flaggedRows > 0 && !note.trim();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {flaggedRows > 0 && admin && <input className="h-7 w-48 rounded border px-1 text-xs" placeholder="Override note (rows with issues)" value={note} onChange={(e) => setNote(e.target.value)} />}
      <button
        className="rounded bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white disabled:opacity-50"
        disabled={busy || blocked}
        title={flaggedRows > 0 ? 'Admin override of the rows with issues (a row without quantity cannot be overridden).' : ''}
        onClick={async () => {
          setBusy(true);
          const r = await confirmBomAction(uploadId, note);
          setBusy(false);
          onDone(r.success, r.success ? 'BOM validated (✓ Correct BOM).' : r.error);
        }}
      >
        Validate BOM
      </button>
      <a className="text-xs text-blue-700 underline" href={`/orders/${orderId}?tab=bom`}>open BOM</a>
    </span>
  );
}

export function ReceiptPlanPanel({
  admin,
  msg,
  onCards,
  cut = NO_CUT_FILTER,
  onCutRows,
}: {
  admin: boolean;
  msg: Msg;
  onCards: (planDate: string) => void;
  /** Section / cut-length filter of the daily plan (Puja 10-12-2026): narrows the groups, lots and spare-bar rows shown. */
  cut?: CutFilter;
  /** Sections / cut lengths of this preview, for the filter's dropdown and count. */
  onCutRows?: (x: { rows: CutRow[]; groups: { section: string; lengths: number[] }[] }) => void;
}) {
  const w = defaultWindow(today(), 2);
  const [vendorId, setVendorId] = useState('');
  const [from, setFrom] = useState(w.from);
  const [to, setTo] = useState(w.to);
  const [pv, setPv] = useState<ReceiptPlanPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [wa, setWa] = useState<{ id: number; text: string; link: string | null } | null>(null);
  const mc = useOrderMc((pv?.orders ?? []).map((o) => o.orderId)); // manufacturing clearance per order (Puja 10-12-2026)

  const load = useCallback(() => {
    setBusy(true);
    void planFromReceiptsAction({ vendorId: vendorId || null, from, to }).then((r) => {
      setBusy(false);
      if (r.success) setPv(r.data);
      else msg('red', r.error);
    });
  }, [vendorId, from, to, msg]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!onCutRows) return;
    const groups = (pv?.groups ?? []).map((g) => ({ section: g.sectionLabel, lengths: g.lines.map((l) => l.lengthMm) }));
    onCutRows({
      rows: [...groups.flatMap((g) => g.lengths.map((lengthMm) => ({ section: g.section, lengthMm }))), ...(pv?.lots ?? []).map((l) => ({ section: l.section, lengthMm: null })), ...(pv?.needsApproval ?? []).map((n) => ({ section: n.sectionLabel, lengthMm: null }))],
      groups,
    });
  }, [pv, onCutRows]);
  const cutOn = cutFilterOn(cut);
  const secOnly = sectionOnly(cut);
  const shownGroups = (pv?.groups ?? []).filter((g) => cutMatchAny(cut, g.sectionLabel, g.lines.map((l) => l.lengthMm)));
  const shownLots = (pv?.lots ?? []).filter((l) => cutMatch(secOnly, l.section, null));
  const shownNeeds = (pv?.needsApproval ?? []).filter((n) => cutMatch(secOnly, n.sectionLabel, null));

  const generate = async () => {
    setBusy(true);
    const r = await generateReceiptPlanAction({ vendorId: vendorId || null, from, to });
    setBusy(false);
    if (!r.success) return msg('red', r.error);
    msg(r.data.warnings.length ? 'amber' : 'green', `${r.data.planNo} (${dmy(r.data.planDate)}): ${r.data.cards} card(s) generated, order-wise.${r.data.warnings.length ? ' ' + r.data.warnings.join(' ') : ''}${r.data.notes.length ? ' ' + r.data.notes.join(' ') : ''}`);
    onCards(r.data.planDate);
    load();
  };
  const ask = async () => {
    setBusy(true);
    const r = await askPujaPlanExtraAction({ vendorId: vendorId || null, from, to });
    setBusy(false);
    if (!r.success) return msg('red', r.error);
    setWa(r.data);
    if (r.data.link) window.open(r.data.link, '_blank', 'noopener,noreferrer');
    msg('green', `Approval request #${r.data.id} raised.${r.data.link ? ' WhatsApp opened – tap Send.' : ' No mobile for Puja set (PUJA_NOTICE_MOBILE) – copy the text below.'}`);
    load();
  };

  const waiting = pv?.lots.filter((l) => l.cls === 'WAITING') ?? [];
  const provisional = pv?.orders.filter((o) => o.provisional) ?? [];
  return (
    <section className="space-y-3 rounded border bg-white p-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">Vendor<br />
          <select className={field} value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">All vendors</option>
            {(pv?.vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className="text-xs">Received from<br /><input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs">to<br /><input type="date" className={field} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button className={`${btn} bg-slate-100`} disabled={busy} onClick={load}>Refresh</button>
        {admin && <button className={`${btn} bg-blue-600 text-white`} disabled={busy || !pv?.groups.some((g) => !g.provisional)} onClick={generate}>Generate cards (tomorrow{pv ? ` ${dmy(pv.planDate)}` : ''})</button>}
        {pv && <span className="text-xs text-slate-600">{pv.receipts} receipt(s) · {pv.lots.length} lot(s) · cards dated {dmy(pv.planDate)}</span>}
      </div>
      {pv?.warnings.length ? <ul className="list-disc pl-5 text-xs text-amber-800">{pv.warnings.map((x, k) => <li key={k}>{x}</li>)}</ul> : null}

      {pv && (
        <details>
          <summary className="cursor-pointer text-xs font-semibold">Lots received ({cutOn ? shownOf(shownLots.length, pv.lots.length, '– section filter') : pv.lots.length}{waiting.length ? ` · ${waiting.length} waiting for a decision` : ''})</summary>
          <table className="mt-1 w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600"><tr><th className="p-1">Receipt</th><th>Date</th><th>Order</th><th>Section</th><th>Ordered / measured mm</th><th>Nos</th><th>Length</th><th>Decision</th><th>Shares</th></tr></thead>
            <tbody>
              {shownLots.map((l) => (
                <tr key={l.lotId} className={`border-t ${l.cls === 'WAITING' ? 'bg-amber-50' : l.cls === 'REJECTED' ? 'bg-rose-50 text-slate-500' : ''}`}>
                  <td className="p-1">{l.receiptNo}</td><td>{dmy(l.receiptDate)}</td><td>{worksOrderNo(l.orderId)}</td><td>{l.section}</td><td>{l.orderedLengthMm} / {l.measuredLengthMm}</td><td>{l.nos}</td><td>{l.lengthStatus}</td>
                  <td>{l.cls === 'WAITING' ? <span className="font-semibold text-amber-800">{l.decision} – decide in Flags to Puja</span> : l.decision}</td><td>{l.shares}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {pv && (
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-600"><tr><th className="p-1">Order</th><th>Priority</th><th>Role</th><th>BOM</th><th>Pcs planned</th><th>Bars</th><th>Kg</th><th>Held marks (drawing)</th></tr></thead>
          <tbody>
            {pv.orders.map((o) => (
              <Fragment key={o.orderId}>
                <tr className="border-t align-top">
                  <td className="p-1"><a className="font-semibold text-blue-700 underline" href={factoryOrderHref(o.orderId)}>{worksOrderNo(o.orderId)}</a><BomChip orderId={o.orderId} className="ml-1" /><div className="text-slate-500">{o.deliveryDue ? `due ${dmy(o.deliveryDue)}` : ''}</div><McTag mc={mc.get(o.orderId)} orderId={o.orderId} /></td>
                  <td>{o.priority}</td>
                  <td>{o.role === 'RECEIPT' ? 'Material came for it' : o.role === 'OFFCUT' ? 'Offcut use (MC received, no indent yet)' : 'Approved by Puja'}</td>
                  <td>
                    {o.provisional ? (
                      <>
                        <span className="rounded bg-amber-100 px-1 font-semibold text-amber-900">Provisional – {o.bomStatus === 'NONE' ? 'no BOM' : o.flaggedRows ? `Draft, ${o.flaggedRows} row(s) with issues` : 'Draft'}</span>
                        {o.flaggedRows > 0 && <button className="ml-1 text-blue-700 underline" onClick={() => setOpen((x) => ({ ...x, [o.orderId]: !x[o.orderId] }))}>{open[o.orderId] ? 'hide issues' : 'show issues'}</button>}
                        <div className="mt-1"><ValidateBom orderId={o.orderId} uploadId={o.uploadId} flaggedRows={o.flaggedRows} admin={admin} onDone={(ok, t) => (msg(ok ? 'green' : 'red', `${worksOrderNo(o.orderId)}: ${t}`), ok && (refreshBomStatus(o.orderId), load()))} /></div>
                        <div className="text-amber-800">Validate BOM to make cards</div>
                      </>
                    ) : <span className="text-green-700">✓ Correct</span>}
                  </td>
                  <td>{o.pieces}</td>
                  <td>{o.bars}</td>
                  <td>{kg(o.kg)}</td>
                  <td>{o.heldMarks.length ? <span className="text-amber-800">{o.heldMarks.slice(0, 6).join(', ')}{o.heldMarks.length > 6 ? ' …' : ''} – <a className="underline" href="/factory/drawing-validation">validate</a></span> : '–'}</td>
                </tr>
                {open[o.orderId] && <tr><td colSpan={8} className="p-1"><BomIssueTable rows={o.issues} more={o.flaggedRows - o.issues.length} /></td></tr>}
              </Fragment>
            ))}
            {!pv.orders.length && <tr><td colSpan={8} className="p-2 text-slate-500">No order to plan from these receipts.</td></tr>}
          </tbody>
        </table>
      )}

      {pv && pv.groups.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold">
            Combined cutting plan – one card per order + section + bar length
            {cutOn && <span className="ml-2 text-xs font-normal text-amber-800">{shownOf(shownGroups.length, pv.groups.length, 'groups')} (section filter) – Generate cards still makes the cards of all groups</span>}
          </h3>
          {shownGroups.map((g) => (
            <div key={g.key} className={`rounded border p-2 ${g.provisional ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}>
              <div className="text-xs">
                <b>{worksOrderNo(g.orderId)}</b> · {g.sectionLabel} · bar {g.barLengthMm} mm · {g.bars} bar(s) · {g.pieces} pcs · {kg(g.kg)} kg · scrap {g.scrapPct}%
                {g.provisional && <b className="ml-2 text-amber-800">Provisional – no card until the BOM is validated</b>}
              </div>
              <div className="text-xs text-slate-700">{g.patterns.map((p, k) => <span key={k} className="mr-3">{p.bars} bar(s) [{patternText(p.cuts)}] scrap {p.scrapPct}%</span>)}</div>
              <table className="mt-1 w-full text-xs">
                <tbody>
                  {g.lines.map((l, k) => (
                    <tr key={k} className="border-t">
                      <td className="p-1">{worksOrderNo(l.orderId)}</td><td className="font-semibold">{l.markNo}</td><td>{l.lengthMm} mm</td><td>{l.pcs} pcs</td><td>{kg(l.kg)} kg</td>
                      <td className="text-violet-800">{l.tag ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {pv && pv.needsApproval.length > 0 && (
        <div className="rounded border border-rose-200 bg-rose-50 p-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="mr-auto font-semibold text-rose-900">Needs Puja&apos;s approval – other orders that could use the spare bars (not planned, no cards)</h3>
            {admin && <button className={`${btn} bg-green-600 text-white`} disabled={busy} onClick={ask}>Ask Puja (WhatsApp)</button>}
          </div>
          <table className="mt-1 w-full text-xs">
            <thead className="text-left text-slate-600"><tr><th className="p-1">Order</th><th>Section / bar</th><th>Bars</th><th>Marks</th><th>Pcs</th><th>Kg</th></tr></thead>
            <tbody>
              {shownNeeds.map((n, k) => (
                <tr key={k} className="border-t align-top">
                  <td className="p-1">{worksOrderNo(n.orderId)}</td><td>{n.sectionLabel} · {n.barLengthMm} mm</td><td>{n.bars}</td>
                  <td>{n.marks.map((m) => `${m.markNo} × ${m.pcs}`).join(', ')}</td><td>{n.pcs}</td><td>{kg(n.kg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {wa && !wa.link && <textarea readOnly className="mt-2 h-20 w-full rounded border p-1 text-xs" value={wa.text} onFocus={(e) => e.currentTarget.select()} />}
        </div>
      )}
      {pv && pv.requests.length > 0 && (
        <p className="text-xs text-slate-600">Approval requests: {pv.requests.map((r) => `#${r.id} ${r.status.toLowerCase()}`).join(' · ')} (<a className="underline" href="/approvals">Approvals</a>)</p>
      )}
      {provisional.length > 0 && <p className="text-xs text-amber-800">{provisional.length} order(s) Provisional: their bars stay reserved for them; validate the BOM and press Generate cards again.</p>}
    </section>
  );
}

/** Flags to Puja: received lots waiting for a decision (Use / Debit note / Reject) + short-bar suggestion. */
export function LotDecisions({ rows, admin, onDone }: { rows: LotDecisionRow[]; admin: boolean; onDone: (ok: boolean, text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const decide = async (r: LotDecisionRow, d: 'USE' | 'DEBIT_NOTE' | 'REJECT') => {
    const remark = window.prompt(`${d === 'USE' ? 'Use' : d === 'DEBIT_NOTE' ? 'Debit note' : 'Reject'} – lot ${r.section} ${r.measuredLengthMm} mm × ${r.nos} (${r.receiptNo}). Remark:`);
    if (remark === null) return;
    if (d !== 'USE' && !remark.trim()) return onDone(false, 'A remark is needed.');
    setBusy(true);
    const res = await decideLotAction(r.lotId, d, remark);
    setBusy(false);
    onDone(res.success, res.success ? `Lot ${r.receiptNo} ${r.section}: ${d.replace('_', ' ').toLowerCase()}.` : res.error);
  };
  return (
    <div className="mb-3">
      <h3 className="mb-1 font-semibold">Received lots – decision needed ({rows.length})</h3>
      {!rows.length && <p className="text-xs text-slate-500">No lot waiting for a decision.</p>}
      {rows.length > 0 && (
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-600"><tr><th className="p-1">Receipt</th><th>Order</th><th>Section</th><th>Ordered / measured mm</th><th>Nos</th><th>Kg</th><th>Status</th><th>Short / over bars fit</th><th>Decision</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.lotId} className="border-t align-top">
                <td className="p-1">{r.receiptNo}<div className="text-slate-500">{dmy(r.receiptDate)} · {r.supplier ?? '–'}</div></td>
                <td><a className="text-blue-700 underline" href={factoryOrderHref(r.orderId)}>{worksOrderNo(r.orderId)}</a> <BomChip orderId={r.orderId} /></td>
                <td>{r.section}</td>
                <td>{r.orderedLengthMm} / <b>{r.measuredLengthMm}</b></td>
                <td>{r.nos}</td>
                <td>{kg(r.wtKg)}</td>
                <td className={r.lengthStatus === 'OK' ? '' : 'font-semibold text-amber-800'}>{r.lengthStatus} · {r.decision}{r.reason && <div className="font-normal text-slate-500">{r.reason}</div>}</td>
                <td>{r.fits.length ? r.fits.map((f) => `${worksOrderNo(f.orderId)} ${f.markNo} ${f.lengthMm} mm × ${f.perBar}/bar (${f.wastePct}% waste)`).join('; ') : '–'}</td>
                <td className="whitespace-nowrap">
                  {admin ? (
                    <>
                      <button className="mr-1 rounded bg-emerald-600 px-2 py-0.5 text-white" disabled={busy} onClick={() => decide(r, 'USE')}>Use</button>
                      <button className="mr-1 rounded bg-amber-600 px-2 py-0.5 text-white" disabled={busy} onClick={() => decide(r, 'DEBIT_NOTE')}>Debit note</button>
                      <button className="rounded bg-rose-600 px-2 py-0.5 text-white" disabled={busy} onClick={() => decide(r, 'REJECT')}>Reject</button>
                    </>
                  ) : 'Admin decides'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-1 text-xs text-slate-500">Until a lot is decided the planner uses the OK lots first; undecided lots are never on a cutting plan.</p>
    </div>
  );
}
