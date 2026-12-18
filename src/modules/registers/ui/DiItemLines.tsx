'use client';

import { Plus, Trash2 } from 'lucide-react';
import { fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';

// DI item lines (Puja 18-12-2026): description, unit and qty to dispatch, as printed on the DI (m, km, nos, kg, sets).

export interface DiLineRow {
  description: string;
  uom: string;
  qty: string;
}

const UNITS = ['NOS', 'SET', 'KG', 'MT', 'MTR', 'KM'];

export function DiItemLines({ rows, onChange }: { rows: DiLineRow[]; onChange: (r: DiLineRow[]) => void }) {
  const set = (i: number, patch: Partial<DiLineRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div>
      <p className={labelCls}>Items on the DI (qty to dispatch now)</p>
      <datalist id="di-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      <div className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-6 text-right text-xs text-slate-500">{i + 1}</span>
            <input aria-label={`Item, line ${i + 1}`} placeholder="Item description" className={fieldCls} value={r.description} onChange={(e) => set(i, { description: e.target.value })} />
            <input aria-label={`Unit, line ${i + 1}`} placeholder="Unit" list="di-units" className={`${fieldCls} w-24`} value={r.uom} onChange={(e) => set(i, { uom: e.target.value })} />
            <input aria-label={`Qty, line ${i + 1}`} placeholder="Qty" inputMode="decimal" className={`${fieldCls} w-28`} value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} />
            <button type="button" aria-label={`Remove line ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => onChange(rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ description: '', uom: '', qty: '' }])}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => onChange([...rows, { description: '', uom: '', qty: '' }])}>
        <Plus /> Add item
      </Button>
    </div>
  );
}
