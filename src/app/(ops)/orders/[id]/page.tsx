import { notFound } from 'next/navigation';
import { can } from '@/lib/auth/permissions';
import { currentRole, moneySafeOrder } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { getOrder } from '@/modules/orders/server/query';
import { OrderPage } from '@/modules/orders/ui/OrderPage';
import { getOrderProfit } from '@/modules/finance/server/profit';
import { orderCompletionView } from '@/modules/cockpit/server/completionHistory';
import { hubLang } from '@/lib/ui/hubServer';
import { OrderJourney } from '@/components/hub/OrderJourney';

export const metadata = { title: 'Order · Ceebuild' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const [order, role, user] = await Promise.all([getOrder(n), currentRole(), getSessionUser().catch(() => null)]);
  if (!order) notFound();
  const money = can(role, 'money.view');
  // Journey card (App Preview): forecast from the cockpit, money from the finance module; each one optional.
  const [lang, profit, completion] = await Promise.all([
    hubLang(user),
    money && order.orderType !== 'REWORK' ? getOrderProfit(n).catch(() => null) : Promise.resolve(null),
    orderCompletionView(n).catch(() => null),
  ]);
  const expected = completion?.lots.map((l) => l.forecast).filter(Boolean).sort().at(-1) ?? null;
  return (
    <>
      <div className="cb">
        <OrderJourney
          lang={lang}
          money={money}
          f={{
            id: n,
            status: order.status,
            due: order.deliveryDue,
            expected,
            quotedMt: order.quotedMt,
            dispatchedMt: order.dispatchedMt,
            contractValue: money ? order.contractValue : null,
            billed: profit?.billed.value ?? null,
            collected: profit?.collected.value ?? null,
          }}
        />
      </div>
      <OrderPage initial={await moneySafeOrder(order)} role={role} />
    </>
  );
}
