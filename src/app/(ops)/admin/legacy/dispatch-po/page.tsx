import { currentRole } from '@/lib/useCanEdit';
import { LegacyPoConfirmPage } from '@/modules/legacy/ui/LegacyPoConfirmPage';

export const metadata = { title: 'Legacy dispatch – confirm PO · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <LegacyPoConfirmPage role={await currentRole()} />;
}
