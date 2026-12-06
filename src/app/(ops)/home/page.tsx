import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { cockpitData } from '@/modules/cockpit/server/cockpit';
import type { ActionItem, CockpitKpi, OrderBoardRow } from '@/modules/cockpit/types';
import { hubContext } from '@/lib/ui/hubServer';
import { ROLES, SCREENS, tr, type Lang } from '@/lib/ui/hub';
import { STAGES, stepsDone } from '@/lib/ui/journey';
import { dayDate, inrShort, mtOf, relDays } from '@/lib/ui/format';
import { Icon } from '@/components/hub/Icon';
import { Screen, PageHead, Primary, Card, Tile, Ring, TodoRow, Chip, SegBar, Mod, Empty, RuleTag, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Home · Ceebuild' };
export const dynamic = 'force-dynamic';

const tone = (t: ActionItem['tone']): Status => (t === 'red' ? 'red' : t === 'amber' ? 'amber' : 'grey');
const initials = (s: string) => s.replace(/[^A-Za-z ]/g, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '•';
const AV: Record<Status, string> = { red: 'var(--bad)', amber: 'var(--warn)', grey: 'var(--idle)', green: 'var(--ok)' };

function kpi(list: CockpitKpi[], key: string) {
  return list.find((k) => k.key === key) ?? null;
}
function kpiText(k: CockpitKpi | null): string {
  if (!k || k.value == null) return '–';
  if (k.unit === 'MT') return mtOf(k.value, 1);
  if (k.unit === 'Rs') return inrShort(k.value);
  if (k.unit === '%') return `${k.value.toFixed(1)}%`;
  return k.value.toLocaleString('en-IN');
}

function OrderCard({ o, lang }: { o: OrderBoardRow; lang: Lang }) {
  const done = stepsDone(o.stage);
  const late = (o.daysLate ?? 0) > 0;
  const s: Status = late ? 'red' : done >= 8 ? 'green' : 'green';
  return (
    <Link className="ocard" href={`/orders/${o.orderId}`}>
      <span className="thumb"><Icon k="order" size={30} /></span>
      <span style={{ minWidth: 0 }}>
        <span className="row1">
          <span className="title">{o.po}{o.client ? ` · ${o.client}` : ''}</span>
          <Chip s={s}>{late ? `${o.daysLate} days late` : o.stage}</Chip>
        </span>
        <span className="small muted">
          {o.balanceMt != null ? `${o.balanceMt.toFixed(1)} MT balance · ` : ''}
          {tr(lang, STAGES[Math.min(done, 9)][0], STAGES[Math.min(done, 9)][1])} · {tr(lang, 'Due', 'डेडलाइन')} {o.due ? `${dayDate(o.due)} (${relDays(o.due)})` : '– no contract date'}
          {o.nextAction && o.nextAction !== '–' ? ` · next: ${o.nextAction}` : ''}
        </span>
        <SegBar steps={10} stage={done} late={late} />
      </span>
    </Link>
  );
}

/** Home (App Preview, Puja 03-12-2026): big numbers, "What needs you today" red then amber, order cards, modules. */
export default async function Page() {
  const role = await pageRequires('overview.view');
  const user = await getSessionUser().catch(() => null);
  const { lang, role: hubRole } = await hubContext(user);
  const money = can(role, 'money.view');
  const admin = isAdminRole(role);
  const data = await cockpitData({ money, admin });
  const today = data.today;
  const office = hubRole === 'office';

  const pend = kpi(data.kpis, 'pendingMt');
  const disp = kpi(data.kpis, 'dispatchedMonth');
  const rec = kpi(data.kpis, 'receivable');
  const va = kpi(data.kpis, 'va');
  const trend = data.trend ?? null;
  const month = today.slice(0, 7);
  const thisMonth = trend?.find((t) => t.month.startsWith(month)) ?? null;
  const collectedApp = kpi(data.kpis, 'collected');

  const todo = [...data.actions].sort((a, b) => (a.tone === b.tone ? b.daysOverdue - a.daysOverdue : a.tone === 'red' ? -1 : b.tone === 'red' ? 1 : a.tone === 'amber' ? -1 : 1));
  const reds = todo.filter((a) => a.tone === 'red').length;
  const board = [...data.board].sort((a, b) => (b.daysLate ?? -1) - (a.daysLate ?? -1)).slice(0, 6);
  const modules = (ROLES[hubRole].screens.filter((s) => s !== 'home' && s !== 'rules' && s !== 'open') as (keyof typeof SCREENS)[]).slice(0, 6);
  const who = user?.name ?? 'Guest';

  return (
    <Screen>
      <PageHead
        eyebrow={`${dayDate(today)} · ${who}`}
        title={tr(lang, 'What needs you today', 'आज आपके काम')}
        action={admin ? <Primary href="/review" icon="review">Management review</Primary> : office ? <Primary href="/enquiry" icon="enquiry">New enquiry</Primary> : undefined}
      />

      <div className="grid tiles" id="home-tiles">
        <Tile label={tr(lang, 'MT in hand', 'हाथ में MT')} value={kpiText(pend)} href="/home/pending-orders" src="Open order lines (BOM weight less dispatched)" />
        <Tile label={tr(lang, 'Dispatched this month', 'इस महीने डिस्पैच')} value={kpiText(disp)} href="/dispatch" src="Dispatch register" />
        {money && (
          <Tile
            label={`Collected (${new Date(today).toLocaleString('en-IN', { month: 'short' })})`}
            value={thisMonth ? inrShort(thisMonth.collected) : kpiText(collectedApp)}
            spark={trend ? trend.slice(-8).map((t) => t.collected) : undefined}
            href="/money"
            src={thisMonth ? 'Tally receipts (T09), this month' : 'Billing & Collection (Tally T09 not loaded)'}
          />
        )}
        {money && (
          <Tile label="Receivable" value={kpiText(rec)} href="/money" src={rec?.hint ?? ''} valueColor={rec?.tone === 'red' ? undefined : undefined}>
            {rec?.sub && <Chip s="red">{rec.sub.replace(/^overdue Rs /, 'overdue ₹')}</Chip>}
          </Tile>
        )}
        {money && (
          <div className="tile" style={{ alignItems: 'center', textAlign: 'center' }}>
            <span className="lab">VA vs floor</span>
            <Ring pct={va?.value ?? null} floor={20} label={`VA ${va?.value?.toFixed(1) ?? '–'}%`} />
            <span className="src">{va?.value == null ? va?.hint ?? 'Not loaded' : 'Per-set items: 25–30% first quote, never under 20%'} <RuleTag n={39} /></span>
          </div>
        )}
      </div>

      <div className="grid two" style={{ marginTop: 14 }}>
        <Card title={office ? 'Your list' : 'Needs you today'} right={<span className="legend"><Chip s="red">Late or blocked</Chip><Chip s="amber">Due soon</Chip></span>}>
          <div className="todo" id="todo">
            {todo.length ? (
              todo.slice(0, 12).map((a) => (
                <TodoRow
                  key={a.key}
                  s={tone(a.tone)}
                  avatar={initials(a.source || a.client || a.order)}
                  avatarBg={AV[tone(a.tone)]}
                  title={`${a.action}: ${a.order}${a.client ? ` · ${a.client}` : ''}`}
                  sub={`${a.detail}${a.daysOverdue > 0 ? ` · ${a.daysOverdue} days late` : a.due ? ` · due ${dayDate(a.due)}` : ''}`}
                  href={a.href}
                  button={a.button || 'Open'}
                />
              ))
            ) : (
              <Empty icon="home" title="Nothing needs you right now." text="New actions appear here, red first, then amber." />
            )}
            {todo.length > 12 && <Link className="lnk small" href="/home/cockpit">All {todo.length} actions →</Link>}
          </div>
          <p className="src-note">{reds} red · {todo.length - reds} other · <Link className="lnk" href="/home/cockpit">Full cockpit (follow-ups, deliveries, factory)</Link></p>
        </Card>
        <div className="grid" style={{ alignContent: 'start' }}>
          <Card title={tr(lang, 'Orders', 'ऑर्डर')} right={<Link className="lnk small" href="/orders">All orders →</Link>}>
            <div className="grid" style={{ gap: 8 }} id="home-orders">
              {board.length ? board.map((o) => <OrderCard key={o.orderId} o={o} lang={lang} />) : <Empty icon="order" title="No open orders." />}
            </div>
          </Card>
          <Card title={tr(lang, 'Modules', 'मॉड्यूल')}>
            <div className="modules" id="home-modules">
              {modules.map((s) => (
                <Mod key={s} href={SCREENS[s].href} icon={SCREENS[s].ic}>{SCREENS[s].en}</Mod>
              ))}
            </div>
            {office && <p className="small muted">Money and Management review are not on the Office menu.</p>}
          </Card>
        </div>
      </div>
      {data.warnings.length > 0 && <p className="src-note">Not loaded: {data.warnings.join(' · ')}</p>}
    </Screen>
  );
}
