import { currentRole } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { GalvLotsPage } from '@/modules/registers/ui/GalvLotsPage';
import { ensureGalvLotNos } from '@/modules/tmpl/server/galv';

export const metadata = { title: 'Galvanising lots & zinc · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  // Lot G-nn series (template FAC-01): OUT challans from the settings date get their lot no. here.
  await ensureGalvLotNos();
  const lotNos = Object.fromEntries((await prisma.galvLotNo.findMany({ select: { challanId: true, lotNo: true } })).map((r) => [r.challanId, r.lotNo]));
  return <GalvLotsPage role={await currentRole()} lotNos={lotNos} />;
}
