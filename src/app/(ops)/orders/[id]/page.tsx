import { measuredSteps } from '@/lib/ui/journey';
import { orderStageProgress } from '@/modules/production/server/dailyPlan';
import { notFound } from 'next/navigation';
import { can, isFactoryLogin } from '@/lib/auth/permissions';
import { factoryOrderView } from '@/lib/orders/worksOrder';
import { isPoAwaitedNo } from '@/lib/orders/poAwaited';
import { currentRole, moneySafeOrder } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { getOrder } from '@/modules/orders/server/query';
import { OrderPage } from '@/modules/orders/ui/OrderPage';
import { getOrderProfit } from '@/modules/finance/server/profit';
import { orderCompletionView } from '@/modules/cockpit/server/completionHistory';
import { hubLang } from '@/lib/ui/hubServer';
import { OrderJourney } from '@/components/hub/OrderJourney';
import { PoChecksBox } from '@/modules/orders/ui/PoChecksBox';
import { AwaitedRevisionBox } from '@/modules/orders/ui/AwaitedRevisionBox';
import { PoAwaitedBox } from '@/modules/orders/ui/PoAwaitedBox';
import { MarkPriorityBox } from '@/modules/orders/ui/MarkPriorityBox';
import { McRegisterBox } from '@/modules/orders/ui/McRegisterBox';
import { orderExecuted } from '@/modules/dispatch/server/executed';

export const metadata = { title: 'Order · Ceebuild' };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ pocheck?: string; pocheckErr?: string; revok?: string; reverr?: string; mpok?: string; mperr?: string; mcok?: string; mcerr?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const [order, role, user] = await Promise.all([getOrder(n), currentRole(), getSessionUser().catch(() => null)]);
  if (!order) notFound();
  const money = can(role, 'money.view');
  // Rule 241 (Puja 11-12-2026): a Factory / QC login sees the order as its works order no. (WO-<id>) – no party, PO,
  // docket or project; only the Client inspection and Dispatch tabs keep the party. Office / Admin / Management unchanged.
  const factory = isFactoryLogin(role);
  // Journey card (App Preview): forecast from the cockpit, money from the finance module; each one optional.
  const [lang, profit, completion, executed, prog] = await Promise.all([
    hubLang(user),
    money && order.orderType !== 'REWORK' ? getOrderProfit(n).catch(() => null) : Promise.resolve(null),
    orderCompletionView(n).catch(() => null),
    orderExecuted(n).catch(() => null),
    orderStageProgress(n).then((r) => r[0] ?? null).catch(() => null),
  ]);
  const expected = completion?.lots.map((l) => l.forecast).filter(Boolean).sort().at(-1) ?? null;
  return (
    <>
      <div className="cb">
        <OrderJourney
          lang={lang}
          money={money}
          f={{
            measured: prog ? measuredSteps(prog.stages, prog.fabKg) : null,
            id: n,
            status: order.status,
            due: order.deliveryDue,
            expected,
            quotedMt: order.quotedMt,
            // Puja 06-12-2026: executed = Tally invoices mapped to the order; app dispatch entries = material out only
            // Supply history (made from Tally): fully supplied, never a balance (fix list 1).
            dispatchedMt: order.cancelStatus === 'SUPPLY_HISTORY' ? Math.max(order.dispatchedMt ?? 0, executed ? executed.kg / 1000 : 0) : executed ? executed.kg / 1000 : order.dispatchedMt,
            executed: executed ? { label: executed.label, invoices: executed.invoices, value: money ? executed.value : null, outMt: executed.outKg / 1000 } : null,
            contractValue: money ? order.contractValue : null,
            billed: profit?.billed.value ?? null,
            collected: profit?.collected.value ?? null,
          }}
        />
        {role !== 'Production' && !factory && <PoChecksBox orderId={n} canDecide={can(role, 'orders.cancel')} back={`/orders/${n}`} ok={sp.pocheck} err={sp.pocheckErr} />}
        {/* PO awaited (backlog 3.10): provisional lines, what runs now / waits for the PO, with reasons. */}
        <PoAwaitedBox orderId={n} money={money} factory={factory} />
        {role !== 'Production' && !factory && <AwaitedRevisionBox orderId={n} canDecide={can(role, 'orders.cancel')} money={money} ok={sp.revok} err={sp.reverr} />}
        {/* Manufacturing clearance register (Puja 10-12-2026): every MC of the order; MC to confirm = Puja. */}
        {!factory && <McRegisterBox orderId={n} canEdit={can(role, 'orders.edit')} canDecide={can(role, 'orders.cancel')} ok={sp.mcok} err={sp.mcerr} />}
        {/* Mark priority (backlog 3.9): Admin sets P1 … per mark / stage, or P1 for an inspection call's marks. */}
        <MarkPriorityBox orderId={n} canEdit={role === 'Admin'} ok={sp.mpok} err={sp.mperr} />
      </div>
      <OrderPage initial={factory ? factoryOrderView(await moneySafeOrder(order)) : await moneySafeOrder(order)} role={role} factory={factory} poAwaited={isPoAwaitedNo(order.poNumber)} />
    </>
  );
}
