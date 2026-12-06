import Link from 'next/link';
import type { ReactNode } from 'react';
import { dmy } from '@/lib/finance/tallyCoverage';
import { getTallyCoverage, orderBillingCollection, tallyEway, tallyPoOutstanding, tallyStockSummary } from '../server/tallyCoverage';

// Server components: Tally coverage page and the read-only Tally cards on purchase / stores / dispatch /
// receivables (02-12-2026 r2). Nothing here writes.

const rs = (v: number | null) => (v === null ? '–' : Math.round(v).toLocaleString('en-IN'));
const qty = (v: number | null) => (v === null ? '–' : (Math.round(v * 1000) / 1000).toLocaleString('en-IN'));
const th = 'px-2 py-1 text-left font-semibold whitespace-nowrap';
const td = 'px-2 py-1 align-top';

function Box({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
      {sub ? <p className="mb-2 text-xs text-slate-600">{sub}</p> : null}
      {children}
    </section>
  );
}
function Grid({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="max-h-[480px] overflow-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-slate-50 text-slate-700">
          <tr>{head.map((h) => <th key={h} className={th}>{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
const NotLoaded = ({ code }: { code: string }) => <p className="text-xs text-amber-800">Tally {code} not loaded – see <Link className="underline" href="/finance/tally-coverage">Tally data coverage</Link>.</p>;

export async function TallyCoverageView() {
  const c = await getTallyCoverage();
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Tally data coverage</h1>
        <p className="text-xs text-slate-600">
          Puja&apos;s 18 Tally reports (Ceebuild_Tally_Reports_Required_01-12-2026) and what the app holds: read-only tl_* tables loaded from the Tally sync DB by scripts/tally_from_sqlite.ts (or Tally exports / n8n), vouchers from {dmy('2025-04-01')}, never deleted. {c.counts.ok} complete · {c.counts.partial} partial · {c.counts.missing} missing.
        </p>
      </div>
      <Grid head={['App code', "Puja's no.", 'Report', 'App table', 'Sync DB table', 'Rows', 'From', 'To', 'Last load run', 'State / reason']}>
        {c.rows.map((r) => (
          <tr key={r.code} className={`border-t border-slate-100 ${r.state === 'MISSING' ? 'bg-rose-50' : r.state === 'PARTIAL' ? 'bg-amber-50' : ''}`}>
            <td className={`${td} font-semibold`}>{r.code}</td>
            <td className={td}>{r.spec}</td>
            <td className={td}>{r.label}<div className="text-[10px] text-slate-500">{r.kind === 'VOUCHER' ? 'vouchers (by GUID)' : r.kind === 'SNAPSHOT' ? 'snapshot (as-on date)' : 'master (by name)'}</div></td>
            <td className={`${td} font-mono`}>{r.rows > 0 ? <Link className="text-blue-700 underline" href={`/finance/tally?table=${r.table}`}>{r.table}</Link> : r.table}</td>
            <td className={`${td} font-mono text-slate-500`}>{r.syncTable}</td>
            <td className={`${td} text-right tabular-nums`}>{r.rows.toLocaleString('en-IN')}</td>
            <td className={td}>{dmy(r.from)}</td>
            <td className={td}>{dmy(r.to)}</td>
            <td className={td}>{r.lastRun ? `${dmy(r.lastRun.at.slice(0, 10))} ${r.lastRun.at.slice(11, 16)} · ${r.lastRun.source} · read ${r.lastRun.rowsIn}, +${r.lastRun.inserted} / ~${r.lastRun.updated}${r.lastRun.rejected ? `, ${r.lastRun.rejected} rejected` : ''}` : <span className="text-slate-500">never</span>}</td>
            <td className={td}>
              {r.state === 'MISSING' ? (
                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white">{r.notUsedInTally ? 'missing – not used in Tally' : 'missing'}</span>
              ) : r.state === 'PARTIAL' ? (
                <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-900">partial</span>
              ) : (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">loaded</span>
              )}
              {r.reasons.map((x, i) => <div key={i} className={`mt-1 text-[11px] ${r.state === 'MISSING' ? 'text-rose-800' : 'text-slate-700'}`}>{x}</div>)}
            </td>
          </tr>
        ))}
      </Grid>
      <p className="text-[11px] text-slate-500">Reasons come from tl_report_notes (seeded by the migration) and from the data itself. Never imported: P&amp;L, balance sheet, costing, quotations, payroll, bank details.</p>
    </div>
  );
}

/** Receivables page: billed / collected / outstanding per buyer order as per Tally. */
export async function TallyOrderBillingCard() {
  const d = await orderBillingCollection();
  return (
    <Box title="Billed / collected per order (Tally)" sub={d ? `Tally T01 sales by buyer order no. + T09 receipts against those invoices + T10 receivables as on ${dmy(d.receivablesAsOn) || '–'}. Read-only.` : undefined}>
      {!d ? (
        <NotLoaded code="T01 / T09" />
      ) : (
        <Grid head={['Buyer order no.', 'Party', 'App order', 'Invoices', 'Last invoice', 'Billed', 'Collected', 'Outstanding (T10)']}>
          {d.rows.map((r) => (
            <tr key={`${r.orderRef}|${r.party}`} className="border-t border-slate-100">
              <td className={td}>{r.orderRef}</td>
              <td className={td}>{r.party}</td>
              <td className={td}>{r.orderId ? <Link className="text-blue-700 underline" href={`/orders/${r.orderId}`}>open</Link> : <span className="text-slate-400">no match</span>}</td>
              <td className={`${td} text-right`}>{r.invoices}</td>
              <td className={td}>{dmy(r.lastInvoice)}</td>
              <td className={`${td} text-right tabular-nums`}>{rs(r.billed)}</td>
              <td className={`${td} text-right tabular-nums`}>{rs(r.collected)}</td>
              <td className={`${td} text-right tabular-nums`}>{rs(r.outstanding)}</td>
            </tr>
          ))}
        </Grid>
      )}
    </Box>
  );
}

/** Purchase page: open Tally purchase orders. Rates only with money.view. */
export async function TallyPoOutstandingCard({ money }: { money: boolean }) {
  const d = await tallyPoOutstanding();
  return (
    <Box title="Purchase orders outstanding (Tally)" sub={d ? `Tally T02 order outstanding as on ${dmy(d.asOn) || '–'}: ordered − received (receipt notes + direct purchases). ${d.rows.length} open line(s). Read-only.` : undefined}>
      {!d ? (
        <NotLoaded code="T02" />
      ) : (
        <Grid head={['PO no.', 'Date', 'Supplier', 'Item', 'Ordered', 'Received', 'Pending', 'Unit', 'Due', ...(money ? ['Rate'] : [])]}>
          {d.rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              <td className={td}>{r.orderNo}</td>
              <td className={td}>{dmy(r.orderDate)}</td>
              <td className={td}>{r.party}</td>
              <td className={td}>{r.item}</td>
              <td className={`${td} text-right`}>{qty(r.ordered)}</td>
              <td className={`${td} text-right`}>{qty(r.received)}</td>
              <td className={`${td} text-right font-semibold`}>{qty(r.pending)}</td>
              <td className={td}>{r.uom}</td>
              <td className={td}>{dmy(r.dueDate)}</td>
              {money && <td className={`${td} text-right`}>{r.rate ?? '–'}</td>}
            </tr>
          ))}
        </Grid>
      )}
    </Box>
  );
}

/** Stores: Tally book stock (qty only, no value). */
export async function TallyStockCard({ q }: { q: string }) {
  const d = await tallyStockSummary(q);
  return (
    <Box title="Tally book stock" sub={d ? `Tally T13 stock summary as on ${dmy(d.asOn) || '–'} – items with a closing balance (${d.rows.length}). Quantities only; the app's own store balance is on "Items & min stock".` : undefined}>
      <form action="/stores" className="mb-2 flex gap-2">
        <input type="hidden" name="tab" value="tally" />
        <input name="q" defaultValue={q} placeholder="Search item / group" className="rounded border border-slate-300 px-2 py-1 text-xs" />
        <button className="rounded bg-slate-200 px-2 py-1 text-xs">Filter</button>
      </form>
      {!d ? (
        <NotLoaded code="T13" />
      ) : (
        <Grid head={['Group', 'Item', 'Godown', 'Opening', 'Inward', 'Outward', 'Closing', 'Unit', 'Closing kg']}>
          {d.rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              <td className={td}>{r.group}</td>
              <td className={td}>{r.item}</td>
              <td className={td}>{r.godown}</td>
              <td className={`${td} text-right`}>{qty(r.opening)}</td>
              <td className={`${td} text-right`}>{qty(r.inward)}</td>
              <td className={`${td} text-right`}>{qty(r.outward)}</td>
              <td className={`${td} text-right font-semibold`}>{qty(r.closing)}</td>
              <td className={td}>{r.uom}</td>
              <td className={`${td} text-right`}>{qty(r.closingKg)}</td>
            </tr>
          ))}
        </Grid>
      )}
    </Box>
  );
}

/** Dispatch: Tally e-way bills / e-invoices. */
export async function TallyEwayCard() {
  const d = await tallyEway();
  return (
    <Box
      title="E-way bills / e-invoices (Tally)"
      sub={
        d
          ? `Tally T18, latest ${d.rows.length}. Sales invoices (T01): ${d.invoices ?? '–'} · ${
              d.ewayFieldLoaded === false
                ? `e-way bill no. not loaded from Tally (vehicle / IRN came, the e-way field did not – reload after the sync sends it): ${d.ewayNotLoaded ?? '–'} not checked`
                : `without e-way bill no.: ${d.noEway ?? '–'}${d.ewayNotLoaded ? ` · no e-way data loaded: ${d.ewayNotLoaded}` : ''}`
            } · without IRN: ${d.noIrn ?? '–'}. Read-only.`
          : undefined
      }
    >
      {!d ? (
        <NotLoaded code="T18" />
      ) : (
        <Grid head={['Invoice', 'Date', 'Buyer', 'E-way bill', 'E-way date', 'Vehicle', 'Transporter', 'Km', 'IRN', 'Ack no.']}>
          {d.rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              <td className={td}>{r.invoiceNo}</td>
              <td className={td}>{dmy(r.date)}</td>
              <td className={td}>{r.party}</td>
              <td className={td}>{r.ewayNo ?? (d.ewayFieldLoaded === false ? <span className="text-slate-500">not loaded</span> : <span className="text-rose-700">none</span>)}</td>
              <td className={td}>{dmy(r.ewayDate)}</td>
              <td className={td}>{r.vehicle}</td>
              <td className={td}>{r.transporter}</td>
              <td className={`${td} text-right`}>{r.km ?? ''}</td>
              <td className={`${td} font-mono`} title={r.irn ?? undefined}>{r.irn ? `${r.irn.slice(0, 10)}…` : <span className="text-rose-700">none</span>}</td>
              <td className={td}>{r.ackNo}</td>
            </tr>
          ))}
        </Grid>
      )}
    </Box>
  );
}
