import Link from 'next/link';
import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { floorFor, vaFloorLine } from '@/lib/costing/vaFloor';
import { vaFloorReport } from '@/modules/poIntake/server/vaFloor';
import { inrShort } from '@/lib/ui/format';
import { Screen, PageHead, Card, Chip, Tbl, RuleTag } from '@/components/hub/ui';

export const metadata = { title: 'VA vs floor · Ceebuild' };
export const dynamic = 'force-dynamic';

const pct = (n: number | null) => (n === null ? '–' : `${n.toFixed(1)}%`);

/**
 * VA vs floor (Home tile, Puja 06-12-2026, rule 39): the open orders below their VA floor first, then every open order.
 * VA % = net / (projected cost + interest) from PO progress; floor per order: per kg / MT = MIN_VA_PCT, else VA_FLOOR_PCT.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const role = await pageRequires('money.view');
  if (!isAdminRole(role)) return <p className="p-4 text-sm text-slate-600">PO profit is Admin only.</p>;
  const sp = await searchParams;
  const all = sp.all === '1';
  const r = await vaFloorReport().catch((e: Error) => e);
  if (r instanceof Error) return <p className="p-4 text-sm text-red-700">PO progress not loaded: {r.message}</p>;
  const rows = all
    ? r.rows.slice().sort((a, b) => (a.netPct ?? 1e9) - (b.netPct ?? 1e9))
    : r.below.map((b) => b.row);
  return (
    <Screen>
      <PageHead eyebrow="Money · Admin" title="VA vs floor – open orders" />
      <p className="text-sm font-semibold text-slate-800">{vaFloorLine(r)}</p>
      <Card title="What the figure means" right={<RuleTag n={39} />}>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          <li><b>Which records:</b> open orders (won POs, not cancelled / closed, no rework), not quotes and not invoices. No period – as of today.</li>
          <li><b>Average:</b> weighted by value – total net of all counted orders ÷ their total (projected cost + interest). Big orders count more than small ones.</li>
          <li><b>Left out:</b> {r.noBasis} open order(s) with no cost basis yet (no BOM / costing / RM booked, cost under half the selling value).</li>
          <li><b>Material cost:</b> what is already bought / made at the actual rate (our PO rate, else the master rate on the receipt date); the balance at <b>today&apos;s</b> Costing Master rates – not the rate locked on the quote day.</li>
          <li><b>Floor:</b> per set / no. / m orders = Costing Master VA_FLOOR_PCT ({r.floors.perSet ?? 'not set'}%), orders priced per kg / MT = MIN_VA_PCT ({r.floors.weight ?? 'not set'}%). Counted: {r.perSetOrders} per set, {r.weightOrders} per kg / MT.</li>
        </ul>
      </Card>
      <Card
        title={all ? `All open orders (${r.rows.length})` : `Below floor (${r.below.length})`}
        right={<Link href={all ? '/money/va-floor' : '/money/va-floor?all=1'} className="text-xs text-blue-700 underline">{all ? 'only below floor' : 'show all open orders'}</Link>}
      >
        {rows.length ? (
          <Tbl
            head={['PO', 'Client', 'Priced', 'PO value', 'Projected cost', 'Net', 'VA %', 'Floor', 'Quoted VA', 'Dispatched']}
            rows={rows.map((x) => {
              const floor = floorFor(x, r.floors);
              const below = !x.incomplete && floor !== null && x.netPct !== null && x.netPct < floor;
              return [
                <Link key="po" href={`/orders/${x.orderId}`} className="font-semibold text-blue-700 hover:underline">{x.poNumber}</Link>,
                x.client ?? '–',
                x.weightBasis ? 'per kg / MT' : 'per set / no.',
                inrShort(x.poValue),
                inrShort(x.projectedCost + x.projectedInterest),
                inrShort(x.net),
                x.incomplete ? <Chip key="va" s="grey">no cost basis</Chip> : below ? <Chip key="va" s="red">{pct(x.netPct)}</Chip> : pct(x.netPct),
                floor === null ? '–' : `${floor}%`,
                pct(x.quotedVaPct),
                `${Math.round(x.dispatchedPct)}%`,
              ];
            })}
          />
        ) : (
          <p className="text-sm text-slate-600">{all ? 'No open orders.' : 'No open order is below its floor.'}</p>
        )}
      </Card>
    </Screen>
  );
}
