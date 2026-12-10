import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { ordersScopeFor } from '@/lib/auth/permissions';
import { getSessionUser } from '@/lib/auth/server';
import { OrdersPage } from '@/modules/orders/ui/OrdersPage';
import { listOrders } from '@/modules/orders/server/query';
import { CLOSED_STATUSES, type OrderRow } from '@/modules/orders/columns';
import { hubLang } from '@/lib/ui/hubServer';
import { tr, type Lang } from '@/lib/ui/hub';
import { STAGES, stepsDone } from '@/lib/ui/journey';
import { dayDate, daysTo, relDays } from '@/lib/ui/format';
import { Icon } from '@/components/hub/Icon';
import { can } from '@/lib/auth/permissions';
import { PoChecksBox } from '@/modules/orders/ui/PoChecksBox';
import { Screen, PageHead, Chip, SegBar, Empty, Primary } from '@/components/hub/ui';
import { BomChip } from '@/components/BomChip';
import { bomStatusFor } from '@/lib/bom/statusDb';
import type { BomStatus } from '@/lib/bom/chip';

export const metadata = { title: 'Orders · Ceebuild' };
export const dynamic = 'force-dynamic';

function OrderCard({ o, lang, bom }: { o: OrderRow; lang: Lang; bom?: BomStatus }) {
  const done = stepsDone(o.status);
  const left = daysTo(o.deliveryDue);
  const late = left != null && left < 0 && done < 8;
  const mtTxt = o.bomMt ?? o.quotedMt;
  return (
    <Link className="ocard" href={`/orders/${o.id}`}>
      <span className="thumb"><Icon k="order" size={30} /></span>
      <span style={{ minWidth: 0 }}>
        <span className="row1">
          <span className="title">{o.poNumber}{o.orderType === 'REWORK' ? ' · Rework' : ''}</span>
          <Chip s={late ? 'red' : done >= 8 ? 'green' : 'amber'}>{late ? `${-left!} days late` : o.status}</Chip>
        </span>
        {/* Puja 10-12-2026: BOM status + link to the latest BOM on every order card. */}
        <span style={{ display: 'block', margin: '2px 0' }}>
          <BomChip orderId={o.id} status={bom} nested />
        </span>
        <span className="small muted">
          {[o.client, o.state, o.projectRef].filter(Boolean).join(' · ')}
          {mtTxt != null ? ` · ${mtTxt.toFixed(1)} MT` : ''} · {tr(lang, STAGES[Math.min(done, 9)][0], STAGES[Math.min(done, 9)][1])} · {tr(lang, 'Due', 'डेडलाइन')}{' '}
          {o.deliveryDue ? `${dayDate(o.deliveryDue)} (${relDays(o.deliveryDue)})` : '– contract date needed'}
        </span>
        <SegBar steps={10} stage={done} late={late} />
      </span>
    </Link>
  );
}

/** Orders (App Preview): every open order as a card with its 10-step bar; the full table stays below. */
export default async function Page({ searchParams }: { searchParams: Promise<{ pocheck?: string; pocheckErr?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const user = await getSessionUser().catch(() => null);
  const lang = await hubLang(user);
  const page = await listOrders({ page: 1, pageSize: 200, sort: { key: 'deliveryDue', dir: 'asc' }, search: '', filters: {} }, ordersScopeFor(role)).catch(() => null);
  // Tiles only for live pending orders (user 05-12-2026): closed / cancelled and completed (fully dispatched, billed)
  // orders are not tiles – they stay in the table below.
  const open = (page?.rows ?? []).filter((o) => !CLOSED_STATUSES.includes(o.status) && stepsDone(o.status) < 8);
  open.sort((a, b) => (daysTo(a.deliveryDue) ?? 1e9) - (daysTo(b.deliveryDue) ?? 1e9));
  const bom = await bomStatusFor(open.map((o) => o.id)).catch(() => new Map<number, BomStatus>());
  return (
    <>
      <Screen>
        <PageHead
          eyebrow={tr(lang, 'Order', 'ऑर्डर')}
          title={`${tr(lang, 'Live pending orders', 'चालू बाकी ऑर्डर')} · ${open.length}`}
          action={isAdminRole(role) || hasAnyRole(role, ['User']) ? <Primary href="/orders/new" icon="order">New order</Primary> : undefined}
        />
        {role !== 'Production' && <PoChecksBox canDecide={can(role, 'orders.cancel')} back="/orders" ok={sp.pocheck} err={sp.pocheckErr} />}
        <div className="grid" id="order-list" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
          {open.length ? open.map((o) => <OrderCard key={o.id} o={o} lang={lang} bom={bom.get(o.id)} />) : <Empty icon="order" title="No live pending orders." text="When a PO mail arrives the app reads it and the order opens here." />}
        </div>
        <h3 style={{ margin: '22px 0 8px' }}>{tr(lang, 'All orders incl. completed · table', 'सभी ऑर्डर (पूरे हुए भी) · तालिका')}</h3>
        <TallyPendingHere flows={['so']} />
      </Screen>
      <OrdersPage role={role} />
    </>
  );
}
