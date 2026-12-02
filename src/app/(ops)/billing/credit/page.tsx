import { currentRole } from '@/lib/useCanEdit';
import { CreditControlPage } from '@/modules/orderExec/ui/Pages';

export const metadata = { title: 'Credit control & LD · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <CreditControlPage role={await currentRole()} />;
}
