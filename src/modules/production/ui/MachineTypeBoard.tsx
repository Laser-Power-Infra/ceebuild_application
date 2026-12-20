import Link from 'next/link';
import { BomChip } from '@/components/BomChip';
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { PO_AWAITED_BADGE, SHORT_SUPPLY_BADGE, filterRows, loadTone, mapKey, typeLabel, type BoardFilter } from '@/lib/factory/machineTypeBoard';
import { machineTypeBoard, type BoardMachine, type MachineTypeBoardData } from '@/modules/production/server/machineTypes';
import { releaseSelectedCardsFormAction, sectionMachineFormAction } from '@/app/actions/machineTypes';
import { orderMcMap } from '@/modules/orders/server/mfgClearance';
import { McTag } from '@/modules/orders/ui/McTag';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';
import { NO_CUT_FILTER, cutFilterOn, cutMatch, sectionOnly, shownOf, withCutFilter, type CutFilter } from '@/lib/factory/cutFilter';

// Orders on machines (backlog 3.3, Puja 08-12-2026): tiles per machine type above the release-cards screen; a tile
// lists its open card lines with the section -> machine mapping, badges and "Release selected cards".
// Section filter (Puja 10-12-2026): the fsec of the daily plan's filter bar narrows the card lines and the unmapped
// sections (in memory); every tile / badge link and the forms' back link keep fsec / flen.

const href = (type: string | null, f: BoardFilter, cut: CutFilter = NO_CUT_FILTER) => {
  const q = new URLSearchParams({ tab: 'orders' });
  if (type) q.set('type', type.toLowerCase());
  if (f !== 'all') q.set('f', f);
  return withCutFilter(`/factory/production-plan?${q.toString()}#machine-types`, cut);
};
const toneCls = { red: 'text-red-700', amber: 'text-amber-700', green: 'text-green-700', slate: 'text-slate-500' } as const;
const btn = 'rounded px-2 py-1 text-xs font-semibold';

function Badges({ awaited, short }: { awaited: boolean; short: boolean }) {
  return (
    <>
      {awaited && <span className="ml-1 rounded bg-violet-50 px-1 text-[11px] font-semibold text-violet-800">{PO_AWAITED_BADGE}</span>}
      {short && <span className="ml-1 rounded bg-rose-50 px-1 text-[11px] font-semibold text-rose-800">{SHORT_SUPPLY_BADGE}</span>}
    </>
  );
}

function Back({ type, f, cut }: { type: string | null; f: BoardFilter; cut: CutFilter }) {
  return (
    <>
      <input type="hidden" name="back_type" value={type ?? ''} />
      <input type="hidden" name="back_f" value={f} />
      {cut.sec && <input type="hidden" name="back_fsec" value={cut.sec} />}
      {cut.len != null && <input type="hidden" name="back_flen" value={cut.len} />}
    </>
  );
}

function MachinePick({ sectionKey, type, f, cut, machines, current, disabled }: { sectionKey: string; type: string; f: BoardFilter; cut: CutFilter; machines: BoardMachine[]; current: number | null; disabled: boolean }) {
  const own = machines.filter((m) => m.type === type);
  if (!own.length) return <span className="text-slate-500">no {typeLabel(type).toLowerCase()} machine in the master</span>;
  return (
    <form action={sectionMachineFormAction} className="flex items-center gap-1">
      <input type="hidden" name="sectionKey" value={sectionKey} />
      <input type="hidden" name="type" value={type} />
      <Back type={type} f={f} cut={cut} />
      <select name="machineId" defaultValue={current ?? ''} disabled={disabled} className="rounded border border-slate-300 px-1 py-0.5 text-xs" aria-label={`Machine for ${sectionKey}`}>
        <option value="">not mapped</option>
        {own.map((m) => (
          <option key={m.id} value={m.id}>
            {m.code}{m.notWorking ? ' (not working)' : ''}
          </option>
        ))}
      </select>
      {!disabled && <button className={`${btn} bg-slate-100`}>Save</button>}
    </form>
  );
}

export async function MachineTypeBoard({
  role,
  type,
  f,
  ok,
  err,
  data: given,
  cut = NO_CUT_FILTER,
}: {
  role: string;
  type: string | null;
  f: BoardFilter;
  ok?: string;
  err?: string;
  /** Read by the page already (null = it failed); undefined = read here. */
  data?: MachineTypeBoardData | null;
  /** fsec / flen from the URL – the board lists sections only, so the length is not looked at (kept on its links). */
  cut?: CutFilter;
}) {
  let data: MachineTypeBoardData | null = given ?? null;
  if (given === undefined) {
    try {
      data = await machineTypeBoard();
    } catch (e) {
      console.error('[orders on machines]', e);
    }
  }
  const admin = isAdminRole(role);
  const canMap = can(role, 'production.edit');
  if (!data) return <section id="machine-types" className="rounded border bg-white p-3 text-sm text-red-700">Machine types could not be loaded – try again.</section>;
  const { tiles, machines, mapping, mapReady, loadError } = data;
  const secF = sectionOnly(cut);
  const cutOn = cutFilterOn(secF);
  const allTypeRows = type ? data.rows.filter((r) => r.type === type) : [];
  const typeRows = cutOn ? allTypeRows.filter((r) => cutMatch(secF, r.sectionLabel || r.sectionKey, null)) : allTypeRows;
  const unmapped = cutOn ? data.unmapped.filter((s) => cutMatch(secF, s.sectionKey, null)) : data.unmapped;
  const rows = filterRows(typeRows, f);
  const nAwaited = typeRows.filter((r) => r.poAwaited).length;
  const nShort = typeRows.filter((r) => r.shortSupply).length;
  const mapEdit = canMap && mapReady;
  // Manufacturing clearance per order (Puja 10-12-2026) – one batch read for the tile's rows.
  const mc = await orderMcMap(rows.map((r) => r.orderId));
  return (
    <section id="machine-types" className="space-y-3 rounded border bg-white p-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="mr-auto font-semibold">Machine types – open production orders</h2>
        {type && <Link className="text-xs text-blue-700 underline" href={href(null, 'all', cut)}>All types</Link>}
      </div>
      {ok && <div className="rounded bg-green-50 p-2 text-green-800">{ok}</div>}
      {err && <div className="rounded bg-red-50 p-2 text-red-800">{err}</div>}
      {loadError && <div className="rounded bg-amber-50 p-2 text-xs text-amber-900">{loadError}</div>}
      {!tiles.length && <p className="text-slate-500">No machine in the machines master and no open card lines.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <Link
            key={t.type}
            href={href(t.type === type ? null : t.type, 'all', cut)}
            aria-current={t.type === type ? 'true' : undefined}
            className={`rounded border p-2 hover:bg-slate-50 ${t.type === type ? 'border-orange-700 ring-1 ring-orange-700' : 'border-slate-200'}`}
          >
            <div className="font-semibold">{t.label}</div>
            <div className="text-xs text-slate-600">
              {t.machines} machine{t.machines === 1 ? '' : 's'} · {t.orders} production order{t.orders === 1 ? '' : 's'}
            </div>
            <div className="text-xs text-slate-600">{t.pcsOpen.toLocaleString('en-IN')} pcs open</div>
            <div className={`text-xs font-semibold ${toneCls[loadTone(t.loadPct)]}`} title="Open work ÷ capacity of the next 5 working days (Next 5 days tab); over 100 % = more than 5 days of work">
              Load next 5 days: {t.loadPct === null ? '–' : `${t.loadPct}%`}
            </div>
          </Link>
        ))}
      </div>

      {type && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            <h3 className="mr-2 font-semibold">
              {typeLabel(type)} – {cutOn ? `${shownOf(typeRows.length, allTypeRows.length, 'card lines')} (section filter)` : `${typeRows.length} card line${typeRows.length === 1 ? '' : 's'}`}
            </h3>
            {(
              [
                ['all', `All (${typeRows.length})`],
                ['awaited', `${PO_AWAITED_BADGE} (${nAwaited})`],
                ['short', `${SHORT_SUPPLY_BADGE} (${nShort})`],
              ] as const
            ).map(([k, label]) => (
              <Link key={k} href={href(type, k, cut)} aria-current={f === k ? 'true' : undefined} className={`rounded-full border px-2 py-0.5 text-xs ${f === k ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                {label}
              </Link>
            ))}
          </div>
          {!mapReady && <p className="text-xs text-amber-800">Section → machine mapping is not set up yet (migration 20261214120000_section_machine_map pending – set up by the app on its next start).</p>}
          {rows.length === 0 ? (
            <p className="text-slate-500">No open card line{f !== 'all' ? ' with this badge' : ''}{cutOn ? ' of this section' : ''} for {typeLabel(type).toLowerCase()}.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    {admin && <th className="p-1">Release</th>}
                    <th className="p-1">Works order</th>
                    <th>Section</th>
                    <th>Marks</th>
                    <th>Pcs open</th>
                    <th>Plan date</th>
                    <th>Card / status</th>
                    <th>Machine on card</th>
                    <th>Section → machine</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-t align-top">
                      {admin && (
                        <td className="p-1">
                          {r.planStatus === 'DRAFT' ? <input type="checkbox" name="cardId" value={r.cardId} form="release-selected" aria-label={`Release ${r.cardNo}`} /> : null}
                        </td>
                      )}
                      <td className="p-1">
                        <a className="text-blue-700 underline" href={factoryOrderHref(r.orderId)}>{worksOrderNo(r.orderId)}</a>
                        <Badges awaited={r.poAwaited} short={r.shortSupply} />
                        <div className="mt-0.5"><BomChip orderId={r.orderId} /></div>
                        <McTag mc={mc.get(r.orderId)} orderId={r.orderId} />
                      </td>
                      <td>{r.sectionLabel}</td>
                      <td>{r.marks.join(', ')}</td>
                      <td>{r.pcsOpen}</td>
                      <td>{r.cardDate}</td>
                      <td>
                        {r.cardNo} · {r.planNo}
                        <div className={r.planStatus === 'RELEASED' ? 'text-green-700' : 'text-amber-700'}>
                          {r.planStatus === 'RELEASED' ? 'Released' : r.validated ? 'Draft – validated' : 'Draft – not validated'}
                        </div>
                      </td>
                      <td>{r.machineCode ?? '–'}</td>
                      <td>
                        <MachinePick sectionKey={r.sectionKey} type={type} f={f} cut={cut} machines={machines} current={mapping[mapKey(r.sectionKey, type)] ?? null} disabled={!mapEdit} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {admin && rows.some((r) => r.planStatus === 'DRAFT') && (
            <form id="release-selected" action={releaseSelectedCardsFormAction} className="flex flex-wrap items-center gap-2 rounded bg-slate-50 p-2 text-xs">
              <Back type={type} f={f} cut={cut} />
              <input name="reason" placeholder="Reason – only if a card is not validated by Tanmay (override, logged)" className="h-8 min-w-72 flex-1 rounded border border-slate-300 bg-white px-2" />
              <button className={`${btn} bg-green-600 text-white`}>Release selected cards</button>
              <span className="w-full text-slate-500">A plan is released as a whole: the other cards of the same plan go with it (named in the message). Same checks as Release on the plan below (machines, approved drawings, Satya&apos;s validation).</span>
            </form>
          )}
        </div>
      )}

      {mapReady && unmapped.length > 0 && (
        <details className="rounded border border-amber-200 bg-amber-50/40 p-2" open={!type}>
          <summary className="cursor-pointer font-semibold text-amber-900">Sections not mapped to a machine ({cutOn ? shownOf(unmapped.length, data.unmapped.length, '– section filter') : unmapped.length})</summary>
          <table className="mt-2 w-full text-xs">
            <thead className="text-left text-slate-600">
              <tr>
                <th className="p-1">Section</th>
                <th>Open pcs</th>
                <th>Stages without a machine</th>
                <th>Machine type → machine</th>
              </tr>
            </thead>
            <tbody>
              {unmapped.map((s) => (
                <tr key={s.sectionKey} className="border-t align-top">
                  <td className="p-1 font-semibold">{s.sectionKey}</td>
                  <td>{s.pcs || '–'}</td>
                  <td>{s.missing.map(typeLabel).join(', ')}</td>
                  <td>
                    {canMap ? (
                      <form action={sectionMachineFormAction} className="flex items-center gap-1">
                        <input type="hidden" name="sectionKey" value={s.sectionKey} />
                        <Back type={type} f={f} cut={cut} />
                        <select name="pick" defaultValue="" className="rounded border border-slate-300 px-1 py-0.5 text-xs" aria-label={`Machine for ${s.sectionKey}`}>
                          <option value="">choose</option>
                          {s.missing.map((t) => (
                            <optgroup key={t} label={typeLabel(t)}>
                              {machines
                                .filter((m) => m.type === t)
                                .map((m) => (
                                  <option key={m.id} value={`${t}|${m.id}`}>
                                    {typeLabel(t)} → {m.code}{m.notWorking ? ' (not working)' : ''}
                                  </option>
                                ))}
                            </optgroup>
                          ))}
                        </select>
                        <button className={`${btn} bg-slate-100`}>Save</button>
                      </form>
                    ) : (
                      <span className="text-slate-500">–</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
