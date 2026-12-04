import { currentRole } from '@/lib/useCanEdit';
import { DrawingValidationPage } from '@/modules/drawingValidation/ui/DrawingValidationPage';
import { ValidationListPage } from '@/modules/drawingValidation/ui/ValidationListPage';

export const metadata = { title: 'Drawing validation · Ceebuild' };

/**
 * Drawing validation (user 04-12-2026): opens on the list of drawings waiting for validation across all open orders;
 * a row (?order=<id>&mark=<mark>) opens the existing side-by-side page of that order.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; mark?: string }> }) {
  const sp = await searchParams;
  const id = Number(sp.order);
  const orderId = Number.isInteger(id) && id > 0 ? id : null;
  if (orderId && sp.mark) return <DrawingValidationPage initialOrderId={orderId} role={await currentRole()} />;
  return <ValidationListPage initialOrderId={orderId} />;
}
