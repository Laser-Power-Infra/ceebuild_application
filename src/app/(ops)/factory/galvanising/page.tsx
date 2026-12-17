import { currentRole } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { GalvLotsPage } from '@/modules/registers/ui/GalvLotsPage';
import { galvOverviewAction } from '@/app/actions/galvLots';
import { EntryLog } from '@/components/hub/EntryLog';
import { galvLog } from '@/modules/registers/server/entryLogs';
import { zincAccounts } from '@/modules/registers/server/zincLegacy';
import { ZincAccountCard } from '@/modules/registers/ui/ZincAccountCard';
import { zincStock } from '@/modules/stores/server/zincStock';
import { addZincReceiptForm } from '@/app/actions/stores';
import { can } from '@/lib/auth/permissions';
import { ensureGalvLotNos } from '@/modules/tmpl/server/galv';
import { isAdminRole } from '@/lib/auth/session';
import { galvOutLotRows } from '@/modules/registers/server/galvOutLotRows';
import { GalvOutLotsCard } from '@/modules/registers/ui/GalvOutLotsCard';
import { Msg } from '@/modules/stores/ui/kit';
import { factoryLogRow } from '@/lib/orders/worksOrder';

export const metadata = { title: 'Galvanising lots & zinc · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  // Lot G-nn series (template FAC-01): OUT challans from the settings date get their lot no. here.
  await ensureGalvLotNos();
  // Independent reads together (the lot nos. only after ensureGalvLotNos above).
  const [lotRows, role, rows, overview, sp] = await Promise.all([
    prisma.galvLotNo.findMany({ select: { challanId: true, lotNo: true } }),
    currentRole(),
    // User 05-12-2026: galvanising OUT / IN entries log, same columns and filters as the production log.
    galvLog().catch(() => []),
    galvOverviewAction(),
    searchParams,
  ]);
  const lotNos = Object.fromEntries(lotRows.map((r) => [r.challanId, r.lotNo]));
  const money = can(role, 'money.view');
  const canGalv = can(role, 'galv.edit');
  const zs = await zincStock(money).catch(() => ({ setUp: false, receivedKg: 0, issuedKg: 0, stockKg: 0, receipts: [], withGalvanisers: [] }));
  // Puja 17-12-2026: zinc account per galvaniser – old register + app entries.
  const za = await zincAccounts().catch(() => ({ rows: [], factory: null }));
  // Puja 09-12-2026: OUT lots saved with kanta slips – challan pending from Tally / linked / typed by Admin.
  const outLots = await galvOutLotRows().catch(() => ({ rows: [], tallyNote: 'Could not load the OUT lots.', ready: false }));
  const old = za.factory;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const receivedKg = r3(zs.receivedKg + (old ? old.openingKg + old.boughtKg : 0));
  const issuedKg = r3(zs.issuedKg + (old?.issuedKg ?? 0));
  const stockKg = r3(receivedKg - issuedKg);
  return (
    <>
      <GalvLotsPage role={role} lotNos={lotNos} initial={overview} />
      {outLots.ready && <GalvOutLotsCard rows={outLots.rows} canEdit={canGalv} admin={isAdminRole(role)} tallyNote={outLots.tallyNote} />}
      <ZincAccountCard rows={za.rows} />
      {/* User 05-12-2026: zinc stock – received, issued to galvanisers, in stock; zinc lying with each galvaniser. */}
      <section className="m-3 rounded-lg border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold">Zinc stock</h2>
        {/* Result of the zinc receipt form (saved / why refused). */}
        <Msg msg={sp.msg} />
        {!zs.setUp && <p className="mb-2 text-xs text-amber-800">Zinc receipts are not set up on the server yet (migration 20261205170000) – issues are shown.</p>}
        <div className="mb-2 flex flex-wrap gap-2 text-sm">
          <span className="rounded bg-slate-100 px-2 py-1">Received <b>{receivedKg.toLocaleString('en-IN')} kg</b></span>
          <span className="rounded bg-slate-100 px-2 py-1">Issued to galvanisers <b>{issuedKg.toLocaleString('en-IN')} kg</b></span>
          <span className={`rounded px-2 py-1 ${stockKg < 0 ? 'bg-rose-100 text-rose-800' : 'bg-green-100 text-green-800'}`}>In stock <b>{stockKg.toLocaleString('en-IN')} kg</b></span>
          {old === null && zs.withGalvanisers.map((g) => <span key={g.party} className="rounded border px-2 py-1">{g.party}: lying <b>{g.lyingKg} kg</b>{g.dueKg ? ` · due ${g.dueKg} kg` : ''}</span>)}
        </div>
        {old && (
          <p className="mb-2 text-xs text-slate-500">
            Includes the old register up to {old.to}: opening {old.openingKg.toLocaleString('en-IN')} kg + bought {old.boughtKg.toLocaleString('en-IN')} kg − sent {old.issuedKg.toLocaleString('en-IN')} kg = {old.kg.toLocaleString('en-IN')} kg{old.nos !== null ? ` (${old.nos} ingots by count)` : ''}. Zinc with galvanisers: see the zinc account above.
          </p>
        )}
        {canGalv && (
          <form action={addZincReceiptForm} className="mb-2 flex flex-wrap gap-1 text-sm">
            <input type="hidden" name="_back" value="/factory/galvanising" />
            <input type="date" name="date" required className="h-8 rounded border px-2" />
            <input name="supplier" placeholder="Supplier" className="h-8 w-40 rounded border px-2" />
            <input name="invoiceNo" placeholder="Invoice no." className="h-8 w-32 rounded border px-2" />
            <input name="kg" type="number" step="0.001" min="0.001" required placeholder="Kg received" className="h-8 w-28 rounded border px-2" />
            {money && <input name="rate" type="number" step="0.01" placeholder="Rs/kg" className="h-8 w-24 rounded border px-2" />}
            <button className="h-8 rounded bg-blue-600 px-3 font-semibold text-white">Add zinc received</button>
          </form>
        )}
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-left"><tr><th className="p-1">Date</th><th className="p-1">Supplier</th><th className="p-1">Invoice</th><th className="p-1">Kg</th>{money && <th className="p-1">Rs/kg</th>}<th className="p-1">By</th></tr></thead>
          <tbody>
            {zs.receipts.map((x) => <tr key={x.id} className="border-t"><td className="p-1">{x.date}</td><td className="p-1">{x.supplier ?? '–'}</td><td className="p-1">{x.invoiceNo ?? '–'}</td><td className="p-1">{x.kg}</td>{money && <td className="p-1">{x.rate ?? '–'}</td>}<td className="p-1">{x.by ?? '–'}</td></tr>)}
            {!zs.receipts.length && <tr><td className="p-1 text-slate-500" colSpan={6}>No zinc received entered yet.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="m-3 rounded-lg border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold">Entries done and what the app mapped them to – galvanising</h2>
        {/* Rule 241 (Puja 11-12-2026): the order is its works order no. on this factory screen. */}
        <EntryLog rows={rows.map((r) => factoryLogRow(r))} admin={false} />
      </section>
    </>
  );
}
