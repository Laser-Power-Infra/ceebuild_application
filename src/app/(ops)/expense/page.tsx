import { listOfficeExpenses } from '@/app/actions/expense';
import { ExpenseForm } from './ExpenseForm';

// Server page: these must not come from a 'use client' module (19-12-2026: inr() from costing/ui/shared crashed the page).
const card = 'rounded-xl border border-slate-200 bg-white p-4';
const th = 'border-b border-slate-300 bg-slate-100 px-2 py-2 text-left text-xs font-bold uppercase tracking-wide text-slate-800';
const td = 'border-b border-slate-200 px-2 py-1.5 align-middle text-[13px] text-slate-900';
const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const metadata = { title: 'Expense · Ceebuild' };
export const dynamic = 'force-dynamic';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Office expenses (Puja 19-12-2026): office staff write item name + amount; saved entries listed below, newest first. */
export default async function Page() {
  const rows = await listOfficeExpenses().catch(() => []);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Expense</h1>
        <p className="text-xs text-slate-700">Office expenses: write the item name and the amount, then Save. Saved entries are listed below, newest first.</p>
      </div>
      <div className={card}>
        <ExpenseForm />
      </div>
      <div className={card}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Entries ({rows.length})</h2>
          <span className="text-sm font-semibold text-slate-900">Total: ₹ {inr(total)}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Date / time</th>
                <th className={th}>Item name</th>
                <th className={`${th} text-right`}>Amount (₹)</th>
                <th className={th}>Entered by</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td className={td} colSpan={4}>No entries yet.</td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={`${td} whitespace-nowrap`}>{when(r.createdAt)}</td>
                  <td className={td}>{r.itemName}</td>
                  <td className={`${td} text-right tabular-nums`}>{inr(r.amount)}</td>
                  <td className={td}>{r.createdByName ?? '–'}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td className={`${td} font-semibold`} colSpan={2}>Total</td>
                  <td className={`${td} text-right font-semibold tabular-nums`}>{inr(total)}</td>
                  <td className={td} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
