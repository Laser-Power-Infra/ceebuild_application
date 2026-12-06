import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { MAP_STATUS_LABEL, type MapStatus } from '@/lib/finance/partyMap';
import { appPartyNames, partyMapView } from '@/modules/accounts/server/partyMap';
import { FilterHead } from '@/components/hub/FilterHead';
import { AForm, AccountsHeader, Badge, Hidden, Kpi, Section, Submit, Tbl, Td, fieldCls, readSP, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Tally party names · Accounts' };
export const dynamic = 'force-dynamic';

// Tally party name ↔ app party (Puja 06-12-2026, owned by Accounts). Exact-name / same-GSTIN matches auto-link and are
// recorded; unclear names wait here for Accounts: confirm a suggestion, type the app party, or mark "Not an app party".
// Accounts' decisions are never overwritten by a later auto run. Every change is in edit_logs.

const BACK = '/accounts/party-map';
const ORDER: MapStatus[] = ['PENDING', 'AUTO_GSTIN', 'AUTO_EXACT', 'AUTO_SIMILAR', 'CONFIRMED', 'NOT_IN_APP'];
const TONE: Record<MapStatus, 'amber' | 'green' | 'blue' | 'grey'> = { PENDING: 'amber', AUTO_GSTIN: 'green', AUTO_EXACT: 'green', AUTO_SIMILAR: 'green', CONFIRMED: 'blue', NOT_IN_APP: 'grey' };
const fmt = (d: Date | null) => (d ? d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const status = (ORDER as string[]).includes(get('status') ?? '') ? (get('status') as MapStatus) : get('status') === 'all' ? null : 'PENDING';
  const q = get('q') ?? '';
  const [v, names] = await Promise.all([partyMapView({ status, q }), edit ? appPartyNames().catch(() => []) : Promise.resolve([] as string[])]);
  const link = (s: string | null) => {
    const p = new URLSearchParams();
    p.set('status', s ?? 'all');
    if (q) p.set('q', q);
    return `${BACK}?${p}`;
  };
  const back = `${BACK}?status=${status ?? 'all'}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  const shown = v.rows.slice(0, 300);
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader
        tally
        title="Tally party names"
        sub="Each party name in Tally linked to its app party (vendor / customer master or order client). Same GSTIN or the same name links automatically; unclear names wait here for Accounts. The gap checks and bill checks use these links."
        msg={msg}
      />
      {!v.ready && <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">Party map table missing – apply migration 20261207210000_tally_party_map on the server (after a DB backup).</div>}
      {v.ready && v.total === 0 && <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">No Tally names checked yet – press &quot;Run auto-link&quot; once Tally data is loaded.</div>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        {ORDER.map((s) => (
          <Kpi key={s} label={MAP_STATUS_LABEL[s]} value={v.counts[s] ?? 0} tone={s === 'PENDING' ? (v.counts[s] ? 'amber' : 'green') : undefined} href={`${BACK}?status=${s}#names`} />
        ))}
      </div>
      {/* Tile rule (Puja 06-12-2026): the list below is the tile's names; the line repeats tile + figure. */}
      {status && (
        <FilterHead
          id="names"
          back={`${BACK}?status=all`}
          tile={MAP_STATUS_LABEL[status]}
          n={v.rows.length}
          noun={['Tally name', 'Tally names']}
          filter={`${q ? `search “${q}”` : 'Tally party names in this state'}${v.rows.length > shown.length ? ` · first ${shown.length} shown` : ''}`}
          check={q ? null : { tile: v.counts[status] ?? 0, list: v.rows.length }}
          why0="no Tally party name in this state."
        />
      )}
      <div className="flex flex-wrap items-end gap-3">
        <form action={BACK} className="flex items-end gap-2">
          <input type="hidden" name="status" value={status ?? 'all'} />
          <input name="q" defaultValue={q} placeholder="Search Tally or app name" className={`${fieldCls} w-64`} />
          <button type="submit" className="h-9 rounded-lg border border-slate-300 px-3 text-sm">Search</button>
        </form>
        <nav className="flex gap-2 text-xs">
          <Link href={link(null)} className={`rounded-full border px-2 py-0.5 ${!status ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>all ({v.total})</Link>
        </nav>
        <div className="ml-auto">
          <AForm op="partymap.run" back={back} canEdit={edit} className="flex items-end gap-2">
            <Submit>Run auto-link</Submit>
          </AForm>
        </div>
      </div>
      <Section title={`${status ? MAP_STATUS_LABEL[status] : 'All names'} (${v.rows.length}${v.rows.length > shown.length ? `, first ${shown.length} shown` : ''})`}>
        <Tbl head={['Tally name', 'GSTIN', 'Seen in', 'Status', 'App party', 'Why', edit ? 'Decide' : 'Decided by']} empty={shown.length ? false : status === 'PENDING' ? 'Nothing waiting – every Tally name is linked or marked.' : 'No name.'}>
          {shown.map((r) => {
            const st = r.status as MapStatus;
            // Current link first (so "Confirm link" on an auto row keeps it), then the suggestions.
            const opts = [...(r.appName ? [{ name: r.appName, partyId: r.partyId, score: null as number | null }] : []), ...r.candidates.filter((c) => c.name !== r.appName).map((c) => ({ ...c, score: c.score as number | null }))];
            return (
              <tr key={r.id} className={st === 'PENDING' ? 'bg-amber-50/50' : ''}>
                <Td><div className="max-w-[14rem] whitespace-normal font-medium">{r.tallyName}</div></Td>
                <Td>{r.tallyGstin ?? <span className="text-slate-400">not in Tally</span>}</Td>
                <Td><div className="max-w-[10rem] whitespace-normal text-[11px]">{r.sources.join(', ')}</div></Td>
                <Td><Badge tone={TONE[st] ?? 'grey'}>{MAP_STATUS_LABEL[st] ?? r.status}</Badge></Td>
                <Td><div className="max-w-[14rem] whitespace-normal">{r.appName ?? <span className="text-slate-400">not linked</span>}</div></Td>
                <Td>
                  <div className="max-w-[16rem] whitespace-normal text-[11px] text-slate-600">{r.why}</div>
                  {r.remarks && <div className="max-w-[16rem] whitespace-normal text-[11px] text-slate-500">Remark: {r.remarks}</div>}
                </Td>
                <Td>
                  {(st === 'CONFIRMED' || st === 'NOT_IN_APP') && r.confirmedByName && <div className="text-[11px] text-slate-500">{r.confirmedByName}, {fmt(r.confirmedAt)}</div>}
                  <AForm op="partymap.decide" back={back} canEdit={edit} className="flex flex-col gap-1">
                    <Hidden name="id" value={r.id} />
                    {opts.length > 0 && (
                      <select name="pick" defaultValue={`${opts[0].partyId ?? ''}|${opts[0].name}`} className={`${fieldCls} w-56`}>
                        {opts.map((c) => (
                          <option key={`${c.partyId}|${c.name}`} value={`${c.partyId ?? ''}|${c.name}`}>{c.name} {c.score === null ? '(current link)' : `(${Math.round(c.score * 100)} %)`}</option>
                        ))}
                      </select>
                    )}
                    <input name="appName" list="cb-app-parties" placeholder={opts.length ? 'or type the app party' : 'type the app party'} className={`${fieldCls} w-56`} />
                    <input name="remarks" placeholder="remark (optional)" className={`${fieldCls} w-56`} />
                    <div className="flex flex-wrap gap-1">
                      <button type="submit" name="decision" value="CONFIRM" className="h-8 rounded-lg border border-emerald-500 bg-emerald-600 px-2 text-xs font-semibold text-white">Confirm link</button>
                      {st !== 'NOT_IN_APP' && <button type="submit" name="decision" value="NOT_IN_APP" className="h-8 rounded-lg border border-slate-300 px-2 text-xs">Not an app party</button>}
                      {(st === 'CONFIRMED' || st === 'NOT_IN_APP') && <button type="submit" name="decision" value="PENDING" className="h-8 rounded-lg border border-amber-300 px-2 text-xs text-amber-800">Reopen</button>}
                    </div>
                  </AForm>
                </Td>
              </tr>
            );
          })}
        </Tbl>
      </Section>
      {edit && (
        <datalist id="cb-app-parties">
          {names.map((n) => <option key={n} value={n} />)}
        </datalist>
      )}
      <p className="text-xs text-slate-500">
        Confirming one name also links every waiting name with the same normalised name or GSTIN ("Auto – same as a name Accounts fixed"), now and in later Tally loads. Auto-link never overwrites &quot;Confirmed by Accounts&quot; or &quot;Not an app party&quot;. A typed name must be a party master name, alias or order client – add a new party to the master first. Every link and decision is recorded in the audit trail.
      </p>
    </div>
  );
}
