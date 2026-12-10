import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import { Screen, PageHead, Card, Tbl, Lnk, Empty } from '@/components/hub/ui';
import { shortDate } from '@/lib/ui/format';
import { searchMenu } from '@/lib/ui/hubNav';
import { SCREENS } from '@/lib/ui/hub';
import { hrefOpensFor } from '@/lib/ui/menuAccess';
import { hiddenRules } from '@/lib/moduleVisibility';

export const metadata = { title: 'Search · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Header search (App Preview): order / PO / docket / client / drawing no. Heat nos. come from the stock trace. */
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? '').trim();
  const role = await currentRole();
  if (q.length < 2) {
    return (
      <Screen>
        <PageHead eyebrow="Search" title="Search order, PO, drawing, heat no." />
        <Empty icon="order" title="Type at least two letters in the search box at the top." />
      </Screen>
    );
  }
  const like = { contains: q, mode: 'insensitive' as const };
  const [orders, drawings] = await Promise.all([
    prisma.order.findMany({
      where: { OR: [{ poNumber: like }, { docketNo: like }, { client: like }, { project: like }] },
      select: { id: true, poNumber: true, docketNo: true, client: true, poDate: true, deliveryDue: true },
      orderBy: { poDate: 'desc' },
      take: 30,
    }),
    can(role, 'dockets.view')
      ? prisma.approvedDrawing.findMany({ where: { drawingNo: like }, select: { id: true, drawingNo: true, revision: true, utility: true, state: true, status: true }, orderBy: { id: 'desc' }, take: 20 })
      : Promise.resolve([]),
  ]);
  // Pages by their new or old menu names (Puja 06-12-2026 left-panel regroup: old names stay searchable).
  // Backlog 3.2: only pages this login can open (no 404 / sent home from a search hit).
  const hidden = hiddenRules();
  const pages = searchMenu(q, SCREENS).filter((p) => hrefOpensFor(role, p.href, hidden)).slice(0, 20);
  return (
    <Screen>
      <PageHead eyebrow="Search" title={<>Results for “{q}”</>} />
      {pages.length > 0 && (
        <Card title="Pages" icon="rules">
          <Tbl
            head={['Page', 'Where in the menu', 'Old name']}
            rows={pages.map((p) => [<Lnk key="p" href={p.href}>{p.label}</Lnk>, p.path, p.matchedOld ?? '–'])}
          />
        </Card>
      )}
      <div className="grid two">
        <Card title="Orders" icon="order">
          <Tbl
            head={['PO', 'Docket', 'Client', 'PO date', 'Due']}
            rows={orders.map((o) => [<Lnk key="p" href={`/orders/${o.id}`}>{o.poNumber}</Lnk>, o.docketNo ?? '–', o.client ?? '–', shortDate(o.poDate), shortDate(o.deliveryDue)])}
            empty="No order matches."
          />
        </Card>
        <Card title="Approved drawings" icon="drawing">
          <Tbl
            head={['Drawing no.', 'Rev', 'Utility · state', 'Status']}
            rows={drawings.map((d) => [<Lnk key="d" href={`/admin/drawings?q=${encodeURIComponent(d.drawingNo)}`}>{d.drawingNo}</Lnk>, d.revision, `${d.utility}${d.state ? ' · ' + d.state : ''}`, d.status])}
            empty="No drawing matches."
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>Heat no. / RM lot / mark: open the <Lnk href={`/stores/traceability?tab=trail&q=${encodeURIComponent(q)}`}>material trail</Lnk>. Anything else: ask Ceebuild.</p>
        </Card>
      </div>
    </Screen>
  );
}
