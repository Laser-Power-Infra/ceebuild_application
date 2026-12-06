import { SteelReconPanel } from './SteelReconPanel';
import { GenericSteelPanel } from '@/modules/fix/ui/GenericSteelPanel';
import { GenericSalePanel } from '@/modules/fix/ui/GenericSalePanel';
import { FixCell } from '@/components/fix/FixCell';
import { flowRowKey } from '@/modules/fix/server/flowProvider';
import Link from 'next/link';
import { TallyFreshLine } from './TallyFreshLine';
import { getTallyCoverage } from '@/modules/finance/server/tallyCoverage';
import { flowGaps, stockGaps, type FlowResult } from '@/modules/finance/server/flowGaps';
import { gapOf, gapTone, type GapCount, type TallySummary } from '@/lib/finance/tallyEntries';
import { tallySummaries } from '@/modules/finance/server/tallyEntries';
import { loadPortals, PortalDetail, PortalTiles, PORTAL_KEYS, type PortalKey } from './PortalGaps';
import { AccountChecks, CHECK_KEYS, type CheckKey } from './AccountChecks';
import { ReconciliationPage } from './ReconciliationPage';
import { GapAgeing, GapCell } from './GapCell';
import { GK } from '@/lib/finance/gapMarks';
import { DataTable, Pill, ds } from '@/components/ui/ds';

const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
const fmt = (v: number | null, unit: string | null) => (v === null ? '–' : `${unit === '₹' ? '₹' : ''}${Math.round(v).toLocaleString('en-IN')}${unit === 'kg' ? ' kg' : ''}`);
const docs = (d: (string | null | undefined)[]) => [...new Set(d.filter(Boolean))].join(' · ') || '–';
const TONE = { red: 'border-rose-300 bg-rose-50', amber: 'border-amber-300 bg-amber-50', green: 'border-emerald-300 bg-emerald-50', grey: 'border-slate-200 bg-white' } as const;

const countOf = (f: FlowResult): GapCount => ({
  tallyOnly: f.r.tallyOnly.length,
  appOnly: f.r.appOnly.filter((a) => !a.waiting).length,
  differ: f.r.pairs.filter((p) => p.status === 'SHORT' || p.status === 'OVER').length,
  waiting: f.r.appOnly.filter((a) => a.waiting).length,
  note: f.note,
});

/**
 * Accounts (Puja 06-12-2026): only the Tally entries of every type and their gap from execution. One tile per Tally
 * report (entries, from / to, gap counts both ways); a tile opens its gap list. Entries stay in Tally – nothing is
 * entered here.
 */
export async function TallyEntriesPage({ selected, money, isAdmin, stmtId = null, canEdit = false, role = 'Admin' }: { selected: string | null; money: boolean; isAdmin: boolean; stmtId?: number | null; canEdit?: boolean; role?: string }) {
  const cov = await getTallyCoverage();
  const rows = cov.rows;
  const [counts, stock, sums, portals] = await Promise.all([
    Promise.all(
      rows.map(async (r) => {
        const g = gapOf(r.table);
        if (g.kind !== 'FLOW') return [r.table, null] as const;
        const f = await flowGaps(g.flow).catch(() => null);
        return [r.table, f] as const;
      }),
    ),
    stockGaps().catch(() => null),
    tallySummaries().catch(() => new Map<string, TallySummary>()),
    money ? loadPortals() : Promise.resolve({ v: null, b: null }),
  ]);
  const portalSel = (PORTAL_KEYS as readonly string[]).includes(selected ?? '') ? (selected as PortalKey) : null;
  const flowOf = new Map(counts);
  const stockBad = stock ? stock.rows.filter((r) => r.status !== 'OK') : [];
  const sel = rows.find((r) => r.table === selected) ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className={ds.h1 ?? 'text-lg font-semibold'}>Accounts – Tally entries and their gap from execution</h1>
        <TallyFreshLine />
        <p className={ds.muted}>
          Every Tally entry type loaded into the app, and against each one what execution (orders, purchase, receipts, job work, dispatch, billing, collection, stock) has that Tally does not, and the other way round. Entries are made in Tally only – this page only shows the gaps.{' '}
          {isAdmin && <Link className={ds.link} href="/finance/tally">Load / view Tally data (Admin)</Link>}
        </p>
      </div>
      {money && <GapAgeing />}
      <h2 className={ds.h2}>1 · Tally entries by type – gap from execution</h2>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {rows.map((r) => {
          const g = gapOf(r.table);
          const f = flowOf.get(r.table) ?? null;
          const hidden = f?.def.money && !money;
          const c = f && !hidden ? countOf(f) : null;
          const tone = r.rows === 0 ? 'grey' : g.kind === 'STOCK' ? (stock?.loaded ? (stockBad.length ? 'red' : 'green') : 'grey') : gapTone(c);
          return (
            <Link key={r.table} href={`/accounts/tally?t=${r.table}`} className={`rounded-xl border px-3 py-2 shadow-sm transition hover:border-blue-400 ${TONE[tone]} ${sel?.table === r.table ? 'ring-2 ring-blue-500' : ''}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">{r.label}</span>
                <span className="text-[10px] text-slate-500">{r.code}</span>
              </div>
              <div className="text-xs text-slate-700">
                {r.rows ? `${r.rows.toLocaleString('en-IN')} entries · ${dmy(r.from)} → ${dmy(r.to)}` : <span className="text-rose-700">Not loaded from Tally</span>}
              </div>
              <Summary s={sums.get(r.table) ?? null} money={money} />
              <div className="mt-1 border-t border-black/5 pt-1 text-[11px] leading-snug text-slate-700">
                {g.kind === 'NONE' && <span className="text-slate-500">{g.why}</span>}
                {g.kind === 'RECON' && <span>vs {g.vs} – open for the check</span>}
                {g.kind === 'STOCK' && (stock?.loaded ? <span>vs {g.vs}: <b>{stockBad.length}</b> section(s) differ</span> : <span className="text-slate-500">Stock not loaded</span>)}
                {g.kind === 'FLOW' && (hidden ? <span className="text-slate-500">Money figures – not for this role</span> : c ? (
                  <>
                    vs {g.vs}:
                    <br />
                    <b className={c.tallyOnly ? 'text-rose-700' : ''}>{c.tallyOnly}</b> in Tally, not in execution · <b className={c.appOnly ? 'text-rose-700' : ''}>{c.appOnly}</b> in execution, not in Tally
                    {c.differ > 0 && <> · <b className="text-amber-800">{c.differ}</b> differ</>}
                    {c.waiting > 0 && <> · {c.waiting} waiting</>}
                    {c.note && <div className="text-slate-500">{c.note}</div>}
                  </>
                ) : <span className="text-slate-500">Could not be checked</span>)}
              </div>
            </Link>
          );
        })}
      </div>
      {/* Steel stock Tally vs factory, split into gap lines a–f (Puja 06-12-2026). */}
      <Link href="/accounts/tally?t=steel" className={`rounded-xl border px-3 py-2 text-sm shadow-sm hover:border-blue-400 ${selected === 'steel' ? 'ring-2 ring-blue-500' : ''} border-amber-300 bg-amber-50`}>
        <b>Steel stock – Tally vs factory</b> · every factory receipt against its Tally purchase, consumption, dispatch and scrap not booked on one side – open for the gap lines
      </Link>
      {selected === 'steel' && <SteelReconPanel gapCells={money} canEdit={canEdit} limit={1000} role={role} />}
      {selected === 'steel' && <GenericSteelPanel back="/accounts/tally?t=steel" limit={300} />}
      {selected === 'steel' && <GenericSalePanel back="/accounts/tally?t=steel" limit={300} />}
      {sel && <Detail table={sel.table} label={sel.label} flow={flowOf.get(sel.table) ?? null} stock={stock} money={money} isAdmin={isAdmin} canEdit={canEdit} />}
      {money && (
        <>
          <h2 className={ds.h2}>2 · Tax portals and bank statement – gap in Tally entries</h2>
          <PortalTiles v={portals.v} b={portals.b} selected={portalSel} />
          {portalSel && <PortalDetail v={portals.v} b={portals.b} k={portalSel} canEdit={canEdit} />}
          <h2 className={ds.h2}>3 · Checks – wrong heads, cash, party ledger reco, LC / BG / BOE</h2>
          <AccountChecks selected={(CHECK_KEYS as readonly string[]).includes(selected ?? '') ? (selected as CheckKey) : null} stmtId={stmtId} canEdit={canEdit} />
        </>
      )}
      {cov.allNote && <p className={ds.muted}>{cov.allNote}</p>}
    </div>
  );
}

async function Detail({ table, label, flow, stock, money, isAdmin, canEdit }: { table: string; label: string; flow: FlowResult | null; stock: Awaited<ReturnType<typeof stockGaps>> | null; money: boolean; isAdmin: boolean; canEdit: boolean }) {
  const g = gapOf(table);
  const head = (
    <div className="flex flex-wrap items-baseline gap-2">
      <h2 className={ds.h2}>{label} – gap from execution</h2>
      <Link className={ds.link} href={`/finance/tally?table=${table}`}>All Tally entries</Link>
      <Link className={ds.link} href="/accounts/tally">Close</Link>
    </div>
  );
  if (g.kind === 'NONE') return <section className={`${ds.panel} p-3`}>{head}<p className={ds.muted}>{g.why}. The entries are listed under "All Tally entries".</p></section>;
  if (g.kind === 'RECON') return <section className={`${ds.panel} flex flex-col gap-2 p-3`}>{head}<ReconciliationPage isAdmin={isAdmin} /></section>;
  if (g.kind === 'STOCK') {
    const bad = stock ? stock.rows.filter((r) => r.status !== 'OK') : [];
    return (
      <section className={`${ds.panel} flex flex-col gap-2 p-3`}>
        {head}
        {!stock?.loaded ? <p className={ds.muted}>Tally stock (T13) not loaded.</p> : (
          <DataTable head={['Section', `Tally ${dmy(stock.asOn)} kg`, 'Store stock kg', 'Diff', 'Gap', 'Age / fixed']} num={[1, 2, 3]} empty="Every section matches.">
            {bad.map((r) => (
              <tr key={r.sectionKey} className={ds.tr}>
                <td className={ds.tdStrong}>{r.sectionKey}</td>
                <td className={ds.tdNum}>{r.tallyKg?.toLocaleString('en-IN') ?? '–'}</td>
                <td className={ds.tdNum}>{r.appKg?.toLocaleString('en-IN') ?? '–'}</td>
                <td className={ds.tdNum}>{r.diffPct === null ? '–' : `${r.diffPct}%`}</td>
                <td className={ds.td}><Pill tone={r.status === 'DIFF' ? 'amber' : 'red'}>{r.status === 'TALLY_ONLY' ? 'In Tally, not in store' : r.status === 'APP_ONLY' ? 'In store, not in Tally' : 'kg differs'}</Pill></td>
                <GapCell check="tl_stock" k={GK.stock(r.sectionKey)} date={stock.asOn} text={r.sectionKey} canEdit={canEdit && money} />
              </tr>
            ))}
          </DataTable>
        )}
        <p className={ds.muted}>Tally = month-end closing stock; store = stock now, so receipts / cutting after {dmy(stock?.asOn)} also show as a difference.</p>
      </section>
    );
  }
  if (!flow) return <section className={`${ds.panel} p-3`}>{head}<p className={ds.muted}>Could not be checked.</p></section>;
  if (flow.def.money && !money) return <section className={`${ds.panel} p-3`}>{head}<p className={ds.muted}>Money figures – not for this role.</p></section>;
  const f = flow.def;
  const appOnly = flow.r.appOnly.filter((a) => !a.waiting);
  const diff = flow.r.pairs.filter((p) => p.status === 'SHORT' || p.status === 'OVER');
  return (
    <section className={`${ds.panel} flex flex-col gap-3 p-3`}>
      {head}
      {flow.note && <p className={ds.muted}>{flow.note}</p>}
      <h3 className="text-sm font-semibold">In Tally, not in execution ({flow.r.tallyOnly.length}) – {f.appName.toLowerCase()} to be entered in {f.appSection}</h3>
      <DataTable head={['Date', f.tallyName, 'Party', 'Doc / ref nos.', 'Item', f.unit ?? '', 'Age / fixed', 'Fix']} num={[5]} empty="None.">
        {flow.r.tallyOnly.map((t) => (
          <tr key={t.key} className={ds.tr}>
            <td className={ds.td}>{dmy(t.date)}</td>
            <td className={ds.tdStrong}>{t.label}</td>
            <td className={ds.td}>{t.party ?? '–'}</td>
            <td className={ds.td}>{docs(t.docs)}</td>
            <td className={ds.td}>{t.detail ?? '–'}</td>
            <td className={ds.tdNum}>{fmt(t.kg, f.unit)}</td>
            <GapCell check={table} k={GK.flowTally(t.key)} date={t.date || null} text={t.label} amount={f.unit === '₹' ? t.kg : null} canEdit={canEdit && money} />
            <FixCell list="flow" k={flowRowKey(f.key, 'T', t.key)} back={`/accounts/tally?t=${table}`} className={ds.td} />
          </tr>
        ))}
      </DataTable>
      <h3 className="text-sm font-semibold">In execution, not in Tally ({appOnly.length}) – Tally entry pending</h3>
      <DataTable head={['Date', f.appName, 'Party', 'Doc nos.', 'Order / detail', f.unit ?? '', 'Age / fixed', 'Fix']} num={[5]} empty="None.">
        {appOnly.map((a) => (
          <tr key={a.key} className={ds.tr}>
            <td className={ds.td}>{dmy(a.date)}</td>
            <td className={ds.tdStrong}>{a.label}</td>
            <td className={ds.td}>{a.party ?? '–'}</td>
            <td className={ds.td}>{docs(a.docs)}</td>
            <td className={ds.td}>{a.detail ?? '–'}</td>
            <td className={ds.tdNum}>{fmt(a.kg, f.unit)}</td>
            <GapCell check={table} k={GK.flowApp(a.key)} date={a.date || null} text={a.label} amount={f.unit === '₹' ? a.kg : null} canEdit={canEdit && money} />
            <FixCell list="flow" k={flowRowKey(f.key, 'A', a.key)} back={`/accounts/tally?t=${table}`} className={ds.td} />
          </tr>
        ))}
      </DataTable>
      {diff.length > 0 && (
        <>
          <h3 className="text-sm font-semibold">On both sides but the {f.unit ?? 'figure'} differs ({diff.length})</h3>
          <DataTable head={['Date', f.tallyName, 'Party', 'Execution entry', `Tally ${f.unit ?? ''}`, `Execution ${f.unit ?? ''}`, 'Diff', 'Age / fixed', 'Fix']} num={[4, 5, 6]}>
            {diff.map((p) => (
              <tr key={p.tally.key} className={ds.tr}>
                <td className={ds.td}>{dmy(p.tally.date)}</td>
                <td className={ds.tdStrong}>{p.tally.label}</td>
                <td className={ds.td}>{p.tally.party ?? '–'}</td>
                <td className={ds.td}>{p.app.map((a) => a.label).join(', ')}</td>
                <td className={ds.tdNum}>{fmt(p.tallyKg, f.unit)}</td>
                <td className={ds.tdNum}>{fmt(p.appKg, f.unit)}</td>
                <td className={ds.tdNum}>{p.diffPct}%</td>
                <GapCell check={table} k={GK.flowDiff(p.tally.key)} date={p.tally.date || null} text={p.tally.label} canEdit={canEdit && money} />
                <FixCell list="flow" k={flowRowKey(f.key, 'D', p.tally.key)} back={`/accounts/tally?t=${table}`} className={ds.td} />
              </tr>
            ))}
          </DataTable>
        </>
      )}
      {flow.since && <p className={ds.muted}>Compared from {dmy(flow.since)} (first {f.appName.toLowerCase()} in the app). Same entry = same doc no. and party, else same party within a few days; tolerance and wait days from Reconciliation settings.</p>}
    </section>
  );
}

const lakh = (v: number | null) => (v === null ? null : Math.abs(v) >= 1e5 ? `₹${(v / 1e5).toFixed(1)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`);
const mt = (kg: number | null) => (kg === null || !kg ? null : `${(kg / 1000).toFixed(1)} MT`);
const part = (x: { n: number; rs: number | null; kg: number | null }, money: boolean) => [`${x.n} entries`, money ? lakh(x.rs) : null, mt(x.kg)].filter(Boolean).join(' · ');

/** Summarised view under a Tally tile: this month vs last month, total, latest snapshot, top parties. */
function Summary({ s, money }: { s: TallySummary | null; money: boolean }) {
  if (!s || !s.total.n) return null;
  return (
    <div className="mt-1 text-[11px] leading-snug text-slate-600">
      {s.thisMonth && s.lastMonth ? (
        <>
          This month: {part(s.thisMonth, money)}
          <br />
          Last month: {part(s.lastMonth, money)}
          <br />
          Total: {part(s.total, money)}
        </>
      ) : s.asOn ? (
        <>As on {dmy(s.asOn)}: {part(s.total, money)}</>
      ) : (
        <>{s.total.n} records</>
      )}
      {s.topParties.length > 0 && (
        <div className="truncate" title={s.topParties.map((p) => p.party).join(', ')}>
          Top: {s.topParties.map((p) => (money && p.rs !== null ? `${p.party} (${lakh(p.rs)})` : p.party)).join(', ')}
        </div>
      )}
    </div>
  );
}
