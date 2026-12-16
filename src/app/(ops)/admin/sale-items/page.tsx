import { isAdminRole } from '@/lib/auth/session';
import { currentRole } from '@/lib/useCanEdit';
import { saleItemAdminView, SALE_ITEM_MIGRATION } from '@/modules/bom/server/saleItemAdmin';
import { saveSaleCategoryForm, setSaleCategoryActiveForm, setSaleItemMaxLenForm } from '@/app/actions/saleItems';
import { btn, btnGrey, Card, field, Msg, Page, Table, td } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Sale items master · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Sale items master (Puja 09-12-2026, Admin › Masters): per-piece sale items clubbed by the client in a structure BOM
 * (GI pipe, stay set, danger board / plate, earthing coil …) are never part of the fabricated structure. Categories
 * (name, match words, unit) are added / edited / deactivated here (never deleted); the length rule is a setting.
 * Every change in edit_logs. Rules: src/lib/bom/saleItems.ts.
 */
export default async function Page_({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const sp = await searchParams;
  if (!isAdminRole(await currentRole())) return <p className="p-4 text-sm text-slate-600">The sale items master is for Admin users only.</p>;
  const v = await saleItemAdminView();
  const active = v.rows.filter((r) => r.active).length;
  return (
    <Page title="Sale items master" sub="Items supplied separately per set / nos – never part of the fabricated structure (weight, costing, indent, cutting plan, production)">
      <Msg msg={sp.msg} />
      {!v.setUp && (
        <p className="text-sm text-amber-800">
          Not set up on the server yet: apply migration {SALE_ITEM_MIGRATION} first (set up by the app on its next start). Until then no line is taken out as a sale item.
        </p>
      )}
      <Card title={`Categories · ${v.rows.length} (${active} active)`}>
        <p className="mb-2 text-xs text-slate-600">
          A BOM line whose description / item type has one of the match words (in this order, other words may sit between) is a sale item. Match words are separated by ; or ,.
          A change applies to BOMs saved from now on; BOMs already saved keep their tags until they are uploaded again. A category is never deleted – deactivate it instead.
        </p>
        <Table head={['Category', 'Match words / phrases', 'Unit', 'Status', '']} min={900}>
          {v.rows.map((r) => (
            <tr key={r.id} className={r.active ? '' : 'text-slate-400'}>
              <td className={td} colSpan={3}>
                <form action={saveSaleCategoryForm} className="flex flex-wrap items-center gap-1">
                  <input type="hidden" name="id" value={r.id} />
                  <input name="label" defaultValue={r.label} aria-label={`Name of ${r.label}`} className={`${field} w-48`} required />
                  <input name="terms" defaultValue={r.terms.join('; ')} aria-label={`Match words of ${r.label}`} className={`${field} w-96`} required />
                  <select name="unit" defaultValue={r.unit} aria-label={`Unit of ${r.label}`} className={field}>
                    <option value="NOS">Nos</option>
                    <option value="SET">Set</option>
                  </select>
                  <button className={btnGrey} disabled={!v.setUp}>Save</button>
                </form>
                <div className="mt-0.5 text-[11px] text-slate-500">Code {r.code}{r.updatedAt ? ` · changed ${r.updatedAt.slice(0, 10)}` : ''}</div>
              </td>
              <td className={td}>{r.active ? <span className="text-green-700">Active</span> : <span className="text-slate-500">Inactive</span>}</td>
              <td className={td}>
                <form action={setSaleCategoryActiveForm}>
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="active" value={r.active ? 'NO' : 'YES'} />
                  <button className={`text-xs font-semibold underline ${r.active ? 'text-rose-700' : 'text-green-700'}`} disabled={!v.setUp}>{r.active ? 'Deactivate' : 'Make active'}</button>
                </form>
              </td>
            </tr>
          ))}
        </Table>
        {v.setUp && (
          <form action={saveSaleCategoryForm} className="mt-3 flex flex-wrap items-center gap-1">
            <input name="label" required placeholder="New category (e.g. Earthing strip)" aria-label="New category name" className={`${field} w-56`} />
            <input name="terms" required placeholder="Match words, e.g. EARTHING STRIP; EARTH STRIP" aria-label="New category match words" className={`${field} w-96`} />
            <select name="unit" defaultValue="NOS" aria-label="New category unit" className={field}>
              <option value="NOS">Nos</option>
              <option value="SET">Set</option>
            </select>
            <button className={btn}>Add category</button>
          </form>
        )}
      </Card>
      <Card title="Length rule">
        <form action={setSaleItemMaxLenForm} className="flex flex-wrap items-end gap-2">
          <label className="text-sm text-slate-700" htmlFor="si-len">
            A single piece longer than (mm)
          </label>
          <input id="si-len" name="maxLenMm" type="number" min={0} max={50000} step={1} defaultValue={v.maxLenMm ?? 0} className={`${field} w-32`} disabled={!v.hasLen} />
          <button className={btn} disabled={!v.hasLen}>Save</button>
        </form>
        <p className="mt-2 text-xs text-slate-600">
          Applies only to items quoted per nos / set (long members of kg / MT structures stay in the structure). 0 = rule off. Now:{' '}
          {!v.hasLen ? 'not set up' : v.maxLenMm ? `${v.maxLenMm} mm` : 'off'}.
        </p>
      </Card>
    </Page>
  );
}
