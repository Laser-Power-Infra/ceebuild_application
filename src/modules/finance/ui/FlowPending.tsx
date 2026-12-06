import Link from 'next/link';
import { allFlowGaps, flowGaps, stockGaps, type FlowKey, type FlowResult } from '@/modules/finance/server/flowGaps';
import { DataTable, Pill, ds } from '@/components/ui/ds';
import { FixButton } from '@/components/fix/FixCell';
import { flowRowKey } from '@/modules/fix/server/flowProvider';

// Pending entries from the Tally ↔ app check, shown inside the section that has to act (Puja 05-12-2026: no separate
// gap page; "koi missing entry reflect as a pending entry under the respective sections", both ways).

const dmy = (s: string | null | undefined) => (s ? s.split('-').reverse().join('-') : '–');
const fmt = (v: number | null, unit: string | null) => (v === null ? '–' : `${unit === '₹' ? '₹' : ''}${Math.round(v).toLocaleString('en-IN')}${unit === 'kg' ? ' kg' : ''}`);
const docs = (d: (string | null | undefined)[]) => [...new Set(d.filter(Boolean))].join(' · ') || '–';

function Box({ title, count, tone, children, open }: { title: string; count: number; tone: 'red' | 'amber' | 'grey'; children: React.ReactNode; open: boolean }) {
  return (
    <details open={open} className={`${ds.panel} print:hidden`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5">
        <Pill tone={tone}>{count}</Pill>
        <span className={ds.h2}>{title}</span>
        <span className={`${ds.muted} ml-auto`}>Tally ↔ app check · click to {open ? 'hide' : 'show'}</span>
      </summary>
      <div className="flex flex-col gap-2 border-t border-slate-100 p-3">{children}</div>
    </details>
  );
}

/** In Tally but not in the app (make the app entry here), and kg that differs – for the flows of this section. */
export async function TallyPendingHere({ flows }: { flows: FlowKey[] }) {
  const res = await Promise.all(flows.map((f) => flowGaps(f).catch(() => null)));
  return (
    <>
      {res.filter((x): x is FlowResult => !!x).map((f) => {
        const diff = f.r.pairs.filter((p) => p.status === 'SHORT' || p.status === 'OVER');
        const n = f.r.tallyOnly.length + diff.length;
        if (!n && !f.note) return null;
        return (
          <Box key={f.def.key} title={`${f.def.title}: ${f.r.tallyOnly.length} in Tally, not in the app${diff.length ? ` · ${diff.length} ${f.def.unit ?? ''} differ` : ''} – pending entry`} count={n} tone={n ? 'red' : 'grey'} open={n > 0 && n <= 15}>
            {f.note && <p className={ds.muted}>{f.note}</p>}
            {f.r.tallyOnly.length > 0 && (
              <DataTable head={['Date', f.def.tallyName, 'Party', 'Doc / ref nos.', 'Item', f.def.unit ?? '', 'Pending']} num={[5]}>
                {f.r.tallyOnly.map((t) => (
                  <tr key={t.key} className={ds.tr}>
                    <td className={ds.td}>{dmy(t.date)}</td>
                    <td className={ds.tdStrong}>{t.label}</td>
                    <td className={ds.td}>{t.party ?? '–'}</td>
                    <td className={ds.td}>{docs(t.docs)}</td>
                    <td className={ds.td}>{t.detail ?? '–'}</td>
                    <td className={ds.tdNum}>{fmt(t.kg, f.def.unit)}</td>
                    <td className={ds.td}><Pill tone="red">{`${f.def.appName} not entered`}</Pill> <FixButton list="flow" k={flowRowKey(f.def.key, 'T', t.key)} back={f.def.appHref} /></td>
                  </tr>
                ))}
              </DataTable>
            )}
            {diff.length > 0 && (
              <DataTable head={['Date', f.def.tallyName, 'Party', 'App entry', `Tally ${f.def.unit ?? ''}`, `App ${f.def.unit ?? ''}`, 'Diff', 'Pending']} num={[4, 5, 6]}>
                {diff.map((p) => (
                  <tr key={p.tally.key} className={ds.tr}>
                    <td className={ds.td}>{dmy(p.tally.date)}</td>
                    <td className={ds.tdStrong}>{p.tally.label}</td>
                    <td className={ds.td}>{p.tally.party ?? '–'}</td>
                    <td className={ds.td}>{p.app.map((a) => a.label).join(', ')}</td>
                    <td className={ds.tdNum}>{fmt(p.tallyKg, f.def.unit)}</td>
                    <td className={ds.tdNum}>{fmt(p.appKg, f.def.unit)}</td>
                    <td className={ds.tdNum}>{p.diffPct}%</td>
                    <td className={ds.td}>
                      <Pill tone={p.status === 'SHORT' ? 'red' : 'amber'}>
                        {p.status === 'SHORT' ? (f.def.key === 'grn' ? 'Short received – debit note' : 'App less than Tally') : 'App more than Tally'}
                      </Pill>{' '}
                      <FixButton list="flow" k={flowRowKey(f.def.key, 'D', p.tally.key)} back={f.def.appHref} />
                    </td>
                  </tr>
                ))}
              </DataTable>
            )}
            {f.since && <p className={ds.muted}>Compared from {dmy(f.since)} (first {f.def.appName.toLowerCase()} in the app). Same entry = same invoice / challan / voucher no. and party, else same party within a few days; kg tolerance from Reconciliation settings.</p>}
          </Box>
        );
      })}
    </>
  );
}

/** Accounts: everything in the app with no Tally entry (enter it in Tally), stage by stage of the flow. */
export async function TallyPendingAccounts({ money }: { money: boolean }) {
  const all = (await allFlowGaps()).filter((f) => money || !f.def.money);
  const rows = all.flatMap((f) => f.r.appOnly.filter((a) => !a.waiting).map((a) => ({ f, a })));
  const waiting = all.reduce((s, f) => s + f.r.appOnly.filter((a) => a.waiting).length, 0);
  const notes = all.filter((f) => f.note).map((f) => `${f.def.title}: ${f.note}`);
  return (
    <Box title={`In the app, not in Tally – pending Tally entry (${rows.length})`} count={rows.length} tone={rows.length ? 'red' : 'grey'} open={rows.length > 0 && rows.length <= 25}>
      <DataTable head={['Step', 'Stage', 'Date', 'App entry', 'Party', 'Doc nos.', 'Order / detail', 'kg / ₹', 'Pending']} num={[7]} empty="Everything in the app is in Tally.">
        {rows.map(({ f, a }) => (
          <tr key={`${f.def.key}-${a.key}`} className={ds.tr}>
            <td className={ds.td}>{f.def.step}</td>
            <td className={ds.td}>{f.def.title}</td>
            <td className={ds.td}>{dmy(a.date)}</td>
            <td className={ds.tdStrong}>{a.label}</td>
            <td className={ds.td}>{a.party ?? '–'}</td>
            <td className={ds.td}>{docs(a.docs)}</td>
            <td className={ds.td}>{a.detail ?? '–'}</td>
            <td className={ds.tdNum}>{fmt(a.kg, f.def.unit)}</td>
            <td className={ds.td}><Pill tone="red">{`${f.def.tallyName} missing`}</Pill> <FixButton list="flow" k={flowRowKey(f.def.key, 'A', a.key)} back="/accounts" /></td>
          </tr>
        ))}
      </DataTable>
      <p className={ds.muted}>
        Flow: sales order → purchase order → material receipt → job-work out → job-work bill → dispatch → e-way → invoice → collection. Entries younger than the wait days (Reconciliation settings) are not pending yet{waiting ? ` (${waiting} waiting)` : ''}. The other direction (in Tally, not in the app) is pending in each section:{' '}
        {[...new Map(all.map((f) => [f.def.appHref, f.def.appSection])).entries()].map(([h, s], i) => (
          <span key={h}>
            {i > 0 && ' · '}
            <Link className={ds.link} href={h}>{s}</Link>
          </span>
        ))}
        .
      </p>
      {notes.length > 0 && <p className={ds.muted}>{notes.join(' ')}</p>}
    </Box>
  );
}

/** Store stock vs Tally month-end steel stock, by section, both ways (kg only). */
export async function StockPending() {
  const s = await stockGaps().catch(() => null);
  if (!s) return null;
  const bad = s.rows.filter((r) => r.status !== 'OK');
  if (!s.loaded) return <p className={`${ds.muted} print:hidden`}>Tally T13 stock not loaded – store stock cannot be checked against Tally yet.</p>;
  return (
    <Box title={`Stock vs Tally (${dmy(s.asOn)}): ${bad.length} section(s) differ or are on one side only – pending`} count={bad.length} tone={bad.length ? 'red' : 'grey'} open={bad.length > 0 && bad.length <= 20}>
      <DataTable head={['Section', `Tally ${dmy(s.asOn)} kg`, 'App store stock kg', 'Diff', 'Pending']} num={[1, 2, 3]} empty="Every section matches.">
        {bad.map((r) => (
          <tr key={r.sectionKey} className={ds.tr}>
            <td className={ds.tdStrong}>{r.sectionKey}</td>
            <td className={ds.tdNum}>{r.tallyKg?.toLocaleString('en-IN') ?? '–'}</td>
            <td className={ds.tdNum}>{r.appKg?.toLocaleString('en-IN') ?? '–'}</td>
            <td className={ds.tdNum}>{r.diffPct === null ? '–' : `${r.diffPct}%`}</td>
            <td className={ds.td}>
              <Pill tone={r.status === 'DIFF' ? 'amber' : 'red'}>{r.status === 'TALLY_ONLY' ? 'In Tally stock, not in the app – count / enter' : r.status === 'APP_ONLY' ? 'In the app, not in Tally stock' : 'kg differs'}</Pill>
            </td>
          </tr>
        ))}
      </DataTable>
      <p className={ds.muted}>
        Tally = month-end closing stock of steel items (size read from the item name); app = store stock now (full bars + offcuts × standard kg/m), so material received or cut after {dmy(s.asOn)} also shows as a difference.
        {s.unknown.length ? ` Tally items without a size (not compared): ${s.unknown.join(', ')}.` : ''}
        {s.noWeight ? ` ${s.noWeight} store row(s) without a section weight not counted.` : ''}
      </p>
    </Box>
  );
}
