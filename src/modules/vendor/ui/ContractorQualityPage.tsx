'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useState } from 'react';
import { fmtNum } from '@/components/ServerTable';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { can } from '@/lib/auth/permissions';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { addScrapEntryAction, contractorQualityAction, deleteScrapEntryAction, setAllowedPctAction, setReworkContractorAction } from '@/app/actions/contractorQuality';
import type { contractorQualityReport } from '../server/contractorQuality';

type Data = Awaited<ReturnType<typeof contractorQualityReport>>;
const pct = (n: number | null) => (n === null ? '–' : `${fmtNum(n, 2)} %`);

/** Contractor quality: scrap / rejection allowed vs actual (D29), rework count / kg, rework -> contractor. */
export function ContractorQualityPage({ role }: { role: string }) {
  const canEdit = can(role, 'orders.edit');
  const isAdmin = isAdminRole(role);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const blank = { partyId: '', periodFrom: '', periodTo: '', poNumber: '', inputKg: '', scrapKg: '', rejectionKg: '', source: '', remarks: '' };
  const [f, setF] = useState(blank);
  const [allowed, setAllowed] = useState<Record<number, { s: string; r: string }>>({});

  const load = useCallback(async () => {
    const r = await contractorQualityAction(from || null, to || null);
    if (r.success) setData(r.data);
    else setError(r.error);
  }, [from, to]);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (p: Promise<{ success: boolean; error?: string }>) => {
    const r = await p;
    if (!r.success) setError(r.error ?? 'Failed');
    else {
      setError('');
      await load();
    }
    return r.success;
  };

  if (!data) return error ? <FormError error={error} /> : <Skeleton className="h-64" />;
  const parties = data.rows;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Contractor quality – scrap, rejection, rework</h1>
        <p className="text-xs text-slate-500">
          Per fabrication contractor / job worker: scrap and rejection booked against the input kg, allowed % (vendor master; blank = D29 threshold {data.d29ThresholdPct ?? '–'} % for scrap) vs
          actual, and the rework orders he is responsible for. Data still pending from Samrat: past scrap / rejection contractor-wise (item 18) and contractor performance (item 20).
        </p>
      </div>
      <FormError error={error} />
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="font-semibold text-slate-700">From <input type="date" className={fieldCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="font-semibold text-slate-700">To <input type="date" className={fieldCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>

      <Card title="Summary per contractor">
        <SimpleTable
          head={['Contractor', 'Input kg', 'Scrap kg', 'Scrap %', 'Allowed scrap %', 'Rejection kg', 'Rejection %', 'Allowed rejection %', 'Rework orders', 'Rework kg', 'Flags']}
          align={['left', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'left']}
          empty="No fabrication contractor / job worker in the vendor master."
          rows={parties.map((p) => {
            const a = allowed[p.partyId];
            return [
              p.name,
              fmtNum(p.inputKg, 0),
              fmtNum(p.scrapKg, 0),
              <span key="s" className={p.scrapOver ? 'font-semibold text-rose-700' : ''}>{pct(p.scrapPct)}</span>,
              isAdmin ? (
                <input key="as" aria-label={`Allowed scrap % ${p.name}`} className="w-16 rounded border border-slate-300 px-1 text-right" placeholder={p.allowedScrapPct === null ? '%' : String(p.allowedScrapPct)} value={a?.s ?? ''} onChange={(e) => setAllowed({ ...allowed, [p.partyId]: { s: e.target.value, r: a?.r ?? '' } })} />
              ) : pct(p.allowedScrapPct),
              fmtNum(p.rejectionKg, 0),
              <span key="r" className={p.rejectionOver ? 'font-semibold text-rose-700' : ''}>{pct(p.rejectionPct)}</span>,
              isAdmin ? (
                <span key="ar" className="inline-flex gap-1">
                  <input aria-label={`Allowed rejection % ${p.name}`} className="w-16 rounded border border-slate-300 px-1 text-right" placeholder={p.allowedRejectionPct === null ? '%' : String(p.allowedRejectionPct)} value={a?.r ?? ''} onChange={(e) => setAllowed({ ...allowed, [p.partyId]: { s: a?.s ?? '', r: e.target.value } })} />
                  {a && (
                    <button type="button" className="text-blue-700 underline" onClick={async () => { if (await run(setAllowedPctAction(p.partyId, { allowedScrapPct: a.s || (p.allowedScrapPct ?? ''), allowedRejectionPct: a.r || (p.allowedRejectionPct ?? '') }))) { const n = { ...allowed }; delete n[p.partyId]; setAllowed(n); } }}>Save</button>
                  )}
                </span>
              ) : pct(p.allowedRejectionPct),
              p.reworkCount,
              fmtNum(p.reworkKg, 0),
              <span key="f">{p.flags.map((x) => <Badge key={x} tone={/>/.test(x) ? 'red' : 'amber'}>{x}</Badge>)}</span>,
            ];
          })}
        />
      </Card>

      <Card title="Scrap / rejection booked">
        {canEdit && (
          <form
            className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-9"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(addScrapEntryAction(f))) setF({ ...blank, partyId: f.partyId });
            }}
          >
            <select aria-label="Contractor" className={fieldCls} value={f.partyId} onChange={(e) => setF({ ...f, partyId: e.target.value })}>
              <option value="">Contractor…</option>
              {parties.map((p) => <option key={p.partyId} value={p.partyId}>{p.name}</option>)}
            </select>
            <input aria-label="Period from" type="date" className={fieldCls} value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} />
            <input aria-label="Period to" type="date" className={fieldCls} value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} />
            <input aria-label="PO" className={fieldCls} placeholder="PO (optional)" value={f.poNumber} onChange={(e) => setF({ ...f, poNumber: e.target.value })} />
            <input aria-label="Input kg" className={fieldCls} placeholder="Input kg" value={f.inputKg} onChange={(e) => setF({ ...f, inputKg: e.target.value })} />
            <input aria-label="Scrap kg" className={fieldCls} placeholder="Scrap kg" value={f.scrapKg} onChange={(e) => setF({ ...f, scrapKg: e.target.value })} />
            <input aria-label="Rejection kg" className={fieldCls} placeholder="Rejection kg" value={f.rejectionKg} onChange={(e) => setF({ ...f, rejectionKg: e.target.value })} />
            <input aria-label="Remarks" className={fieldCls} placeholder="Source / remarks" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
            <Button type="submit">Add</Button>
          </form>
        )}
        <SimpleTable
          head={['Contractor', 'From', 'To', 'PO', 'Input kg', 'Scrap kg', 'Rejection kg', 'Remarks', 'By', '']}
          align={['left', 'left', 'left', 'left', 'right', 'right', 'right', 'left', 'left', 'left']}
          empty="Nothing booked yet."
          rows={data.entries.map((e) => [
            e.party, e.periodFrom, e.periodTo, e.poNumber ?? '', fmtNum(e.inputKg, 0), fmtNum(e.scrapKg, 0), fmtNum(e.rejectionKg, 0), e.remarks ?? '', e.createdByName ?? '',
            isAdmin ? <button key="d" type="button" className="text-rose-700 underline" onClick={() => { if (confirm('Delete this entry?')) void run(deleteScrapEntryAction(e.id)); }}>Delete</button> : '',
          ])}
        />
      </Card>

      <Card title="Rework orders – responsible contractor">
        <SimpleTable
          head={['Rework no.', 'Parent PO', 'Reason', 'Status', 'Kg', 'Job worker (typed)', 'Responsible contractor']}
          align={['left', 'left', 'left', 'left', 'right', 'left', 'left']}
          empty="No rework orders."
          rows={data.reworks.map((r) => [
            r.reworkNo, r.parentPo, r.reason, r.status, r.totalWtKg === null ? '–' : fmtNum(r.totalWtKg, 0), r.jobWorker ?? '',
            canEdit ? (
              <select key="c" aria-label={`Contractor of ${r.reworkNo}`} className={fieldCls} value={r.contractorPartyId ?? ''} onChange={(e) => void run(setReworkContractorAction(r.id, e.target.value))}>
                <option value="">— not set —</option>
                {data.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            ) : (data.contractors.find((c) => c.id === r.contractorPartyId)?.name ?? '–'),
          ])}
        />
        {data.contractors.length === 0 && <p className="mt-2 text-xs text-amber-700">No vendor with type &quot;Fabrication contractor&quot; yet – add the contractors in the Vendor Master.</p>}
      </Card>
    </div>
  );
}
