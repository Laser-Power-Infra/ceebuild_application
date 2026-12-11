import { currentRole } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { ToValidateStrip } from '@/modules/drawingValidation/ui/ToValidateStrip';
import { releaseStepOf } from '@/lib/factory/sectionRelease';
import { ValidationQueuePage } from '@/modules/drawingmap/ui/ValidationQueuePage';
import { PartDrawingsPage } from '@/modules/drawingmap/ui/PartDrawingsPage';
import { DrawingValidationPage } from '@/modules/drawingValidation/ui/DrawingValidationPage';
import { ValidationListPage } from '@/modules/drawingValidation/ui/ValidationListPage';
import { SectionReleaseShell } from './SectionReleaseShell';
import { prisma } from '@/lib/prisma';
import { orderMcMap } from '@/modules/orders/server/mfgClearance';
import { McTag } from '@/modules/orders/ui/McTag';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';

/**
 * Manufacturing clearance (Puja 10-12-2026): the picked order's MC, else every live order with a BOM (MC pending first).
 * Orders by works order no. WO-<id> (rule 241, Puja 11-12-2026).
 */
async function McBlock({ orderId }: { orderId: number | null }) {
  const orders = await prisma.order
    .findMany({ where: orderId ? { id: orderId } : { cancelStatus: null, bomUploads: { some: {} } }, select: { id: true }, orderBy: { id: 'desc' } })
    .catch(() => [] as { id: number }[]);
  if (!orders.length) return null;
  const mc = await orderMcMap(orders.map((o) => o.id));
  if (orderId)
    return (
      <p className="mb-2 text-xs">
        Manufacturing clearance – {worksOrderNo(orders[0].id)}: <McTag mc={mc.get(orderId)} orderId={orderId} />
      </p>
    );
  const rank = (id: number) => (mc.get(id)?.state === 'PENDING' ? 0 : mc.get(id)?.state === 'TO_CONFIRM' ? 1 : 2);
  const sorted = [...orders].sort((a, b) => rank(a.id) - rank(b.id));
  const pending = orders.filter((o) => mc.get(o.id)?.state !== 'MC').length;
  return (
    <details className="mb-2 rounded border border-slate-200 bg-white p-2 text-xs">
      <summary className="cursor-pointer font-semibold">
        Manufacturing clearance – {pending} of {orders.length} live order(s) with a BOM without a recorded MC (shown only, release is not held)
      </summary>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {sorted.map((o) => (
          <span key={o.id} className="whitespace-nowrap">
            <a className="text-blue-700 underline" href={factoryOrderHref(o.id)}>{worksOrderNo(o.id)}</a> <McTag mc={mc.get(o.id)} orderId={o.id} />
          </span>
        ))}
      </div>
    </details>
  );
}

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
  else if (step.key === 'drawings') {
    // Fix 24: one count (to validate · not mapped) with the earliest due on top of step 2.
    const user = await getSessionUser().catch(() => null);
    body = orderId && mark ? <DrawingValidationPage initialOrderId={orderId} role={await currentRole()} /> : (<><ToValidateStrip user={user} /><ValidationListPage initialOrderId={orderId} /></>);
  }
  else body = <PartDrawingsPage role={await currentRole()} initialOrderId={orderId} />;
  return (
    <SectionReleaseShell step={step} orderId={orderId}>
      <McBlock orderId={orderId} />
      {body}
    </SectionReleaseShell>
  );
}
