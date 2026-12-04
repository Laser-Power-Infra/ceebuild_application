import { currentRole } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { GalvLotsPage } from '@/modules/registers/ui/GalvLotsPage';
import { EntryLog } from '@/components/hub/EntryLog';
import { galvLog } from '@/modules/registers/server/entryLogs';
import { ensureGalvLotNos } from '@/modules/tmpl/server/galv';

export const metadata = { title: 'Galvanising lots & zinc · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  // Lot G-nn series (template FAC-01): OUT challans from the settings date get their lot no. here.
  await ensureGalvLotNos();
  const lotNos = Object.fromEntries((await prisma.galvLotNo.findMany({ select: { challanId: true, lotNo: true } })).map((r) => [r.challanId, r.lotNo]));
  const role = await currentRole();
  // User 05-12-2026: galvanising OUT / IN entries log, same columns and filters as the production log.
  const rows = await galvLog().catch(() => []);
  return (
    <>
      <GalvLotsPage role={role} lotNos={lotNos} />
      <section className="m-3 rounded-lg border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold">Entries done and what the app mapped them to – galvanising</h2>
        <EntryLog rows={rows} admin={false} />
      </section>
    </>
  );
}
