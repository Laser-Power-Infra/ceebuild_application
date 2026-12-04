import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { listPendingInputs } from '@/modules/controls/server/pendingInputs';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { shortDate } from '@/lib/ui/format';
import { Screen, PageHead, Card, Chip, Tbl, RuleTag, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Open items · Ceebuild' };
export const dynamic = 'force-dynamic';

const ST: Record<string, Status> = { OPEN: 'red', RETURNED: 'amber', ASKED: 'amber', ANSWERED: 'amber', DECIDED: 'green', APPLIED: 'green', CLOSED: 'green' };

/** Open items · data pending (App Preview, rule 64): what the app still needs, who gives it, status. */
export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const user = await getSessionUser().catch(() => null);
  const { lang, role } = await hubContext(user);
  const all = await listPendingInputs({ status: 'ALL' }).catch(() => []);
  const me = (user?.name ?? '').toLowerCase().split(' ')[0];
  // Admin sees all; others see what they must give (owner name matches) plus unowned lines.
  const mine = role === 'admin' || !me ? all : all.filter((p) => !p.ownerName || p.ownerName.toLowerCase().includes(me));
  const f = (await searchParams).f ?? '';
  const list = mine.filter((p) => !f || p.status === f);
  const statuses = [...new Set(mine.map((p) => p.status))];
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Open items · data pending', 'बाकी डेटा')} title={tr(lang, 'What the app is still waiting for', 'ऐप किस डेटा का इंतज़ार कर रहा है')} />
      <Card id="open-data" title={tr(lang, 'Data not available or pending', 'डेटा नहीं मिला या बाकी')} icon="rules" right={<RuleTag n={64} />}>
        <div className="pill-row" style={{ marginBottom: 8 }}>
          <Link className={f ? 'secondary small' : 'primary small'} href="/open">All · {mine.length}</Link>
          {statuses.map((s) => <Link key={s} className={f === s ? 'primary small' : 'secondary small'} href={`/open?f=${encodeURIComponent(s)}`}>{s} · {mine.filter((p) => p.status === s).length}</Link>)}
        </div>
        <Tbl
          head={[tr(lang, 'Data needed', 'डेटा'), tr(lang, 'Needed for', 'किसके लिए'), tr(lang, 'Who gives it', 'कौन देगा'), tr(lang, 'Due', 'कब तक'), tr(lang, 'Status', 'स्थिति'), '']}
          rows={list.map((p) => [<b key="t">{p.title}</b>, <span key="d" className="small">{[p.detail, p.specRef].filter(Boolean).join(' · ') || '–'}</span>, p.ownerName ?? '–', shortDate(p.dueDate), <Chip key="s" s={ST[p.status] ?? 'grey'}>{p.status}</Chip>, <Link key="a" className="secondary small" href="/home/pending-inputs">{tr(lang, 'Answer / upload', 'अपलोड')}</Link>])}
          empty="Nothing pending."
        />
        <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'When the data comes in, the AI checks it, the item turns green and the cards that needed it fill in by themselves. Reminders go weekly.', 'डेटा मिलने पर AI जाँचता है और कार्ड अपने आप भरते हैं।')}</p>
      </Card>
    </Screen>
  );
}
