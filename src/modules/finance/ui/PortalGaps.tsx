import Link from 'next/link';
import { statChecksView } from '@/modules/accounts/server/statChecks';
import { bankGaps } from '@/modules/accounts/server/banking';
import { DataTable, Pill, ds } from '@/components/ui/ds';
import { cachedChecks } from '@/modules/accounts/server/gapRegister';
import { GK } from '@/lib/finance/gapMarks';
import { GapCell } from './GapCell';

// Tax portals and bank statement vs Tally entries (Puja 06-12-2026: "bank statement vs bank entry gaps", "gst returns
// vs entry gaps", "tds deductions vs the site data – rather all such tax portals and gap in entry in tally"). Read
// only: the portal files are uploaded on Statutory checks, the bank statement on Banking; this shows the gaps.

const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
const rs = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `₹${Math.round(v).toLocaleString('en-IN')}`);
const TONE = { red: 'border-rose-300 bg-rose-50', amber: 'border-amber-300 bg-amber-50', green: 'border-emerald-300 bg-emerald-50', grey: 'border-slate-200 bg-white' } as const;

type V = Awaited<ReturnType<typeof statChecksView>>;
type B = Awaited<ReturnType<typeof bankGaps>>;
type InvRow = V['purchases2B'][number];
type CreditRow = V['tds26'][number];

export const PORTAL_KEYS = ['gstr1', 'gstr2b', 'gstr7', 'as26', 'tdsret', 'bank'] as const;
export type PortalKey = (typeof PORTAL_KEYS)[number];

interface Tile {
  key: PortalKey;
  label: string;
  period: string;
  loaded: boolean;
  bad: number;
  ok: number;
  rsGap: number;
  summary: string;
  upload: { href: string; text: string };
}

export async function loadPortals(month?: string | null) {
  const [v, b] = await Promise.all([(month ? statChecksView({ month }) : cachedChecks.stat()).catch(() => null), cachedChecks.bank().catch(() => null)]);
  return { v, b };
}

function tiles(v: V | null, b: B | null): Tile[] {
  const inv = (rows: InvRow[]) => ({ bad: rows.filter((r) => r.status !== 'MATCHED').length, ok: rows.filter((r) => r.status === 'MATCHED').length, rsGap: rows.filter((r) => r.status !== 'MATCHED').reduce((t, r) => t + Math.abs(r.diff ?? r.books ?? r.portal ?? 0), 0) });
  const cr = (rows: CreditRow[]) => ({ bad: rows.filter((r) => r.status !== 'MATCHED').length, ok: rows.filter((r) => r.status === 'MATCHED').length, rsGap: rows.filter((r) => r.status !== 'MATCHED').reduce((t, r) => t + Math.abs(r.diff ?? r.books ?? r.portal ?? 0), 0) });
  const count = (rows: { status: string }[], s: string) => rows.filter((r) => r.status === s).length;
  const up = { href: '/accounts/statutory-checks', text: 'Upload on Statutory checks' };
  const out: Tile[] = [];
  if (v) {
    out.push({ key: 'gstr1', label: 'GSTR-1 (sales filed) vs Tally sales', period: v.month, loaded: v.gstr1Loaded, ...inv(v.salesGstr1), summary: `${v.gstr1Summary ? `Summary return: filed B2B ${v.gstr1Summary.filedInvoices ?? ''} Rs ${v.gstr1Summary.filedTaxable.toLocaleString('en-IN')} vs Tally ${v.gstr1Summary.booksInvoices} invoice(s) Rs ${v.gstr1Summary.booksTaxable.toLocaleString('en-IN')} – difference Rs ${v.gstr1Summary.diff.toLocaleString('en-IN')} (upload the Excel for the invoice-wise check) · ` : ''}${count(v.salesGstr1, 'NOT_IN_2B')} in Tally not filed · ${count(v.salesGstr1, 'NOT_IN_BOOKS')} filed not in Tally · ${count(v.salesGstr1, 'VALUE_DIFF')} value differs`, upload: up });
    out.push({ key: 'gstr2b', label: 'GSTR-2B (purchase ITC) vs Tally purchases / job work', period: v.month, loaded: v.twoBLoaded, ...inv(v.purchases2B), summary: `${count(v.purchases2B, 'NOT_IN_2B')} booked not in 2B (ITC at risk) · ${count(v.purchases2B, 'NOT_IN_BOOKS')} in 2B not booked · ${count(v.purchases2B, 'VALUE_DIFF')} value differs`, upload: up });
    out.push({ key: 'gstr7', label: 'GSTR-7 GST-TDS credit vs books', period: `FY ${v.fy}`, loaded: v.gstTdsLoaded, ...cr(v.gstTds), summary: `${count(v.gstTds, 'NOT_IN_BOOKS')} credit not booked · ${count(v.gstTds, 'NOT_IN_PORTAL') + count(v.gstTds, 'SHORT_IN_PORTAL')} booked, less / no credit`, upload: up });
    out.push({ key: 'as26', label: '26AS – TDS by clients vs Tally receipts', period: `FY ${v.fy}`, loaded: v.as26Loaded, ...cr(v.tds26), summary: `${count(v.tds26, 'NOT_IN_BOOKS')} credit not booked · ${count(v.tds26, 'NOT_IN_PORTAL') + count(v.tds26, 'SHORT_IN_PORTAL')} booked, less / no credit`, upload: up });
    out.push({ key: 'tdsret', label: 'TDS return filed vs TDS due on Tally bills', period: `FY ${v.fy}`, loaded: v.tdsReturnLoaded, ...cr(v.tdsReturn), summary: `${count(v.tdsReturn, 'NOT_IN_PORTAL')} due, not in return · ${count(v.tdsReturn, 'SHORT_IN_PORTAL')} short · ${count(v.tdsReturn, 'NOT_IN_BOOKS')} in return, no Tally bill`, upload: up });
  }
  if (b) {
    const gap = b.stmtOnly.reduce((t, x) => t + Math.abs(x.amount), 0) + b.bookOnly.reduce((t, x) => t + Math.abs(x.amount), 0);
    out.push({ key: 'bank', label: 'Bank statement vs bank entries', period: b.from ? `${dmy(b.from)} → ${dmy(b.to)}` : '–', loaded: b.loaded, bad: b.stmtOnly.length + b.bookOnly.length, ok: b.matched, rsGap: gap, summary: `${b.stmtOnly.length} in bank, not in books · ${b.bookOnly.length} in books, not in bank · ${b.explained} explained`, upload: { href: '/accounts/banking', text: 'Upload statement on Banking' } });
  }
  return out;
}

export function PortalTiles({ v, b, selected }: { v: V | null; b: B | null; selected: string | null }) {
  const ts = tiles(v, b);
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {ts.map((t) => {
        const tone = !t.loaded ? 'grey' : t.bad ? 'red' : 'green';
        return (
          <Link key={t.key} href={`/accounts/tally?t=${t.key}`} className={`rounded-xl border px-3 py-2 shadow-sm transition hover:border-blue-400 ${TONE[tone]} ${selected === t.key ? 'ring-2 ring-blue-500' : ''}`}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900">{t.label}</span>
              <span className="text-[10px] text-slate-500">{t.period}</span>
            </div>
            {!t.loaded ? (
              <div className="text-xs text-slate-600"><b>Not loaded</b> – no gaps counted until the file is uploaded ({t.upload.text.toLowerCase()})</div>
            ) : (
              <>
                <div className="text-xs text-slate-700">
                  <b className={t.bad ? 'text-rose-700' : ''}>{t.bad}</b> gap(s) · {t.ok} matched{t.rsGap ? <> · gap {rs(t.rsGap)}</> : null}
                </div>
                <div className="mt-1 text-[11px] leading-snug text-slate-600">{t.summary}</div>
              </>
            )}
          </Link>
        );
      })}
    </div>
  );
}

export function PortalDetail({ v, b, k, canEdit = false }: { v: V | null; b: B | null; k: PortalKey; canEdit?: boolean }) {
  const t = tiles(v, b).find((x) => x.key === k);
  if (!t) return null;
  const head = (
    <div className="flex flex-wrap items-baseline gap-2">
      <h2 className={ds.h2}>{t.label} – gaps ({t.period})</h2>
      <Link className={ds.link} href={t.upload.href}>{t.upload.text}</Link>
      <Link className={ds.link} href="/accounts/tally">Close</Link>
    </div>
  );
  if (!t.loaded) return <section className={`${ds.panel} p-3`}>{head}<p className={ds.muted}>Nothing to compare until the file is uploaded.</p></section>;
  if (k === 'bank' && b) {
    return (
      <section className={`${ds.panel} flex flex-col gap-3 p-3`}>
        {head}
        <h3 className="text-sm font-semibold">In the bank statement, not in the books ({b.stmtOnly.length})</h3>
        <DataTable head={['Date', 'Account', 'Narration', 'Ref', 'Amount (+ in / − out)', 'Age / fixed']} num={[4]} empty="None.">
          {b.stmtOnly.map((x) => (
            <tr key={x.id} className={ds.tr}>
              <td className={ds.td}>{dmy(x.date)}</td>
              <td className={ds.td}>{x.account}</td>
              <td className={ds.td}>{x.narration ?? '–'}</td>
              <td className={ds.td}>{x.ref ?? '–'}</td>
              <td className={ds.tdNum}>{rs(x.amount)}</td>
              <GapCell check="bank" k={GK.bankStmt(x.id)} date={x.date} text={x.narration} amount={x.amount} canEdit={canEdit} />
            </tr>
          ))}
        </DataTable>
        <h3 className="text-sm font-semibold">In the books, not in the bank statement ({b.bookOnly.length})</h3>
        <DataTable head={['Date', 'Source', 'Entry', 'Party', 'Ref', 'Amount (+ in / − out)', 'Age / fixed']} num={[5]} empty="None.">
          {b.bookOnly.map((x) => (
            <tr key={x.key} className={ds.tr}>
              <td className={ds.td}>{dmy(x.date)}</td>
              <td className={ds.td}>{x.src}</td>
              <td className={ds.tdStrong}>{x.label}</td>
              <td className={ds.td}>{x.party ?? '–'}</td>
              <td className={ds.td}>{x.ref ?? '–'}</td>
              <td className={ds.tdNum}>{rs(x.amount)}</td>
              <GapCell check="bank" k={GK.bankBook(x.key)} date={x.date} text={x.label} amount={x.amount} canEdit={canEdit} />
            </tr>
          ))}
        </DataTable>
        <p className={ds.muted}>Books = Tally receipts (T09) and Tally payments (T19), cash left out{b.paymentsFromTally ? '' : ' – T19 not loaded for this period, so payments marked paid in the payment plan are used'}. Same entry = same amount and ref, else same amount within the date tolerance (Accounts settings). Lines explained on Banking are not gaps.</p>
      </section>
    );
  }
  if (!v) return null;
  if (k === 'gstr1' || k === 'gstr2b') {
    const rows = (k === 'gstr1' ? v.salesGstr1 : v.purchases2B).filter((r) => r.status !== 'MATCHED');
    return (
      <section className={`${ds.panel} flex flex-col gap-2 p-3`}>
        {head}
        <DataTable head={['Gap', 'GSTIN', 'Party', 'Invoice', 'Date', 'Tally taxable', 'Portal taxable', 'Diff', 'Age / fixed']} num={[5, 6, 7]} empty="No gaps.">
          {rows.map((r, i) => (
            <tr key={`${r.gstin}-${r.invoiceNo}-${i}`} className={ds.tr}>
              <td className={ds.td}><Pill tone={r.status === 'VALUE_DIFF' ? 'amber' : 'red'}>{r.label}</Pill></td>
              <td className={ds.td}>{r.gstin ?? '–'}</td>
              <td className={ds.td}>{r.party ?? '–'}</td>
              <td className={ds.tdStrong}>{r.invoiceNo ?? '–'}</td>
              <td className={ds.td}>{dmy(r.date)}</td>
              <td className={ds.tdNum}>{rs(r.books)}</td>
              <td className={ds.tdNum}>{rs(r.portal)}</td>
              <td className={ds.tdNum}>{rs(r.diff)}</td>
              <GapCell check={k} k={GK.inv(r)} date={r.date} text={`${r.label} ${r.invoiceNo ?? ''}`} amount={r.diff ?? r.books ?? r.portal} canEdit={canEdit} />
            </tr>
          ))}
        </DataTable>
        <p className={ds.muted}>Matched by GSTIN + invoice no.; value tolerance ₹{v.gstTol}. Change the month on Statutory checks.</p>
      </section>
    );
  }
  const rows = (k === 'gstr7' ? v.gstTds : k === 'as26' ? v.tds26 : v.tdsReturn).filter((r) => r.status !== 'MATCHED');
  return (
    <section className={`${ds.panel} flex flex-col gap-2 p-3`}>
      {head}
      <DataTable head={['Gap', 'Party', k === 'tdsret' ? 'PAN' : 'GSTIN / TAN', k === 'tdsret' ? 'TDS due (Tally bills)' : 'Books', k === 'tdsret' ? 'TDS in return' : 'Portal', 'Diff', 'Age / fixed']} num={[3, 4, 5]} empty="No gaps.">
        {rows.map((r, i) => (
          <tr key={`${r.party}-${i}`} className={ds.tr}>
            <td className={ds.td}><Pill tone={r.status.includes('PORTAL') && r.status !== 'NOT_IN_PORTAL' ? 'amber' : 'red'}>{r.label}</Pill></td>
            <td className={ds.tdStrong}>{r.party}</td>
            <td className={ds.td}>{r.partyId ?? '–'}</td>
            <td className={ds.tdNum}>{rs(r.books)}</td>
            <td className={ds.tdNum}>{rs(r.portal)}</td>
            <td className={ds.tdNum}>{rs(r.diff)}</td>
            <GapCell check={k} k={GK.credit(r)} date={null} text={`${r.label} ${r.party}`} amount={r.diff ?? r.books ?? r.portal} canEdit={canEdit} />
          </tr>
        ))}
      </DataTable>
      <p className={ds.muted}>Per party for the financial year; tolerance ₹{v.tdsTol}.{k === 'tdsret' ? ' TDS due = parties with a TDS section on Statutory checks × their Tally bills (194C job work, 194J / 194Q purchases).' : ''}</p>
    </section>
  );
}
