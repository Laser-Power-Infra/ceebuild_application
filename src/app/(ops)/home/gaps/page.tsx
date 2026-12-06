import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { gapsTile } from '@/modules/cockpit/server/homeTiles';
import { Screen, PageHead, Card, Chip, Tbl } from '@/components/hub/ui';

export const metadata = { title: 'Things to fix · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Home > Things to fix (Puja 06-12-2026): every Fix list in one place – pending rows per list, escalated apart; each opens its own list. */
export default async function Page() {
  await pageRequires('money.view');
  const warn: string[] = [];
  const g = await gapsTile(warn);
  return (
    <Screen>
      <PageHead eyebrow="Home" title={`Things to fix – ${g.open} open${g.escalated ? `, ${g.escalated} escalated` : ''}`} />
      <Card title="Where the gaps are">
        <Tbl
          head={['List', 'Open', 'Escalated', '']}
          rows={g.parts.map((p) => [
            <span key="l">{p.label}{p.note ? <span className="small muted"> · {p.note}</span> : null}</span>,
            p.open === null ? '– not loaded' : String(p.open),
            p.escalated ? <Chip key="e" s="red">{p.escalated}</Chip> : '0',
            <Link key="o" href={p.href} className="lnk">Open list →</Link>,
          ])}
        />
        <p className="small muted" style={{ marginTop: 8 }}>
          Escalated = a Tally gap open longer than the escalation days (Accounts settings GAP_ESCALATE_DAYS). Fixes done outside the rules wait for Admin under <Link className="lnk" href="/approvals">Approvals</Link>.
          {warn.length ? ` Not loaded: ${warn.join(' · ')}.` : ''}
        </p>
      </Card>
    </Screen>
  );
}
