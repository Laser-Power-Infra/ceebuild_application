'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Kpi } from '@/components/ServerTable';
import { drillHref } from '@/lib/ui/drill';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';
import { addRateContractAction, addVendorAliasAction, getVendorAction, saveVendorAction } from '@/app/actions/vendors';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { CONTRACT_PROCESSES, RATE_BASES, RATE_BASIS_UNIT } from '@/lib/vendor/contractor';
import { VENDOR_STATUSES, VENDOR_TYPES, VENDOR_TYPE_LABEL, type VendorDetail } from '../types';
import { ContractorPanels } from './ContractorPanels';
import { ApprovedSourcesPanel } from './ApprovedSourcesPanel';

const RC_PLACEHOLDER: Record<string, string> = {
  item: 'Item / work (e.g. Fabrication labour)',
  process: 'Process (contractors)',
  sectionKey: 'Section key (blank = all)',
  sizeFromMm: 'Size band from (mm)',
  sizeToMm: 'Size band to (mm)',
  rate: 'Rate',
  unit: 'Unit text (blank = from basis)',
  basis: 'Basis / note',
  remarks: 'Remarks',
};

const FIELDS: [keyof VendorDetail, string][] = [
  ['name', 'Legal name'],
  ['gstNo', 'GSTIN'],
  ['panNo', 'PAN'],
  ['state', 'State'],
  ['address', 'Address (registered)'],
  ['factoryAddress', 'Factory / works address'],
  ['contactPerson', 'Contact person'],
  ['mobile', 'Mobile'],
  ['whatsapp', 'WhatsApp number'],
  ['emailPo', 'E-mail(s) for PO'],
  ['emailQuality', 'E-mail(s) for quality issues'],
  ['itemsSupplied', 'Sections / items supplied'],
  ['paymentTerms', 'Payment terms'],
  ['tolPlusMinMm', 'Agreed tolerance from (+mm)'],
  ['tolPlusMaxMm', 'Agreed tolerance to (+mm)'],
  ['vendorRemarks', 'Remarks'],
  ['billCycle', 'Bill cycle (contractors: FORTNIGHTLY / MONTHLY)'],
  ['agreedDeductions', 'Agreed deductions (rejects, rework, scrap, advances, consumables)'],
];

/** Vendor detail / edit (Admin); others read-only, rates only with money.view. */
export function VendorDetailPage({ role, id }: { role: string; id: number | null }) {
  const isAdmin = isAdminRole(role);
  const router = useRouter();
  const [v, setV] = useState<Partial<VendorDetail> | null>(id === null ? { vendorTypes: ['RM_SUPPLIER'], vendorStatus: 'ACTIVE', aliases: [], rateContracts: [], notices: [] } : null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [alias, setAlias] = useState('');
  const [rc, setRc] = useState({ item: '', process: '', rateBasis: '', sectionKey: '', sizeFromMm: '', sizeToMm: '', rate: '', unit: '', basis: '', effectiveFrom: '', validTo: '', remarks: '' });
  const load = useCallback(async () => {
    if (id === null) return;
    const r = await getVendorAction(id);
    if (r.success) setV(r.data);
    else setError(r.error);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!v) return <FormError error={error || 'Loading…'} />;
  const set = (k: keyof VendorDetail, val: unknown) => setV((x) => ({ ...x, [k]: val }));
  const p = v.perf;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Link href="/admin/vendors" className="text-xs text-blue-700 underline">← Vendor master</Link>
        <h1 className="text-lg font-bold">{id === null ? 'New vendor' : `${v.vendorCode} · ${v.name}`}</h1>
        {v.vendorStatus === 'ON_HOLD' && <Badge tone="amber">On hold</Badge>}
      </div>
      {p && (
        <div className="flex flex-wrap gap-3">
          <Kpi label="Score" value={p.score ?? '–'} tone={p.score !== null && p.score < 60 ? 'red' : 'green'} />
          {/* Tile rule (Puja 06-12-2026): count / Rs tiles open their records; Back returns to this vendor. */}
          <Kpi label="Receipts" value={p.receipts} href={id ? drillHref('vendor-receipts', `/admin/vendors/${id}`, { vendor: id }) : undefined} />
          <Kpi label="With discrepancy" value={`${p.receiptsWithDiscrepancy}${p.discrepancyPct !== null ? ` (${p.discrepancyPct} %)` : ''}`} href={id ? drillHref('vendor-disc', `/admin/vendors/${id}`, { vendor: id }) : undefined} />
          <Kpi label="Lots rejected" value={p.lotsRejected} href={id ? drillHref('vendor-rejected', `/admin/vendors/${id}`, { vendor: id }) : undefined} />
          <Kpi label="Avg delay (days)" value={p.avgDelayDays ?? '–'} />
          {v.money && <Kpi label="Debit value (Rs)" value={p.debitValue ?? '–'} href={id ? drillHref('vendor-debit', `/admin/vendors/${id}`, { vendor: id }) : undefined} />}
          <Kpi label="Avg response (h)" value={p.avgResponseHours ?? '–'} />
        </div>
      )}
      <FormError error={error} />
      {msg && <p className="text-xs text-emerald-700">{msg}</p>}
      <Card title="Details">
        <form
          className="grid grid-cols-1 gap-3 md:grid-cols-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            setMsg('');
            const payload = Object.fromEntries([...FIELDS.map(([k]) => [k, v[k] ?? '']), ['vendorTypes', v.vendorTypes], ['vendorStatus', v.vendorStatus]]);
            if (!v.money) delete payload.paymentTerms;
            const r = await saveVendorAction(id, payload);
            if (!r.success) return setError(r.error);
            setMsg('Saved.');
            if (id === null) router.push(`/admin/vendors/${r.data.id}`);
            else await load();
          }}
        >
          {FIELDS.filter(([k]) => k !== 'paymentTerms' || v.money !== false).map(([k, label]) => (
            <div key={k} className={k === 'address' || k === 'factoryAddress' || k === 'itemsSupplied' ? 'md:col-span-3' : ''}>
              <label className={labelCls} htmlFor={`vd-${k}`}>{label}</label>
              <input
                id={`vd-${k}`}
                disabled={!isAdmin}
                className={fieldCls}
                value={String(v[k] ?? '')}
                placeholder={k === 'tolPlusMinMm' ? `default ${v.defaultTolMin ?? 20}` : k === 'tolPlusMaxMm' ? `default ${v.defaultTolMax ?? 30}` : ''}
                onChange={(e) => set(k, e.target.value)}
              />
            </div>
          ))}
          <div>
            <span className={labelCls}>Type</span>
            <div className="flex flex-wrap gap-2 text-xs">
              {VENDOR_TYPES.map((t) => (
                <label key={t} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={(v.vendorTypes ?? []).includes(t)}
                    onChange={(e) => set('vendorTypes', e.target.checked ? [...(v.vendorTypes ?? []), t] : (v.vendorTypes ?? []).filter((x) => x !== t))}
                  />
                  {VENDOR_TYPE_LABEL[t]}
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="vd-status">Status</label>
            <select id="vd-status" disabled={!isAdmin} className={fieldCls} value={v.vendorStatus ?? 'ACTIVE'} onChange={(e) => set('vendorStatus', e.target.value)}>
              {VENDOR_STATUSES.map((s) => (
                <option key={s} value={s}>{s === 'ON_HOLD' ? 'On hold' : 'Active'}</option>
              ))}
            </select>
          </div>
          {isAdmin && (
            <div className="flex items-end">
              <Button type="submit">{id === null ? 'Create vendor' : 'Save'}</Button>
            </div>
          )}
        </form>
      </Card>
      {id !== null && (
        <>
          <ApprovedSourcesPanel id={id} isAdmin={isAdmin} onError={setError} />
          <Card title="Old spellings (aliases – legacy data, old supplier names)">
            <div className="flex flex-wrap gap-1 text-xs">
              {(v.aliases ?? []).map((a) => (
                <Badge key={a}>{a}</Badge>
              ))}
            </div>
            {isAdmin && (
              <div className="mt-2 flex gap-2">
                <input aria-label="New alias" className={`${fieldCls} max-w-sm`} value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="Old spelling" />
                <Button variant="outline" onClick={async () => { const r = await addVendorAliasAction(id, alias); if (r.success) { setAlias(''); await load(); } else setError(r.error); }}>Add alias</Button>
              </div>
            )}
          </Card>
          {v.money && (
            <Card title="Rate contracts (effective dates)">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500">{['Item', 'Process', 'Section / size band', 'Rate', 'Basis', 'From', 'To', 'Remarks'].map((h) => <th key={h} className="px-1 font-semibold">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {(v.rateContracts ?? []).map((c) => (
                    <tr key={c.id} className="border-t border-slate-100">
                      <td className="px-1 py-0.5">{c.item}</td>
                      <td className="px-1">{c.process ?? ''}{c.rateBasis ? ` (per ${c.rateBasis.toLowerCase().replace('_', ' ')})` : ''}</td>
                      <td className="px-1">{c.sectionKey ?? 'all'}{c.sizeFromMm !== null || c.sizeToMm !== null ? ` · ${c.sizeFromMm ?? 0}–${c.sizeToMm ?? '∞'} mm` : ''}</td>
                      <td className="px-1">{c.rate} {c.unit}</td>
                      <td className="px-1">{c.basis ?? ''}</td>
                      <td className="px-1">{c.effectiveFrom}</td>
                      <td className="px-1">{c.validTo ?? 'open'}</td>
                      <td className="px-1">{c.remarks ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {isAdmin && (
                <form
                  className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const r = await addRateContractAction(id, rc);
                    if (r.success) {
                      setRc({ ...rc, item: '', rate: '', remarks: '' });
                      await load();
                    } else setError(r.error);
                  }}
                >
                  {(['item', 'process', 'sectionKey', 'sizeFromMm', 'sizeToMm', 'rate', 'unit', 'basis', 'effectiveFrom', 'validTo', 'remarks'] as const).map((k) => (
                    <input
                      key={k}
                      aria-label={k}
                      list={k === 'process' ? 'vd-processes' : undefined}
                      type={k === 'effectiveFrom' || k === 'validTo' ? 'date' : 'text'}
                      placeholder={RC_PLACEHOLDER[k] ?? k}
                      className={fieldCls}
                      value={rc[k]}
                      onChange={(e) => setRc({ ...rc, [k]: e.target.value })}
                    />
                  ))}
                  <datalist id="vd-processes">{CONTRACT_PROCESSES.map((p) => <option key={p} value={p} />)}</datalist>
                  <select aria-label="Rate unit" className={fieldCls} value={rc.rateBasis} onChange={(e) => setRc({ ...rc, rateBasis: e.target.value })}>
                    <option value="">Unit basis (contractors)</option>
                    {RATE_BASES.map((b) => <option key={b} value={b}>{RATE_BASIS_UNIT[b]}</option>)}
                  </select>
                  <Button type="submit" variant="outline">Add rate contract</Button>
                </form>
              )}
            </Card>
          )}
          {(v.vendorTypes ?? []).some((t) => t === 'FAB_CONTRACTOR' || t === 'JOB_WORKER') && (
            <ContractorPanels id={id} isAdmin={isAdmin} workers={v.workers ?? []} docs={v.complianceDocs ?? []} onChanged={load} onError={setError} />
          )}
          <Card title="Discrepancy notices">
            {(v.notices ?? []).length === 0 ? (
              <p className="text-sm text-slate-600">None.</p>
            ) : (
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500">{['Notice', 'Date', 'GRN', 'Decision', 'Status', 'Outcome', ...(v.money ? ['Debit Rs'] : [])].map((h) => <th key={h} className="px-1 font-semibold">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {(v.notices ?? []).map((n) => (
                    <tr key={n.id} className="border-t border-slate-100">
                      <td className="px-1 py-0.5">{n.noticeNo}</td>
                      <td className="px-1">{n.createdAt.slice(0, 10)}</td>
                      {/* The GRN opens its indent on the RM indent register – never the order page (Puja 11-12-2026, rule 240). */}
                      <td className="px-1">{n.indentNo ? <Link className="text-blue-700 underline" href={indentRegisterHref(n.indentNo)}>{n.receiptNo}</Link> : n.receiptNo}</td>
                      <td className="px-1">{n.decision}</td>
                      <td className="px-1">{n.status}</td>
                      <td className="px-1">{n.outcome ?? ''}</td>
                      {v.money && <td className="px-1 text-right">{n.debitAmount ?? ''}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <p className="text-[11px] text-slate-500">Source: {v.source ?? '–'}{v.partyTypes?.length ? ` · legacy roles: ${v.partyTypes.join(', ')}` : ''}</p>
        </>
      )}
    </div>
  );
}
