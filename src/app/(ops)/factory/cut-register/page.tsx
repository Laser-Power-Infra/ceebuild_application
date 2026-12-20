import Link from 'next/link';
import { cutRegister } from '@/modules/factory/server/cutRegister';
import { toCsv, totalsOf } from '@/lib/factory/cutRegister';
import { factoryOrderHref } from '@/lib/orders/worksOrder';
import { btn, btnGrey, field, Page, Table, td, Tile } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Cut pieces register · Ceebuild' };
export const dynamic = 'force-dynamic';

// Rule 283 (Puja 20-12-2026): every section cut, by order · mark, with section type, size, cut length and order ref –
// one list for the factory (Souren, Pandeyji) to validate. Default = marks with something cut; "All marks" shows the rest.

type SP = { order?: string; type?: string; q?: string; all?: string; check?: string };

export default async function CutRegisterPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const rows = await cutRegister();
  const q = (sp.q ?? '').trim().toUpperCase();
  const list = rows.filter(
    (r) =>
      (sp.all === '1' || r.cutEntries > 0 || r.booked > 0) &&
      (!sp.order || r.worksOrder === sp.order) &&
      (!sp.type || r.sectionType === sp.type) &&
      (!sp.check || !!r.check) &&
      (!q || `${r.mark} ${r.poNumber} ${r.section} ${r.client}`.toUpperCase().includes(q)),
  );
  const orders = [...new Set(rows.map((r) => r.worksOrder))];
  const types = [...new Set(rows.map((r) => r.sectionType))].sort();
  const t = totalsOf(list);
  const k = (v: number) => Math.round(v * 10) / 10;
  const csv = `data:text/csv;charset=utf-8,${encodeURIComponent(toCsv(list))}`;
  return (
    <Page title="Cut pieces register" sub="Every section cut, order · mark-wise: section type, size, cut length, order qty, pieces cut (cutting entries) and booked on the order (incl. old stock). Check column = what to count / confirm on the floor.">
      <div className="flex flex-wrap gap-2">
        <Tile label="Lines" value={list.length} />
        <Tile label="Order qty" value={`${t.orderPcs} pcs`} sub={`${t.orderKg} kg`} />
        <Tile label="Cut" value={`${t.cutPcs} pcs`} sub={`${t.cutKg} kg`} />
        <Tile label="Balance to cut" value={`${t.balancePcs} pcs`} />
        <Tile label="Dispatched" value={`${t.dispatchedPcs} pcs`} sub={`${t.dispatchedKg} kg`} />
        <Tile label="Average sale / week" value={`${t.avgKgPerWeek} kg`} sub={`${t.avgPcsPerWeek} pcs · ${t.weeks} wk since ${t.firstDispatch ?? '–'}`} />
        <Tile label="Lines to check" value={list.filter((r) => r.check).length} href="/factory/cut-register?check=1" />
      </div>
      <form method="get" action="/factory/cut-register" className="flex flex-wrap items-end gap-2">
        <select name="order" defaultValue={sp.order ?? ''} className={field}>
          <option value="">All orders</option>
          {orders.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <select name="type" defaultValue={sp.type ?? ''} className={field}>
          <option value="">All section types</option>
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <input name="q" defaultValue={sp.q ?? ''} placeholder="Mark, PO, section, client" className={`${field} w-56`} />
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="all" value="1" defaultChecked={sp.all === '1'} /> All marks (not cut too)</label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="check" value="1" defaultChecked={sp.check === '1'} /> Only lines to check</label>
        <button className={btn}>Show</button>
        <a className={btnGrey} href={csv} download="Cut_pieces_register.csv">Download CSV</a>
      </form>
      <Table head={['Works order', 'PO no.', 'Mark no.', 'Section type', 'Section', 'Size', 'Cut length (mm)', 'Order qty', 'Order kg', 'Cut (entries)', 'Booked cut', 'Cut kg', 'Balance', 'Dispatched pcs', 'Dispatched kg', 'Cards', 'Last entry', 'Check']} min={1600}>
        {list.map((r, i) => (
          <tr key={`${r.orderId}-${r.mark}-${r.lengthMm}-${i}`}>
            <td className={td}><Link className="text-blue-700 underline" href={factoryOrderHref(r.orderId)}>{r.worksOrder}</Link></td>
            <td className={td}>{r.poNumber}</td>
            <td className={`${td} font-medium`}>{r.mark}</td>
            <td className={td}>{r.sectionType}</td>
            <td className={td}>{r.section}</td>
            <td className={td}>{r.size}</td>
            <td className={`${td} text-right`}>{r.lengthMm ?? '–'}</td>
            <td className={`${td} text-right`}>{r.orderQty}</td>
            <td className={`${td} text-right`}>{k(r.orderKg)}</td>
            <td className={`${td} text-right`}>{r.cutEntries}</td>
            <td className={`${td} text-right`}>{r.booked}</td>
            <td className={`${td} text-right`}>{k(r.cutKg)}</td>
            <td className={`${td} text-right`}>{r.balance}</td>
            <td className={`${td} text-right`}>{r.dispatchedPcs}</td>
            <td className={`${td} text-right`}>{k(r.dispatchedKg)}</td>
            <td className={`${td} text-xs`}>{r.cards.join(', ') || '–'}</td>
            <td className={td}>{r.lastDate ?? '–'}</td>
            <td className={`${td} text-xs ${r.check ? 'text-amber-800' : ''}`}>{r.check || '–'}</td>
          </tr>
        ))}
        {list.length > 0 && (
          <tr className="bg-slate-50 font-semibold">
            <td className={td} colSpan={7}>Total</td>
            <td className={`${td} text-right`}>{t.orderPcs}</td>
            <td className={`${td} text-right`}>{t.orderKg}</td>
            <td className={td} colSpan={2} />
            <td className={`${td} text-right`}>{t.cutKg}</td>
            <td className={`${td} text-right`}>{t.balancePcs}</td>
            <td className={`${td} text-right`}>{t.dispatchedPcs}</td>
            <td className={`${td} text-right`}>{t.dispatchedKg}</td>
            <td className={td} colSpan={3}>Avg sale / week: {t.avgPcsPerWeek} pcs · {t.avgKgPerWeek} kg ({t.weeks} wk)</td>
          </tr>
        )}
      </Table>
      <p className="text-xs text-slate-500">Dispatched = app dispatch packing lists (mark-wise); old dispatches before packing lists are not in it. Kg = standard BOM weight (dispatch: packing-list kg, else pcs × unit weight). Sent every Monday to the factory group (Souren, Pandeyji) to validate.</p>
      {!list.length && <p className="text-sm text-slate-600">No line for this filter.</p>}
    </Page>
  );
}
