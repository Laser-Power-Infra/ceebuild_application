'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { reconNoteAction, reconSettingsAction, reconciliationAction, tallyLinkDecideAction, tallyLinksListAction, tallyLinksRefreshAction } from '@/app/actions/finance';
import type { TallyLinkRow } from '../server/tallyLinks';
import { RECON_KIND_LABEL, RECON_KINDS, type ReconCheck, type ReconException, type ReconKind } from '@/lib/finance/reconcile';
import { Card } from '@/modules/rm/ui/parts';
import type { ReconView } from '../types';
import { FinanceHeader, Missing, Table, pct, rs } from './parts';

const num = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: d }));
const CHECK_TITLE: Record<ReconCheck, string> = {
  PURCHASE: 'Tally purchase (T05) ↔ indent / PO lines',
  JOBWORK: 'Tally job-work charges (T06) ↔ galvanising / outside job-work challans and rate contracts',
};

/** Finance → Reconciliation (Puja 01-12-2026 "Key checks"; legacy D15 / D16). */
export function ReconciliationPage({ isAdmin, tallyLine }: { isAdmin: boolean; tallyLine?: React.ReactNode }) {
  const [d, setD] = useState<ReconView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await reconciliationAction();
    if (r.success) {
      setD(r.data);
      setError('');
    } else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const header = <FinanceHeader title="Reconciliation" sub="Tally purchase vs indent / PO and Tally job-work charges vs app movements and rate contracts – both directions. Exceptions only; explain them with a remark." active="/finance/reconciliation" tallyLine={tallyLine} />;
  if (!d) return <div className="flex flex-col gap-4">{header}<p className="text-sm text-slate-600">{error || 'Loading…'}</p></div>;
  const none = !d.loaded.T05 && !d.loaded.T06 && !d.loaded.T01;
  return (
    <div className="flex flex-col gap-4">
      {header}
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <Missing reports={[!d.loaded.T05 && 'T05', !d.loaded.T06 && 'T06'].filter((x): x is string => !!x)} />
      <Settings d={d} isAdmin={isAdmin} onSaved={load} onError={setError} />
      {none ? (
        <Card title="Nothing to reconcile yet">
          <p className="text-sm text-slate-600">Tally purchase (T05) and job-work (T06) data are not loaded. Load them with <code>scripts/tally_import.ts T05 / T06 …</code> (dry-run first) or the n8n daily sync – the checks run as soon as either report has rows.</p>
        </Card>
      ) : (
        <>
          <CheckSection check="PURCHASE" d={d} loaded={d.loaded.T05} report="T05" onChanged={load} onError={setError} />
          <CheckSection check="JOBWORK" d={d} loaded={d.loaded.T06} report="T06" onChanged={load} onError={setError} />
          <TallyLinks d={d} isAdmin={isAdmin} onError={setError} />
          {/* Tally mismatch – sales vs app invoices / dispatches (user 05-12-2026, read only). */}
          <Card title={`Tally mismatch – sales vs invoices / dispatches${d.sales ? ` · ${d.sales.mismatches.length} (matched ${d.sales.matched})` : ''}`}>
            {!d.loaded.T01 ? (
              <p className="text-sm text-slate-600">Tally sales (T01) not loaded.</p>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left"><tr>{['Date', 'Invoice', 'Order', 'Mismatch', 'App Rs', 'Tally Rs', 'App kg', 'Tally kg', 'Diff %'].map((h) => <th key={h} className="p-1">{h}</th>)}</tr></thead>
                <tbody>
                  {(d.sales?.mismatches ?? []).map((m) => (
                    <tr key={m.key} className="border-t">
                      <td className="p-1">{m.date ?? '–'}</td><td className="p-1">{m.invoiceNo ?? '–'}</td><td className="p-1">{m.order ?? '–'}</td>
                      <td className="p-1 font-semibold">{{ AMOUNT_DIFF: 'Amount differs', QTY_DIFF: 'Qty differs', NOT_IN_TALLY: 'Invoice not in Tally', NOT_IN_APP: 'Tally sale not in the app' }[m.kind]}</td>
                      <td className="p-1">{m.appAmount ?? '–'}</td><td className="p-1">{m.tallyAmount ?? '–'}</td><td className="p-1">{m.appKg ?? '–'}</td><td className="p-1">{m.tallyKg ?? '–'}</td><td className="p-1">{m.diffPct ?? '–'}</td>
                    </tr>
                  ))}
                  {!d.sales?.mismatches.length && <tr><td colSpan={9} className="p-1 text-slate-500">No sales mismatch.</td></tr>}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function Settings({ d, isAdmin, onSaved, onError }: { d: ReconView; isAdmin: boolean; onSaved: () => Promise<void>; onError: (e: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [s, setS] = useState(d.settings);
  const txt = `Tolerance qty ±${d.settings.qtyTolPct} %, rate ±${d.settings.rateTolPct} % · PO line without purchase flagged after ${d.settings.poWaitDays} days · job work returned without charge after ${d.settings.jwWaitDays} days · as on ${d.asOf}`;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <span>{txt}</span>
      {isAdmin && !edit && <button type="button" className="text-blue-700 underline" onClick={() => { setS(d.settings); setEdit(true); }}>Change</button>}
      {edit && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await reconSettingsAction(s);
            if (r.success) {
              setEdit(false);
              await onSaved();
            } else onError(r.error);
          }}
        >
          {([['qtyTolPct', 'Qty tol %'], ['rateTolPct', 'Rate tol %'], ['poWaitDays', 'PO wait days'], ['jwWaitDays', 'Job-work wait days']] as const).map(([k, l]) => (
            <label key={k} className="flex items-center gap-1">
              {l}
              <input aria-label={l} type="number" step="any" className={`${fieldCls} w-20`} required defaultValue={s[k]} onChange={(e) => e.target.value !== '' && setS({ ...s, [k]: Number(e.target.value) })} />
            </label>
          ))}
          <Button type="submit" variant="outline">Save</Button>
          <button type="button" className="underline" onClick={() => setEdit(false)}>Cancel</button>
        </form>
      )}
    </div>
  );
}

function CheckSection({ check, d, loaded, report, onChanged, onError }: { check: ReconCheck; d: ReconView; loaded: boolean; report: string; onChanged: () => Promise<void>; onError: (e: string) => void }) {
  const [kind, setKind] = useState<ReconKind | 'ALL'>('ALL');
  const [showExplained, setShowExplained] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const res = check === 'PURCHASE' ? d.purchase : d.jobwork;
  if (!loaded || !res) {
    return (
      <Card title={CHECK_TITLE[check]}>
        <p className="text-sm text-slate-600">– Tally {report} not loaded.</p>
      </Card>
    );
  }
  const explained = (e: ReconException) => d.notes[e.key]?.status === 'EXPLAINED';
  const counts = RECON_KINDS[check].map((k) => {
    const xs = res.exceptions.filter((e) => e.kind === k);
    return { k, open: xs.filter((e) => !explained(e)).length, explained: xs.filter(explained).length };
  });
  const rows = res.exceptions
    .filter((e) => (kind === 'ALL' || e.kind === kind) && (showExplained || !explained(e)))
    .sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0));
  const c = res.counts as Record<string, number>;
  const summary =
    check === 'PURCHASE'
      ? `${c.appLines} PO lines (ordered to supplier / local purchase) · ${c.tallyRm} Tally RM purchase lines (${c.tallyOther} other purchase lines not checked) · ${c.matchedGroups} PO groups matched · ${c.waiting} PO groups within the waiting period`
      : `${c.moves} app challans (${c.movesIn} IN) · ${c.tallyRows} Tally job-work lines, ${c.matchedRows} matched · ${c.waiting} returns within the waiting period`;
  return (
    <Card title={CHECK_TITLE[check]}>
      <p className="mb-2 text-xs text-slate-500">{summary}</p>
      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => setKind('ALL')} className={`rounded-lg border px-3 py-1.5 text-left text-xs ${kind === 'ALL' ? 'border-blue-600 bg-blue-50' : 'border-slate-200'}`}>
          <div className="text-lg font-semibold tabular-nums">{counts.reduce((a, x) => a + x.open, 0)}</div>
          <div>All open exceptions</div>
        </button>
        {counts.map((x) => (
          <button key={x.k} type="button" onClick={() => setKind(x.k)} className={`rounded-lg border px-3 py-1.5 text-left text-xs ${kind === x.k ? 'border-blue-600 bg-blue-50' : 'border-slate-200'}`}>
            <div className={`text-lg font-semibold tabular-nums ${x.open ? 'text-rose-700' : 'text-emerald-700'}`}>{x.open}</div>
            <div>{RECON_KIND_LABEL[x.k]}</div>
            {x.explained > 0 && <div className="text-[10px] text-slate-500">+ {x.explained} explained</div>}
          </button>
        ))}
      </div>
      <label className="mb-2 flex items-center gap-1 text-xs text-slate-600">
        <input type="checkbox" checked={showExplained} onChange={(e) => setShowExplained(e.target.checked)} /> Show explained
      </label>
      {rows.length === 0 ? (
        <p className="text-sm text-emerald-700">No {kind === 'ALL' ? '' : `“${RECON_KIND_LABEL[kind]}” `}exceptions.</p>
      ) : (
        <Table head={['Date', 'Exception', 'Party', 'Ref / challan', check === 'PURCHASE' ? 'Section' : 'Process', 'Orders', 'App qty', 'Tally qty', 'App rate', 'Tally rate', 'Expected Rs', 'Charged Rs', 'Diff', 'Age', 'Detail', 'Status']}>
          {rows.map((e) => {
            const note = d.notes[e.key];
            return (
              <Fragment key={e.key}>
                <tr className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${explained(e) ? 'text-slate-400' : ''}`} onClick={() => setOpen(open === e.key ? null : e.key)}>
                  <td className="whitespace-nowrap px-2 py-1">{e.date ?? '–'}</td>
                  <td className="whitespace-nowrap px-2 font-semibold">{RECON_KIND_LABEL[e.kind]}</td>
                  <td className="px-2">{e.party ?? '–'}</td>
                  <td className="px-2">{e.ref ?? '–'}</td>
                  <td className="px-2">{e.section ?? '–'}</td>
                  <td className="px-2">{e.orderIds.map((id) => <Link key={id} className="mr-1 text-blue-700 underline" href={`/orders/${id}`} onClick={(ev) => ev.stopPropagation()}>#{id}</Link>)}</td>
                  <td className="px-2 text-right tabular-nums">{num(e.appQty)}</td>
                  <td className="px-2 text-right tabular-nums">{num(e.tallyQty)}</td>
                  <td className="px-2 text-right tabular-nums">{num(e.appRate)}</td>
                  <td className="px-2 text-right tabular-nums">{num(e.tallyRate)}</td>
                  <td className="px-2 text-right tabular-nums">{rs(e.expected)}</td>
                  <td className="px-2 text-right tabular-nums">{rs(e.charged)}</td>
                  <td className={`px-2 text-right tabular-nums ${e.diffPct !== null && Math.abs(e.diffPct) > 0 ? 'text-rose-700' : ''}`}>{pct(e.diffPct)}</td>
                  <td className="px-2 text-right tabular-nums">{e.ageDays ?? '–'}</td>
                  <td className="min-w-[16rem] px-2">{e.message}</td>
                  <td className="px-2">{note ? `${note.status === 'EXPLAINED' ? 'Explained' : 'Reopened'}` : 'Open'}</td>
                </tr>
                {open === e.key && (
                  <tr className="bg-slate-50">
                    <td colSpan={16} className="px-3 py-2">
                      <Drill e={e} d={d} check={check} onChanged={onChanged} onError={onError} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </Table>
      )}
    </Card>
  );
}

function Drill({ e, d, check, onChanged, onError }: { e: ReconException; d: ReconView; check: ReconCheck; onChanged: () => Promise<void>; onError: (e: string) => void }) {
  const [remark, setRemark] = useState('');
  const table = check === 'PURCHASE' ? 'tl_purchase' : 'tl_jobwork';
  const lines = [...e.appIds.map((id) => d.drill[`A:${id}`]), ...e.tallyIds.map((id) => d.drill[`T:${table}:${id}`])].filter(Boolean);
  const note = d.notes[e.key];
  const isExplained = note?.status === 'EXPLAINED';
  return (
    <div className="flex flex-col gap-2 text-xs">
      {lines.length === 0 ? (
        <p className="text-slate-500">No rows.</p>
      ) : (
        <Table head={['Side', 'Row', 'Date', 'Party', 'Order', 'Qty (kg)', 'Rate', 'Amount Rs']}>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-slate-100">
              <td className="px-2 py-0.5">{l.side === 'APP' ? 'App' : 'Tally'}</td>
              <td className="px-2">{l.href ? <Link className="text-blue-700 underline" href={l.href}>{l.label}</Link> : l.label}</td>
              <td className="px-2">{l.date ?? '–'}</td>
              <td className="px-2">{l.party ?? '–'}</td>
              <td className="px-2">{l.order ?? ''}</td>
              <td className="px-2 text-right tabular-nums">{num(l.qty)}</td>
              <td className="px-2 text-right tabular-nums">{num(l.rate)}</td>
              <td className="px-2 text-right tabular-nums">{rs(l.amount)}</td>
            </tr>
          ))}
        </Table>
      )}
      {note && <p className="text-slate-600">Last remark: “{note.remark}” – {note.by ?? '?'}, {note.at.slice(0, 10)} ({note.status.toLowerCase()})</p>}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={async (ev) => {
          ev.preventDefault();
          const r = await reconNoteAction(e.key, isExplained ? 'REOPENED' : 'EXPLAINED', remark);
          if (r.success) {
            setRemark('');
            await onChanged();
          } else onError(r.error);
        }}
      >
        <input aria-label="Remark" className={`${fieldCls} w-96`} placeholder={isExplained ? 'Why re-open?' : 'Explanation (e.g. debit note raised, PO amended …)'} value={remark} onChange={(ev) => setRemark(ev.target.value)} />
        <Button type="submit" variant="outline">{isExplained ? 'Re-open' : 'Mark explained'}</Button>
      </form>
    </div>
  );
}

const APP_LABEL: Record<string, string> = { rm_indent_lines: 'Indent / PO line', galv_challans: 'Galv challan', outside_challans: 'Job-work challan', invoices: 'Invoice' };

/** Tally link table (user 05-12-2026): the voucher each app record was matched to – saved, shown on the order cost lines; Admin confirms / rejects. */
function TallyLinks({ d, isAdmin, onError }: { d: ReconView; isAdmin: boolean; onError: (e: string) => void }) {
  const [rows, setRows] = useState<TallyLinkRow[] | null>(null);
  const [status, setStatus] = useState('AUTO');
  const [msg, setMsg] = useState('');
  const [why, setWhy] = useState<Record<number, string>>({});
  const list = useCallback(async (st: string) => {
    const r = await tallyLinksListAction(st);
    if (r.success) setRows(r.data ?? []);
    else onError(r.error);
  }, [onError]);
  useEffect(() => {
    void list(status);
  }, [list, status]);
  const c = d.linkCounts;
  const save = async () => {
    const r = await tallyLinksRefreshAction();
    if (!r.success) return onError(r.error);
    setMsg('error' in r.data ? r.data.error : `Saved ${r.data.saved} new match(es); ${r.data.seen} already saved.`);
    void list(status);
  };
  const decide = async (id: number, decision: 'CONFIRMED' | 'REJECTED') => {
    const r = await tallyLinkDecideAction(id, decision, why[id] ?? '');
    if (!r.success) return onError(r.error);
    void list(status);
  };
  return (
    <Card title={`Tally link table – matched vouchers${c ? ` · auto ${c.AUTO ?? 0}, confirmed ${c.CONFIRMED ?? 0}, rejected ${c.REJECTED ?? 0}` : ' · not set up on the server yet'}`}>
      <p className="mb-2 text-xs text-slate-600">Each match found above is saved here so the order cost lines show their Tally voucher. Read only towards Tally: the app cost never comes from Tally. Saved also after every Tally import. A rejected match is never linked again.</p>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <Button type="button" size="sm" onClick={save}>Save matched vouchers</Button>
        {(['AUTO', 'CONFIRMED', 'REJECTED'] as const).map((s) => (
          <button key={s} type="button" onClick={() => setStatus(s)} className={`rounded border px-2 py-0.5 text-xs ${status === s ? 'border-slate-700 bg-slate-800 text-white' : 'border-slate-300'}`}>{s === 'AUTO' ? 'Auto (to confirm)' : s === 'CONFIRMED' ? 'Confirmed' : 'Rejected'}</button>
        ))}
        {msg && <span className="text-xs text-slate-700">{msg}</span>}
      </div>
      {rows === null ? <p className="text-sm text-slate-500">Loading…</p> : !rows.length ? <p className="text-sm text-slate-500">None.</p> : (
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500"><th className="p-1">App record</th><th className="p-1">Tally voucher</th><th className="p-1">Date</th><th className="p-1">Matched by</th><th className="p-1">Status</th>{isAdmin && <th className="p-1" />}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="p-1">{APP_LABEL[r.appTable] ?? r.appTable} #{r.appId}</td>
                  <td className="p-1">{r.voucherNo ?? '–'} <span className="text-slate-400">({r.tallyTable})</span></td>
                  <td className="p-1">{r.voucherDate ?? '–'}</td>
                  <td className="p-1">{r.basis ?? '–'}</td>
                  <td className="p-1">{r.status}{r.decidedBy ? ` · ${r.decidedBy}` : ''}{r.remark ? ` – ${r.remark}` : ''}</td>
                  {isAdmin && (
                    <td className="p-1 whitespace-nowrap">
                      {r.status !== 'CONFIRMED' && <Button type="button" size="sm" variant="outline" onClick={() => decide(r.id, 'CONFIRMED')}>Confirm</Button>}{' '}
                      {r.status !== 'REJECTED' && (
                        <>
                          <input className={`${fieldCls} w-32`} placeholder="reason to reject" value={why[r.id] ?? ''} onChange={(e) => setWhy({ ...why, [r.id]: e.target.value })} />{' '}
                          <Button type="button" size="sm" variant="outline" onClick={() => decide(r.id, 'REJECTED')}>Reject</Button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
