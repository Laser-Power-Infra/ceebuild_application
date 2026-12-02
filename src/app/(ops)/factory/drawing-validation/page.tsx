import { currentRole } from '@/lib/useCanEdit';
import { DrawingValidationPage } from '@/modules/drawingValidation/ui/DrawingValidationPage';

export const metadata = { title: 'Drawing validation · Ceebuild' };

export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const sp = await searchParams;
  const id = Number(sp.order);
  return <DrawingValidationPage initialOrderId={Number.isInteger(id) && id > 0 ? id : null} role={await currentRole()} />;
}
