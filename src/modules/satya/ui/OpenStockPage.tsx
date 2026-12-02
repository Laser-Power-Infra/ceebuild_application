'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { addCutPieceAction, requestAllocationAction, verifyCutPieceAction } from '@/app/actions/satya';
import type { OpenStockData } from '../types';

const kgf = (kg: number | null) => (kg === null ? '–' : `${Math.round(kg).toLocaleString('en-IN')} kg`);

/** Open stock for immediate start (spec 7D): matches, Puja's approval per order, unassigned cut pieces. */
export function OpenStockPage({ data, canEdit }: { data: OpenStockData; canEdit: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [f, setF] = useState<Record<string, string>>({});
  const orders = [...new Set(data.allocations.map((a) => a.orderId))];
  return (
    <div className="space-y-4">
      {(msg || error) && <div className={`rounded-lg px-3 py-2 text-sm font-semibold ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}`}>{error || msg}</div>}
      <Card title={`Can start now from stock – ${data.summary.mt} MT across ${data.summary.orders} order(s)`}>
        <p className="mb-2 text-xs text-slate-500">
          Free uncut bars, usable offcuts and unassigned cut pieces matched to open orders&apos; uncovered BOM pieces: same section / grade, length ≥ cut + allowance, best fit, common part codes first, order
          priority. Re-computed on every visit (after inward, new orders, BOM revisions, production entries). Puja approves once per order; the bars are then reserved (Uncut assigned) and the RM indent is netted (&quot;From stock&quot;).
        </p>
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
              {['Order', 'Mark', 'Part code', 'Cut length', 'Pcs', 'Kg', 'From', 'Bars', 'Traceability', ''].map((h) => (
                <th key={h} className="px-2 py-1">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map((oid) =>
              data.allocations
                .filter((a) => a.orderId === oid)
                .map((a, i, list) => (
                  <tr key={`${oid}-${i}`} className="border-b border-slate-100 align-top">
                    <td className="px-2 py-1 font-semibold">{i === 0 ? a.poNumber : ''}</td>
                    <td className="px-2 py-1">{a.markNo}</td>
                    <td className="px-2 py-1">{a.partCode ?? '–'}</td>
                    <td className="px-2 py-1">{a.cutLengthMm} mm</td>
                    <td className="px-2 py-1 text-right">{a.pcs}</td>
                    <td className="px-2 py-1 text-right">{kgf(a.kg)}</td>
                    <td className="px-2 py-1 text-xs">{a.sourceLabel}</td>
                    <td className="px-2 py-1 text-right">{a.bars}</td>
                    <td className="px-2 py-1 text-xs">
                      {a.grade ?? 'grade –'}
                      {a.heatNo ? ` · heat ${a.heatNo}` : ''}
                      {a.nablOpen && <div><Badge tone="amber">NABL TEST TO BE ARRANGED</Badge></div>}
                      {a.verificationPending && <div><Badge tone="amber">physical verification pending</Badge></div>}
                    </td>
                    <td className="px-2 py-1">
                      {i === 0 && canEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            setError('');
                            const r = await requestAllocationAction(oid, '');
                            if (!r.success) return setError(r.error);
                            setMsg(`${a.poNumber}: ${r.data.lines} line(s), ${r.data.pcs} pcs / ${r.data.kg} kg sent to Puja (request #${r.data.requestId}).`);
                            router.refresh();
                          }}
                        >
                          Ask Puja ({list.length})
                        </Button>
                      )}
                    </td>
                  </tr>
                )),
            )}
            {!orders.length && (
              <tr>
                <td colSpan={10} className="px-2 py-6 text-center text-slate-500">No open stock matches an uncovered BOM piece now.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Card title="Allocations waiting / approved">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
              {['Order', 'Mark', 'Pcs', 'Kg', 'From', 'Status', 'Flags'].map((h) => (
                <th key={h} className="px-2 py-1">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.pending.map((p) => (
              <tr key={p.id} className="border-b border-slate-100">
                <td className="px-2 py-1">{p.poNumber}</td>
                <td className="px-2 py-1">{p.markNo}</td>
                <td className="px-2 py-1 text-right">{p.pcs}</td>
                <td className="px-2 py-1 text-right">{kgf(p.kg)}</td>
                <td className="px-2 py-1 text-xs">
                  {p.sourceKind.toLowerCase().replace('_', ' ')} {p.sourceLengthMm} mm × {p.bars}
                </td>
                <td className="px-2 py-1">
                  <Badge tone={p.status === 'APPROVED' ? 'green' : 'amber'}>{p.status === 'PENDING' ? `waiting for Puja (#${p.requestId ?? '–'})` : 'approved – From stock'}</Badge>
                </td>
                <td className="px-2 py-1 text-xs">
                  {p.grade ?? ''} {p.heatNo ? `heat ${p.heatNo}` : ''} {p.nablOpen ? 'NABL to be arranged' : ''} {p.verificationPending ? '· physical verification pending' : ''}
                </td>
              </tr>
            ))}
            {!data.pending.length && (
              <tr>
                <td colSpan={7} className="px-2 py-4 text-center text-slate-500">None.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Card title="Unassigned cut pieces (Cut not assigned)">
        {canEdit && (
          <form
            className="mb-3 grid gap-2 md:grid-cols-8"
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              const r = await addCutPieceAction(f);
              if (!r.success) return setError(r.error);
              setMsg(`Cut piece row #${r.data.id} added (physical verification pending).`);
              setF({});
              router.refresh();
            }}
          >
            {[
              ['sectionKey', 'Section key'],
              ['lengthMm', 'Length mm'],
              ['pcs', 'Pcs'],
              ['partCode', 'Part code'],
              ['markNo', 'Mark (if marked)'],
              ['heatNo', 'Heat no.'],
              ['location', 'Location'],
            ].map(([k, l]) => (
              <div key={k}>
                <label className={labelCls}>{l}</label>
                <input className={fieldCls} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              </div>
            ))}
            <div className="flex items-end">
              <Button type="submit" size="sm">Add</Button>
            </div>
          </form>
        )}
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
              {['#', 'Section', 'Length', 'Pcs', 'Part code', 'Mark', 'Traceability', ''].map((h) => (
                <th key={h} className="px-2 py-1">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.cutPieces.map((c) => (
              <tr key={c.id} className="border-b border-slate-100">
                <td className="px-2 py-1">{c.id}</td>
                <td className="px-2 py-1">{c.section}</td>
                <td className="px-2 py-1">{c.lengthMm} mm</td>
                <td className="px-2 py-1 text-right">{c.pcs}</td>
                <td className="px-2 py-1">{c.partCode ?? '–'}</td>
                <td className="px-2 py-1">{c.markNo ?? '–'}</td>
                <td className="px-2 py-1 text-xs">
                  {c.grade ?? ''} {c.heatNo ? `heat ${c.heatNo}` : ''} {c.nablOpen ? 'NABL to be arranged' : ''} {c.location ? `@ ${c.location}` : ''}
                </td>
                <td className="px-2 py-1">
                  {c.verificationPending ? (
                    canEdit ? (
                      <button
                        type="button"
                        className="text-xs text-blue-700 underline"
                        onClick={async () => {
                          const r = await verifyCutPieceAction(c.id);
                          if (!r.success) setError(r.error);
                          else router.refresh();
                        }}
                      >
                        Mark physically verified
                      </button>
                    ) : (
                      <Badge tone="amber">verification pending</Badge>
                    )
                  ) : (
                    <Badge tone="green">verified</Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <FormError error={error} />
    </div>
  );
}

/** Home tile: "Can start now from stock – X MT across N orders". */
export function StartNowTile({ summary }: { summary: { mt: number; orders: number } | null }) {
  if (!summary || summary.orders === 0) return null;
  return (
    <a href="/production/open-stock" className="mx-4 mt-4 flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 hover:bg-emerald-100">
      Can start now from stock – {summary.mt} MT across {summary.orders} order{summary.orders === 1 ? '' : 's'}
      <span className="text-xs font-normal text-emerald-700">(Puja approves the allocation once per order) →</span>
    </a>
  );
}
