'use client';

import { useEffect, useState } from 'react';
import { labourOptionsAction } from '@/app/actions/production';
import { LABOUR_LABELS, type LabourBy } from '@/lib/planning/entryDetails';

// In-house / contractor labour on every production entry (user 05-12-2026: "against each production entry two
// options to be given: production done by in-house labour or the contractor labour"). Required on the entry
// screens; the contractor list = active party master rows of vendor type FAB_CONTRACTOR (only one = chosen by itself).

export type LabourValue = { labourBy: LabourBy | ''; contractorPartyId: string };
export const EMPTY_LABOUR: LabourValue = { labourBy: '', contractorPartyId: '' };

/** Message when the choice is missing (screens check before saving); null = OK. */
export const labourMissing = (v: LabourValue) => (v.labourBy ? null : 'Choose who did the work: In-house labour or Contractor labour.');

export function LabourPicker({ value, onChange, big = false, idPrefix = 'lab' }: { value: LabourValue; onChange: (v: LabourValue) => void; big?: boolean; idPrefix?: string }) {
  const [contractors, setContractors] = useState<{ id: number; name: string }[] | null>(null);
  // No contractor from 1 Dec 2026 (Puja 20-12-2026: "totally in-house labour and operators"): in-house is chosen by
  // itself; the contractor choice stays only behind "old entry" for back-entries of work done before 1 Dec 2026.
  const [old, setOld] = useState(value.labourBy === 'CONTRACTOR');
  useEffect(() => {
    if (!value.labourBy) onChange({ labourBy: 'INHOUSE', contractorPartyId: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.labourBy]);
  useEffect(() => {
    if (old) void labourOptionsAction().then((r) => setContractors(r.success ? r.data : []));
  }, [old]);
  const h = big ? 'h-12 text-sm' : 'h-9 text-sm';
  if (!old)
    return (
      <div className="text-sm text-slate-700">
        <span className="font-semibold">Production done by:</span> In-house labour{' '}
        <button type="button" className="ml-2 text-xs text-slate-500 underline" onClick={() => setOld(true)}>
          old entry (before 1 Dec 2026)?
        </button>
      </div>
    );
  return (
    <div>
      <span className="mb-1 block text-sm font-semibold text-slate-700">Production done by <span className="text-red-600">*</span></span>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Production done by">
        {(['INHOUSE', 'CONTRACTOR'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={value.labourBy === k}
            onClick={() => onChange({ labourBy: k, contractorPartyId: k === 'CONTRACTOR' ? value.contractorPartyId || (contractors?.length === 1 ? String(contractors[0].id) : '') : '' })}
            className={`${h} rounded-lg border px-2 font-semibold ${value.labourBy === k ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
          >
            {LABOUR_LABELS[k]}
          </button>
        ))}
      </div>
      {value.labourBy === 'CONTRACTOR' && contractors !== null && (
        contractors.length ? (
          <select id={`${idPrefix}-contractor`} aria-label="Contractor" className={`mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 ${h}`} value={value.contractorPartyId} onChange={(e) => onChange({ ...value, contractorPartyId: e.target.value })}>
            {contractors.length > 1 && <option value="">Contractor…</option>}
            {contractors.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        ) : (
          <p className="mt-1 text-xs text-amber-800">No active fabrication contractor in the party master (vendor type Fabrication contractor) – add one in Vendor Master.</p>
        )
      )}
    </div>
  );
}
