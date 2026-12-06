import { LotsPage } from '@/modules/rm/ui/CrossOrderPages';
import { currentRole } from '@/lib/useCanEdit';

export const metadata = { title: 'RM Receipt (lengths) & Cutting Plan · Ceebuild' };

export default async function Page() {
  return <LotsPage role={await currentRole()} />;
}
