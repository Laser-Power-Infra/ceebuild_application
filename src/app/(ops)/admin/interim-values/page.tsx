import { pageRequires } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { interimReady, listInterimValues } from '@/modules/exceptions/server/interim';
import { interimValueForm } from '@/app/actions/exceptions';
import { Screen, PageHead, Card, Chip } from '@/components/hub/ui';
import { BackButton } from '@/components/hub/BackButton';
import { Msg } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Interim values · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Settings › Interim values (management 11-12-2026, Admin edits): the Factory summary settings still pending Puja's
 * confirmation – value, why it is interim, who confirms it, valid till. Confirm removes "interim"; unconfirmed past
 * the valid-till date (or without one) = back in Exceptions to clear.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const role = await pageRequires('overview.view');
  const admin = isAdminRole(role);
  const sp = await searchParams;
  const [ready, rows] = await Promise.all([interimReady(), listInterimValues(role)]);
  const interim = rows.filter((r) => r.pendingInput);
  const field = 'rounded border border-slate-300 px-2 py-1 text-xs';
  return (
    <Screen>
      <BackButton fallback="/home/exceptions?k=INTERIM_VALUE" />
      <PageHead eyebrow="Settings" title={<>Interim values · {interim.length} interim</>} />
      <Msg msg={sp.msg} />
      {!ready && <p className="text-sm text-amber-800">Interim details are not set up on the server yet (migration 20261218090000_exceptions_to_clear – set up by the app on its next start). Values can still be confirmed.</p>}
      <Card>
        <div className="space-y-2">
          {rows.map((r) => (
            <form key={r.key} id={r.key} action={interimValueForm} className={`grid gap-1 rounded border p-2 text-xs ${r.exception ? 'border-rose-300 bg-rose-50' : r.pendingInput ? 'border-amber-200 bg-amber-50' : 'border-slate-200'}`}>
              <input type="hidden" name="_back" value={`/admin/interim-values#${r.key}`} />
              <input type="hidden" name="key" value={r.key} />
              <div className="flex flex-wrap items-center gap-2">
                <b>{r.label}</b>
                {r.pendingInput ? <Chip s={r.exception ? 'red' : 'amber'}>{r.exception ? (r.validTill ? `Interim – expired ${r.validTill}` : 'Interim – no valid-till') : `Interim till ${r.validTill}`}</Chip> : <Chip s="green">Confirmed</Chip>}
                <span className="text-slate-500">last by {r.updatedBy ?? '–'}</span>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label>Value <input name="value" defaultValue={r.value} disabled={!admin} className={`${field} block w-40`} /></label>
                <label>Why interim <input name="reason" defaultValue={r.reason ?? ''} disabled={!admin} className={`${field} block w-64`} /></label>
                <label>Who confirms <input name="confirmBy" defaultValue={r.confirmBy ?? ''} placeholder="Puja" disabled={!admin} className={`${field} block w-32`} /></label>
                <label>Valid till <input name="validTill" type="date" defaultValue={r.validTill ?? ''} disabled={!admin} className={`${field} block`} /></label>
                {admin && (
                  <>
                    <label className="flex items-center gap-1"><input type="checkbox" name="confirm" /> Confirm (no longer interim)</label>
                    <button className="rounded bg-blue-600 px-2 py-1 font-semibold text-white">Save</button>
                  </>
                )}
              </div>
            </form>
          ))}
          {!rows.length && <p className="text-sm text-slate-500">No settings.</p>}
        </div>
      </Card>
      {!admin && <p className="mt-2 text-xs text-slate-500">View only – Admin edits interim values.</p>}
    </Screen>
  );
}
