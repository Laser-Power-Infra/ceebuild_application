import { Card, Tbl } from '@/components/hub/ui';
import { btn, btnGrey, field } from '@/modules/stores/ui/kit';
import { monthDates } from '@/lib/payroll/calc';
import { employeesFor, hrCheck, salaryMonth, SETTING_LABEL, settingRows } from '@/modules/payroll/server/payroll';
import { closePayMonthForm, importHrFileForm, savePayAdjustForm, savePayEmployeeForm, savePayHolidayForm, savePaySettingForm } from '@/app/actions/payroll';

// Attendance > Salary & wages / Employee master / Check with HR / Salary settings (Puja 24-12-2026, rule 308). One table per tab.
export const PAY_TABS = ['salary', 'people', 'hrcheck', 'payset'] as const;
export type PayTab = (typeof PAY_TABS)[number];

const rs = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-IN'));
const u = (n: number | null | undefined) => (n == null ? '–' : String(Math.round(n * 100) / 100));
const dmy = (d: string) => d.split('-').reverse().join('-');
const bad = { color: 'var(--bad)' };

export async function PayrollTab({ tab, month }: { tab: PayTab; month: string }) {
  const back = `/attendance?tab=${tab}&month=${month}`;
  const Back = () => <><input type="hidden" name="_back" value={back} /><input type="hidden" name="month" value={month} /></>;
  const picker = (
    <form action="/attendance" className="flex flex-wrap items-end gap-2" style={{ marginBottom: 12 }}>
      <input type="hidden" name="tab" value={tab} />
      <label className="text-sm">Month <input type="month" name="month" defaultValue={month} className={field} /></label>
      <button className={btn}>Show</button>
    </form>
  );

  if (tab === 'people') {
    const rows = await employeesFor(month);
    return (
      <>
        {picker}
        <Card icon="scan" title="Upload HR's files">
          <form action={importHrFileForm} className="flex flex-wrap items-center gap-2">
            <Back />
            <input type="file" name="file" accept=".xls,.xlsx" multiple required className={field} />
            <button className={btn}>Upload</button>
          </form>
          <p className="small muted" style={{ marginTop: 6 }}>Labour Wages computation, Salary sheet and Factory attendance – the app finds the kind and month itself. Codes and rates go to this master from the 1st of that month. Bank, ESIC and UAN numbers are not taken.</p>
        </Card>
        <Card icon="users" title={`Employee master – ${rows.length} people`}>
          <Tbl
            head={['Code', 'Name', 'Type', 'Basic', 'HRA', 'Other allow.', 'Rate / month', 'PF', 'ESIC', 'TDS', 'From', '']}
            rows={rows.map((e) => [e.empCode, e.name, e.payType === 'STAFF' ? 'Staff' : 'Labour', rs(e.basic), rs(e.hra), rs(e.otherAllow), <b key="r">{rs(e.basic + e.hra + e.otherAllow)}</b>, e.pf ? 'Yes' : 'No', e.esic ? 'Yes' : 'No', rs(e.tdsMonth), dmy(e.effectiveFrom), e.active ? '' : 'Inactive'])}
            empty="Upload HR's files above."
          />
        </Card>
        <Card icon="users" title="Add a person or change a rate">
          <form action={savePayEmployeeForm} className="flex flex-wrap items-end gap-2">
            <Back />
            <label className="text-xs">Code (as on the punch machine) <input name="empCode" required className={field} style={{ width: 110 }} /></label>
            <label className="text-xs">Name <input name="name" required className={field} /></label>
            <label className="text-xs">Type <select name="payType" className={field}><option value="LABOUR">Labour (hours)</option><option value="STAFF">Staff (days)</option></select></label>
            {[['basic', 'Basic'], ['hra', 'HRA'], ['otherAllow', 'Other allowance'], ['tdsMonth', 'TDS / month'], ['conveyanceDay', 'Conveyance / day']].map(([k, l]) => <label key={k} className="text-xs">{l} <input name={k} type="number" min="0" step="0.01" className={field} style={{ width: 100 }} /></label>)}
            <label className="text-xs">From <input name="effectiveFrom" type="date" defaultValue={`${month}-01`} required className={field} /></label>
            {[['pf', 'PF'], ['esic', 'ESIC'], ['tiffinPaid', 'Tiffin time paid'], ['active', 'Active']].map(([k, l]) => <label key={k} className="text-xs"><input name={k} type="checkbox" defaultChecked /> {l}</label>)}
            <button className={btn}>Save</button>
          </form>
        </Card>
      </>
    );
  }

  if (tab === 'payset') {
    const [rows, m] = await Promise.all([settingRows(), salaryMonth(month, { live: true })]);
    return (
      <>
        {picker}
        <Card icon="scan" title={`Holidays of ${month} – working days ${m.workingDays}`}>
          <p className="small">{m.holidays.length ? m.holidays.map((h) => `${dmy(h.day)} ${h.name}`).join(' · ') : 'None'}. Sundays are off by themselves.</p>
          <form action={savePayHolidayForm} className="flex flex-wrap items-end gap-2" style={{ marginTop: 6 }}>
            <Back />
            <label className="text-xs">Date <input type="date" name="day" required className={field} /></label>
            <label className="text-xs">Holiday <input name="name" className={field} /></label>
            <button className={btn}>Save</button>
            <button className={btnGrey} name="remove" value="1">Remove</button>
          </form>
        </Card>
        <Card icon="scan" title="Salary settings (dated)">
          <Tbl head={['Setting', 'Value', 'From', 'By']} rows={rows.map((r) => [SETTING_LABEL[r.key] ?? r.key, r.value, dmy(r.from), r.by ?? ''])} />
          <form action={savePaySettingForm} className="flex flex-wrap items-end gap-2" style={{ marginTop: 8 }}>
            <Back />
            <label className="text-xs">Setting <select name="key" className={field}>{Object.entries(SETTING_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="text-xs">New value <input name="value" required className={field} style={{ width: 300 }} /></label>
            <label className="text-xs">From <input type="date" name="from" defaultValue={`${month}-01`} required className={field} /></label>
            <button className={btn}>Save</button>
          </form>
        </Card>
      </>
    );
  }

  const m = await salaryMonth(month);
  if (tab === 'hrcheck') {
    const rows = await hrCheck(m);
    return (
      <>
        {picker}
        <Card icon="users" title={`${month}: HR's sheet and the app`}>
          <Tbl
            head={['Code', 'Name', 'Hours / days HR', 'App', 'Gross HR', 'App', 'Deductions HR', 'App', 'Net HR', 'App', 'Net difference', 'Why']}
            rows={rows.map((r) => [r.empCode, r.name, u(r.hrUnits), u(r.appUnits), rs(r.hrGross), rs(r.appGross), rs(r.hrDed), rs(r.appDed), rs(r.hrNet), rs(r.appNet), r.appNet == null ? '–' : <b key="d">{rs(r.appNet - r.hrNet)}</b>, <span key="w" className="small" style={{ display: 'inline-block', minWidth: 220 }}>{r.reason}</span>])}
            empty="HR's salary / wages file of this month is not uploaded (Employee master › Upload HR's files)."
          />
        </Card>
      </>
    );
  }

  const sum = (f: (r: (typeof m.rows)[number]) => number) => m.rows.reduce((t, r) => t + f(r), 0);
  const nDays = monthDates(month).length;
  return (
    <>
      {picker}
      <Card icon="users" title={`${month} · net payable Rs ${rs(sum((r) => r.pay.net))}${m.locked ? ' · CLOSED' : m.complete ? '' : ' · till date'}`}>
        <p className="small">
          Working days <b>{m.workingDays}</b> ({m.workingDays * m.settings.hoursPerDay} h) of {nDays}
          {m.holidays.length > 0 && <> · holidays {m.holidays.map((h) => `${dmy(h.day)} ${h.name}`).join(', ')}</>} · data up to <b>{m.upto ? dmy(m.upto) : 'none yet'}</b>
          {m.locked && <> · closed by {m.locked.by}, {m.locked.at}{m.locked.remark ? ` – ${m.locked.remark}` : ''}</>}
        </p>
        {!m.locked && !m.complete && m.rows.length > 0 && <p className="small" style={bad}>The month is not complete: earnings are for the days so far, and TDS / P.Tax move with the month – not for payment.</p>}
        {m.missingDays.length > 0 && <p className="small" style={bad}>{m.missingDays.length} working day(s) have no punch file: {m.missingDays.map((d) => d.slice(8)).join(', ')} – upload PUNCH.TXT on the Daily register tab.</p>}
        {m.unknownCards.length > 0 && <p className="small" style={bad}>Punched but not in the employee master (no salary made): {m.unknownCards.map((c) => `${c.code} (${c.days} day${c.days > 1 ? 's' : ''})`).join(', ')}</p>}
        <Tbl
          head={['Code', 'Name', 'Rate / month', 'Hours / paid days', 'Basic', 'HRA + other', 'Extra hours pay', 'Additions', 'Gross', 'PF', 'ESIC', 'P.Tax', 'TDS', 'Other ded.', 'Net payable', 'To check']}
          rows={[
            ...m.rows.map((r) => [
              r.emp.empCode, <span key="n">{r.emp.name}<div className="small muted">{r.emp.payType === 'STAFF' ? 'Staff' : 'Labour'} · {r.unitsFrom}</div></span>, rs(r.emp.basic + r.emp.hra + r.emp.otherAllow),
              <b key="u">{u(r.units)} {r.emp.payType === 'STAFF' ? 'd' : 'h'}</b>, rs(r.pay.basic), rs(r.pay.hra + r.pay.other), rs(r.pay.incentive), rs(r.pay.additions + r.pay.conveyance), rs(r.pay.gross), rs(r.pay.pf), rs(r.pay.esic), rs(r.pay.ptax), rs(r.pay.tds), rs(r.pay.otherDed), <b key="t">{rs(r.pay.net)}</b>,
              <span key="c" className="small" style={{ display: 'inline-block', minWidth: 220, ...(r.open ? bad : {}) }}>{r.notes.join('; ')}</span>,
            ]),
            ...(m.rows.length ? [['', <b key="t">Total</b>, '', '', rs(sum((r) => r.pay.basic)), rs(sum((r) => r.pay.hra + r.pay.other)), rs(sum((r) => r.pay.incentive)), rs(sum((r) => r.pay.additions + r.pay.conveyance)), rs(sum((r) => r.pay.gross)), rs(sum((r) => r.pay.pf)), rs(sum((r) => r.pay.esic)), rs(sum((r) => r.pay.ptax)), rs(sum((r) => r.pay.tds)), rs(sum((r) => r.pay.otherDed)), <b key="n">{rs(sum((r) => r.pay.net))}</b>, '']] : []),
          ]}
          empty="No people yet – upload HR's files on the Employee master tab."
        />
      </Card>
      {!m.locked && m.rows.length > 0 && (
        <Card icon="users" title="Correct one person (leave, comp-off, allowance, deduction)">
          <form action={savePayAdjustForm} className="flex flex-wrap items-end gap-2">
            <Back />
            <label className="text-xs">Person <select name="empCode" className={field}>{m.rows.map((r) => <option key={r.emp.empCode} value={r.emp.empCode}>{r.emp.name} ({r.emp.empCode})</option>)}</select></label>
            {[['paidDays', 'Paid days (staff)'], ['hours', 'Total hours (labour)'], ['extraHours', 'Add hours (labour)'], ['additions', 'Additions Rs'], ['deductions', 'Deductions Rs'], ['tds', 'TDS Rs']].map(([k, l]) => <label key={k} className="text-xs">{l} <input name={k} type="number" min="0" step="0.01" className={field} style={{ width: 105 }} /></label>)}
            <label className="text-xs">Remark <input name="remark" required className={field} /></label>
            <button className={btn}>Save</button>
          </form>
          <p className="small muted" style={{ marginTop: 6 }}>Blank paid days / hours / TDS = worked out by the app. Saving replaces the earlier correction of that person for this month. Hours are decimal: 218 h 30 min = 218.5.</p>
        </Card>
      )}
      <Card icon="scan" title={m.locked ? 'Re-open the month' : 'Close the month'}>
        <form action={closePayMonthForm} className="flex flex-wrap items-end gap-2">
          <Back />
          {m.locked && <input type="hidden" name="reopen" value="1" />}
          <label className="text-xs">Remark <input name="remark" className={field} style={{ width: 280 }} /></label>
          <button className={m.locked ? btnGrey : btn}>{m.locked ? 'Re-open' : 'Close and keep these figures'}</button>
        </form>
      </Card>
    </>
  );
}
