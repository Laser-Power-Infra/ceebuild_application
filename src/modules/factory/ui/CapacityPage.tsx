'use client';

import { useCallback, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { capacityBandsAction, deleteCapacityBandAction, proposeCapacityBandAction } from '@/app/actions/factory';

type Data = Extract<Awaited<ReturnType<typeof capacityBandsAction>>, { success: true }>['data'];
type Form = { machineId: string; sectionFamily: string; sizeFromMm: string; sizeToMm: string; thicknessMaxMm: string; capacityQty: string; capacityUnit: string; reason: string; replacesId?: number };

const STATUS: Record<string, string> = {
  ACTIVE: 'bg-emerald-100 text-emerald-700',
  PROPOSED: 'bg-amber-100 text-amber-800',
  REJECTED: 'bg-rose-100 text-rose-700',
  SUPERSEDED: 'bg-slate-100 text-slate-500',
};

/** Machine capacity by section band (spec 7B): Satya proposes, Puja approves (Approval Requests). */
export function CapacityPage({ role, initial }: { role: string; initial?: Awaited<ReturnType<typeof capacityBandsAction>> }) {
  const canPropose = can(role, 'production.edit');
  const canDelete = can(role, 'machines.edit');
  const [data, setData] = useState<Data | null>(okOr(initial, null));
  const [error, setError] = useState(errOf(initial));
  const [form, setForm] = useState<Form | null>(null);
  const [showOld, setShowOld] = useState(false);

  const load = useCallback(async () => {
    const r = await capacityBandsAction();
    if (!r.success) return setError(r.error);
    setData(r.data);
  }, []);
  useLoadEffect(load, initial);

  const submit = async () => {
    if (!form) return;
    const r = await proposeCapacityBandAction(form);
    if (!r.success) return setError(r.error);
    setForm(null);
    await load();
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Machine capacity by section band</h1>
          <p className="text-xs text-slate-500">Capacity per machine for a section family and size range (e.g. ISA 25–65 mm, t ≤ 8: 4 000 kg/shift). Production proposes; the change is applied only when Puja approves it under Approval Requests.</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show rejected / superseded</label>
          {canPropose && <Button type="button" size="sm" onClick={() => { setError(''); setForm({ machineId: '', sectionFamily: '', sizeFromMm: '', sizeToMm: '', thicknessMaxMm: '', capacityQty: '', capacityUnit: 'kg/shift', reason: '' }); }}>Propose band</Button>}
        </div>
      </div>
      <FormError error={error && !form ? error : ''} />
      {data?.machines.map((m) => {
        const bands = data.bands.filter((b) => b.machineId === m.id && (showOld || b.status === 'ACTIVE' || b.status === 'PROPOSED'));
        return (
          <section key={m.id} className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">{m.code} <span className="font-normal text-slate-500">· {m.name} · {m.operation}{m.capacity ? ` · machine master: ${m.capacity}` : ''}</span></h2>
            </div>
            {bands.length === 0 ? (
              <p className="text-xs text-slate-500">No section bands yet.</p>
            ) : (
              <table className="min-w-full text-xs">
                <thead className="text-left text-slate-500"><tr>{['Band', 'Capacity', 'Status', 'Proposed', 'Approved', 'Basis', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
                <tbody>
                  {bands.map((b) => (
                    <tr key={b.id} className="border-t border-slate-100">
                      <td className="px-2 py-1 font-semibold">{b.band}</td>
                      <td className="px-2 py-1">{b.capacityQty} {b.capacityUnit}</td>
                      <td className="px-2 py-1"><span className={`rounded px-1.5 py-0.5 font-bold ${STATUS[b.status] ?? ''}`}>{b.status === 'PROPOSED' ? 'Awaiting Puja' : b.status}</span></td>
                      <td className="px-2 py-1">{b.proposedByName} · {b.proposedAt.slice(0, 10)}</td>
                      <td className="px-2 py-1">{b.approvedByName ? `${b.approvedByName} · ${b.approvedAt?.slice(0, 10)}` : '–'}</td>
                      <td className="px-2 py-1">{b.remarks}</td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        {canPropose && b.status === 'ACTIVE' && (
                          <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={() => { setError(''); setForm({ machineId: String(m.id), sectionFamily: b.sectionFamily, sizeFromMm: b.sizeFromMm?.toString() ?? '', sizeToMm: b.sizeToMm?.toString() ?? '', thicknessMaxMm: b.thicknessMaxMm?.toString() ?? '', capacityQty: String(b.capacityQty), capacityUnit: b.capacityUnit, reason: '', replacesId: b.id }); }}>Propose change</button>
                        )}
                        {canDelete && b.status === 'ACTIVE' && (
                          <button type="button" className="text-rose-700 hover:underline" onClick={async () => { if (!confirm('Remove this band?')) return; const r = await deleteCapacityBandAction(b.id); if (!r.success) setError(r.error); await load(); }}>Remove</button>
                        )}
                        {b.status === 'PROPOSED' && b.approvalRequestId && <a className="text-blue-700 hover:underline" href="/production/approval-requests">Request #{b.approvalRequestId}</a>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}

      {form && data && (
        <Modal title={form.replacesId ? 'Propose capacity change' : 'Propose capacity band'} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2"><span className={labelCls}>Machine</span>
              <select className={fieldCls} disabled={!!form.replacesId} value={form.machineId} onChange={(e) => setForm({ ...form, machineId: e.target.value })}>
                <option value="">Choose…</option>
                {data.machines.map((m) => <option key={m.id} value={m.id}>{m.code} – {m.name}</option>)}
              </select>
            </label>
            <label><span className={labelCls}>Section family</span><input className={fieldCls} placeholder="ISA / ISMC / FLAT / ALL" value={form.sectionFamily} onChange={(e) => setForm({ ...form, sectionFamily: e.target.value })} /></label>
            <label><span className={labelCls}>Max thickness (mm)</span><input inputMode="decimal" className={fieldCls} value={form.thicknessMaxMm} onChange={(e) => setForm({ ...form, thicknessMaxMm: e.target.value })} /></label>
            <label><span className={labelCls}>Size from (mm)</span><input inputMode="decimal" className={fieldCls} value={form.sizeFromMm} onChange={(e) => setForm({ ...form, sizeFromMm: e.target.value })} /></label>
            <label><span className={labelCls}>Size to (mm)</span><input inputMode="decimal" className={fieldCls} value={form.sizeToMm} onChange={(e) => setForm({ ...form, sizeToMm: e.target.value })} /></label>
            <label><span className={labelCls}>Capacity</span><input inputMode="decimal" className={fieldCls} value={form.capacityQty} onChange={(e) => setForm({ ...form, capacityQty: e.target.value })} /></label>
            <label><span className={labelCls}>Unit</span><input className={fieldCls} value={form.capacityUnit} onChange={(e) => setForm({ ...form, capacityUnit: e.target.value })} /></label>
            <label className="col-span-2"><span className={labelCls}>Basis / reason (for Puja)</span><input className={fieldCls} maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancel</Button>
            <Button type="button" onClick={() => void submit()}>Send for approval</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
