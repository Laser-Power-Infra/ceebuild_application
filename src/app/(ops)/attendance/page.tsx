import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { attendanceDay, ATT_STATUS } from '@/modules/factory/server/attendance';
import { saveAttendanceForm } from '@/app/actions/stores';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'Attendance & overtime · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Attendance & overtime (user 04-12-2026, main function 6): one line per person for the day; month OT and days alongside. */
export default async function Page({ searchParams }: { searchParams: Promise<{ day?: string; msg?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const day = sp.day && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) && sp.day <= today ? sp.day : today;
  const { rows, setUp } = await attendanceDay(day).catch(() => ({ rows: [], setUp: false }));
  const present = rows.filter((r) => r.status === 'PRESENT' || r.status === 'HALF_DAY').length;
  const ot = rows.reduce((t, r) => t + r.otHours, 0);
  const back = `/attendance?day=${day}`;
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Attendance & overtime', 'हाज़िरी और ओवरटाइम')} title={`${day.split('-').reverse().join('-')} · ${present} / ${rows.length} ${tr(lang, 'present', 'हाज़िर')} · OT ${ot} h`} />
      <Msg msg={sp.msg} />
      <form action="/attendance" className="flex items-end gap-2" style={{ marginBottom: 12 }}>
        <label className="text-sm">{tr(lang, 'Date', 'तारीख')} <input type="date" name="day" max={today} defaultValue={day} className={field} /></label>
        <button className={btn}>{tr(lang, 'Show', 'दिखाएँ')}</button>
      </form>
      {!setUp && <p className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'Attendance is not set up on the server yet – the list is shown, saving works after the update.', 'सर्वर पर अभी चालू नहीं।')}</p>}
      <Card icon="users" title={tr(lang, 'People – status, in / out, overtime', 'लोग – हाज़िरी, आना / जाना, ओवरटाइम')}>
        <div className="grid" style={{ gap: 6 }}>
          {rows.map((r) => (
            <form key={r.personId} action={saveAttendanceForm} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-2">
              <input type="hidden" name="_back" value={back} />
              <input type="hidden" name="personId" value={r.personId} />
              <input type="hidden" name="day" value={day} />
              <span style={{ minWidth: 180 }}><b>{r.name}</b><div className="small muted">{r.designation ?? ''} · {tr(lang, 'month', 'महीना')}: {r.monthDays} {tr(lang, 'days', 'दिन')}, OT {r.monthOt} h</div></span>
              <select name="status" defaultValue={r.status ?? 'PRESENT'} className={field}>
                {ATT_STATUS.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
              </select>
              <label className="text-xs">{tr(lang, 'In', 'आना')} <input type="time" name="inTime" defaultValue={r.inTime ?? ''} className={field} /></label>
              <label className="text-xs">{tr(lang, 'Out', 'जाना')} <input type="time" name="outTime" defaultValue={r.outTime ?? ''} className={field} /></label>
              <label className="text-xs">OT h <input type="number" name="otHours" step="0.5" min="0" max="24" defaultValue={r.otHours || ''} className={field} style={{ width: 70 }} /></label>
              <input name="remark" defaultValue={r.remark ?? ''} placeholder={tr(lang, 'Remark', 'रिमार्क')} className={field} />
              <button className={btn}>{r.status ? tr(lang, 'Update', 'अपडेट') : tr(lang, 'Save', 'सेव')}</button>
            </form>
          ))}
          {!rows.length && <p className="small muted">{tr(lang, 'No people in the master yet – add them under Summary → Who does what.', 'कोई व्यक्ति नहीं।')}</p>}
        </div>
        <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'One line per person per day; saving again updates it. No future dates. Every save is logged with name and time.', 'हर व्यक्ति की रोज़ एक लाइन; दोबारा सेव = अपडेट।')}</p>
      </Card>
    </Screen>
  );
}
