import { getSessionUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { CASH_HEADS, listCashVouchers } from '@/modules/factory/server/cashVoucher';
import { addCashVoucherForm, voidCashVoucherForm } from '@/app/actions/stores';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'Cash voucher (factory) · Ceebuild' };
export const dynamic = 'force-dynamic';

const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (s: string) => s.split('-').reverse().join('-');

/** Factory cash vouchers (Puja 20-12-2026): cash spent at the factory – one line per payment, month list with total. */
export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  const admin = isAdminRole(user?.role);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : today.slice(0, 7);
  const { rows, setUp } = await listCashVouchers(month);
  const live = rows.filter((r) => !r.voided);
  const total = live.reduce((s, r) => s + r.amount, 0);
  const byHead = new Map<string, number>();
  for (const r of live) byHead.set(r.head, (byHead.get(r.head) ?? 0) + r.amount);
  const back = `/factory/cash-voucher?month=${month}`;
  return (
    <Screen>
      <PageHead eyebrow="Cash voucher (factory)" title={`${month.split('-').reverse().join('-')} · ${live.length} voucher(s) · ₹ ${inr(total)}`} />
      <Msg msg={sp.msg} />
      {!setUp && <p className="small" style={{ color: 'var(--bad)' }}>Not set up on the server yet – migration 20261227100000_biometric_cash_vouchers is applied by itself when the app starts.</p>}
      <Card icon="money" title="New cash voucher">
        <form action={addCashVoucherForm} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="_back" value={back} />
          <label className="text-xs">Date <input type="date" name="date" max={today} defaultValue={today} className={field} required /></label>
          <label className="text-xs">Paid to <input name="paidTo" className={field} placeholder="Person / shop" required /></label>
          <label className="text-xs">Head <select name="head" className={field} defaultValue="Consumables">{CASH_HEADS.map((h) => <option key={h}>{h}</option>)}</select></label>
          <label className="text-xs">Amount (₹) <input type="number" name="amount" min="0.01" step="0.01" className={field} style={{ width: 110 }} required /></label>
          <label className="text-xs">Order PO no. (optional) <input name="po" className={field} placeholder="blank = general" /></label>
          <label className="text-xs">Remark <input name="remark" className={field} placeholder="What for / bill no." /></label>
          <button className={btn}>Save</button>
        </form>
        <p className="small muted" style={{ margin: '6px 0 0' }}>No future dates. Saved vouchers are never deleted – an Admin can void one with a reason. Every entry is logged with name and time.</p>
      </Card>
      <form action="/factory/cash-voucher" className="flex items-end gap-2" style={{ margin: '10px 0' }}>
        <label className="text-sm">Month <input type="month" name="month" defaultValue={month} className={field} /></label>
        <button className={btn}>Show</button>
        <span className="small muted">{[...byHead].sort((a, b) => b[1] - a[1]).map(([h, v]) => `${h} ₹${inr(v)}`).join(' · ')}</span>
      </form>
      <Card icon="invoice" title={`Vouchers (${rows.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-slate-100 text-left text-xs uppercase">
                <th className="p-1.5">#</th><th className="p-1.5">Date</th><th className="p-1.5">Paid to</th><th className="p-1.5">Head</th><th className="p-1.5 text-right">Amount ₹</th><th className="p-1.5">Order</th><th className="p-1.5">Remark</th><th className="p-1.5">Entered</th><th className="p-1.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`border-b border-slate-200 ${r.voided ? 'text-slate-400 line-through' : ''}`}>
                  <td className="p-1.5">{r.id}</td>
                  <td className="p-1.5">{dmy(r.date)}</td>
                  <td className="p-1.5">{r.paidTo}</td>
                  <td className="p-1.5">{r.head}</td>
                  <td className="p-1.5 text-right">{inr(r.amount)}</td>
                  <td className="p-1.5">{r.poNumber ?? '–'}</td>
                  <td className="p-1.5">{r.remark ?? ''}{r.voided && <div className="no-underline">{r.voided}</div>}</td>
                  <td className="p-1.5 text-xs">{r.by} · {r.at}</td>
                  <td className="p-1.5">
                    {admin && !r.voided && (
                      <form action={voidCashVoucherForm} className="flex gap-1">
                        <input type="hidden" name="_back" value={back} />
                        <input type="hidden" name="id" value={r.id} />
                        <input name="reason" placeholder="Void reason" className={field} style={{ width: 110 }} />
                        <button className={btn}>Void</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && <tr><td className="p-2 text-slate-500" colSpan={9}>No cash voucher this month.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </Screen>
  );
}
