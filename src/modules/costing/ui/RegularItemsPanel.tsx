'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { regularItemsAction, saveRegularItemAction } from '@/app/actions/costing';
import { Badge, card, td, th } from './shared';

// Puja 25-12-2026: regular non-kg items – monthly rate enquiry to their regular suppliers, replies update this master.
type Row = Extract<Awaited<ReturnType<typeof regularItemsAction>>, { success: true }>['data'][number];
const blank = { itemKey: '', label: '', spec: '', unit: 'no', rateKind: 'BOUGHT_OUT', suppliers: '' };

export function RegularItemsPanel({ isAdmin }: { isAdmin: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [f, setF] = useState(blank);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await regularItemsAction();
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const save = async () => {
    setBusy(true);
    setError('');
    const r = await saveRegularItemAction(f);
    setBusy(false);
    if (!r.success) setError(r.error);
    else {
      setF(blank);
      await load();
    }
  };
  const inp = 'h-8 rounded border border-slate-300 px-2 text-xs';
  return (
    <section id="regular-items" className={card}>
      <h2 className="mb-1 text-sm font-semibold">Regular items (non-kg) – monthly rate enquiry</h2>
      <p className="mb-2 text-xs text-slate-700">
        Rate older than {rows?.[0]?.maxDays ?? 30} days = asked again on the 1st of the month from the item&apos;s regular suppliers (mail via n8n, Laser mailbox). A reply passing the checks
        updates this master by itself (source + date); others go to Puja for approval.
      </p>
      <FormError error={error} />
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th className={th}>Item</th>
            <th className={th}>Unit</th>
            <th className={th}>Master</th>
            <th className={th}>Suppliers</th>
            <th className={th}>Last rate</th>
          </tr>
        </thead>
        <tbody>
          {(rows ?? []).map((r) => (
            <tr key={r.itemKey}>
              <td className={td}>
                {r.label} <span className="text-slate-500">({r.itemKey}){r.spec ? ` – ${r.spec}` : ''}</span>
              </td>
              <td className={td}>{r.unit}</td>
              <td className={td}>{r.rateKind}</td>
              <td className={td}>{r.suppliers.length ? r.suppliers.join(', ') : <Badge tone="amber">no supplier set</Badge>}</td>
              <td className={td}>
                {r.lastRate !== null ? `Rs ${r.lastRate} (${r.lastDate})` : '–'} {r.stale && <Badge tone="amber">stale</Badge>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {isAdmin && (
        <div className="mt-2 flex flex-wrap items-end gap-2 text-xs">
          <input className={inp} placeholder="Key (e.g. DANGER_PLATE)" value={f.itemKey} onChange={(e) => setF({ ...f, itemKey: e.target.value })} />
          <input className={inp} placeholder="Name" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
          <input className={inp} placeholder="Spec" value={f.spec} onChange={(e) => setF({ ...f, spec: e.target.value })} />
          <input className={`${inp} w-16`} placeholder="Unit" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
          <select className={inp} value={f.rateKind} onChange={(e) => setF({ ...f, rateKind: e.target.value })}>
            <option value="BOUGHT_OUT">BOUGHT_OUT</option>
            <option value="NB_RATE">NB_RATE</option>
          </select>
          <input className={`${inp} w-64`} placeholder="Suppliers (comma separated, as in vendor master)" value={f.suppliers} onChange={(e) => setF({ ...f, suppliers: e.target.value })} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>
            Save item
          </Button>
        </div>
      )}
    </section>
  );
}
