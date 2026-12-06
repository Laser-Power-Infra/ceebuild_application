import { DataTable, Pill, ds } from '@/components/ui/ds';
import { FixButton } from '@/components/fix/FixCell';
import { saleSizeView, ssizeRowKey, SALE_MAP_MIGRATION } from '@/modules/fix/server/saleSize';

// Tally sales of generic steel items (Puja 06-12-2026): each voucher mapped invoice -> dispatch / DI -> packing list ->
// order item / drawing; the ones with no app invoice are pending with Billing / Dispatch (Fix = link the invoice).

const mt = (kg: number) => `${(kg / 1000).toFixed(2)} MT`;
const dmy = (s: string) => s.split('-').reverse().join('-');

export async function GenericSalePanel({ back, limit = 200 }: { back: string; limit?: number }) {
  const v = await saleSizeView().catch(() => null);
  if (!v || !v.rows.length) return null;
  const pending = v.rows.filter((r) => r.status === 'PENDING');
  const rows = [...pending, ...v.rows.filter((r) => r.status === 'FOUND')].slice(0, limit);
  return (
    <details open={pending.length > 0} className={`${ds.panel} print:hidden`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5">
        <Pill tone={pending.length ? 'amber' : 'grey'}>{pending.length}</Pill>
        <span className={ds.h2}>Tally sales of generic steel items (MS FLAT, MS Angle …) – order item / drawing</span>
        <span className={`${ds.muted} ml-auto`}>
          {mt(v.pendingKg)} of {mt(v.kg)} not mapped
        </span>
      </summary>
      <div className="flex flex-col gap-2 border-t border-slate-100 p-3">
        {!v.migrated && <p className={ds.muted}>Linking a voucher to an invoice by hand needs migration {SALE_MAP_MIGRATION} on the server; matching by invoice no. works already.</p>}
        <p className={ds.muted}>Read from the app invoice → dispatch / DI → packing & weight list. Fabricated items go to their order item / drawing, never a raw section size. Scrap sales are by weight only.</p>
        <DataTable head={['Date', 'Tally voucher', 'Party', 'Item', 'Kg', 'Mapped to', '']} num={[4]}>
          {rows.map((r) => (
            <tr key={r.key} className={ds.tr}>
              <td className={ds.td}>{dmy(r.date)}</td>
              <td className={ds.tdStrong}>{r.voucherNo ?? '?'}</td>
              <td className={ds.td}>{r.party ?? '–'}</td>
              <td className={ds.td}>{r.item}</td>
              <td className={ds.tdNum}>{Math.round(r.kg).toLocaleString('en-IN')}</td>
              <td className={ds.td}>{r.status === 'FOUND' ? r.lines.map((l) => `${l.label} ${Math.round(l.kg).toLocaleString('en-IN')} kg`).join(' + ') : <Pill tone="amber">Size pending – link the invoice</Pill>}</td>
              <td className={ds.td}>
                <FixButton list="ssize" k={ssizeRowKey(r.key)} back={back} label={r.status === 'FOUND' ? 'Change' : 'Fix'} />
              </td>
            </tr>
          ))}
        </DataTable>
        {v.rows.length > limit && <p className={ds.muted}>{v.rows.length - limit} more not shown.</p>}
      </div>
    </details>
  );
}
