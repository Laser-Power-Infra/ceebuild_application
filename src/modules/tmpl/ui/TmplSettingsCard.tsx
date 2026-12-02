import { getTmplSettings } from '@/modules/tmpl/server/settings';
import { runHourlyEscalationForm, saveTmplSettingsForm } from '@/app/actions/tmpl';

const field = 'rounded border border-slate-300 px-2 py-1 text-sm';

/** Admin: thresholds of the template partials (tmpl_settings) – galvanising, hourly escalation, QC Email PDF. */
export async function TmplSettingsCard({ msg }: { msg?: string }) {
  const s = await getTmplSettings();
  const L = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <label className="flex flex-col gap-0.5 text-xs text-slate-700">
      {label}
      {children}
    </label>
  );
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4" id="template-settings">
      <h2 className="mb-1 text-sm font-semibold text-slate-900">Template settings – galvanising, hourly escalation, QC Email PDF</h2>
      <p className="mb-2 text-xs text-slate-600">Values used by the galvanising out / in flags (FAC-01), the hourly entry escalation (SAT-03) and QC Email PDF (SAT-04). Changes are logged.{s.updatedByName ? ` Last saved by ${s.updatedByName}.` : ''}</p>
      {msg && <p className={`mb-2 rounded px-2 py-1 text-xs ${msg.startsWith('ERR:') ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{msg.replace(/^ERR:/, '')}</p>}
      <form action={saveTmplSettingsForm} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input type="hidden" name="_back" value="/factory/settings#template-settings" />
        <L label="Galvanising lot prefix"><input name="galvLotPrefix" defaultValue={s.galvLotPrefix} className={field} /></L>
        <L label="Lot numbering from (OUT challan date)"><input name="galvLotFrom" type="date" defaultValue={s.galvLotFrom} className={field} /></L>
        <L label="Zinc vs norm – red above (%)"><input name="zincNormTolPct" type="number" step="0.001" defaultValue={s.zincNormTolPct} className={field} /></L>
        <L label="Pick-up band (± % points around norm %)"><input name="galvPickupBandPct" type="number" step="0.001" defaultValue={s.galvPickupBandPct} className={field} /></L>
        <L label="Own vehicle – max trips per day"><input name="ownVehicleMaxTripsDay" type="number" min={0} defaultValue={s.ownVehicleMaxTripsDay} className={field} /></L>
        <L label="No hourly entry → Satya after (min)"><input name="hourlySatyaMin" type="number" min={1} defaultValue={s.hourlySatyaMin} className={field} /></L>
        <L label="No hourly entry → Puja after (min)"><input name="hourlyPujaMin" type="number" min={1} defaultValue={s.hourlyPujaMin} className={field} /></L>
        <L label="Satya's WhatsApp no(s)."><input name="hourlySatyaTo" defaultValue={s.hourlySatyaTo.join(', ')} placeholder="91…" className={field} /></L>
        <L label="Puja's WhatsApp no(s)."><input name="hourlyPujaTo" defaultValue={s.hourlyPujaTo.join(', ')} placeholder="91…" className={field} /></L>
        <L label="QC Email PDF – default recipients"><input name="qcEmailTo" defaultValue={s.qcEmailTo ?? ''} placeholder="mail@…" className={field} /></L>
        <label className="flex items-center gap-1 text-xs text-slate-700">
          <input type="checkbox" name="qcEmailAutoSend" defaultChecked={s.qcEmailAutoSend} /> QC Email PDF auto-send (OFF = draft only)
        </label>
        <div className="flex items-end">
          <button className="rounded bg-blue-700 px-3 py-1 text-sm font-semibold text-white hover:bg-blue-800">Save</button>
        </div>
      </form>
      <form action={runHourlyEscalationForm} className="mt-2">
        <input type="hidden" name="_back" value="/factory/settings#template-settings" />
        <button className="text-xs font-semibold text-blue-700 underline">Run the hourly escalation check now</button>
        <span className="ml-2 text-[11px] text-slate-500">WhatsApp goes out only when Factory Settings &quot;hourly auto-send&quot; is ON; otherwise logged as would send.</span>
      </form>
    </section>
  );
}
