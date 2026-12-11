import { isRouteVisible } from '@/lib/moduleVisibility';
import { currentRole } from '@/lib/useCanEdit';
import { MapEntriesPage } from '@/modules/production/ui/MapEntriesPage';
import { listAddlLots } from '@/modules/production/server/addlSupply';
import { maskOrderRefs, worksOrderNo } from '@/lib/orders/worksOrder';

// "Other / Manual – to be mapped" entries: assign each to a card line or a BOM mark.
export const metadata = { title: 'Entries to be mapped · Ceebuild' };

export default async function Page() {
  const lots = await listAddlLots(null);
  return (
    <div className="flex flex-col gap-4">
      {/* R93 additional-supply lots (short supply from a wrong indent): on the original order, pieces done of pieces short. */}
      {lots && lots.length > 0 && (
        <section className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          <h2 className="mb-1 font-semibold">Additional-supply lots (short supply)</h2>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500"><th className="p-1">Lot</th><th className="p-1">Order</th><th className="p-1">Invoice</th><th className="p-1">Cause</th><th className="p-1">BOM rev</th><th className="p-1">Marks (done / short)</th><th className="p-1">Progress</th></tr></thead>
            <tbody>
              {lots.map((l) => {
                // Rule 241 (Puja 11-12-2026): the order and the lot no. "AS-<PO>-n" show the works order no.
                const refs = { poNumber: l.poNumber.replace(/[^A-Za-z0-9-]/g, '') }; // party-ok: masked below, never shown
                return (
                <tr key={l.id} className="border-t border-amber-200">
                  <td className="p-1 font-medium">{maskOrderRefs(l.lotNo, refs, l.orderId)}</td>
                  <td className="p-1">{worksOrderNo(l.orderId)}</td>
                  <td className="p-1">{l.invoiceRef ?? '–'}</td>
                  <td className="p-1">{l.cause === 'WRONG_INDENT' ? 'Wrong indent' : 'Dispatch / packing'}{l.indentMissing ? ` – ${l.indentMissing}` : ''}</td>
                  <td className="p-1">{l.bomRev ?? '–'}</td>
                  <td className="p-1">{maskOrderRefs(l.lines.map((x) => `${x.markNo} ${x.done}/${x.qtyShort}`).join(' · '), refs, l.orderId)}</td>
                  <td className="p-1">{l.progress.done} of {l.progress.short} done ({l.progress.pct} %)</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <MapEntriesPage role={await currentRole()} showOldEntries={isRouteVisible('/production/daily/old')} />
    </div>
  );
}
