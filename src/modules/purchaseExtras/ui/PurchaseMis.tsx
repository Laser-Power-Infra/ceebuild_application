'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { FormError } from '@/components/Modal';
import { purchaseMisAction } from '@/app/actions/purchaseExtras';
import type { MisRow } from '@/lib/purchase/monthlyMis';
import { Badge, dmy, inputCls, rs, td, th, useLoad } from '@/modules/orderExec/ui/shared';

// Same wording as src/lib/purchase/monthlyMis.ts (kept here so the pure module stays out of the browser bundle).
const BILL_PENDING = 'Bill pending – not yet booked in Tally';
const T05_NOT_LOADED = 'Tally T05 not loaded';

// Monthly purchase MIS (Puja 11-12-2026). Basis = Tally T05 purchase vouchers; app receipts not yet booked in Tally
// are added and marked "Bill pending". Every tile scrolls to the list behind it on this page; every row opens its
// records (Tally voucher, receipt on the order, PO lines, cash buy).

type Mis = Extract<Awaited<ReturnType<typeof purchaseMisAction>>, { success: true }>['data'];

const mt = (kg: number | null | undefined) => (kg === null || kg === undefined ? '–' : `${(kg / 1000).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MT`);
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const stamp = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');
const PENDING_TAG = <Badge tone="amber">⚠ bill pending</Badge>;
const KIND_LABEL: Record<string, string> = { RM: 'RM receipt', BO: 'Bought-out receipt', CASH: 'Cash buy' };

function Tile({ label, value, sub, href, tone }: { label: string; value: ReactNode; sub?: ReactNode; href?: string; tone?: 'amber' | 'grey' }) {
  const box = tone === 'amber' ? 'border-amber-300 bg-amber-50' : 'border-slate-200';
  const inner = (
    <>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-sm font-semibold text-slate-800">{value}</div>
      {sub ? <div className="text-[11px] text-slate-500">{sub}</div> : null}
    </>
  );
  return href ? (
    <a href={href} className={`block rounded border p-2 hover:bg-slate-50 ${box}`}>
      {inner}
    </a>
  ) : (
    <div className={`rounded border p-2 ${box}`}>{inner}</div>
  );
}

function Block({ id, title, source, children }: { id: string; title: string; source: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-16 flex-col gap-2 rounded-lg border border-slate-200 p-3">
      <h4 className="text-sm font-semibold text-slate-800">{title}</h4>
      <p className="text-[11px] text-slate-500">{source}</p>
      {children}
    </section>
  );
}

const Lnk = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="text-blue-700 underline" href={href}>
    {children}
  </a>
);

export function PurchaseMis() {
  const [month, setMonth] = useState(new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7));
  const { data, error } = useLoad(() => purchaseMisAction(month), [month]);
  return (
    <div className="flex flex-col gap-3">
      <label className="text-xs">
        Month <input type="month" className={inputCls} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </label>
      <FormError error={error} />
      {!data || data.month !== month ? <p className="text-sm text-slate-500">Loading…</p> : <MisBody m={data} />}
    </div>
  );
}

function MisBody({ m }: { m: Mis }) {
  const p = m.purchases;
  const loaded = m.tally.loaded;
  const mon = monthName(m.month);
  return (
    <div className="flex flex-col gap-3">
      <p className={`rounded border px-3 py-2 text-xs ${loaded ? (m.tally.part ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700') : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
        Basis: {m.tally.source} dated in {mon} – {m.tally.note}; last Tally import {stamp(m.tally.lastLoadAt)}. App receipts of the month not matched to a Tally voucher are added and marked “{BILL_PENDING}” (same matching as the steel check / Accounts daily mail: invoice no., else supplier + kg within the recon tolerance ± {m.matchDays} days). App records as of {dmy(m.today)}.
      </p>
      {m.warnings.length ? <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Could not read: {m.warnings.join(' · ')}</p> : null}

      {/* ---------------- purchases: booked + bill pending */}
      <Block id="mis-purchases" title={`Purchases – ${mon}`} source={<>Booked = Tally T05 purchase vouchers (value = line amount, MT = lines with a kg / MT qty). Bill pending = app RM receipts (lots not rejected), bought-out receipts and cash buys of the month with no Tally voucher, valued at the PO / indent line rate × kg.</>}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile label="Booked in Tally" value={p.booked ? rs(p.booked.value) : '–'} sub={p.booked ? `${p.booked.vouchers} vouchers · ${mt(p.booked.kg)} (steel ${mt(p.booked.steelKg)})` : T05_NOT_LOADED} href="#mis-supplier" />
          <Tile label="Bill pending – not yet booked" value={`${rs(p.pending.value)} · ${mt(p.pending.kg)}`} sub={p.pending.items ? `${p.pending.items} item(s), oldest ${p.pending.oldestDays} day(s)${p.pending.noRateKg ? ` · ${mt(p.pending.noRateKg)} rate not set` : ''}` : 'none'} href="#mis-bill-pending" tone={p.pending.items ? 'amber' : undefined} />
          <Tile label="Total (booked + bill pending)" value={p.total.value === null ? '–' : rs(p.total.value)} sub={p.total.kg === null ? `${T05_NOT_LOADED} – total not known` : mt(p.total.kg)} href="#mis-category" />
          <Tile label="Lines without a qty (value only)" value={p.booked ? String(p.booked.noQtyLines) : '–'} sub={p.booked ? `of ${p.booked.lines} Tally lines` : T05_NOT_LOADED} href="#mis-category" />
        </div>
        {p.pending.text ? (
          <p className="text-xs text-amber-800">
            ⚠ {p.pending.text} – <Lnk href="#mis-bill-pending">list</Lnk>
          </p>
        ) : null}
        <RowTable id="mis-supplier" title="By supplier (top 10, rest in one row)" first="Supplier" rows={p.bySupplier} m={m} by="supplier" />
        <RowTable id="mis-category" title="By category" first="Category" rows={p.byCategory} m={m} by="category" />
      </Block>

      <Block id="mis-bill-pending" title={`${BILL_PENDING} – ${p.pendingItems.length}`} source={<>Received in the app in {mon}, no Tally T05 voucher found (Accounts daily mail lists the RM ones every day until booked – <Lnk href="/accounts/tally?t=steel">steel check</Lnk>). Value = PO / indent line rate × kg; “rate not set” = counted in MT, not in Rs.</>}>
        <PendingTable items={p.pendingItems} />
        {p.beforeApp.count || p.explained ? (
          <p className="text-[11px] text-slate-500">
            Not added: {p.beforeApp.count ? `${p.beforeApp.count} RM receipt(s) · ${mt(p.beforeApp.kg)} dated before the steel stock-from date ${dmy(m.stockFrom)} (before the app – for information)` : ''}
            {p.beforeApp.count && p.explained ? ' · ' : ''}
            {p.explained ? `${p.explained} receipt(s) explained by a Fix on the steel check` : ''}.
          </p>
        ) : null}
      </Block>

      {/* ---------------- POs placed */}
      <Block id="mis-pos" title={`POs placed in ${mon} (app)`} source={<>Indent lines with a Tally PO no. and a PO date in the month – RM and bought-out, POs placed by mail included (Purchase › <Lnk href="/purchase/section?v=po">Purchase orders</Lnk>). Value = ordered kg × Rs/kg (bought-out: qty × rate); lines without a rate are “rate not set”.</>}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile label="POs placed" value={`${m.pos.pos} PO(s)`} sub={`${m.pos.lines} line(s)`} href="#mis-pos-list" />
          <Tile label="RM ordered" value={mt(m.pos.rmKg)} sub={`${rs(m.pos.rmValue)}${m.pos.rmNoRateLines ? ` · ${m.pos.rmNoRateLines} line(s) / ${mt(m.pos.rmNoRateKg)} rate not set` : ''}`} href="#mis-pos-list" />
          <Tile label="Bought-out ordered" value={`${m.pos.boLines} line(s)`} sub={`${rs(m.pos.boValue)}${m.pos.boNoRateLines ? ` · ${m.pos.boNoRateLines} rate not set` : ''}`} href="#mis-pos-list" />
        </div>
        <PoTable m={m} />
      </Block>

      {/* ---------------- RM received */}
      <Block id="mis-grn" title={`RM received in ${mon} (app GRN)`} source={<>RM receipts (lots) dated in the month (<Lnk href="/factory/rm-inward?tab=receipts">Receipts &amp; notes</Lnk>). On time = received by the indent line&apos;s delivery date (else the indent&apos;s supplier promised date) + {m.lateDays} day(s) (VENDOR_LATE_DAYS); lots without a date are not in the %.</>}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile label="Received" value={mt(m.grn.kg)} sub={`${m.grn.receipts} receipt(s) · ${m.grn.lots} lot(s)`} href="#mis-grn-list" />
          <Tile label="On time" value={m.grn.onTimePct === null ? '–' : `${m.grn.onTimePct} %`} sub={`${m.grn.onTimeLots} of ${m.grn.timedLots} dated lot(s)`} href="#mis-grn-list" />
          {m.grn.decisions.slice(0, 2).map((d) => (
            <Tile key={d.decision} label={d.label} value={`${d.pct} %`} sub={`${d.lots} lot(s) · ${mt(d.kg)}`} href="#mis-grn-list" tone={d.decision === 'REJECTED' || d.decision === 'DEBIT_NOTE' ? 'amber' : undefined} />
          ))}
        </div>
        {m.grn.decisions.length ? <p className="text-[11px] text-slate-600">Lot decisions: {m.grn.decisions.map((d) => `${d.label} ${d.lots} (${d.pct} %)`).join(' · ')}</p> : null}
        <GrnTables m={m} />
      </Block>

      {/* ---------------- pending POs */}
      <Block id="mis-open" title={`POs pending as on ${dmy(m.open.asOf)}`} source={<>Same list as Purchase orders › <Lnk href={`/purchase/section?v=pending&asOf=${m.open.asOf}`}>Pending as on date</Lnk>: POs placed up to that date with a balance still to receive (receipts to date). Balance value at the PO rate.</>}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile label="POs pending" value={String(m.open.pos)} sub={mt(m.open.kg)} href={`/purchase/section?v=pending&asOf=${m.open.asOf}`} />
          <Tile label="Overdue" value={String(m.open.overdue)} sub="delivery date passed" href={`/purchase/section?v=pending&asOf=${m.open.asOf}`} tone={m.open.overdue ? 'amber' : undefined} />
          <Tile label="Balance value" value={rs(m.open.balanceValue)} sub={m.open.noRateLines ? `${m.open.noRateLines} line(s) rate not set` : 'at the PO rate'} href={`/purchase/section?v=pending&asOf=${m.open.asOf}`} />
        </div>
        <table className="min-w-full">
          <thead>
            <tr>{['Tally PO', 'Supplier', 'PO date', 'Delivery', 'State', 'Ordered', 'Received', 'Balance', 'Balance Rs'].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {m.open.rows.map((r) => (
              <tr key={`${r.tallyPo}|${r.vendor}`} className="border-t border-slate-100">
                <td className={td}><Lnk href={`/purchase/section?v=pending&asOf=${m.open.asOf}`}>{r.tallyPo}</Lnk></td>
                <td className={td}>{r.vendor}</td>
                <td className={td}>{dmy(r.poDate)}</td>
                <td className={td}>{dmy(r.deliveryDate)}</td>
                <td className={td}><Badge tone={r.state === 'OVERDUE' ? 'red' : r.state === 'DUE_SOON' ? 'amber' : r.state === 'ON_TIME' ? 'green' : 'grey'}>{r.state.replace('_', ' ').toLowerCase()}</Badge></td>
                <td className={td}>{mt(r.orderedKg)}</td>
                <td className={td}>{mt(r.receivedKg)}</td>
                <td className={td}>{mt(r.balanceKg)}</td>
                <td className={td}>{rs(r.balanceValue)}{r.noRateLines ? <span className="text-[11px] text-slate-500"> + {r.noRateLines} rate not set</span> : null}</td>
              </tr>
            ))}
            {!m.open.rows.length && <tr><td className={td} colSpan={9}>Nothing pending on this date.</td></tr>}
          </tbody>
        </table>
      </Block>

      {/* ---------------- cash buys */}
      <Block id="mis-cash" title={`Emergency & small cash buys – ${mon}`} source={<>App cash buys of the month, rejected ones left out (<Lnk href="/planning/purchase?x=cash">Emergency &amp; small cash</Lnk>). Not matched to a Tally voucher (supplier + amount ± {m.matchDays} days) = bill pending, added above.</>}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile label="Emergency purchases" value={`${m.cash.emergency.count} · ${rs(m.cash.emergency.amount)}`} href="#mis-cash" />
          <Tile label="Small cash" value={`${m.cash.smallCash.count} · ${rs(m.cash.smallCash.amount)}`} href="#mis-cash" />
          <Tile label="Bill pending" value={String(m.cash.billPending)} href="#mis-bill-pending" tone={m.cash.billPending ? 'amber' : undefined} />
        </div>
        {m.cash.rows.length ? (
          <table className="min-w-full">
            <thead><tr>{['No.', 'Date', 'Kind', 'Supplier', 'Items', 'Amount', 'Tally'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {m.cash.rows.map((c) => (
                <tr key={c.key} className="border-t border-slate-100">
                  <td className={td}><Lnk href="/planning/purchase?x=cash">{c.buyNo}</Lnk></td>
                  <td className={td}>{dmy(c.date)}</td>
                  <td className={td}>{c.kind === 'EMERGENCY' ? 'Emergency' : 'Small cash'}{c.status === 'PENDING' ? ' (approval pending)' : ''}</td>
                  <td className={td}>{c.vendor ?? '–'}</td>
                  <td className={td}>{c.items}</td>
                  <td className={td}>{rs(c.amount)}</td>
                  <td className={td}>{c.booked ? <Lnk href={c.booked.href}>{c.booked.voucherNo ?? 'voucher'}</Lnk> : PENDING_TAG}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Block>

      {m.proposals ? (
        <Block id="mis-proposals" title="Purchase proposals (proposal flow)" source="Purchase proposals of the month (purchase_proposals) – shown only because the flow has data this month.">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Tile label="POs proposed" value={String(m.proposals.posProposed)} />
            <Tile label="POs approved" value={`${m.proposals.posApproved} · ${rs(m.proposals.approvedValue)}`} />
            <Tile label="POs rejected" value={String(m.proposals.posRejected)} />
            <Tile label="Received" value={`${m.proposals.received} (${m.proposals.onTimePct ?? '–'} % on time)`} />
            <Tile label="Avg rejection" value={m.proposals.avgRejectionPct === null ? '–' : `${m.proposals.avgRejectionPct} %`} />
            <Tile label="Avg approval time" value={m.proposals.avgApprovalHours === null ? '–' : `${m.proposals.avgApprovalHours} h`} />
          </div>
        </Block>
      ) : null}
    </div>
  );
}

/** Booked + bill pending per supplier / category; a row opens its Tally lines and bill-pending items. */
function RowTable({ id, title, first, rows, m, by }: { id: string; title: string; first: string; rows: MisRow[]; m: Mis; by: 'supplier' | 'category' }) {
  const [open, setOpen] = useState<string | null>(null);
  const p = m.purchases;
  const topKeys = new Set(rows.filter((r) => r.key !== 'OTHERS').map((r) => r.key));
  const linesOf = (r: MisRow) => p.lines.filter((l) => (by === 'supplier' ? (r.key === 'OTHERS' ? !topKeys.has(l.supplierKey) : l.supplierKey === r.key) : l.categoryKey === r.key));
  const pendOf = (r: MisRow) => p.pendingItems.filter((x) => (by === 'supplier' ? (r.key === 'OTHERS' ? !topKeys.has(x.supplierKey) : x.supplierKey === r.key) : x.categoryKeys.includes(r.key)));
  const sum = (f: (r: MisRow) => number | null) => (rows.some((r) => f(r) === null) ? null : rows.reduce((t, r) => t + (f(r) ?? 0), 0));
  return (
    <div id={id} className="scroll-mt-16">
      <div className="text-xs font-semibold text-slate-700">{title}</div>
      <table className="min-w-full">
        <thead>
          <tr>{[first, 'Vouchers', 'Booked Rs', 'Booked MT', 'Bill pending Rs', 'Bill pending MT', 'Total Rs', 'Total MT'].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.key}>
              <tr className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setOpen(open === r.key ? null : r.key)}>
                <td className={td}>
                  <span className="text-blue-700">{open === r.key ? '▾' : '▸'}</span> {r.label}
                  {r.pendingItems ? <> {PENDING_TAG}</> : null}
                </td>
                <td className={td}>{r.vouchers}</td>
                <td className={td}>{r.bookedValue === null ? '–' : rs(r.bookedValue)}</td>
                <td className={td}>{mt(r.bookedKg)}</td>
                <td className={td}>{r.pendingItems ? <>{rs(r.pendingValue)}{r.pendingNoRateKg ? <span className="text-[11px] text-slate-500"> + {mt(r.pendingNoRateKg)} rate not set</span> : null}</> : '–'}</td>
                <td className={td}>{r.pendingItems ? mt(r.pendingKg) : '–'}</td>
                <td className={td}>{r.totalValue === null ? '–' : rs(r.totalValue)}</td>
                <td className={td}>{mt(r.totalKg)}</td>
              </tr>
              {open === r.key ? (
                <tr className="bg-slate-50">
                  <td className={td} colSpan={8}>
                    <RecordList lines={linesOf(r)} pending={pendOf(r)} />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
          {!rows.length && <tr><td className={td} colSpan={8}>{m.tally.loaded ? 'No Tally purchase voucher and no app receipt in this month.' : `${T05_NOT_LOADED} and no app receipt in this month.`}</td></tr>}
          {rows.length ? (
            <tr className="border-t-2 border-slate-300 font-semibold">
              <td className={td}>Total</td>
              <td className={td}>{by === 'supplier' ? (p.booked?.vouchers ?? '–') : ''}</td>
              <td className={td}>{p.booked ? rs(sum((r) => r.bookedValue)) : '–'}</td>
              <td className={td}>{p.booked ? mt(sum((r) => r.bookedKg)) : '–'}</td>
              <td className={td}>{rs(p.pending.value)}</td>
              <td className={td}>{mt(p.pending.kg)}</td>
              <td className={td}>{p.total.value === null ? '–' : rs(p.total.value)}</td>
              <td className={td}>{mt(p.total.kg)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function RecordList({ lines, pending }: { lines: Mis['purchases']['lines']; pending: Mis['purchases']['pendingItems'] }) {
  return (
    <div className="flex flex-col gap-2">
      {lines.length ? (
        <table className="min-w-full">
          <thead><tr>{['Tally voucher', 'Date', 'Party (Tally)', 'Bill no.', 'Item / ledger', 'Qty', 'kg', 'Amount'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                <td className={td}><Lnk href={l.href}>{l.voucherNo ?? 'voucher'}</Lnk></td>
                <td className={td}>{dmy(l.date)}</td>
                <td className={td}>{l.party ?? '–'}</td>
                <td className={td}>{l.invoiceNo ?? '–'}</td>
                <td className={td}>{l.item}</td>
                <td className={td}>{l.qty === null ? '–' : `${l.qty} ${l.uom ?? ''}`}</td>
                <td className={td}>{l.kg === null ? '–' : Math.round(l.kg).toLocaleString('en-IN')}</td>
                <td className={td}>{rs(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {pending.length ? <PendingTable items={pending} /> : null}
      {!lines.length && !pending.length ? <p className="text-xs text-slate-500">No records.</p> : null}
    </div>
  );
}

function PendingTable({ items }: { items: Mis['purchases']['pendingItems'] }) {
  if (!items.length) return <p className="text-xs text-slate-500">Nothing pending – every app receipt of the month is booked in Tally.</p>;
  return (
    <table className="min-w-full">
      <thead><tr>{['Bill pending', 'Received', 'Days', 'Supplier', 'Bill no.', 'MT', 'Value'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
      <tbody>
        {items.map((x) => (
          <tr key={x.key} className="border-t border-slate-100">
            <td className={td}>{PENDING_TAG} <Lnk href={x.href}>{x.doc}</Lnk> <span className="text-[11px] text-slate-500">({KIND_LABEL[x.kind]})</span></td>
            <td className={td}>{dmy(x.date)}</td>
            <td className={td}>{x.days}</td>
            <td className={td}>{x.supplier}</td>
            <td className={td}>{x.invoiceNo ?? '–'}</td>
            <td className={td}>{x.kind === 'CASH' ? '–' : mt(x.kg)}</td>
            <td className={td}>
              {x.value === null ? 'rate not set' : rs(x.value)}
              {x.value !== null && x.noRateKg ? <span className="text-[11px] text-slate-500"> + {mt(x.noRateKg)} rate not set</span> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PoTable({ m }: { m: Mis }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div id="mis-pos-list" className="scroll-mt-16">
      <table className="min-w-full">
        <thead><tr>{['Supplier', 'POs', 'Lines', 'RM MT', 'Value', 'Rate not set'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {m.pos.bySupplier.map((s) => (
            <Fragment key={s.key}>
              <tr className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setOpen(open === s.key ? null : s.key)}>
                <td className={td}><span className="text-blue-700">{open === s.key ? '▾' : '▸'}</span> {s.vendor}</td>
                <td className={td}>{s.pos}</td>
                <td className={td}>{s.lines}</td>
                <td className={td}>{mt(s.kg)}</td>
                <td className={td}>{rs(s.value)}</td>
                <td className={td}>{s.noRateLines || '–'}</td>
              </tr>
              {open === s.key ? (
                <tr className="bg-slate-50">
                  <td className={td} colSpan={6}>
                    <table className="min-w-full">
                      <thead><tr>{['Tally PO', 'PO date', 'Order', 'Item', 'Qty', 'kg', 'Rate', 'Value', 'Delivery', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                      <tbody>
                        {m.pos.rows
                          .filter((l) => l.supplierKey === s.key)
                          .map((l) => (
                            <tr key={l.key} className="border-t border-slate-100">
                              <td className={td}>{l.tallyPo ?? '–'}</td>
                              <td className={td}>{dmy(l.poDate)}</td>
                              <td className={td}><Lnk href={l.href}>{l.poNumber}</Lnk>{l.indentNo ? <span className="text-[11px] text-slate-500"> · {l.indentNo}</span> : null}</td>
                              <td className={td}>{l.item}</td>
                              <td className={td}>{l.qty} {l.qtyUnit}</td>
                              <td className={td}>{l.kg === null ? '–' : Math.round(l.kg).toLocaleString('en-IN')}</td>
                              <td className={td}>{l.rate === null ? '–' : `${l.rate}/${l.rateUnit.toLowerCase()}`}</td>
                              <td className={td}>{l.value === null ? 'rate not set' : rs(l.value)}</td>
                              <td className={td}>{dmy(l.deliveryDate)}</td>
                              <td className={td}>{l.status.replace('_', ' ').toLowerCase()}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
          {!m.pos.bySupplier.length && <tr><td className={td} colSpan={6}>No PO placed in this month (no indent line with a Tally PO dated in the month).</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function GrnTables({ m }: { m: Mis }) {
  return (
    <div id="mis-grn-list" className="flex scroll-mt-16 flex-col gap-2">
      <table className="min-w-full">
        <thead><tr>{['Supplier', 'Receipts', 'Lots', 'MT', 'On time', 'Rejected lots', 'Bill pending'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {m.grn.bySupplier.map((s) => (
            <tr key={s.key} className="border-t border-slate-100">
              <td className={td}>{s.supplier}</td>
              <td className={td}>{s.receipts}</td>
              <td className={td}>{s.lots}</td>
              <td className={td}>{mt(s.kg)}</td>
              <td className={td}>{s.onTimePct === null ? '–' : `${s.onTimePct} %`}</td>
              <td className={td}>{s.rejectedLots || '–'}</td>
              <td className={td}>{s.billPending ? <>{s.billPending} {PENDING_TAG}</> : '–'}</td>
            </tr>
          ))}
          {!m.grn.bySupplier.length && <tr><td className={td} colSpan={7}>No RM receipt in this month.</td></tr>}
        </tbody>
      </table>
      {m.grn.rows.length ? (
        <details>
          <summary className="cursor-pointer text-xs text-blue-700">Receipts ({m.grn.rows.length})</summary>
          <table className="min-w-full">
            <thead><tr>{['Receipt', 'Date', 'Supplier', 'Order', 'Lots', 'MT', 'On time', 'Decisions', 'Tally'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {m.grn.rows.map((r) => (
                <tr key={r.key} className="border-t border-slate-100">
                  <td className={td}><Lnk href={r.href}>{r.receiptNo}</Lnk></td>
                  <td className={td}>{dmy(r.date)}</td>
                  <td className={td}>{r.supplier}</td>
                  <td className={td}>{r.poNumber ?? '–'}</td>
                  <td className={td}>{r.lots}</td>
                  <td className={td}>{mt(r.kg)}</td>
                  <td className={td}>{r.timedLots ? `${r.onTimeLots} / ${r.timedLots}` : 'no date'}</td>
                  <td className={td}>{r.decisions.map((d) => d.replace('_', ' ').toLowerCase()).join(', ')}</td>
                  <td className={td}>{r.booked ? <Lnk href={r.booked.href}>{r.booked.voucherNo ?? 'voucher'}</Lnk> : r.billPending ? PENDING_TAG : <span className="text-[11px] text-slate-500">not added (see bill pending note)</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </div>
  );
}
