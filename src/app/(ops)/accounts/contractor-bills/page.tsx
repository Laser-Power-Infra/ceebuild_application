import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { loadContractorBills } from '@/modules/accounts/server/contractorBillMarks';
import { orderSummary, STAGE_LABEL, type Stage } from '@/lib/accounts/contractorTrail';
import { AForm, AccountsHeader, Badge, Hidden, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Contractor bills → orders · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/contractor-bills';
const STATES = ['FIX', 'AUTO', 'MANUAL', 'NOT_IN_BOM', 'NO_ORDER', 'NO_STOCK', 'DIRECT_CUT', 'RM_AFTER', 'RATE_ABOVE', 'ALL'] as const;
type St = (typeof STATES)[number];
const LABEL: Record<St, string> = { FIX: 'Fix – several orders', AUTO: 'Auto-linked', MANUAL: 'Linked on Fix', NOT_IN_BOM: 'Not in any BOM', NO_ORDER: 'No order', NO_STOCK: 'Steel not with us / outsourced', DIRECT_CUT: 'Came cut', RM_AFTER: 'Steel came after the mark went out', RATE_ABOVE: 'Rate above drawing work', ALL: 'All lines' };
const inState = (m: { state: string; stockState: string | null; rateState: string | null }, x: St) =>
  x === 'ALL' ? true : x === 'NO_STOCK' ? m.stockState === 'NO_RM' || m.stockState === 'SHORT' || m.stockState === 'OUTSOURCED' : x === 'DIRECT_CUT' ? m.stockState === 'DIRECT_CUT' : x === 'RM_AFTER' ? m.stockState === 'RM_AFTER' : x === 'RATE_ABOVE' ? m.rateState === 'ABOVE' : m.state === x;
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kg = (n: number | null | undefined) => (n == null ? '–' : (Math.round(n * 10) / 10).toLocaleString('en-IN'));

/** Contractor bills (Puja 19-12-2026): bill kanta vs our GI-out kanta, and every statement line mapped to its order. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const s = (STATES as readonly string[]).includes(get('s') ?? '') ? (get('s') as St) : 'FIX';
  const bill = get('bill');
  const d = await loadContractorBills();
  const inBill = d.marks.filter((m) => !bill || m.billNo === bill);
  const rows = inBill.filter((m) => inState(m, s));
  const cnt = (x: St) => inBill.filter((m) => inState(m, x)).length;
  const kgOf = (x: St) => inBill.filter((m) => inState(m, x)).reduce((a, m) => a + (m.kg ?? 0), 0);
  const excess = inBill.reduce((a, m) => a + (m.rateState === 'ABOVE' ? m.rateExcess ?? 0 : 0), 0);
  const back = `${BACK}?s=${s}${bill ? `&bill=${encodeURIComponent(bill)}` : ''}`;
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader
        title="Contractor bills → orders"
        sub="Fabrication contractor bills (Maa Bhagabati TM nos.) with their mark-wise statements, loaded by the Maintenance job CONTRACTOR_BILLS. Each bill's kanta kg is set against our GI-out kanta slips of the same period. Each statement line goes to its order by rules only: same mark, same size, length within BOM_CHECK LEN_TOL_MM in a BOM / planning register → one order = linked; several = the only order that cut it within CONTRACTOR_BILL_CUT_DAYS before the line date; else Fix with the candidates. Lines in no BOM (e.g. outsourced earth rods) are never guessed."
        msg={msg}
      />
      {!d.ready && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">Not set up yet (migration 20261226090000, applied when the app starts).</p>}
      {d.ready && !d.docs.length && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">No contractor bills loaded yet – run the Maintenance job CONTRACTOR_BILLS (not 0).</p>}

      <Section title="Bills – bill kanta vs our GI-out kanta">
        <Tbl head={['Bill', 'Date', 'GI-out period', 'Bill kanta kg', 'Statement kg', 'Our GI-out kanta kg', 'Difference', 'Total ₹', 'Paid', 'Lines', 'Linked', 'Fix', 'No BOM', 'Note']} empty="No bills">
          {d.docs.map((b) => {
            const diff = b.kantaKg != null && b.ourKanta != null ? b.kantaKg - b.ourKanta : null;
            return (
              <tr key={b.id}>
                <Td><a className="text-blue-700 underline" href={`${BACK}?s=ALL&bill=${encodeURIComponent(b.billNo)}#lines`}>{b.billNo}</a></Td>
                <Td>{dmy(b.billDate)}</Td>
                <Td>{b.from ? `${dmy(b.from)} … ${dmy(b.to)}` : '–'}</Td>
                <Td r>{kg(b.kantaKg)}</Td>
                <Td r>{kg(b.statementKg)}</Td>
                <Td r>{b.ourKanta == null ? <span className="text-amber-700">kanta slips not loaded</span> : kg(b.ourKanta)}</Td>
                <Td r cls={diff != null && diff > 1 ? 'text-rose-700 font-semibold' : ''}>{kg(diff)}</Td>
                <Td r>{rs(b.total)}</Td>
                <Td>{b.paid != null ? `${rs(b.paid)} · ${dmy(b.paidOn)}` : '–'}</Td>
                <Td r>{b.hasStatement ? b.lines : <Badge tone="amber">no statement</Badge>}</Td>
                <Td r>{b.auto}</Td>
                <Td r>{b.fix ? <span className="font-semibold text-amber-700">{b.fix}</span> : 0}</Td>
                <Td r>{b.notInBom}</Td>
                <Td cls="whitespace-normal text-xs">{b.notes ?? ''}</Td>
              </tr>
            );
          })}
        </Tbl>
      </Section>

      <div className="flex flex-wrap gap-2">
        {STATES.map((x) => <Kpi key={x} label={LABEL[x]} value={`${cnt(x)} · ${kg(kgOf(x))} kg`} tone={(x === 'FIX' || x === 'DIRECT_CUT') && cnt(x) ? 'amber' : (x === 'NOT_IN_BOM' || x === 'NO_STOCK' || x === 'RM_AFTER' || x === 'RATE_ABOVE') && cnt(x) ? 'red' : undefined} href={`${BACK}?s=${x}${bill ? `&bill=${encodeURIComponent(bill)}` : ''}#lines`} />)}
        <Kpi label="Excess over contract rate" value={`₹ ${rs(excess)}`} tone={excess ? 'red' : undefined} href={`${BACK}?s=RATE_ABOVE${bill ? `&bill=${encodeURIComponent(bill)}` : ''}#lines`} />
        <AForm op="cbmark.remap" back={back} canEdit={edit}><Submit>Re-map orders</Submit></AForm>
        <AForm op="cbmark.recheck" back={back} canEdit={edit}><Submit>Re-check stock + rates</Submit></AForm>
      </div>

      <Section title="Order-wise: how many times each stage was booked (contractor bill lines vs GI out / in, re-GI, segregation, sale with gate / kanta records)">
        <Tbl head={['Order', 'Bill lines', 'Billed kg', 'Billed pcs', 'GI-out pcs', 'GI out', 'GI in', 'Re-GI out', 'Re-GI in', 'Segregation', 'Sale', 'No gate record', 'Check']} empty="No mapped lines">
          {orderSummary(inBill.map((m) => ({ orderId: m.orderId, kg: m.kg, nos: m.nos, trail: m.trail ?? [] }))).map((o) => {
            const po = inBill.find((m) => m.orderId === o.orderId)?.po ?? String(o.orderId);
            const c = (k: Stage) => o.counts[k] ?? 0;
            return (
              <tr key={o.orderId}>
                <Td><a className="text-blue-700 underline" href={`/orders/${o.orderId}`}>{po}</a></Td>
                <Td r>{o.billed}</Td>
                <Td r>{kg(o.billedKg)}</Td>
                <Td r>{Math.round(o.billedPcs).toLocaleString('en-IN')}</Td>
                <Td r>{Math.round(o.giOutPcs).toLocaleString('en-IN')}</Td>
                <Td r>{c('GI_OUT')}</Td>
                <Td r>{c('GI_IN')}</Td>
                <Td r cls={c('REGI_OUT') ? 'text-amber-700 font-semibold' : ''}>{c('REGI_OUT')}</Td>
                <Td r>{c('REGI_IN')}</Td>
                <Td r>{c('SEGREGATION')}</Td>
                <Td r>{c('SALE')}</Td>
                <Td r cls={o.noGate ? 'text-amber-700' : ''}>{o.noGate}</Td>
                <Td cls="whitespace-normal text-xs text-rose-700">{o.flags.join(' · ')}</Td>
              </tr>
            );
          })}
        </Tbl>
      </Section>

      <Section id="lines" title={`${LABEL[s]}${bill ? ` · bill ${bill}` : ''} · ${rows.length} lines · ${kg(rows.reduce((a, m) => a + (m.kg ?? 0), 0))} kg (list = tile ✓)`}>
        <Tbl head={['Bill', 'Date', 'Mark', 'Section', 'Length', 'Nos', 'kg', 'Rate', '₹', 'Order', 'Rule / candidates', 'Trail (stage · gate)', 'Steel with us?', 'Rate vs drawing', '']} empty="No lines">
          {rows.map((m) => (
            <tr key={m.id}>
              <Td>{m.billNo}</Td>
              <Td>{dmy(m.date)}</Td>
              <Td cls="font-semibold">{m.mark}</Td>
              <Td>{[m.type, m.size].filter(Boolean).join(' ')}</Td>
              <Td r>{m.lengthMm ?? '–'}</Td>
              <Td r>{m.nos ?? '–'}</Td>
              <Td r>{kg(m.kg)}</Td>
              <Td r>{m.rate ?? '–'}</Td>
              <Td r>{rs(m.amount)}</Td>
              <Td>{m.orderId ? <a className="text-blue-700 underline" href={`/orders/${m.orderId}`}>{m.po}</a> : '–'}</Td>
              <Td cls="whitespace-normal text-xs">
                {m.rule}
                {m.candidates.length > 1 && <div className="text-slate-500">{m.candidates.map((c) => `${c.label}${c.cut ? ` (cut ${dmy(c.cut)})` : ''}`).join(' | ')}</div>}
              </Td>
              <Td cls="whitespace-normal text-xs">
                {(m.trail ?? []).length
                  ? (m.trail ?? []).map((t, i) => (
                      <div key={i} className={t.gate ? 'text-slate-600' : 'text-amber-700'}>
                        {STAGE_LABEL[t.stage]} {dmy(t.date)}{t.pcs != null ? ` · ${t.pcs} pcs` : ''}{t.challan ? ` · ${t.challan}` : ''} → {t.gate ?? 'no gate / kanta record'}
                      </div>
                    ))
                  : '–'}
              </Td>
              <Td cls="whitespace-normal text-xs">
                <span className={m.stockState === 'NO_RM' || m.stockState === 'SHORT' || m.stockState === 'OUTSOURCED' || m.stockState === 'RM_AFTER' ? 'font-semibold text-rose-700' : m.stockState === 'DIRECT_CUT' ? 'font-semibold text-amber-700' : 'text-slate-600'}>{m.stockNote ?? '–'}</span>
              </Td>
              <Td cls="whitespace-normal text-xs">
                <span className={m.rateState === 'ABOVE' ? 'font-semibold text-rose-700' : m.rateState === 'NO_CONTRACT' ? 'text-amber-700' : 'text-slate-600'}>
                  {m.rateState === 'ABOVE' ? `₹ ${rs(m.rateExcess)} extra · ` : ''}
                  {m.rateNote ?? '–'}
                </span>
              </Td>
              <Td>
                {(m.state === 'FIX' || m.state === 'NOT_IN_BOM') && (
                  <AForm op="cbmark.decide" back={back} canEdit={edit} className="flex items-end gap-1">
                    <Hidden name="id" value={m.id} />
                    <select name="order" className="h-9 rounded border border-slate-300 px-1 text-xs" required>
                      {m.candidates.map((c) => <option key={c.orderId} value={c.orderId}>{c.label}</option>)}
                      <option value="NONE">No order</option>
                    </select>
                    <input name="reason" placeholder="reason" className="h-9 w-28 rounded border border-slate-300 px-1 text-xs" />
                    <Submit>Fix</Submit>
                  </AForm>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
      </Section>
    </div>
  );
}
