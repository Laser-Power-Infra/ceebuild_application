import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { cachedCockpitData, cachedGapsTile, cachedStockTile, cachedUnbilledTile } from '@/modules/cockpit/server/homeCache';
import { rollingTile } from '@/modules/purchase/server/rolling';
import { activeAndPastHolds, approvalsTile, dataHealth, prodTile, type ProdFigures } from '@/modules/cockpit/server/homeTiles';
import type { CockpitKpi, OrderBoardRow } from '@/modules/cockpit/types';
import { collectedTile } from '@/modules/finance/server/collections';
import { GROUP_HINT, groupActions, homeActions, type HomeAction } from '@/lib/cockpit/homeGroups';
import { holdActionForm } from '@/app/actions/cockpit';
import { hubContext } from '@/lib/ui/hubServer';
import { ROLES, SCREENS, tr, type Lang } from '@/lib/ui/hub';
import { STAGES, stepsDone } from '@/lib/ui/journey';
import { dayDate, inrShort, mtOf, relDays } from '@/lib/ui/format';
import { Icon } from '@/components/hub/Icon';
import { DrillTile } from '@/components/hub/Drill';
import { exceptionsToClear } from '@/modules/exceptions/server/list';
import { mailCandidateCount, orderMailJobAlert } from '@/modules/orderMails/server/sync';
import { drillHref } from '@/lib/ui/drill';
import { Screen, PageHead, Primary, Card, TileBox, Ring, TodoRow, Chip, SegBar, Mod, Empty, RuleTag, asOfInfo, type Status } from '@/components/hub/ui';
import { BomChip } from '@/components/BomChip';
import { bomStatusFor } from '@/lib/bom/statusDb';
import { workInHand } from '@/modules/viewBy/server/workInHand';
import { ViewByPanel } from '@/modules/viewBy/ui/ViewByPanel';
import type { BomStatus } from '@/lib/bom/chip';

export const metadata = { title: 'Home · Ceebuild' };
export const dynamic = 'force-dynamic';

const tone = (t: HomeAction['tone']): Status => (t === 'red' ? 'red' : t === 'amber' ? 'amber' : 'grey');
const initials = (s: string) => s.replace(/[^A-Za-z ]/g, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '•';
const AV: Record<Status, string> = { red: 'var(--bad)', amber: 'var(--warn)', grey: 'var(--idle)', green: 'var(--ok)' };
const mt = (kg: number) => (kg / 1000).toFixed(1);
const safe = <T,>(p: Promise<T>, what: string, warn: string[]) =>
  p.catch((e) => {
    console.error(`[home] ${what}`, e);
    warn.push(`${what}: not loaded`);
    return null;
  });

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

function OrderCard({ o, lang, bom }: { o: OrderBoardRow; lang: Lang; bom?: BomStatus }) {
  const done = stepsDone(o.stage);
  const late = (o.daysLate ?? 0) > 0;
  const s: Status = late ? 'red' : 'green';
  return (
    <Link className="ocard" href={`/orders/${o.orderId}`}>
      <span className="thumb"><Icon k="order" size={30} /></span>
      <span style={{ minWidth: 0 }}>
        <span className="row1">
          <span className="title">{o.po}{o.client ? ` · ${o.client}` : ''}</span>
          <Chip s={s}>{late ? `${o.daysLate} days late` : o.stage}</Chip>
        </span>
        <span style={{ display: 'block', margin: '2px 0' }}>
          <BomChip orderId={o.orderId} status={bom} nested />
        </span>
        <span className="small muted">
          {o.balanceMt != null ? `${o.balanceMt.toFixed(1)} MT balance · ` : ''}
          {tr(lang, STAGES[Math.min(done, 9)][0], STAGES[Math.min(done, 9)][1])} · {tr(lang, 'Due', 'डेडलाइन')} {o.due ? `${dayDate(o.due)} (${relDays(o.due)})` : '– no contract date'}
        </span>
        <SegBar steps={10} stage={done} late={late} />
        {o.nextAction && o.nextAction !== '–' && (
          <span className="small next-step">
            <b>Next:</b> {o.nextAction} · <b>{o.nextOwner}</b>
          </span>
        )}
      </span>
    </Link>
  );
}

function HoldForm({ a }: { a: HomeAction }) {
  if (a.hold)
    return (
      <form action={holdActionForm} className="hold-form">
        <input type="hidden" name="key" value={a.key} />
        <input type="hidden" name="release" value="1" />
        <button type="submit" className="secondary" title={`On hold since ${dayDate(a.hold.since)} by ${a.hold.by}: ${a.hold.reason}`}>Release</button>
      </form>
    );
  return (
    <details className="hold-form">
      <summary className="secondary">Hold</summary>
      <form action={holdActionForm}>
        <input type="hidden" name="key" value={a.key} />
        <input name="reason" required maxLength={500} placeholder="Why on hold (due date pauses)" />
        <button type="submit" className="secondary">Put on hold</button>
      </form>
    </details>
  );
}

const H = '/home';
const prodLine = (f: ProdFigures) => `cut ${mt(f.cutKg)} / ${mt(f.cutPlanKg)} MT · marked ${mt(f.madeKg)} / ${mt(f.madePlanKg)} MT`;

/** Home (App Preview, Puja 03-12-2026; tiles / groups / health strip Puja 06-12-2026). */
export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const role = await pageRequires('overview.view');
  const user = await getSessionUser().catch(() => null);
  const { lang, role: hubRole } = await hubContext(user);
  const money = can(role, 'money.view');
  const admin = isAdminRole(role);
  const sp = await searchParams;
  const warn: string[] = [];
  const data = await cachedCockpitData({ money, admin });
  const today = data.today;
  const office = hubRole === 'office';
  const staleDays = data.settings.dataStaleDays;

  const [stock, prod, gaps, appr, holds, unb, roll] = await Promise.all([
    safe(cachedStockTile(), 'Steel stock', warn),
    safe(prodTile(today), 'Production', warn),
    money ? safe(cachedGapsTile(warn), 'Gaps to fix', warn) : Promise.resolve(null),
    admin ? safe(approvalsTile(), 'Approvals', warn) : Promise.resolve(null),
    activeAndPastHolds(),
    money ? safe(cachedUnbilledTile(), 'Unbilled dispatch', warn) : Promise.resolve(null),
    safe(rollingTile(), 'RM due this week', warn),
  ]);
  // Exceptions to clear (management 11-12-2026, HO / Admin): blocks with a resolution path, one list.
  const exc = admin || hubRole === 'management' ? await exceptionsToClear(role).catch(() => null) : null;
  // Mails to confirm (rule 232, Puja 11-12-2026): threads not clearly one order's; "–" until the migration is applied.
  const mailTile = can(role, 'orders.edit') && (admin || office || hubRole === 'management') ? await Promise.all([mailCandidateCount().catch(() => null), orderMailJobAlert().catch(() => null)]) : null;
  const health = await dataHealth(staleDays, stock?.lastCount ?? null).catch(() => []);

  const pend = kpi(data.kpis, 'pendingMt');
  const disp = kpi(data.kpis, 'dispatchedMonth');
  const rec = kpi(data.kpis, 'receivable');
  const pay = kpi(data.kpis, 'payable');
  const va = kpi(data.kpis, 'va');
  // Puja 06-12-2026 (fix list 11): "Collected (Dec)" = Tally T09 customer receipts dated this month, matched to an
  // order or not (it read only order-matched receipts and showed ₹0); last month under it. Same function as the drill.
  const coll = money ? await collectedTile(today).catch(() => null) : null;
  const tallyAt = health.find((h) => h.key === 'tally')?.at?.slice(0, 10) ?? null;
  const split = data.receivableSplit ?? null;
  const lateOrders = data.board.filter((o) => (o.daysLate ?? 0) > 0).length;

  const acts = homeActions(data.actions, holds, today, data.settings.actionAmberDays);
  const groups = groupActions(acts);
  // Puja 06-12-2026: the tile and the "Approve" list below it show the same number; rule breaks are a part of it.
  const approveN = groups.find((g) => g.group === 'Approve')?.items.length ?? 0;
  const reds = acts.filter((a) => a.tone === 'red').length;
  const held = acts.filter((a) => a.hold).length;
  // View by (Puja 20-12-2026): work in hand grouped by client / order / mark / section. A failed read hides the card.
  const wih = await workInHand().catch(() => null);
  const board = [...data.board].sort((a, b) => (b.daysLate ?? -1) - (a.daysLate ?? -1)).slice(0, 6);
  // Puja 10-12-2026: BOM status + link on every order card (one read for the board).
  const bom = await bomStatusFor(board.map((o) => o.orderId)).catch(() => new Map<number, BomStatus>());
  const modules = (ROLES[hubRole].screens.filter((s) => s !== 'home' && s !== 'rules' && s !== 'open') as (keyof typeof SCREENS)[]).slice(0, 6);
  const who = user?.name ?? 'Guest';
  const t = { today, staleDays };
  const vaAo = asOfInfo(va?.value != null ? today : null, today, staleDays);

  return (
    <Screen>
      <PageHead
        eyebrow={`${dayDate(today)} · ${who}`}
        title={tr(lang, 'What needs you today', 'आज आपके काम')}
        action={admin ? <Primary href="/review" icon="review">Management review</Primary> : office ? <Primary href="/enquiry" icon="enquiry">New enquiry</Primary> : undefined}
      />
      {sp.ok && <p className="src-note" style={{ color: 'var(--ok)' }}>{sp.ok}</p>}
      {sp.err && <p className="src-note" style={{ color: 'var(--bad)' }}>{sp.err}</p>}

      <div className="grid tiles" id="home-tiles">
        <DrillTile
          {...t}
          label="Order book"
          value={kpiText(pend)}
          drill={drillHref('orderbook', H)}
          asOf={pend?.asOf}
          src="Open order lines (BOM weight less dispatched)"
          info={<>Open orders (not cancelled / closed): MT still to dispatch (BOM weight, else quoted, less dispatched){money ? ', value = PO value less billed' : ''}. Late = past the delivery due date. Live app data.</>}
        >
          {money && pend?.value2 != null && <span className="delta">{inrShort(pend.value2)}</span>}
          {lateOrders > 0 && <Chip s="red">{lateOrders} late</Chip>}
        </DrillTile>
        <DrillTile {...t} label={tr(lang, 'Dispatched this month', 'इस महीने डिस्पैच')} value={kpiText(disp)} drill={drillHref('dispatched-month', H)} asOf={disp?.asOf} src="Dispatch register" info="MT dispatched this calendar month from the dispatch register (app)." />
        <DrillTile
          {...t}
          label="Steel stock"
          value={stock ? `${stock.mt.toFixed(1)} MT` : '–'}
          drill={drillHref('steel-stock', H)}
          asOf={stock?.lastCount}
          src={stock ? 'Factory › Stock – All stock (same figure)' : 'Stock not loaded'}
          info={
            <>
              Same figure as Factory › Stock &quot;All stock&quot;: store bars and offcuts, received steel on orders not yet cut, cut pieces, pieces in process / ready not dispatched. Free = bars, offcuts and cut pieces with no order; assigned = on an order. Verified % = kg of store bars, lots and cut pieces physically counted since the opening stock{stock?.stockFrom ? ` (${stock.stockFrom.split('-').reverse().join('-')})` : ''}; &quot;No physical check yet&quot; until the first count. &quot;as of&quot; = last physical count.{' '}
              <Link href="/factory/stock">Stock →</Link> · <Link href="/receive?home=stock">Physical stock check →</Link>
            </>
          }
        >
          {stock && <span className="delta" style={stock.noCheck ? { color: '#b45309' } : undefined}>{stock.noCheck ? 'No physical check yet – count →' : stock.verifiedText}</span>}
          {stock && <span className="delta">free {stock.freeMt.toFixed(1)} · assigned {stock.assignedMt.toFixed(1)}</span>}
        </DrillTile>
        <DrillTile
          {...t}
          label="Production"
          value={prod?.today ? `${mt(prod.today.cutKg)} MT cut` : '–'}
          drill={drillHref('production-today', H)}
          asOf={prod ? today : null}
          src="Production entries vs released production cards"
          info={
            prod ? (
              <ul>
                <li><b>Today:</b> {prod.today ? prodLine(prod.today) : '–'}</li>
                <li><b>Week from {dayDate(prod.weekFrom)}:</b> {prodLine(prod.week)}</li>
                <li>Cut = cropping / shearing / cutting entries; marked = numbering (finished pieces). Plan = released production cards of the same days.</li>
              </ul>
            ) : 'Production not loaded'
          }
        >
          {prod && <span className="delta">plan {mt(prod.today?.cutPlanKg ?? 0)} · week {mt(prod.week.cutKg)}/{mt(prod.week.cutPlanKg)}</span>}
        </DrillTile>
        {money && (
          <DrillTile
            {...t}
            label={`Collected (${new Date(today).toLocaleString('en-IN', { month: 'short' })})`}
            value={coll ? inrShort(coll.thisMonth) : '–'}
            spark={coll ? coll.spark : undefined}
            drill={drillHref('collected-month', H)}
            // Tile check 19-12-2026: the date of the receipts themselves (last T09 receipt loaded), not of the last Tally
            // load of any report – showed "as of 18 Dec" while receipts stopped at 08-12, so the ₹0 never turned amber.
            asOf={coll ? (coll.asOf ?? tallyAt) : null}
            src={coll ? 'Tally receipts (T09) dated this month' : 'Tally receipts (T09) not loaded'}
            info={<>Customer receipts dated in {new Date(today).toLocaleString('en-IN', { month: 'long', year: 'numeric' })} (Tally T09, as of the last Tally load), matched to an order or not. Receipts of other parties (marked &quot;not a customer receipt&quot; on Receipts → orders) are left out. Not the total since April.</>}
          >
            {coll && <span className="delta">last month {inrShort(coll.lastMonth)}</span>}
          </DrillTile>
        )}
        {money && (
          <DrillTile
            {...t}
            label="Receivable"
            value={kpiText(rec)}
            drill={drillHref('receivable', H)}
            asOf={rec?.asOf}
            src={rec?.hint ?? ''}
            info={<>Tally T10 bills not yet paid. Customers and group companies apart; overdue = past the due date. Tap for the list per party.</>}
          >
            {split ? (
              <>
                <span className="delta down">Cust {inrShort(split.customerTotal.amount)} · od {inrShort(split.customerTotal.overdue)}</span>
                <span className="delta down">Group {inrShort(split.groupTotal.amount)} · od {inrShort(split.groupTotal.overdue)}</span>
              </>
            ) : (
              rec?.sub && <Chip s="red">{rec.sub.replace(/^overdue Rs /, 'overdue ₹')}</Chip>
            )}
          </DrillTile>
        )}
        {money && (
          <DrillTile
            {...t}
            label="Payables due this week"
            value={pay?.value2 != null ? inrShort(pay.value2) : '–'}
            drill={drillHref('payables-week', H)}
            asOf={pay?.asOf}
            src={pay?.hint ?? ''}
            info={<>Tally T11: supplier bills falling due in the next 7 days. Total payable {kpiText(pay)}{pay?.sub ? `, ${pay.sub}` : ''}.</>}
          />
        )}
        {gaps && (
          <DrillTile
            {...t}
            label="Gaps to fix"
            value={gaps.complete || gaps.open ? String(gaps.open) : '–'}
            drill="/home/gaps?from=/home"
            asOf={tallyAt}
            src="Pending Fix rows (Tally gaps, sales map, job-work bills)"
            info={<ul>{gaps.parts.map((p) => <li key={p.key}>{p.label}: {p.open ?? '– not loaded'}{p.escalated ? ` (${p.escalated} escalated)` : ''}</li>)}</ul>}
          >
            {gaps.escalated > 0 && <Chip s="red">{gaps.escalated} escalated</Chip>}
          </DrillTile>
        )}
        {money && (
          <DrillTile
            {...t}
            label="Unbilled dispatch"
            value={unb?.summary ? `${unb.summary.lots} loads` : '–'}
            drill="/dispatch/unbilled?from=/home"
            asOf={unb?.asOf ?? null}
            src={unb?.summary ? 'Material out (App, gate sheet, Tally) vs Tally invoices / returns' : unb ? 'Tally sales not loaded' : 'Unbilled dispatch not loaded'}
            info={
              <>
                Every load that left the factory without a Tally sales invoice (within the invoice window), same party, size and weight ±tolerance. Sends to galvanisers / job workers are not counted here (Puja 19-12-2026) – they are on the galvanising and job-work balances. Red = older than the wait days, owner Accounts + Dispatch.
                {unb?.notLoaded.length ? ` Not loaded: ${unb.notLoaded.join(' · ')}.` : ''}
              </>
            }
          >
            {unb?.summary && <span className="delta">{(unb.summary.kg / 1000).toFixed(1)} MT · {inrShort(unb.summary.value)}{unb.summary.noValue ? ` (+${unb.summary.noValue} without value)` : ''}</span>}
            {unb?.summary && unb.summary.red > 0 && <Chip s="red">{unb.summary.red} to check</Chip>}
          </DrillTile>
        )}
        {roll?.ready && (
          <DrillTile
            {...t}
            label="RM due this week"
            value={`${roll.sections} section${roll.sections === 1 ? '' : 's'}`}
            drill="/purchase/rolling?f=week&from=/home"
            asOf={today}
            src="Rolling, delivery & unloading plan (Purchase): rows still planned, arrival by Sunday"
            info={<>The mill plan Purchase entered for placed RM orders: sections whose expected arrival is this week (or overdue and not received yet). A rolling date passed with no RM inward is &quot;Rolling delayed&quot; – amber, red after the set days – with New date / Mark received / Cancel on the list.</>}
          >
            <span className="delta">{roll.mt.toFixed(1)} MT</span>
            {roll.delayed > 0 && <Chip s={roll.red ? 'red' : 'amber'}>{roll.delayed} rolling delayed</Chip>}
          </DrillTile>
        )}
        {appr && (
          <DrillTile
            {...t}
            label="Approvals waiting"
            value={String(approveN)}
            drill={drillHref('approve', H)}
            asOf={today}
            src="Approve list below (same count); rule breaks apart"
            info={<>Everything in the &quot;Approve&quot; list below: {approveN}. Of these, rule breaks (Approval queue): {appr.n}{appr.bySource.length ? ` – ${appr.bySource.map((s) => `${s.label} ${s.n}`).join(' · ')}` : ''}.</>}
          >
            <span className="delta">{appr.n} rule break{appr.n === 1 ? '' : 's'}</span>
            {appr.escalated > 0 && <Chip s="red">{appr.escalated} escalated</Chip>}
          </DrillTile>
        )}
        {exc && (
          <DrillTile
            {...t}
            label="Exceptions to clear"
            value={exc.warnings.length && !exc.rows.length ? '–' : String(exc.rows.length)}
            drill="/home/exceptions?from=/home"
            asOf={today}
            src="Late entries, store-lot NABL, supply holds, interim values, restore requests"
            info={<>Blocks that need HO / Admin: {exc.rows.length}. {exc.warnings.length ? `Not loaded: ${exc.warnings.join(', ')}.` : ''} Each opens its resolve form; every resolution is logged.</>}
          >
            {exc.rows.some((x) => x.requestId) && <span className="delta">{exc.rows.filter((x) => x.requestId).length} request(s) to decide</span>}
          </DrillTile>
        )}
        {mailTile && (
          <DrillTile
            {...t}
            label="Mails to confirm"
            value={mailTile[0] === null ? '–' : String(mailTile[0])}
            drill="/orders/mails-to-confirm?from=/home"
            asOf={today}
            src="Order mail threads not clearly one order (several orders fit / words only)"
            info={<>Mail threads that may belong to an order but name no PO / MC / docket no. of one order alone: Confirm, Choose order or Not an order mail. Threads naming one order are linked by themselves. {mailTile[0] === null ? 'Not loaded – migration 20261219100000_order_mail_sync not applied.' : ''}</>}
          >
            {mailTile[1] && <Chip s="red">Mail job late</Chip>}
          </DrillTile>
        )}
        {money && (
          <TileBox info={<>{va?.hint ? <>{va.hint} · </> : null}<RuleTag n={39} /></>} stale={vaAo?.stale}>
            <Link href={drillHref('va-floor', H)} className="tile" style={{ alignItems: 'center', textAlign: 'center' }} title={va?.hint ?? ''}>
              <span className="lab">VA vs floor – open orders</span>
              <Ring pct={va?.value ?? null} floor={va?.floor ?? 0} label={`VA ${va?.value?.toFixed(1) ?? '–'}%`} />
              {vaAo && <span className="asof">{vaAo.text}</span>}
              {/* Not a link: this sits inside the tile's link, and <a> in <a> broke hydration (React #418). R39 opens from the i box. */}
              <span className="src">{va?.value == null ? va?.hint ?? 'Not loaded' : va.sub} <span className="rule" title="Rule 39 – open it from the i box">R39</span></span>
            </Link>
          </TileBox>
        )}
      </div>

      <div className="grid two" style={{ marginTop: 14 }}>
        <Card title={office ? 'Your list' : 'Needs you today'} right={<span className="legend"><Chip s="red">Late or blocked</Chip><Chip s="amber">Due soon</Chip><Chip s="grey">On hold</Chip></span>}>
          <div className="todo" id="todo">
            {groups.length ? (
              groups.map((g) => (
                <div key={g.group} className="todo-group">
                  <p className="todo-head">
                    <b>{g.group}</b> · {g.items.length}
                    {money && g.total > 0 ? ` · ${inrShort(g.total)}` : ''} <span className="muted">– {GROUP_HINT[g.group]}</span>
                  </p>
                  {g.items.slice(0, 8).map((a) => (
                    <TodoRow
                      key={a.key}
                      s={tone(a.tone)}
                      avatar={initials(a.owner)}
                      avatarBg={AV[tone(a.tone)]}
                      title={`${a.action}: ${a.order}${a.client ? ` · ${a.client}` : ''}`}
                      sub={
                        <>
                          <b>{a.owner}</b>
                          {money && a.amount != null ? ` · ${inrShort(a.amount)}` : ''} · {a.detail}
                          {a.hold
                            ? ` · on hold since ${dayDate(a.hold.since)} (${a.hold.reason})`
                            : a.daysOverdue > 0
                              ? ` · ${a.daysOverdue} days late`
                              : a.due
                                ? ` · due ${dayDate(a.due)}`
                                : ''}
                          {a.heldDays > 0 && !a.hold ? ` · due moved ${a.heldDays} d by hold` : ''}
                        </>
                      }
                      href={a.href}
                      button={a.button || 'Open'}
                      extra={<HoldForm a={a} />}
                    />
                  ))}
                  {g.items.length > 8 && <Link className="lnk small" href="/home/cockpit">+{g.items.length - 8} more {g.group.toLowerCase()} →</Link>}
                </div>
              ))
            ) : (
              <Empty icon="home" title="Nothing needs you right now." text="New actions appear here, grouped Approve / Collect / Decide / Fix." />
            )}
          </div>
          <p className="src-note">{reds} red · {held} on hold · {acts.length - reds - held} other · <Link className="lnk" href="/home/cockpit">Full cockpit (follow-ups, deliveries, factory)</Link></p>
        </Card>
        <div className="grid" style={{ alignContent: 'start' }}>
          <Card title={tr(lang, 'Orders', 'ऑर्डर')} right={<Link className="lnk small" href="/orders">All orders →</Link>}>
            <p className="small muted stage-legend">
              Bar = 10 steps: {STAGES.map((s, i) => `${i + 1} ${tr(lang, s[0], s[1])}`).join(' · ')}. Filled = done, red = late.
            </p>
            <div className="grid" style={{ gap: 8 }} id="home-orders">
              {board.length ? board.map((o) => <OrderCard key={o.orderId} o={o} lang={lang} bom={bom.get(o.orderId)} />) : <Empty icon="order" title="No open orders." />}
            </div>
          </Card>
          {wih && wih.length > 0 && (
            <Card title={tr(lang, 'Work in hand', 'काम बाकी')}>
              <ViewByPanel rows={wih} initial={office ? 'client' : 'section'} />
            </Card>
          )}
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

      <div className="health-strip" id="data-health">
        <span className="muted small">Data health:</span>
        {health.map((h) => {
          const ao = asOfInfo(h.at, today, h.staleDays);
          const s: Status = !ao ? 'red' : ao.stale ? 'amber' : 'green';
          return (
            <Link key={h.key} href={h.href} className={`chip s-${s}`} title={`${h.note}${ao?.stale ? ` – older than ${h.staleDays} days` : ''}`}>
              {h.label}: {h.at ? `${dayDate(h.at.slice(0, 10))}${ao && ao.age > 0 ? ` (${ao.age} d)` : ''}` : 'never'}
            </Link>
          );
        })}
      </div>
      {[...data.warnings, ...warn].length > 0 && <p className="src-note">Not loaded: {[...data.warnings, ...warn].join(' · ')}</p>}
    </Screen>
  );
}
