import Link from 'next/link';
import { DataTable, Pill, ds } from '@/components/ui/ds';
import { FixButton } from '@/components/fix/FixCell';
import { voucherSizeView, vsizeRowKey, VSIZE_MIGRATION } from '@/modules/fix/server/voucherSize';

// Generic Tally steel items (Puja 06-12-2026): category totals, steel bought / stock before vs after the category rule,
// and the vouchers whose size is pending (Stores fills it from the GRN). kg only – no money (factory screens).

const mt = (kg: number | null) => (kg == null ? '–' : `${(kg / 1000).toFixed(2)} MT`);
const dmy = (s: string) => s.split('-').reverse().join('-');

export async function GenericSteelPanel({ back, limit = 100, open = false }: { back: string; limit?: number; open?: boolean }) {
  const v = await voucherSizeView().catch(() => null);
  if (!v || !v.rows.length) return null;
  const t = v.totals;
  const pending = v.rows.filter((r) => r.status === 'PENDING').sort((a, b) => b.kg - a.kg);
  return (
    <details open={open || pending.length > 0} className={`${ds.panel} print:hidden`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5">
        <Pill tone={pending.length ? 'amber' : 'grey'}>{pending.length}</Pill>
        <span className={ds.h2}>Steel – size pending (generic Tally items: MS FLAT, MS Angle …)</span>
        <span className={`${ds.muted} ml-auto`}>{mt(t.pendingKg)} of {mt(t.kg)} without size</span>
      </summary>
      <div className="flex flex-col gap-3 border-t border-slate-100 p-3">
        {!v.migrated && <p className={ds.muted}>Sizes can be saved after migration {VSIZE_MIGRATION} is applied on the server; until then sizes found by the rules are shown but not stored.</p>}
        <p className="text-sm">
          Re-run of the past vouchers with the category rule: <b>steel bought in Tally {mt(t.boughtOldKg)} → {mt(t.boughtNewKg)}</b>
          {t.stockNewKg != null && (
            <>
              {' '}· <b>Tally steel stock {mt(t.stockOldKg)} → {mt(t.stockNewKg)}</b> (as on {t.stockAsOn ? dmy(t.stockAsOn) : '–'})
            </>
          )}
          . Sizes: {mt(t.savedKg)} saved · {mt(t.foundKg)} found from GRN / gate entry / indent (auto) · {mt(t.pendingKg)} pending with Stores.
        </p>
        <DataTable head={['Category', 'Kg', 'Size pending']} num={[1, 2]}>
          {t.byCategory.map((c) => (
            <tr key={c.category} className={ds.tr}>
              <td className={ds.tdStrong}>{c.category}</td>
              <td className={ds.tdNum}>{mt(c.kg)}</td>
              <td className={ds.tdNum}>{mt(c.pendingKg)}</td>
            </tr>
          ))}
        </DataTable>
        {pending.length > 0 && (
          <DataTable head={['Date', 'Tally voucher', 'Supplier', 'Bill no.', 'Item', 'Kg', 'Pending']} num={[5]}>
            {pending.slice(0, limit).map((r) => (
              <tr key={r.id} className={ds.tr}>
                <td className={ds.td}>{dmy(r.date)}</td>
                <td className={ds.tdStrong}>{r.voucherNo ?? '?'}</td>
                <td className={ds.td}>{r.party ?? '–'}</td>
                <td className={ds.td}>{r.invoiceNo ?? '–'}</td>
                <td className={ds.td}>{r.item}</td>
                <td className={ds.tdNum}>{Math.round(r.kg).toLocaleString('en-IN')}</td>
                <td className={ds.td}>
                  <Pill tone="amber">Size from GRN</Pill> <FixButton list="vsize" k={vsizeRowKey(r.id)} back={back} />
                </td>
              </tr>
            ))}
          </DataTable>
        )}
        {pending.length > limit && <p className={ds.muted}>{pending.length - limit} more – <Link href="/accounts/tally?t=steel">open the full list</Link>.</p>}
      </div>
    </details>
  );
}
