import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { cachedGapsTile } from '@/modules/cockpit/server/homeCache';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { safeFrom, type DrillList } from '@/lib/ui/drill';
import { Screen, Card } from '@/components/hub/ui';
import { DrillListView } from '@/components/hub/Drill';

export const metadata = { title: 'Things to fix · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Home > Gaps to fix (Puja 06-12-2026): every Fix list in one place – pending rows per list, escalated apart; each opens
 * its own list. Shared drill-down list (tile name + figure + filter, Back, "why 0").
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  await pageRequires('money.view');
  const from = safeFrom((await searchParams).from);
  const warn: string[] = [];
  const g = await cachedGapsTile(warn);
  const list: DrillList = {
    tile: 'Gaps to fix',
    filter: 'pending Fix rows',
    unit: 'qty',
    noun: ['list', 'lists'],
    cols: [
      { key: 'label', label: 'List' },
      { key: 'esc', label: 'Escalated', kind: 'num' },
      { key: 'open', label: 'Open', kind: 'num' },
    ],
    rows: g.parts.map((p) => ({
      href: p.href,
      cells: { label: `${p.label}${p.note ? ` · ${p.note}` : ''}${p.open === null ? ' – not loaded' : ''}`, esc: p.escalated, open: p.open },
      value: p.open ?? 0,
      tone: p.escalated ? 'red' : p.open === null ? 'amber' : null,
    })),
    asOf: istToday(),
    whyZero: 'no pending row in any Fix list (Tally gaps, Tally sales not mapped, job-work bills not matched).',
    basis: 'Pending Fix rows per list; escalated = a Tally gap open longer than Accounts settings GAP_ESCALATE_DAYS.',
    tileFigure: g.open,
    notes: warn.length ? [`Not loaded: ${warn.join(' · ')} – counted as “–”, not 0.`] : undefined,
  };
  return (
    <Screen>
      <DrillListView list={list} from={from} money />
      <Card>
        <p className="small muted">
          Fixes done outside the rules wait for Admin under <Link className="lnk" href="/approvals">Approvals</Link>.
        </p>
      </Card>
    </Screen>
  );
}
