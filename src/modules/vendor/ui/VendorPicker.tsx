'use client';

import { useEffect, useMemo, useState } from 'react';
import { fieldCls } from '@/components/Modal';
import { vendorOptionsAction } from '@/app/actions/vendors';
import type { VendorOption } from '../types';

/**
 * Vendor picker (Puja 01-12-2026): PO, GRN, job work and galvanising entries pick the vendor from the
 * vendor master – no free text. Old spellings are found through the aliases. Shows the performance
 * score next to the name; vendors ON HOLD are marked.
 */
export function VendorPicker({
  id,
  value,
  onChange,
  types,
  required,
  hint,
}: {
  id: string;
  value: number | null;
  onChange: (id: number | null, v: VendorOption | null) => void;
  types?: string[];
  required?: boolean;
  /** Free-text name of an old entry, used to pre-select by alias. */
  hint?: string | null;
}) {
  const [opts, setOpts] = useState<VendorOption[] | null>(null);
  const [q, setQ] = useState('');
  const typesKey = (types ?? []).join(',');
  useEffect(() => {
    void vendorOptionsAction(typesKey ? typesKey.split(',') : undefined).then((r) => setOpts(r.success ? r.data : []));
  }, [typesKey]);
  useEffect(() => {
    if (!opts || value || !hint) return;
    const h = hint.trim().toUpperCase();
    const m = opts.find((o) => o.name.toUpperCase() === h || o.aliases.some((a) => a.toUpperCase() === h));
    if (m) onChange(m.id, m);
  }, [opts, value, hint, onChange]);
  const shown = useMemo(() => {
    const s = q.trim().toUpperCase();
    if (!opts) return [];
    return s ? opts.filter((o) => o.id === value || o.name.toUpperCase().includes(s) || (o.code ?? '').includes(s) || o.aliases.some((a) => a.toUpperCase().includes(s))) : opts;
  }, [opts, q, value]);
  if (opts === null) return <select id={id} className={fieldCls} disabled><option>Loading vendors…</option></select>;
  return (
    <div className="flex flex-col gap-1">
      {opts.length > 8 && <input aria-label="Search vendor" placeholder="Search name / old spelling / code" className={`${fieldCls} text-xs`} value={q} onChange={(e) => setQ(e.target.value)} />}
      <select
        id={id}
        required={required}
        className={fieldCls}
        value={value ?? ''}
        onChange={(e) => {
          const v = opts.find((o) => o.id === Number(e.target.value)) ?? null;
          onChange(v?.id ?? null, v);
        }}
      >
        <option value="">{opts.length ? 'Choose vendor…' : 'No vendor of this type in the master'}</option>
        {shown.map((o) => (
          <option key={o.id} value={o.id}>
            {o.code} · {o.name}
            {o.status === 'ON_HOLD' ? ' (ON HOLD)' : ''}
            {o.score !== null ? ` – score ${o.score}` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}
