'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { requestReassignAction, runInspectionTriggersAction, setVehicleLoadAction } from '@/app/actions/satya';
import type { StockGroup, TreeNode } from '@/lib/satya/stock';
import type { SectionListRow, SummaryData } from '../types';

const mt = (kg: number) => `${(kg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} MT`;
const kgf = (kg: number) => `${Math.round(kg).toLocaleString('en-IN')} kg`;
const lakh = (rs: number | null) => (rs === null ? null : `Rs ${(rs / 100000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L`);
const dt = (s: string) => new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

function Tile({ title, node, active, onClick, money, small }: { title: string; node: TreeNode; active?: boolean; onClick?: () => void; money: boolean; small?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-w-[150px] flex-col items-start rounded-xl border px-3 py-2 text-left transition ${active ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-500/20' : 'border-slate-200 bg-white hover:border-slate-400'} ${small ? 'min-w-[130px]' : ''}`}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{title}</span>
      <span className={`${small ? 'text-sm' : 'text-lg'} font-bold text-slate-900`}>{mt(node.kg)}</span>
      {money && node.valueRs !== null ? (
        <span className="text-[11px] text-slate-600">
          {lakh(node.valueRs)}
          {node.avgRsPerKg !== null ? ` · Rs ${node.avgRsPerKg}/kg` : ''}
        </span>
      ) : null}
    </button>
  );
}

const STATUS_TONE = (s: string) => (s.startsWith('Divertible') ? 'green' : s.startsWith('Locked') ? 'amber' : s.startsWith('Free') ? 'blue' : 'slate');

export function SummaryPage({ data }: { data: SummaryData }) {
  const router = useRouter();
  const [group, setGroup] = useState<StockGroup | null>(null);
  const [party, setParty] = useState<string | null>(null);
  const [mode, setMode] = useState<'ALL' | 'DIVERTIBLE' | 'LOCKED'>('ALL');
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [reassign, setReassign] = useState<SectionListRow | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const g = data.tree.groups.find((x) => x.key === group) ?? null;
  const p = g?.parties.find((x) => x.party === party) ?? null;

  const rows = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return data.rows.filter((r) => {
      if (group && r.group !== group) return false;
      if (party && r.party !== party) return false;
      if (mode === 'DIVERTIBLE' && r.divertibleKg <= 0) return false;
      if (mode === 'LOCKED' && r.lockedKg <= 0) return false;
      if (words.length) {
        const t = `${r.poNumber ?? ''} ${r.party ?? ''} ${r.markNo ?? ''} ${r.partCode ?? ''} ${r.section} ${r.lengthMm ?? ''} ${r.stage} ${r.status}`.toLowerCase();
        if (!words.every((w) => t.includes(w))) return false;
      }
      return true;
    });
  }, [data.rows, group, party, mode, q]);
  const cards = useMemo(() => {
    const a = rows.filter((r) => r.orderId !== null);
    return {
      assigned: a.reduce((s, r) => s + r.kg, 0),
      ready: rows.filter((r) => r.group === 'READY').reduce((s, r) => s + r.kg, 0),
      divertible: a.reduce((s, r) => s + r.divertibleKg, 0),
      locked: a.reduce((s, r) => s + r.lockedKg, 0),
    };
  }, [rows]);
  const shown = showAll ? rows : rows.slice(0, 100);

  const openOrder = (orderId: number) => router.push(`/production/stages?order=${orderId}`);

  return (
    <div className="space-y-4">
      {(msg || error) && <div className={`rounded-lg px-3 py-2 text-sm font-semibold ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}`}>{error || msg}</div>}
      {data.settingsPending.length > 0 && (
        <p className="text-xs text-amber-700">
          Interim settings pending Puja&apos;s confirmation: {data.settingsPending.join(' · ')}. &quot;Ready&quot; = {data.readyDefinition === 'GALVANISED' ? 'back from the galvaniser' : 'galvanised and post-galvanising checks passed'}
          {data.money ? `; stock valued at ${data.valuation === 'RM_RATE' ? 'RM purchase rate only' : 'RM rate + processing cost to date'}` : ''}.
        </p>
      )}

      {/* ---- tile tree */}
      <Card title="Stock">
        <div className="flex flex-col gap-3 overflow-x-auto">
          <div className="flex gap-3">
            <Tile title="Total stock" node={data.tree.total} money={data.money} active={!group} onClick={() => { setGroup(null); setParty(null); }} />
          </div>
          <div className="flex gap-2">
            {data.tree.groups.map((x) => (
              <Tile key={x.key} title={x.label} node={x} money={data.money} active={group === x.key} onClick={() => { setGroup(group === x.key ? null : x.key); setParty(null); }} />
            ))}
          </div>
          {g && g.perOrder && (
            <div className="flex flex-wrap gap-2 border-l-4 border-blue-200 pl-3">
              {g.parties.length === 0 && <span className="text-xs text-slate-500">Nothing in this group.</span>}
              {g.parties.map((x) => (
                <Tile
                  key={x.party}
                  small
                  title={x.party}
                  node={x}
                  money={data.money}
                  active={party === x.party}
                  onClick={() => (x.orders.length === 1 ? openOrder(x.orders[0].orderId) : setParty(party === x.party ? null : x.party))}
                />
              ))}
            </div>
          )}
          {p && (
            <div className="flex flex-wrap gap-2 border-l-4 border-emerald-200 pl-6">
              {p.orders.map((o) => (
                <Tile key={o.orderId} small title={o.poNumber} node={o} money={data.money} onClick={() => openOrder(o.orderId)} />
              ))}
            </div>
          )}
          {g && !g.perOrder && <p className="text-xs text-slate-500">Free stock and unassigned offcuts / cut pieces go straight to the section list below.</p>}
        </div>
      </Card>

      {/* ---- section list */}
      <Card
        title={`Section list${group ? ` – ${g?.label}` : ''}${party ? ` – ${party}` : ''}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'DIVERTIBLE', 'LOCKED'] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-full px-3 py-1 text-xs font-semibold ${mode === m ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {m === 'ALL' ? 'All' : m === 'DIVERTIBLE' ? 'Divertible' : 'Locked'}
              </button>
            ))}
            <input className={`${fieldCls} w-56 py-1`} placeholder="Search order, mark, part code, section" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        }
      >
        <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
          {[
            ['Assigned', cards.assigned, 'text-slate-900'],
            ['Ready', cards.ready, 'text-emerald-700'],
            ['Divertible', cards.divertible, 'text-blue-700'],
            ['Locked', cards.locked, 'text-amber-700'],
          ].map(([l, v, c]) => (
            <div key={l as string} className="rounded-lg border border-slate-200 px-3 py-2">
              <div className="text-[11px] font-semibold uppercase text-slate-500">{l as string}</div>
              <div className={`text-base font-bold ${c as string}`}>{kgf(v as number)}</div>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                {['Order', 'Part code', 'Section · length', 'Pcs', 'Kg', 'Stage', 'Marking', 'Can go to', 'Status'].map((h) => (
                  <th key={h} className="px-2 py-1.5">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className="border-b border-slate-100 align-top">
                  <td className="px-2 py-1.5">
                    {r.orderId ? (
                      <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => openOrder(r.orderId!)}>{r.poNumber}</button>
                    ) : (
                      <span className="text-slate-500">Free</span>
                    )}
                    {r.markNo && <div className="text-[11px] text-slate-500">{r.markNo}</div>}
                  </td>
                  <td className="px-2 py-1.5">{r.partCode ?? '–'}</td>
                  <td className="px-2 py-1.5">
                    {r.section}
                    {r.lengthMm ? ` · ${r.lengthMm} mm` : ''}
                    {r.note && <div className="text-[11px] text-slate-500">{r.note}</div>}
                  </td>
                  <td className="px-2 py-1.5 text-right">{r.pcs || '–'}</td>
                  <td className="px-2 py-1.5 text-right">{Math.round(r.kg).toLocaleString('en-IN')}</td>
                  <td className="px-2 py-1.5">{r.stage}</td>
                  <td className="px-2 py-1.5">{r.marking}</td>
                  <td className="px-2 py-1.5 text-xs">{r.canGoTo.length ? r.canGoTo.map((t) => `${t.poNumber} ${t.markNo} (${t.openPcs})`).join(', ') : '–'}</td>
                  <td className="px-2 py-1.5">
                    <Badge tone={STATUS_TONE(r.status)}>{r.status}</Badge>
                    {data.canEdit && r.divertiblePcs > 0 && r.group === 'CUT_ASSIGNED' && (
                      <button type="button" className="ml-2 text-xs font-semibold text-blue-700 underline" onClick={() => setReassign(r)}>
                        Reassign
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={9} className="px-2 py-6 text-center text-slate-500">Nothing in this selection.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > 100 && (
          <button type="button" className="mt-2 text-xs font-semibold text-blue-700 underline" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show first 100' : `Show all ${rows.length} rows`}
          </button>
        )}
      </Card>

      {/* ---- progress */}
      <Card
        title="Order-wise progress"
        actions={
          data.canEdit ? (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                setError('');
                const r = await runInspectionTriggersAction();
                if (!r.success) return setError(r.error);
                setMsg(`Inspection trigger checked ${r.data.checked} orders: ${r.data.created} new notice(s), ${r.data.released} released, ${r.data.held} held.`);
                router.refresh();
              }}
            >
              Check inspection triggers
            </Button>
          ) : null
        }
      >
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                {['Order', 'Due', 'Progress', 'Total MT', 'Fabricated MT', 'Galvanised MT', 'Dispatched MT', 'Ready not offered', 'Vehicle load (MT)'].map((h) => (
                  <th key={h} className="px-2 py-1.5">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.progress.map((o) => (
                <tr key={o.orderId} className="border-b border-slate-100">
                  <td className="px-2 py-1.5">
                    <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => openOrder(o.orderId)}>{o.poNumber}</button>
                    <div className="text-[11px] text-slate-500">{o.party}</div>
                  </td>
                  <td className="px-2 py-1.5">{o.deliveryDue ?? '–'}</td>
                  <td className="px-2 py-1.5">
                    <div className="h-2 w-28 rounded bg-slate-100">
                      <div className="h-2 rounded bg-blue-600" style={{ width: `${o.progressPct}%` }} />
                    </div>
                    <span className="text-[11px] text-slate-600">{o.progressPct}% fabricated · {o.galvanisedPct}% galv · {o.dispatchedPct}% disp</span>
                  </td>
                  <td className="px-2 py-1.5 text-right">{o.totalMt}</td>
                  <td className="px-2 py-1.5 text-right">{o.fabricatedMt}</td>
                  <td className="px-2 py-1.5 text-right">{o.galvanisedMt}</td>
                  <td className="px-2 py-1.5 text-right">{o.dispatchedMt}</td>
                  <td className={`px-2 py-1.5 text-right ${o.readyNotOfferedMt >= o.vehicleMt ? 'font-bold text-emerald-700' : ''}`}>{o.readyNotOfferedMt}</td>
                  <td className="px-2 py-1.5">
                    {data.canEdit ? (
                      <input
                        className={`${fieldCls} w-20 py-1`}
                        defaultValue={o.vehicleOwn ? o.vehicleMt : ''}
                        placeholder={String(o.vehicleMt)}
                        onBlur={async (e) => {
                          const v = e.target.value;
                          if (v === (o.vehicleOwn ? String(o.vehicleMt) : '')) return;
                          const r = await setVehicleLoadAction(o.orderId, v);
                          if (!r.success) setError(r.error);
                          else setMsg(`${o.poNumber}: vehicle load ${v || 'default'} saved.`);
                        }}
                      />
                    ) : (
                      o.vehicleMt
                    )}
                  </td>
                </tr>
              ))}
              {!data.progress.length && (
                <tr>
                  <td colSpan={9} className="px-2 py-6 text-center text-slate-500">No open order with a validated BOM.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ---- execution plan log */}
      <Card title="Execution plan log (inspection notices, reassignments, from-stock allocations)">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                {['When', 'Order', 'Kind', 'Load', 'To', 'Status', 'Message'].map((h) => (
                  <th key={h} className="px-2 py-1.5">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.log.slice(0, 50).map((l) => (
                <tr key={l.id} className="border-b border-slate-100 align-top">
                  <td className="whitespace-nowrap px-2 py-1.5 text-xs">{dt(l.createdAt)}</td>
                  <td className="px-2 py-1.5">{l.poNumber ?? `#${l.orderId}`}</td>
                  <td className="px-2 py-1.5 text-xs">{l.kind.replace('_', ' ').toLowerCase()}</td>
                  <td className="px-2 py-1.5">{l.loadNo ?? '–'}</td>
                  <td className="px-2 py-1.5">{l.recipient ?? '–'}</td>
                  <td className="px-2 py-1.5">
                    <Badge tone={l.status === 'HELD' || l.status === 'REQUESTED' ? 'amber' : l.status === 'FAILED' || l.status === 'REJECTED' ? 'red' : 'green'}>{l.status.replace('_', ' ')}</Badge>
                  </td>
                  <td className="px-2 py-1.5 text-xs">
                    {l.message}
                    {l.reason && <div className="text-slate-500">{l.reason}</div>}
                  </td>
                </tr>
              ))}
              {!data.log.length && (
                <tr>
                  <td colSpan={7} className="px-2 py-6 text-center text-slate-500">Nothing logged yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {reassign && <ReassignModal row={reassign} onClose={() => setReassign(null)} onDone={(t) => { setReassign(null); setMsg(t); router.refresh(); }} />}
    </div>
  );
}

function ReassignModal({ row, onClose, onDone }: { row: SectionListRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [target, setTarget] = useState(row.canGoTo[0] ? `${row.canGoTo[0].orderId}|${row.canGoTo[0].markNo}` : '');
  const [pcs, setPcs] = useState(String(row.divertiblePcs));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Reassign ${row.markNo} (${row.partCode}) from ${row.poNumber}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const [toOrderId, toMarkNo] = target.split('|');
          setBusy(true);
          const r = await requestReassignAction({ fromOrderId: row.orderId, markNo: row.markNo, toOrderId: Number(toOrderId), toMarkNo, pcs: Number(pcs), reason });
          setBusy(false);
          if (!r.success) return setError(r.error);
          onDone(`Reassign request #${r.data.id} sent to Puja. The material stays with ${row.poNumber} until approved.`);
        }}
      >
        <div>
          <label className={labelCls}>Receiving order (same common part code)</label>
          <select className={fieldCls} value={target} onChange={(e) => setTarget(e.target.value)}>
            {row.canGoTo.map((t) => (
              <option key={`${t.orderId}|${t.markNo}`} value={`${t.orderId}|${t.markNo}`}>
                {t.poNumber} – {t.markNo} (needs {t.openPcs})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Pieces (divertible {row.divertiblePcs})</label>
          <input className={fieldCls} type="number" min={1} max={row.divertiblePcs} value={pcs} onChange={(e) => setPcs(e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>Reason (goes to Puja and the log)</label>
          <textarea className={fieldCls} rows={3} minLength={5} required value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <p className="text-xs text-slate-500">Marked pieces can go only to an order with the same mark no. Every reassignment needs Puja&apos;s approval.</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !target}>{busy ? 'Sending…' : 'Send to Puja'}</Button>
        </div>
      </form>
    </Modal>
  );
}
