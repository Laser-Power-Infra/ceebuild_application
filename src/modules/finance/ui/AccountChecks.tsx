import Link from 'next/link';
import { partyRecoView, partyStatements } from '@/modules/accounts/server/accountChecks';
import { cachedChecks } from '@/modules/accounts/server/gapRegister';
import { GK } from '@/lib/finance/gapMarks';
import { GapCell } from './GapCell';
import { lcBgTriggers } from '@/modules/accounts/server/lcbgTriggers';
import { AForm, F, fileHref, Submit } from '@/modules/accounts/ui/kit';
import { DataTable, Pill, ds } from '@/components/ui/ds';

// Group 3 on Accounts (Puja 06-12-2026): wrong-head entries, cash triggers, party ledger reco for audit.

const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
const rs = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `₹${Math.round(v).toLocaleString('en-IN')}`);
const TONE = { red: 'border-rose-300 bg-rose-50', amber: 'border-amber-300 bg-amber-50', green: 'border-emerald-300 bg-emerald-50', grey: 'border-slate-200 bg-white' } as const;

export const CHECK_KEYS = ['wronghead', 'cash', 'party', 'lcbg'] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];

export async function AccountChecks({ selected, stmtId, canEdit }: { selected: CheckKey | null; stmtId: number | null; canEdit: boolean }) {
  const [wh, cash, ps, lb] = await Promise.all([cachedChecks.wrong().catch(() => null), cachedChecks.cash().catch(() => null), partyStatements().catch(() => ({ ready: false, rows: [] })), lcBgTriggers().catch(() => null)]);
  const lbBy = (g: string) => (lb?.rows ?? []).filter((r) => r.group === g).length;
  const cashBy = (k: string) => (cash?.rows ?? []).filter((r) => r.kind === k);
  const tiles: { key: CheckKey; label: string; tone: keyof typeof TONE; main: string; sub: string }[] = [
    {
      key: 'wronghead',
      label: 'Wrong head – entries posted to the wrong ledger',
      tone: !wh?.loaded ? 'grey' : wh.rows.length ? 'red' : 'green',
      main: !wh?.loaded ? 'Tally purchases (T05) not loaded' : `${wh.rows.length} entr${wh.rows.length === 1 ? 'y' : 'ies'} to check · ${rs(wh.rows.reduce((t, r) => t + Math.abs(r.amount), 0))}`,
      sub: wh?.loaded ? `Capital as expense ${wh.rows.filter((r) => r.kind === 'CAPITAL_AS_EXPENSE').length} · repair as capital ${wh.rows.filter((r) => r.kind === 'EXPENSE_AS_CAPITAL').length} · steel as expense ${wh.rows.filter((r) => r.kind === 'STEEL_AS_EXPENSE').length} · consumable as RM ${wh.rows.filter((r) => r.kind === 'CONSUMABLE_AS_RM').length} · job work as purchase ${wh.rows.filter((r) => r.kind === 'JOBWORK_AS_PURCHASE').length}${wh.ledgersLoaded ? '' : ' · ledger groups (T17) not loaded – read from ledger names'}` : '',
    },
    {
      key: 'cash',
      label: 'Cash – bills, Tally entries, advances, above limit',
      tone: !cash ? 'grey' : cash.rows.length ? 'red' : 'green',
      main: !cash ? 'Could not be checked' : `${cash.rows.length} trigger(s) · ${rs(cash.rows.reduce((t, r) => t + r.amount, 0))}`,
      sub: cash ? `Bill not received ${cashBy('BILL_NOT_RECEIVED').length} · Tally entry pending ${cashBy('TALLY_ENTRY_PENDING').length} · advance not adjusted ${cashBy('ADVANCE_NOT_ADJUSTED').length} · cash above ${rs(cash.cashLimitRs)} ${cashBy('CASH_ABOVE_LIMIT').length}` : '',
    },
    {
      key: 'party',
      label: 'Party ledger reco (audit) – their statement vs ours',
      tone: !ps.ready ? 'grey' : ps.rows.length ? 'amber' : 'grey',
      main: !ps.ready ? 'Needs migration 20261207190000_party_statements' : `${ps.rows.length} statement(s) uploaded`,
      sub: ps.rows.length ? `Latest: ${ps.rows[0].partyName} (${dmy(ps.rows[0].periodFrom)} → ${dmy(ps.rows[0].periodTo)})` : "Upload a party's statement of account to compare",
    },
    {
      key: 'lcbg',
      label: 'LC / BG / BOE triggers',
      tone: !lb ? 'grey' : lb.rows.some((r) => r.level === 'red') ? 'red' : lb.rows.length ? 'amber' : 'green',
      main: !lb ? 'Could not be checked' : `${lb.rows.length} trigger(s) · ${lb.rows.filter((r) => r.level === 'red').length} urgent`,
      sub: lb ? `BG to submit ${lbBy('BG to submit')} · BG preparation ${lbBy('BG preparation')} · BG expiry / return ${lbBy('BG follow-up')} · LC expiry vs dispatch ${lbBy('LC expiry / dispatch')} · BOE / documents ${lbBy('BOE / documents')}` : '',
    },
  ];
  return (
    <>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.key} href={`/accounts/tally?t=${t.key}`} className={`rounded-xl border px-3 py-2 shadow-sm transition hover:border-blue-400 ${TONE[t.tone]} ${selected === t.key ? 'ring-2 ring-blue-500' : ''}`}>
            <div className="text-sm font-semibold text-slate-900">{t.label}</div>
            <div className="text-xs text-slate-700">{t.main}</div>
            {t.sub && <div className="mt-1 text-[11px] leading-snug text-slate-600">{t.sub}</div>}
          </Link>
        ))}
      </div>
      {selected === 'wronghead' && wh && (
        <section className={`${ds.panel} flex flex-col gap-2 p-3`}>
          <Head title="Wrong head – entries to correct in Tally (last 12 months)" />
          <DataTable head={['Check', 'Date', 'Voucher', 'Party', 'Ledger (group)', 'Item / narration', 'Amount', 'Age / fixed']} num={[6]} empty="Nothing posted to a wrong head.">
            {wh.rows.map((r) => (
              <tr key={r.key} className={ds.tr}>
                <td className={ds.td}><Pill tone="red">{r.label}</Pill></td>
                <td className={ds.td}>{dmy(r.date)}</td>
                <td className={ds.tdStrong}>{r.voucherNo ?? '–'}</td>
                <td className={ds.td}>{r.party ?? '–'}</td>
                <td className={ds.td}>{r.ledger ?? '–'}{r.group ? <div className="text-[11px] text-slate-500">{r.group}</div> : null}</td>
                <td className={ds.td}>{r.item ?? '–'}{r.narration ? <div className="text-[11px] text-slate-500">{r.narration}</div> : null}</td>
                <td className={ds.tdNum}>{rs(r.amount)}</td>
                <GapCell check="wronghead" k={GK.wronghead(r)} date={r.date} text={`${r.label} ${r.voucherNo ?? ''}`} amount={r.amount} canEdit={canEdit} />
              </tr>
            ))}
          </DataTable>
          <p className={ds.muted}>A flag only – the head is decided from the ledger group (Tally ledger master) and the item words. Capital items are flagged from {rs(wh.capitalMin)} (Accounts setting CAPITAL_MIN_RS). Correct the entry in Tally; the flag goes on the next Tally load.</p>
        </section>
      )}
      {selected === 'cash' && cash && (
        <section className={`${ds.panel} flex flex-col gap-2 p-3`}>
          <Head title="Cash triggers" />
          <DataTable head={['Trigger', 'Date', 'Days', 'Party / person', 'What', 'Ref', 'Source', 'Amount', 'Age / fixed']} num={[2, 7]} empty="No cash trigger.">
            {cash.rows.map((r, i) => (
              <tr key={`${r.kind}-${r.ref}-${i}`} className={ds.tr}>
                <td className={ds.td}><Pill tone={r.kind === 'CASH_ABOVE_LIMIT' ? 'amber' : 'red'}>{r.label}</Pill></td>
                <td className={ds.td}>{dmy(r.date)}</td>
                <td className={ds.tdNum}>{r.days}</td>
                <td className={ds.td}>{r.who ?? '–'}</td>
                <td className={ds.td}>{r.what}</td>
                <td className={ds.td}>{r.ref ?? '–'}</td>
                <td className={ds.td}>{r.source}</td>
                <td className={ds.tdNum}>{rs(r.amount)}</td>
                <GapCell check="cash" k={GK.cash(r)} date={r.date} text={`${r.label} ${r.ref ?? r.who ?? ''}`} amount={r.amount} canEdit={canEdit} />
              </tr>
            ))}
          </DataTable>
          <p className={ds.muted}>
            Cash buys from Purchase → Emergency / small cash, advances from the vendor-advance register, Tally cash vouchers = party or ledger &quot;Cash&quot; on Tally purchases, plus Tally cash payment vouchers (T19{cash.tallyPaymentsLoaded ? '' : ' – not loaded yet'}). Bill / Tally entry is due after {cash.waitDays} days (Accounts setting CASH_BILL_WAIT_DAYS); cash limit {rs(cash.cashLimitRs)} (Purchase setting SMALL_CASH_MAX_RS).
          </p>
        </section>
      )}
      {selected === 'lcbg' && lb && (
        <section className={`${ds.panel} flex flex-col gap-2 p-3`}>
          <Head title="LC / BG / BOE triggers" />
          <DataTable head={['Group', 'Instrument', 'Order / invoice', 'Trigger', 'Date', 'Amount']} num={[5]} empty="No LC / BG trigger.">
            {lb.rows.map((r, i) => (
              <tr key={`${r.ref}-${i}`} className={ds.tr}>
                <td className={ds.td}>{r.group}</td>
                <td className={ds.tdStrong}>{r.ref}</td>
                <td className={ds.td}>{r.order ?? '–'}</td>
                <td className={ds.td}><Pill tone={r.level}>{r.text}</Pill></td>
                <td className={ds.td}>{dmy(r.date)}</td>
                <td className={ds.tdNum}>{rs(r.amount)}</td>
              </tr>
            ))}
          </DataTable>
          <p className={ds.muted}>From the LC / BG registers – act there: <Link className={ds.link} href="/accounts/lc-bg">LC / BG documents</Link> · <Link className={ds.link} href="/accounts/banking">Banking (BG / LC / BOE)</Link>. BG alerts at the BG_ALERT_DAYS steps; an LC is flagged {lb.lcWarnDays} days before its last shipment / expiry while a balance is left to dispatch.</p>
        </section>
      )}
      {selected === 'party' && <PartySection rows={ps.rows} ready={ps.ready} stmtId={stmtId} canEdit={canEdit} />}
    </>
  );
}

function Head({ title }: { title: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-2">
      <h2 className={ds.h2}>{title}</h2>
      <Link className={ds.link} href="/accounts/tally">Close</Link>
    </div>
  );
}

async function PartySection({ rows, ready, stmtId, canEdit }: { rows: Awaited<ReturnType<typeof partyStatements>>['rows']; ready: boolean; stmtId: number | null; canEdit: boolean }) {
  const v = stmtId ? await partyRecoView(stmtId).catch((e: Error) => ({ error: e.message })) : null;
  return (
    <section className={`${ds.panel} flex flex-col gap-3 p-3`}>
      <Head title="Party ledger reco (audit)" />
      {!ready && <p className="text-xs text-amber-800">Upload needs migration 20261207190000_party_statements on the server (after a DB backup).</p>}
      <AForm op="party.statement" back="/accounts/tally?t=party" upload canEdit={canEdit && ready}>
        <F label="Party (as in Tally)" name="party" w="w-64" required />
        <label className={ds.label}>
          Their statement (Excel / CSV)
          <input type="file" name="file" accept=".xlsx,.xls,.csv,.txt" className="block text-xs" />
        </label>
        <F label="Their closing balance (optional)" name="closing" type="number" w="w-36" />
        <F label="Remarks" name="remarks" w="w-48" />
        <Submit>Upload and compare</Submit>
      </AForm>
      <p className={ds.muted}>The statement needs a header row with Date, Vch / Bill / Ref no., Particulars, Debit, Credit (the usual Tally / ERP ledger export). Their credit = our debit (mirror). Our side = Tally sales, receipts (with TDS), purchases, job-work bills, debit / credit notes and payment-plan payments for the party in the statement period.</p>
      <DataTable head={['Party', 'Period', 'Rows', 'File', 'Uploaded', '']} empty="No statement uploaded yet.">
        {rows.map((r) => (
          <tr key={r.id} className={`${ds.tr} ${stmtId === r.id ? 'bg-blue-50' : ''}`}>
            <td className={ds.tdStrong}>{r.partyName}</td>
            <td className={ds.td}>{dmy(r.periodFrom)} → {dmy(r.periodTo)}</td>
            <td className={ds.tdNum}>{r.rowCount}</td>
            <td className={ds.td}>{r.fileName ?? '–'}</td>
            <td className={ds.td}>{dmy(r.at)} · {r.createdByName ?? ''}</td>
            <td className={ds.td}><Link className={ds.link} href={`/accounts/tally?t=party&s=${r.id}`}>Compare</Link></td>
          </tr>
        ))}
      </DataTable>
      {v && 'error' in v && <p className="text-xs text-rose-700">{v.error}</p>}
      {v && !('error' in v) && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            {v.stmt.party} · {dmy(v.stmt.from)} → {dmy(v.stmt.to)}
            {v.stmt.fileKey && <> · <a className={ds.link} href={fileHref(v.stmt.fileKey)} target="_blank" rel="noreferrer">their file</a></>}
          </h3>
          <p className="text-xs text-slate-700">
            Period movement – ours {rs(v.oursTotal)} · theirs {rs(v.theirsTotal)} · difference <b className={Math.abs(v.oursTotal - v.theirsTotal) > v.tolRs ? 'text-rose-700' : ''}>{rs(v.oursTotal - v.theirsTotal)}</b>
            {v.stmt.theirClosing !== null && <> · their closing {rs(v.stmt.theirClosing)}</>} · {v.matched} matched, {v.differ.length} differ, {v.theirsOnly.length} only theirs, {v.oursOnly.length} only ours. Our entries read: {v.sources.sales} sales, {v.sources.receipts} receipts, {v.sources.purchases} purchase lines, {v.sources.jobwork} job-work lines, {v.sources.notes} notes, {v.sources.payments} payments.
          </p>
          <h4 className="text-xs font-semibold">In their statement, not in our books ({v.theirsOnly.length})</h4>
          <DataTable head={['Date', 'Doc no.', 'Particulars', 'Amount (+ owes us)', 'Age / fixed']} num={[3]} empty="None.">
            {v.theirsOnly.map((e) => (
              <tr key={e.key} className={ds.tr}><td className={ds.td}>{dmy(e.date)}</td><td className={ds.tdStrong}>{e.docNo ?? '–'}</td><td className={ds.td}>{e.text}</td><td className={ds.tdNum}>{rs(e.amount)}</td><GapCell check="party" k={GK.party(v.stmt.id, e.key)} date={e.date || null} text={`${v.stmt.party}: ${e.docNo ?? e.text}`} amount={e.amount} canEdit={canEdit} back={`/accounts/tally?t=party&s=${v.stmt.id}`} /></tr>
            ))}
          </DataTable>
          <h4 className="text-xs font-semibold">In our books, not in their statement ({v.oursOnly.length})</h4>
          <DataTable head={['Date', 'Doc no.', 'Entry', 'Amount (+ owes us)', 'Age / fixed']} num={[3]} empty="None.">
            {v.oursOnly.map((e) => (
              <tr key={e.key} className={ds.tr}><td className={ds.td}>{dmy(e.date)}</td><td className={ds.tdStrong}>{e.docNo ?? '–'}</td><td className={ds.td}>{e.text}</td><td className={ds.tdNum}>{rs(e.amount)}</td><GapCell check="party" k={GK.party(v.stmt.id, e.key)} date={e.date || null} text={`${v.stmt.party}: ${e.docNo ?? e.text}`} amount={e.amount} canEdit={canEdit} back={`/accounts/tally?t=party&s=${v.stmt.id}`} /></tr>
            ))}
          </DataTable>
          {v.differ.length > 0 && (
            <>
              <h4 className="text-xs font-semibold">On both sides, amount differs ({v.differ.length})</h4>
              <DataTable head={['Date', 'Doc no.', 'Ours', 'Theirs', 'Diff']} num={[2, 3, 4]}>
                {v.differ.map((m) => (
                  <tr key={m.theirs.key} className={ds.tr}><td className={ds.td}>{dmy(m.ours.date)}</td><td className={ds.tdStrong}>{m.ours.docNo ?? m.theirs.docNo ?? '–'}</td><td className={ds.tdNum}>{rs(m.ours.amount)}</td><td className={ds.tdNum}>{rs(m.theirs.amount)}</td><td className={ds.tdNum}>{rs(m.diff)}</td></tr>
                ))}
              </DataTable>
            </>
          )}
          <p className={ds.muted}>Matched by doc no., else same amount within ₹{v.tolRs} (Accounts setting PARTY_RECO_TOL_RS) and a few days. Supplier payments from {v.sources.paymentsFrom}.</p>
        </div>
      )}
    </section>
  );
}
