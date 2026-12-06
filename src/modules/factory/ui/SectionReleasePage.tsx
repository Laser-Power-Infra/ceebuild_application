import { currentRole } from '@/lib/useCanEdit';
import { releaseStepOf } from '@/lib/factory/sectionRelease';
import { ValidationQueuePage } from '@/modules/drawingmap/ui/ValidationQueuePage';
import { PartDrawingsPage } from '@/modules/drawingmap/ui/PartDrawingsPage';
import { DrawingValidationPage } from '@/modules/drawingValidation/ui/DrawingValidationPage';
import { ValidationListPage } from '@/modules/drawingValidation/ui/ValidationListPage';
import { SectionReleaseShell } from './SectionReleaseShell';

/**
 * Section release screen (Puja 06-12-2026): /factory/section-release?step=… and the three old URLs
 * (/planning/validation, /factory/drawing-validation, /production/drawings) render this with their step.
 * Each step is the existing page component, unchanged.
 */
export async function SectionReleasePage({ step: stepKey, order, mark }: { step?: string; order?: string; mark?: string }) {
  const step = releaseStepOf(stepKey);
  const id = Number(order);
  const orderId = Number.isInteger(id) && id > 0 ? id : null;
  let body: React.ReactNode;
  if (step.key === 'parts') body = <ValidationQueuePage />;
  else if (step.key === 'drawings') body = orderId && mark ? <DrawingValidationPage initialOrderId={orderId} role={await currentRole()} /> : <ValidationListPage initialOrderId={orderId} />;
  else body = <PartDrawingsPage role={await currentRole()} initialOrderId={orderId} />;
  return (
    <SectionReleaseShell step={step} orderId={orderId}>
      {body}
    </SectionReleaseShell>
  );
}
