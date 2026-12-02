'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { addLaneOverrideAction, endLaneOverrideAction, freightReviewDataAction, reviewAbnormalFreightAction } from '@/app/actions/freightReview';
import type { AbnormalRow, DocketFreightChange, LaneOverrideRow } from '../server/freightReview';
import { FREIGHT_CHANGED_TEXT } from '@/lib/freight/review';
import { Badge, card, inr, td, th } from './shared';

type Data = { abnormal: AbnormalRow[]; overrides: LaneOverrideRow[]; changed: DocketFreightChange[] };
const fmt = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
const field = 'rounded border border-slate-300 px-2 py-1 text-xs';

/** Freight Master review (Puja 01-12-2026): abnormal freight, Admin lane overrides, dockets to re-cost. */
export function FreightReviewPage({ isAdmin }: { isAdmin: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showReviewed, setShowReviewed] = useState(false);
  const [form, setForm] = useState({ subject: '', value: '', reason: '', validFrom: '', validTill: '' });

  const load = useCallback(async () => {
    const r = await freightReviewDataAction();
    if (r.success) setData(r.data);
    else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>) => {
    setBusy(true);
    setError('');
    const r = await fn();
    setBusy(false);
    if (!r.success) setError(r.error ?? 'Failed');
    await load();
  };

  const decide = (key: string, decision: 'APPROVED' | 'REJECTED') => {
    const note = window.prompt(decision === 'APPROVED' ? 'Approve: use this trip in the lane rate – remark (e.g. confirmed with logistics)' : 'Reject: keep it excluded – remark');
    if (!note) return;
    void run(() => reviewAbnormalFreightAction(key, decision, note));
  };

  if (!data) return <div className="p-4 text-sm text-slate-700">{error || 'Loading…'}</div>;
  const abnormal = data.abnormal.filter((a) => showReviewed || !a.decision);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Freight Master Review</h1>
        <p className="text-xs text-slate-700">
          Lanes are derived from the FREIGHT HISTORY RECORD (trucks only). Trips outside 0.5x–2x the lane median are not used until reviewed; an Admin override (reason + valid till) wins until it
          expires; open dockets whose freight rate changed are listed to re-cost.
        </p>
        {error && <p className="mt-1 text-xs font-semibold text-rose-700">{error}</p>}
      </div>

      <section className={`${card} p-0`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {FREIGHT_CHANGED_TEXT} – open dockets ({data.changed.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] border-collapse">
            <thead>
              <tr>
                <th className={th}>Docket</th>
                <th className={th}>Item</th>
                <th className={th}>Costed on</th>
                <th className={th}>Rate (old → new)</th>
              </tr>
            </thead>
            <tbody>
              {data.changed.length === 0 && (
                <tr>
                  <td colSpan={4} className={`${td} text-center text-slate-600`}>
                    No open docket uses a changed freight rate.
                  </td>
                </tr>
              )}
              {data.changed.map((c) => (
                <tr key={c.costingId}>
                  <td className={td}>
                    <Link className="text-blue-800 hover:underline" href={`/costing/docket/${c.docketId}`}>
                      {c.docketNo ?? `#${c.docketId}`}
                    </Link>
                    <div className="text-[11px] text-slate-600">{c.partyName}</div>
                  </td>
                  <td className={td}>
                    <Link className="text-blue-800 hover:underline" href={`/costing/${c.itemId}`}>
                      {c.item ?? `Item #${c.itemId}`}
                    </Link>
                  </td>
                  <td className={td}>{fmt(c.quoteDate)}</td>
                  <td className={td}>
                    {c.changes.map((x) => (
                      <div key={`${x.kind}${x.subject}`}>
                        <span className="font-semibold">{x.subject}</span>: Rs {inr(x.oldRate, 0)} → {x.newRate === null ? 'no rate' : `Rs ${inr(x.newRate, 0)}`} {x.unit.replace('Rs/', '/')}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`${card} p-0`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
          <h2 className="text-sm font-semibold text-slate-900">Abnormal freight – excluded from the lane rate until approved ({data.abnormal.filter((a) => !a.decision).length} to review)</h2>
          <label className="flex items-center gap-1 text-xs text-slate-700">
            <input type="checkbox" checked={showReviewed} onChange={(e) => setShowReviewed(e.target.checked)} /> show reviewed
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] border-collapse">
            <thead>
              <tr>
                <th className={th}>Trip date</th>
                <th className={th}>Lane (state | truck MT)</th>
                <th className={th}>FO / truck</th>
                <th className={th}>To</th>
                <th className={`${th} text-right`}>Trip Rs</th>
                <th className={`${th} text-right`}>Lane median Rs</th>
                <th className={`${th} text-right`}>Deviation</th>
                <th className={th}>Review</th>
              </tr>
            </thead>
            <tbody>
              {abnormal.length === 0 && (
                <tr>
                  <td colSpan={8} className={`${td} text-center text-slate-600`}>
                    Nothing to review.
                  </td>
                </tr>
              )}
              {abnormal.map((a) => (
                <tr key={a.key}>
                  <td className={td}>{fmt(a.date)}</td>
                  <td className={td}>
                    {a.state.toUpperCase()}|{a.capacityMt}
                    <div className="text-[10px] text-slate-500">{a.vehicleType}</div>
                  </td>
                  <td className={td}>
                    {a.foNo ?? '–'}
                    <div className="text-[10px] text-slate-500">{a.truckNo}</div>
                  </td>
                  <td className={td}>
                    {a.toLoc ?? '–'} {a.toPin ? `(${a.toPin})` : ''}
                  </td>
                  <td className={`${td} text-right font-semibold`}>{inr(a.tripRate, 0)}</td>
                  <td className={`${td} text-right`}>{inr(a.laneMedian, 0)}</td>
                  <td className={`${td} text-right`}>
                    <Badge tone={a.deviationPct > 0 ? 'red' : 'amber'}>
                      {a.deviationPct > 0 ? '+' : ''}
                      {a.deviationPct}%
                    </Badge>
                  </td>
                  <td className={td}>
                    {a.decision ? (
                      <div className="text-[11px]">
                        <Badge tone={a.decision === 'APPROVED' ? 'green' : 'slate'}>{a.decision === 'APPROVED' ? 'Approved – used' : 'Rejected – excluded'}</Badge>
                        <div className="text-slate-600">
                          {a.note} · {a.decidedBy}
                        </div>
                      </div>
                    ) : (
                      <Badge tone="amber">To review</Badge>
                    )}
                    {isAdmin && (
                      <div className="mt-1 flex gap-2 text-[11px]">
                        <button type="button" disabled={busy} className="font-semibold text-emerald-800 hover:underline" onClick={() => decide(a.key, 'APPROVED')}>
                          Approve
                        </button>
                        <button type="button" disabled={busy} className="font-semibold text-rose-800 hover:underline" onClick={() => decide(a.key, 'REJECTED')}>
                          Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`${card} p-0`}>
        <div className="border-b border-slate-200 px-3 py-2">
          <h2 className="text-sm font-semibold text-slate-900">Admin lane overrides (expire automatically)</h2>
        </div>
        {isAdmin && (
          <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-3 text-xs">
            <input className={field} placeholder="Lane, e.g. BIHAR|16" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
            <input className={`${field} w-28`} placeholder="Rs per trip" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
            <input className={`${field} w-72`} placeholder="Reason (e.g. transporter quote 01-12)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            <label className="flex flex-col">
              Valid from
              <input type="date" className={field} value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} />
            </label>
            <label className="flex flex-col">
              Valid till
              <input type="date" className={field} value={form.validTill} onChange={(e) => setForm({ ...form, validTill: e.target.value })} />
            </label>
            <button
              type="button"
              disabled={busy}
              className="rounded bg-blue-700 px-3 py-1 font-semibold text-white disabled:opacity-50"
              onClick={() =>
                void run(async () => {
                  const r = await addLaneOverrideAction(form);
                  if (r.success) setForm({ subject: '', value: '', reason: '', validFrom: '', validTill: '' });
                  return r;
                })
              }
            >
              Add override
            </button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] border-collapse">
            <thead>
              <tr>
                <th className={th}>Lane</th>
                <th className={`${th} text-right`}>Override Rs/trip</th>
                <th className={`${th} text-right`}>Derived Rs/trip</th>
                <th className={th}>Reason</th>
                <th className={th}>Valid</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.overrides.length === 0 && (
                <tr>
                  <td colSpan={6} className={`${td} text-center text-slate-600`}>
                    No override.
                  </td>
                </tr>
              )}
              {data.overrides.map((o) => (
                <tr key={o.id}>
                  <td className={td}>{o.subject}</td>
                  <td className={`${td} text-right font-semibold`}>{inr(o.value, 0)}</td>
                  <td className={`${td} text-right`}>{o.derivedRate === null ? '–' : inr(o.derivedRate, 0)}</td>
                  <td className={td}>
                    {o.reason}
                    <div className="text-[10px] text-slate-500">{o.by}</div>
                  </td>
                  <td className={td}>
                    {fmt(o.validFrom)} – {fmt(o.validTill)}
                  </td>
                  <td className={td}>
                    <Badge tone={o.active ? 'green' : 'slate'}>{o.active ? 'Active' : 'Expired / not started'}</Badge>
                    {isAdmin && o.active && (
                      <button type="button" disabled={busy} className="ml-2 text-[11px] font-semibold text-rose-800 hover:underline" onClick={() => void run(() => endLaneOverrideAction(o.id))}>
                        End today
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
