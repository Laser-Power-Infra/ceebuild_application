import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { listMachines } from '@/modules/production/server/machines';
import { listTickets, listPmTemplates } from '@/modules/factory/server/maintenance';
import { listHourlyAlerts } from '@/modules/factory/server/hourly';
import { listLabInstruments } from '@/modules/factory/server/lab';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { shortDate } from '@/lib/ui/format';
import { InstrumentsCard } from '@/components/hub/cards';
import { Screen, PageHead, Card, Chip, Tbl, RuleTag, Mod, Empty, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Assets, maintenance & calibration · Ceebuild' };
export const dynamic = 'force-dynamic';

const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[assets]', e); return fb; });

/** Assets, maintenance & calibration (App Preview): tiles, instruments, preventive plan, breakdowns, machine register. */
export default async function Page() {
  const user = await getSessionUser().catch(() => null);
  const { lang, role } = await hubContext(user);
  const [machines, tickets, pm, alerts, instruments] = await Promise.all([
    safe(listMachines(), []),
    safe(listTickets('ALL'), []),
    safe(listPmTemplates(), []),
    safe(listHourlyAlerts(20), []),
    safe(listLabInstruments(), []),
  ]);
  const open = tickets.filter((t) => t.status !== 'CLOSED');
  const downCodes = new Set(open.map((t) => t.machine));
  const stOf = (code: string, ms: string | null, active: boolean): [Status, string] =>
    !active ? ['grey', 'Inactive'] : downCodes.has(code) ? ['red', 'Breakdown'] : ms === 'Not working' ? ['red', 'Not working'] : ms === 'To confirm' || !ms ? ['amber', 'To confirm'] : ['green', 'Working'];
  const act = machines.filter((m) => m.active);
  const working = act.filter((m) => stOf(m.code, m.machineStatus, true)[0] === 'green').length;
  const down = act.filter((m) => stOf(m.code, m.machineStatus, true)[0] === 'red').length;
  const instOver = instruments.filter((i) => i.active && i.trigger.state === 'OVERDUE').length;
  const money = role !== 'production';
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Assets, maintenance & calibration', 'मशीन, मेंटेनेंस और कैलिब्रेशन')} title={tr(lang, 'Machines, upkeep and instrument calibration', 'मशीन, मेंटेनेंस और औज़ार कैलिब्रेशन')} />
      <div className="grid tiles">
        <Link className="tile" href="#assets"><span className="lab">{tr(lang, 'Machines', 'मशीनें')}</span><span className="big">{act.length}</span><Chip s="green">{working} {tr(lang, 'working', 'चालू')}</Chip></Link>
        <Link className="tile" href="#breakdowns"><span className="lab">{tr(lang, 'Down', 'बंद')}</span><span className="big">{down}</span><Chip s={down ? 'red' : 'green'}>{tr(lang, 'breakdown / not working', 'ख़राब')}</Chip></Link>
        <Link className="tile" href="#calib"><span className="lab">{tr(lang, 'Instruments overdue', 'कैलिब्रेशन ख़त्म')}</span><span className="big">{instOver}</span><Chip s={instOver ? 'red' : 'green'}>{instOver ? tr(lang, 'ITR and ITC blocked', 'ITR/ITC रुका') : 'OK'}</Chip></Link>
        <Link className="tile" href="#breakdowns"><span className="lab">{tr(lang, 'Open breakdown tickets', 'खुले ब्रेकडाउन')}</span><span className="big">{open.length}</span><Chip s={open.length ? 'red' : 'green'}>{open.length ? 'capacity 0 while down' : 'none'}</Chip></Link>
      </div>

      <div style={{ marginTop: 14 }}><InstrumentsCard rows={instruments} lang={lang} /></div>

      <Card id="maint" title={tr(lang, 'Maintenance · preventive plan', 'मेंटेनेंस · नियमित जाँच')} right={<Link className="lnk small" href="/factory/maintenance">Job cards →</Link>} style={{ marginTop: 14 }}>
        <Tbl
          head={[tr(lang, 'Machine type', 'मशीन'), tr(lang, 'Check', 'जाँच'), tr(lang, 'Every', 'कब'), ...(money ? [tr(lang, 'Std time (office only)', 'मानक समय')] : [])]}
          rows={pm.filter((p) => p.active).slice(0, 25).map((p) => [<span key="m" className="mono">{p.machineType}</span>, p.task, p.frequencyDays === 1 ? 'Daily' : p.frequencyDays === 7 ? 'Weekly' : p.frequencyDays === 30 ? 'Monthly' : `${p.frequencyDays} days`, ...(money ? [`${p.stdMinutes} min`] : [])])}
          empty="No preventive checks set. Add them in Factory → Maintenance."
        />
        <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Checklist per machine type; the operator ticks it on the phone. Job cards go to the one maintenance person on duty.', 'हर मशीन की चेकलिस्ट फ़ोन पर।')} <RuleTag n={48} /> <RuleTag n={85} /></p>
      </Card>

      <div className="grid two" style={{ marginTop: 14 }}>
        <Card id="breakdowns" title={tr(lang, 'Breakdown log', 'ब्रेकडाउन रजिस्टर')}>
          <Tbl
            head={[tr(lang, 'Machine', 'मशीन'), tr(lang, 'From', 'कब से'), tr(lang, 'Cause', 'कारण'), tr(lang, 'Down (h)', 'बंद (घंटे)'), tr(lang, 'Spares', 'पुर्ज़े'), tr(lang, 'Status', 'स्थिति')]}
            rows={tickets.slice(0, 15).map((t) => [<span key="m" className="mono">{t.machine}</span>, shortDate(t.fromAt), t.reason ?? '–', `${t.hours}${t.toAt ? '' : ' · open'}`, t.sparesUsed ?? '–', <Chip key="s" s={t.toAt ? 'green' : 'red'}>{t.toAt ? 'Fixed' : 'Open'}</Chip>])}
            empty="No breakdowns logged."
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'While a machine is down its capacity is 0, so load and expected completion dates move by themselves.', 'मशीन बंद हो तो उसकी क्षमता 0।')}</p>
        </Card>
        <Card id="hourly" title={tr(lang, 'Hourly checks · alerts', 'हर घंटे जाँच · अलर्ट')} right={<RuleTag n={84} />}>
          <Tbl
            head={[tr(lang, 'Date', 'तारीख़'), tr(lang, 'Hour', 'घंटा'), tr(lang, 'Alert', 'अलर्ट')]}
            rows={alerts.slice(0, 10).map((a) => [shortDate(a.date), a.hourSlot, <span key="m" className="small">{a.message}</span>])}
            empty="No hourly alerts."
          />
          <p className="small" style={{ margin: '8px 0 0' }}><Link className="lnk" href="/factory/entry">Hourly machine entry →</Link></p>
        </Card>
      </div>

      <Card id="assets" title={tr(lang, 'Asset register · machines', 'मशीन रजिस्टर')} style={{ marginTop: 14 }}>
        {machines.length ? (
          <Tbl
            head={['Code', tr(lang, 'Machine', 'मशीन'), tr(lang, 'Process', 'काम'), tr(lang, 'Status', 'स्थिति'), ...(money ? [tr(lang, 'Rate', 'रेट')] : [])]}
            rows={machines.map((m) => {
              const s = stOf(m.code, m.machineStatus, m.active);
              return [<span key="c" className="mono">{m.code}</span>, m.name, m.operation, <Chip key="s" s={s[0]}>{s[1]}</Chip>, ...(money ? [m.rateConfirmed ? `${m.ratePerHour} ${m.rateUnit}/h` : <Chip key="r" s="amber">To confirm</Chip>] : [])];
            })}
          />
        ) : (
          <Empty icon="card" title="No machines in the master." />
        )}
        <p className="small muted" style={{ margin: '8px 0 0' }}>Status changes come from breakdown tickets. Edit machines in <Link className="lnk" href="/admin/machines">Machines</Link>; fixed assets in <Link className="lnk" href="/admin/assets">Asset register</Link>.</p>
      </Card>

      <Card title={tr(lang, 'More', 'और')} style={{ marginTop: 14 }}>
        <div className="modules">
          <Mod href="/factory/maintenance" icon="card">{tr(lang, 'Maintenance job cards', 'मेंटेनेंस जॉब कार्ड')}</Mod>
          <Mod href="/factory/entry" icon="plan">{tr(lang, 'Hourly machine entry', 'घंटे की एंट्री')}</Mod>
          <Mod href="/factory/capacity" icon="plan">{tr(lang, 'Machine capacity', 'क्षमता')}</Mod>
          <Mod href="/factory/lab" icon="qc">{tr(lang, 'Lab basics checklist', 'लैब चेकलिस्ट')}</Mod>
        </div>
      </Card>
    </Screen>
  );
}
