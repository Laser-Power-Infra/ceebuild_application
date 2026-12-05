import { getSessionUser } from '@/lib/auth/server';
import { Screen, PageHead, Card } from '@/components/hub/ui';
import { machineStagesPage } from '@/modules/factory/server/machineStages';
import { addMachineStageForm, moveMachineStageForm, renameMachineStageForm, setMachineStageForm } from '@/app/actions/stores';

export const metadata = { title: 'Machine stages · Ceebuild' };
export const dynamic = 'force-dynamic';

const field = 'rounded border border-slate-300 px-2 py-1 text-sm';
const btn = 'rounded bg-slate-800 px-2 py-1 text-xs font-semibold text-white';

/**
 * Machine stages master (Puja 05-12-2026): the workflow order of the "pick your machine" screen. Satya or an Admin
 * moves stages up / down, renames them, adds one, and puts each machine in its stage. Every change in edit_logs.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  if (!user) return null;
  const d = await machineStagesPage(user);
  const back = '/factory/machine-stages';
  const msg = sp.msg ?? null;
  return (
    <Screen>
      <PageHead eyebrow="Masters · Factory" title="Machine stages – plant workflow order" />
      {msg && <p className="small" style={{ color: msg.startsWith('ERR:') ? 'var(--bad)' : 'var(--ok)', marginBottom: 8 }}>{msg.replace(/^ERR:/, '')}</p>}
      {!d.setUp && <p className="small" style={{ color: 'var(--bad)' }}>Not set up on the server yet (migration 20261207160000_machine_stages). Until then the machine screen groups by each machine&apos;s operation.</p>}
      <Card title="Stages, left to right on the machine screen" icon="plan">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-600">
            <tr><th className="p-1">#</th><th className="p-1">Stage</th><th className="p-1">Machines</th><th className="p-1">Order</th></tr>
          </thead>
          <tbody>
            {d.stages.map((s, i) => (
              <tr key={s.id} className="border-t align-top">
                <td className="p-1">{i + 1}</td>
                <td className="p-1">
                  <form action={renameMachineStageForm} className="flex flex-wrap gap-1">
                    <input type="hidden" name="_back" value={back} />
                    <input type="hidden" name="stageId" value={s.id} />
                    <input name="name" defaultValue={s.name} className={`${field} w-32`} disabled={!d.canManage} aria-label="Stage name" />
                    <input name="hiName" defaultValue={s.hiName ?? ''} className={`${field} w-28`} disabled={!d.canManage} aria-label="Hindi name" />
                    {d.canManage && <button className={btn}>Save</button>}
                  </form>
                </td>
                <td className="p-1">{d.machines.filter((m) => m.stageId === s.id).map((m) => m.code).join(', ') || '–'}</td>
                <td className="whitespace-nowrap p-1">
                  {d.canManage && (
                    <>
                      <form action={moveMachineStageForm} style={{ display: 'inline' }}>
                        <input type="hidden" name="_back" value={back} />
                        <input type="hidden" name="stageId" value={s.id} />
                        <input type="hidden" name="dir" value="up" />
                        <button className="rounded border px-2 py-0.5" disabled={i === 0} aria-label={`Move ${s.name} up`}>↑</button>
                      </form>{' '}
                      <form action={moveMachineStageForm} style={{ display: 'inline' }}>
                        <input type="hidden" name="_back" value={back} />
                        <input type="hidden" name="stageId" value={s.id} />
                        <input type="hidden" name="dir" value="down" />
                        <button className="rounded border px-2 py-0.5" disabled={i === d.stages.length - 1} aria-label={`Move ${s.name} down`}>↓</button>
                      </form>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {d.canManage && d.setUp && (
          <form action={addMachineStageForm} className="flex flex-wrap gap-2" style={{ marginTop: 8 }}>
            <input type="hidden" name="_back" value={back} />
            <input name="name" required placeholder="New stage (e.g. Drilling)" className={field} />
            <input name="hiName" placeholder="Hindi name" className={field} />
            <button className={btn}>Add at the end</button>
          </form>
        )}
      </Card>
      <Card title="Machine → stage" icon="plan" style={{ marginTop: 14 }}>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: 8 }}>
          {d.machines.map((m) => (
            <form key={m.id} action={setMachineStageForm} className="flex items-center gap-2 rounded border border-slate-200 p-2">
              <input type="hidden" name="_back" value={back} />
              <input type="hidden" name="machineId" value={m.id} />
              <b className="w-20">{m.code}</b>
              <select name="stageId" defaultValue={m.stageId ?? ''} className={field} disabled={!d.canManage || !d.setUp} aria-label={`Stage of ${m.code}`}>
                <option value="">Not assigned</option>
                {d.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {d.canManage && d.setUp && <button className={btn}>Set</button>}
            </form>
          ))}
        </div>
        <p className="small muted" style={{ margin: '8px 0 0' }}>The &quot;pick your machine&quot; screen shows the stages in this order with an arrow between them (stacked top to bottom on a phone). Every change is logged.</p>
      </Card>
    </Screen>
  );
}
