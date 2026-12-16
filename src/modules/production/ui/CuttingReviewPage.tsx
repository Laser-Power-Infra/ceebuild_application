'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Badge, Card, type Tone } from '@/modules/rm/ui/parts';
import { cuttingReviewDataAction, runCuttingReviewAction, saveMarkToleranceAction } from '@/app/actions/cuttingReview';
import type { latestCuttingReview, reviewMarkTolerances, ReviewResult } from '../server/cuttingReview';

type Data = Awaited<ReturnType<typeof latestCuttingReview>> & { tolerances: Awaited<ReturnType<typeof reviewMarkTolerances>> };
type TolRow = Data['tolerances'][number];

const STATUS_TONE: Record<string, Tone> = { CHANGED: 'blue', NO_CHANGE: 'slate', BEING_CUT: 'amber', WAITING: 'amber' };
const STATUS_TEXT: Record<string, string> = { CHANGED: 'Proposal', NO_CHANGE: 'No change', BEING_CUT: 'Being cut – left as is', WAITING: 'Waiting for Puja' };
const WA_TEXT: Record<string, string> = {
  WOULD_SEND: 'Would send – auto-send is OFF (Admin › Scheduler › cutting-review-6am)',
  SENT: 'Sent on WhatsApp',
  FAILED: 'WhatsApp failed',
  NO_RECIPIENT: 'No WhatsApp number on the job',
  DRY_RUN: 'Dry run – nothing sent',
};
const kg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${(Math.round(n * 10) / 10).toLocaleString('en-IN')} kg`);
const dt = (s: string) => new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
/** Order of a review row: the server actions send it as the works order no. WO-<id> (rule 241, asFactory). */
const wo = (x: { poNumber: string }) => x.poNumber; // party-ok: value is the WO no. (masked by cuttingReviewDataAction / runCuttingReviewAction)

/**
 * 6 am cutting review (backlog 3.7, Puja 08-12-2026): today's cards reviewed before the first shift – pieces added to
 * the remnants of planned bars, free offcuts, drawing-tolerance fill; every proposal waits for Puja's approval.
 */
export function CuttingReviewPage({ initial, canRun, isAdmin }: { initial: Data; canRun: boolean; isAdmin: boolean }) {
  const [data, setData] = useState<Data>(initial);
  const [shown, setShown] = useState<ReviewResult | null>(initial.review);
  const [date, setDate] = useState(istToday());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const reload = async () => {
    const r = await cuttingReviewDataAction(date);
    if (r.success) setData(r.data);
  };
  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError('');
    setMsg('');
    const r = await runCuttingReviewAction({ date, dryRun });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setShown(r.data);
    setMsg(dryRun ? 'Dry run – report only, nothing raised or saved.' : `Review saved${r.data.totals.requests ? ` – ${r.data.totals.requests} approval request(s) raised for Puja` : ' – nothing to approve'}.`);
    await reload();
  };

  const t = shown?.totals;
  return (
    <div className="flex flex-col gap-3">
      <Card title="6 am cutting review">
        <p className="text-xs text-slate-600">
          Every working day at 06:00 (before the first shift) the cutting cards of the day that are not yet cut are reviewed: open pieces of orders with manufacturing clearance
          go into the remnants of planned bars (order priority / due date first, then common part codes, then the longest piece that fits) and into free store offcuts; then
          the scrap remnant is spread within the plus tolerance of each mark&apos;s <b>approved drawing</b> only (no tolerance on record = cut nominal, flagged). Nothing is changed
          by the review itself – every proposal is an approval request for Puja. A card already being cut is never changed.
        </p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs">
            Date
            <input type="date" aria-label="Review date" className={`${fieldCls} block`} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {canRun && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(true)}>Review today&apos;s cutting plan (dry run)</Button>
              <Button size="sm" disabled={busy} onClick={() => void run(false)}>Review now + raise approvals</Button>
            </>
          )}
          <Link className="text-xs text-blue-700 hover:underline" href="/production/approval-requests">Approvals ({data.pending.length} waiting)</Link>
        </div>
        <FormError error={error} />
        {msg && <p className="mt-1 text-sm text-emerald-700">{msg}</p>}
        {!data.ready && <p className="mt-1 text-xs text-amber-700">Reviews are not saved yet – migration 20261217170000_cutting_review_6am is to be applied (set up by the app on its next start). Dry runs work.</p>}
      </Card>

      {!shown ? (
        <Card><p className="text-sm text-slate-500">No review yet. Run a dry run to see today&apos;s plan reviewed.</p></Card>
      ) : (
        <>
          <Card title={`Review ${shown.date.split('-').reverse().join('-')}${shown.dryRun ? ' (dry run)' : ''} – ${dt(shown.runAt)}, ${shown.by}`}>
            {t && (
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 lg:grid-cols-7">
                {[
                  ['Cards reviewed', `${t.cards} (${t.bars} bars)`],
                  ['Being cut (left)', String(t.beingCut)],
                  ['Bars changed', `${t.remnant.bars} (${t.remnant.pieces} pcs)`],
                  ['Saved from remnants', kg(t.remnant.kg)],
                  ['Billable within tolerance', kg(t.tolerance.kg)],
                  ['Free offcuts', `${t.offcut.pieces} pcs · ${kg(t.offcut.kg)}`],
                  ['Approvals raised', String(t.requests)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded border border-slate-200 bg-white p-2">
                    <div className="text-slate-500">{k}</div>
                    <div className="font-semibold text-slate-900">{v}</div>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={shown.wa.status === 'SENT' ? 'green' : shown.wa.status === 'FAILED' ? 'red' : 'amber'}>{WA_TEXT[shown.wa.status] ?? shown.wa.status}</Badge>
              {shown.wa.to.length > 0 && <span className="text-slate-500">to {shown.wa.to.join(', ')}</span>}
              {shown.wa.error && <span className="text-red-700">{shown.wa.error}</span>}
              {shown.wa.link && (
                <a className="text-blue-700 hover:underline" href={shown.wa.link} target="_blank" rel="noreferrer">Send this summary on WhatsApp (Puja)</a>
              )}
            </div>
            <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs text-slate-700">{shown.text}</pre>
          </Card>

          {data.pending.length > 0 && (
            <Card title={`Proposals waiting for Puja (${data.pending.length})`}>
              <ul className="list-disc pl-5 text-xs">
                {data.pending.map((p) => (
                  <li key={p.id}>
                    <Link className="text-blue-700 hover:underline" href="/production/approval-requests">#{p.id}</Link> {p.kind === 'TOLERANCE_FILL' ? 'Drawing tolerance' : 'Remnant fill'} – {p.summary}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title={`Cards (${shown.cards.length})`}>
            {!shown.cards.length ? (
              <p className="text-sm text-slate-500">No cutting card for this date (draft plan of the day / released and not yet cut).</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="text-left text-slate-500">
                    <tr>{['Card', 'Status', 'Before', 'After', 'Pieces added (order · mark · length · pcs)', 'Remnant before → after', 'Scrap %', 'Drawing tolerance used', 'Marks – drawing tolerance', 'Approval'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {shown.cards.map((c) => (
                      <tr key={c.cardId} className="border-t border-slate-100 align-top">
                        <td className="px-2 py-1">
                          <b>{c.cardNo}</b>
                          <div className="text-slate-500">{c.planNo} ({c.planStatus.toLowerCase()})</div>
                          <div>{c.section} × {c.barLengthMm} · {c.bars} bar(s)</div>
                        </td>
                        <td className="px-2 py-1">
                          <Badge tone={STATUS_TONE[c.status] ?? 'slate'}>{STATUS_TEXT[c.status] ?? c.status}</Badge>
                          {c.note && <div className="mt-1 max-w-48 text-slate-500">{c.note}</div>}
                        </td>
                        <td className="max-w-xs px-2 py-1 font-mono text-[11px]">{c.before.map((l, i) => <div key={i}>{l}</div>)}</td>
                        <td className="max-w-xs px-2 py-1 font-mono text-[11px]">{c.after.length ? c.after.map((l, i) => <div key={i}>{l}</div>) : '–'}</td>
                        <td className="px-2 py-1">
                          {c.added.length ? c.added.map((a, i) => <div key={i}>{wo(a)} · {a.markNo} · {a.lengthMm} mm × {a.pcs} ({kg(a.kg)})</div>) : '–'}
                          {c.kgSaved > 0 && <div className="font-semibold">{kg(c.kgSaved)} saved</div>}
                        </td>
                        <td className="px-2 py-1">{c.remnantBeforeMm} → {c.remnantAfterMm} mm<div className="text-slate-500">{kg(c.remnantBeforeKg)} → {kg(c.remnantAfterKg)}</div></td>
                        <td className="px-2 py-1">{c.scrapPctBefore} → {c.scrapPctAfter}</td>
                        <td className="px-2 py-1">
                          {c.tolerance.length ? c.tolerance.map((r, i) => <div key={i}>{wo(r)} {r.markNo}: {r.nominalMm} → {r.cutMm} (+{r.extraMm} mm × {r.pcs}) {kg(r.kgGained)}<div className="text-slate-500">{r.text}</div></div>) : '–'}
                        </td>
                        <td className="px-2 py-1">
                          {c.marks.map((m, i) => (
                            <div key={i} className={m.flag ? 'text-amber-700' : ''}>{wo(m)} {m.markNo}: {m.flag ? m.flag : `${m.tolerance} (+${m.plusMm} mm)`}</div>
                          ))}
                        </td>
                        <td className="px-2 py-1">
                          {c.requests.map((r, i) => (
                            <div key={i}>{r.kind === 'TOLERANCE_FILL' ? 'Tolerance' : 'Remnant'}: {r.id ? <Link className="text-blue-700 hover:underline" href="/production/approval-requests">#{r.id}</Link> : r.error ? <span className="text-red-700">{r.error}</span> : shown.dryRun ? 'dry run' : '–'}</div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {shown.offcuts.length > 0 && (
            <Card title={`Free store offcuts for open pieces (${shown.offcuts.length})`}>
              <table className="min-w-full text-xs">
                <thead className="text-left text-slate-500"><tr>{['Order', 'Mark', 'Piece', 'From', 'kg', 'Approval'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
                <tbody>
                  {shown.offcuts.map((o, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-2 py-1">{wo(o)}</td>
                      <td className="px-2 py-1">{o.markNo}</td>
                      <td className="px-2 py-1">{o.lengthMm} mm × {o.pcs}</td>
                      <td className="px-2 py-1">{o.source}</td>
                      <td className="px-2 py-1">{kg(o.kg)}</td>
                      <td className="px-2 py-1">{o.requestId ? <Link className="text-blue-700 hover:underline" href="/production/approval-requests">#{o.requestId} (stock allocation)</Link> : o.note ?? (shown.dryRun ? 'dry run' : '–')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}

      <ToleranceCard rows={data.tolerances} isAdmin={isAdmin} onSaved={reload} />
    </div>
  );
}

function ToleranceCard({ rows, isAdmin, onSaved }: { rows: TolRow[]; isAdmin: boolean; onSaved: () => Promise<void> }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const open = (r: TolRow) => {
    setEdit(`${r.orderId}|${r.markNo}`);
    setError('');
    setForm({
      type: r.record?.type ?? 'MM',
      plus: String(r.record?.plus ?? ''),
      minus: String(r.record?.minus ?? '0'),
      drawingNo: r.record?.drawingNo ?? r.approvedDrawingNo ?? '',
      revision: r.record?.revision ?? r.approvedRevision ?? '',
      readFrom: r.record?.readFrom ?? 'NOTE',
      appliesToLength: r.record ? r.record.appliesToLength : true,
      status: r.record?.status ?? 'CONFIRMED',
      note: r.record?.note ?? '',
    });
  };
  const save = async (r: TolRow) => {
    setBusy(true);
    const res = await saveMarkToleranceAction({ orderId: r.orderId, markNo: r.markNo, ...form });
    setBusy(false);
    if (!res.success) return setError(res.error);
    setEdit(null);
    await onSaved();
  };
  const f = (k: string) => String(form[k] ?? '');
  return (
    <Card title={`Drawing tolerance per mark – today's cards (${rows.length})`}>
      <p className="mb-2 text-xs text-slate-500">
        Only from the order · mark&apos;s approved drawing (general note or the dimension&apos;s own tolerance) – never the bar supply tolerance, the Costing Master or another
        order&apos;s drawing. % is taken on the piece&apos;s nominal length, rounded down to the machine step. &quot;To confirm&quot; (low-confidence read) is not used until confirmed. Admin enters / corrects (logged).
      </p>
      {!rows.length ? (
        <p className="text-sm text-slate-500">No card for this date.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="text-left text-slate-500"><tr>{['Order', 'Mark', 'Nominal', 'Approved drawing', 'Tolerance on record', 'Plus used', 'Flag', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => {
                const k = `${r.orderId}|${r.markNo}`;
                return (
                  <tr key={k} className="border-t border-slate-100 align-top">
                    <td className="px-2 py-1">{wo(r)}</td>
                    <td className="px-2 py-1">{r.markNo}</td>
                    <td className="px-2 py-1">{r.nominalMm} mm</td>
                    <td className="px-2 py-1">{r.approvedDrawingNo ?? '–'}{r.approvedRevision ? ` rev ${r.approvedRevision}` : ''}</td>
                    <td className="px-2 py-1">{r.record ? `${r.text} · ${r.record.status.replace('_', ' ').toLowerCase()}` : '–'}</td>
                    <td className="px-2 py-1">{r.plusMm ? `+${r.plusMm} mm` : '0'}</td>
                    <td className="px-2 py-1 text-amber-700">{r.flag ?? ''}</td>
                    <td className="px-2 py-1">
                      {isAdmin && edit !== k && <Button size="sm" variant="outline" onClick={() => open(r)}>{r.record ? 'Correct' : 'Enter'}</Button>}
                      {isAdmin && edit === k && (
                        <div className="flex min-w-72 flex-col gap-1">
                          <div className="flex gap-1">
                            <select aria-label="Type" className={fieldCls} value={f('type')} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="MM">mm</option><option value="PCT">%</option></select>
                            <input aria-label="Plus" placeholder="+" className={fieldCls} value={f('plus')} onChange={(e) => setForm({ ...form, plus: e.target.value })} />
                            <input aria-label="Minus" placeholder="−" className={fieldCls} value={f('minus')} onChange={(e) => setForm({ ...form, minus: e.target.value })} />
                          </div>
                          <div className="flex gap-1">
                            <input aria-label="Drawing no." placeholder="Approved drawing no." className={fieldCls} value={f('drawingNo')} onChange={(e) => setForm({ ...form, drawingNo: e.target.value })} />
                            <input aria-label="Revision" placeholder="Rev" className={`${fieldCls} max-w-16`} value={f('revision')} onChange={(e) => setForm({ ...form, revision: e.target.value })} />
                          </div>
                          <div className="flex gap-1">
                            <select aria-label="Read from" className={fieldCls} value={f('readFrom')} onChange={(e) => setForm({ ...form, readFrom: e.target.value })}>
                              <option value="NOTE">General note</option><option value="DIMENSION">Dimension</option><option value="TITLE_BLOCK">Title block</option>
                            </select>
                            <select aria-label="Status" className={fieldCls} value={f('status')} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                              <option value="CONFIRMED">Confirmed</option><option value="TO_CONFIRM">To confirm</option><option value="NONE">No tolerance in drawing</option>
                            </select>
                          </div>
                          <label className="text-xs"><input type="checkbox" checked={form.appliesToLength !== false} onChange={(e) => setForm({ ...form, appliesToLength: e.target.checked })} /> Applies to the overall length (untick: holes from both ends / fit-up limit)</label>
                          <input aria-label="Note" placeholder="Note (optional)" className={fieldCls} value={f('note')} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                          <FormError error={error} />
                          <div className="flex gap-1">
                            <Button size="sm" disabled={busy} onClick={() => void save(r)}>Save</Button>
                            <Button size="sm" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
