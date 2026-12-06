import { isAdminRole } from '@/lib/auth/session';
import { TallyFreshLine } from '@/modules/finance/ui/TallyFreshLine';
import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { computeReadyStock, getTakeover } from '@/modules/finance/server/takeover';
import { rerunReadyStockAction } from '@/app/actions/takeover';
import { PROVISIONAL_NOTE, READY_LABEL } from '@/lib/finance/readyStock';

export const metadata = { title: 'Ready stock & contractor bill check · Ceebuild' };
export const dynamic = 'force-dynamic';

// Contractor bill check point 9 (Puja 05-12-2026): monthly mass balance from the takeover date (provisional 01-04-2025),
// ready stock = output above RM consumed (+ list-matched GI-out), bills claimed vs payable.

const th = 'border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-bold text-slate-700';
const td = 'border-b border-slate-200 px-2 py-1 align-top text-[13px]';
const field = 'h-8 rounded border border-slate-300 bg-white px-2 text-sm';
const btn = 'h-8 rounded bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700';
const kg = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-IN'));
const rs = (n: number | null | undefined) => (n == null ? '–' : `₹${Math.round(n).toLocaleString('en-IN')}`);

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const role = await pageRequires('money.view');
  const edit = isAdminRole(role) || role === 'Accounts';
  const sp = await searchParams;
  let body: React.ReactNode;
  try {
    const [t, r] = await Promise.all([getTakeover(), computeReadyStock()]);
    body = (
      <>
        {r.provisional && <div className="rounded bg-amber-50 p-2 text-sm text-amber-900"><b>{PROVISIONAL_NOTE}.</b> Start {r.start.split('-').reverse().join('-')}{t.takeoverDate ? '' : ' (earliest Tally data)'}; {t.list.lots ? `${t.list.lots} ready-stock lines loaded` : 'opening ready stock unknown – ready stock from the monthly mass balance only'}. Fill them in <Link className="underline" href="/admin/company">Admin → Company profile</Link>.</div>}
        {r.sources.length > 0 && <div className="rounded bg-red-50 p-2 text-xs text-red-800">{r.sources.join(' · ')}</div>}
        <div className="flex items-center gap-3">
          <h2 className="text-base font-bold">Monthly mass balance (all steel)</h2>
          <span className="text-xs text-slate-600">Opening RM stock {kg(r.opening)} kg</span>
          {edit && <form action={rerunReadyStockAction}><input type="hidden" name="back" value="/finance/ready-stock" /><button className={btn}>Re-run & store</button></form>}
          <span className="text-xs text-slate-600">Last stored run: {t.lastRun ? `#${t.lastRun.id} ${new Date(t.lastRun.at).toLocaleString('en-IN')} (${t.lastRun.reason ?? ''})` : 'none'}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-[1000px] border-collapse">
            <thead><tr>{['Month', 'RM purchased kg', 'Scrap sold kg', 'RM closing kg', 'RM consumed kg', 'Output (GI-out / dispatch) kg', 'From ready-stock list kg', 'From ready stock kg', 'Labour due on kg', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {r.months.map((m) => (
                <tr key={m.month}>
                  <td className={td}>{m.month}</td>
                  <td className={td}>{kg(m.purchasesKg)}</td>
                  <td className={td}>{kg(m.scrapKg)}</td>
                  <td className={td}>{kg(m.closingKg)}</td>
                  <td className={td}>{kg(m.consumedKg)}{m.windowMonths > 1 ? <span className="text-xs text-slate-500"> ({m.windowMonths} months)</span> : null}</td>
                  <td className={td}>{kg(m.outputKg)}</td>
                  <td className={td}>{kg(m.readyListKg)}</td>
                  <td className={td}><b>{kg(m.readyKg)}</b></td>
                  <td className={td}>{kg(m.labourKg)}</td>
                  <td className={td}><span className="text-xs">{m.status}{m.note ? ` – ${m.note}` : ''}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-600">RM consumed = opening RM + purchases − closing RM − scrap sold (Tally T05 / T13 / scrap sales, steel items only). Output = black kg sent for galvanising / dispatched black (legacy S6 report + app GI-out challans, same challan counted once). Output above the cumulative RM consumed = {READY_LABEL.toLowerCase()}.</p>

        <h2 className="mt-4 text-base font-bold">Contractor bills – claimed vs payable</h2>
        <div className="overflow-x-auto">
          <table className="min-w-[1000px] border-collapse">
            <thead><tr>{['Bill', 'Contractor', 'Period', 'Claimed kg', 'Claimed ₹', 'Ready stock kg (period)', 'Excluded kg', 'Excluded ₹', 'Payable kg', 'Payable ₹', 'Note'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {r.bills.map((b) => (
                <tr key={`${b.partyName}-${b.billNo}`}>
                  <td className={td}>{b.billNo}</td>
                  <td className={td}>{b.partyName}</td>
                  <td className={td}>{b.periodFrom} → {b.periodTo}</td>
                  <td className={td}>{kg(b.claimedKg)}</td>
                  <td className={td}>{rs(b.claimedRs)}</td>
                  <td className={td}>{kg(b.readyKg)}</td>
                  <td className={td}>{kg(b.excludedKg)}</td>
                  <td className={td}>{rs(b.excludedRs)}</td>
                  <td className={td}><b>{kg(b.payableKg)}</b></td>
                  <td className={td}><b>{rs(b.payableRs)}</b></td>
                  <td className={td}><span className={`text-xs ${b.note.includes('GAP') ? 'font-semibold text-red-700' : ''}`}>{b.note}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!r.bills.length && <p className="text-xs text-slate-600">No contractor bill from the start date (Accounts → contractor bills).</p>}
        </div>

      </>
    );
  } catch (e) {
    body = <div className="rounded bg-red-50 p-2 text-sm text-red-800">{(e as Error).message}</div>;
  }
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <h1 className="text-lg font-bold">Ready stock & contractor bill check</h1>
      <TallyFreshLine />
      {sp.msg && <div className="rounded bg-green-50 p-2 text-sm text-green-800">{sp.msg}</div>}
      {sp.err && <div className="rounded bg-red-50 p-2 text-sm text-red-800">{sp.err}</div>}
      {body}
    </div>
  );
}
