import { pageRequires } from '@/lib/useCanEdit';
import { InspectorRegister } from '@/modules/inspection/ui/InspectorRegister';

export const metadata = { title: 'Inspector register · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const role = await pageRequires('registers.view');
  return <InspectorRegister role={role} />;
}
