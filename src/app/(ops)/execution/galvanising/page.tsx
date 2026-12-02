import { currentRole } from '@/lib/useCanEdit';
import { GalvLotsPage } from '@/modules/registers/ui/GalvLotsPage';

export const metadata = { title: 'Galvanising lots & zinc · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <GalvLotsPage role={await currentRole()} />;
}
