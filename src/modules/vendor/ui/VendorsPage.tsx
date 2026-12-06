'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { TileFilterHead, useUrlFilter } from '@/components/hub/TileFilter';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { listVendorsAction, notifySettingsAction, updateNotifySettingsAction } from '@/app/actions/vendors';
import { Badge, Card } from '@/modules/rm/ui/parts';
import type { NotifySettingsView } from '../server/settings';
import { VendorMergeCard } from './VendorMergeCard';
import { VENDOR_TYPES, VENDOR_TYPE_LABEL, type VendorRow, type VendorType } from '../types';

/** Vendor master list (Admin edits; Production read-only without rates / debit values). */
export function VendorsPage({ role, money }: { role: string; money: boolean }) {
  const isAdmin = isAdminRole(role);
  const [rows, setRows] = useState<VendorRow[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  // Tile rule (Puja 06-12-2026): a tile filters the list below (type / ON_HOLD in the URL, Back keeps it).
  const [type, setType] = useUrlFilter('type');
  useEffect(() => {
    void listVendorsAction().then((r) => (r.success ? setRows(r.data) : setError(r.error)));
  }, []);
  const reload = () => void listVendorsAction().then((r) => (r.success ? setRows(r.data) : setError(r.error)));
  const tileRows = useMemo(() => (rows ?? []).filter((r) => (!type ? true : type === 'ON_HOLD' ? r.vendorStatus === 'ON_HOLD' : type === 'MISSING' ? r.gaps.length > 0 : r.vendorTypes.includes(type))), [rows, type]);
  const shown = useMemo(() => {
    const s = q.trim().toUpperCase();
    return tileRows.filter((r) => !s || r.name.toUpperCase().includes(s) || (r.vendorCode ?? '').includes(s) || r.aliases.some((a) => a.toUpperCase().includes(s)) || (r.gstNo ?? '').includes(s));
  }, [tileRows, q]);
  const typeLabel = type === 'ON_HOLD' ? 'On hold' : type === 'MISSING' ? 'Missing mobile / WhatsApp / GSTIN' : (VENDOR_TYPE_LABEL[type as VendorType] ?? type);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">Vendor master</h1>
        <div className="flex-1" />
        {isAdmin && (
          <Link href="/admin/vendors/new">
            <Button>
              <Plus /> Add vendor
            </Button>
          </Link>
        )}
      </div>
      <FormError error={error} />
      {rows && (
        <div className="flex flex-wrap gap-3">
          <Kpi label="Vendors" value={fmtNum(rows.length, 0)} active={!type} onClick={() => setType('')} />
          {VENDOR_TYPES.map((t) => (
            <Kpi key={t} label={VENDOR_TYPE_LABEL[t]} value={fmtNum(rows.filter((r) => r.vendorTypes.includes(t)).length, 0)} active={type === t} onClick={() => setType(type === t ? '' : t)} />
          ))}
          <Kpi label="On hold" value={fmtNum(rows.filter((r) => r.vendorStatus === 'ON_HOLD').length, 0)} tone="amber" active={type === 'ON_HOLD'} onClick={() => setType(type === 'ON_HOLD' ? '' : 'ON_HOLD')} />
          <Kpi label="Missing mobile / WhatsApp / GSTIN" value={fmtNum(rows.filter((r) => r.gaps.length > 0).length, 0)} tone="red" active={type === 'MISSING'} onClick={() => setType(type === 'MISSING' ? '' : 'MISSING')} />
        </div>
      )}
      {rows && type && <TileFilterHead tile={typeLabel} n={tileRows.length} noun={['vendor', 'vendors']} filter="vendor master" whyZero={`no vendor in the master is ${typeLabel}.`} onClear={() => setType('')} />}
      <Card title="Vendors">
        <input aria-label="Search vendors" placeholder="Search name, old spelling, code, GSTIN" className={`${fieldCls} mb-3 max-w-md`} value={q} onChange={(e) => setQ(e.target.value)} />
        {!rows ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500">
                  {['Code', 'Vendor', 'Type', 'Status', 'To fill in', 'GSTIN', 'State', 'Mobile / WhatsApp', 'Quality e-mail', 'Supplies', 'Receipts', 'Discrepancy %', 'Lots rejected', 'Avg delay (d)', ...(money ? ['Debit Rs'] : []), 'Response (h)', 'Score', 'Old spellings'].map((h) => (
                    <th key={h} className="whitespace-nowrap px-2 py-1 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-2 py-1 font-mono">{r.vendorCode}</td>
                    <td className="px-2 py-1">
                      <Link className="font-semibold text-blue-700 underline" href={`/admin/vendors/${r.id}`}>{r.name}</Link>
                    </td>
                    <td className="px-2 py-1">{r.vendorTypes.map((t) => VENDOR_TYPE_LABEL[t as VendorType] ?? t).join(', ')}</td>
                    <td className="px-2 py-1">{r.vendorStatus === 'ON_HOLD' ? <Badge tone="amber">On hold</Badge> : <Badge tone="green">Active</Badge>}</td>
                    <td className="whitespace-nowrap px-2 py-1">
                      {r.gaps.length ? (
                        <Link className="text-rose-700 underline" href={`/admin/vendors/${r.id}`} title="Open the vendor to fill these in">
                          Missing {r.gaps.join(', ')}
                        </Link>
                      ) : (
                        <span className="text-emerald-700">complete</span>
                      )}
                    </td>
                    <td className="px-2 py-1 font-mono">{r.gstNo ?? '–'}</td>
                    <td className="px-2 py-1">{r.state ?? '–'}</td>
                    <td className="px-2 py-1">{[r.mobile, r.whatsapp && r.whatsapp !== r.mobile ? `WA ${r.whatsapp}` : null].filter(Boolean).join(' / ') || '–'}</td>
                    <td className="px-2 py-1">{r.emailQuality ?? '–'}</td>
                    <td className="max-w-[200px] truncate px-2 py-1" title={r.itemsSupplied ?? ''}>{r.itemsSupplied ?? '–'}</td>
                    <td className="px-2 py-1 text-right">{r.perf.receipts}</td>
                    <td className="px-2 py-1 text-right">{r.perf.discrepancyPct ?? '–'}</td>
                    <td className="px-2 py-1 text-right">{r.perf.lotsRejected}</td>
                    <td className="px-2 py-1 text-right">{r.perf.avgDelayDays ?? '–'}</td>
                    {money && <td className="px-2 py-1 text-right">{r.perf.debitValue !== null ? fmtNum(r.perf.debitValue, 0) : '–'}</td>}
                    <td className="px-2 py-1 text-right">{r.perf.avgResponseHours ?? '–'}</td>
                    <td className="px-2 py-1 text-right font-semibold">{r.perf.score ?? '–'}</td>
                    <td className="max-w-[260px] truncate px-2 py-1 text-slate-500" title={r.aliases.join(' | ')}>{r.aliases.filter((a) => a !== r.name).join(' | ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[11px] text-slate-500">Score (0–100, auto): receipts with discrepancy, lots rejected, delay vs delivery schedule and response time to discrepancy notices; weights in the notification settings.</p>
      </Card>
      {isAdmin && <VendorMergeCard onChanged={reload} />}
      {isAdmin && <NotifySettingsCard />}
    </div>
  );
}

function NotifySettingsCard() {
  const [s, setS] = useState<NotifySettingsView | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    void notifySettingsAction().then((r) => (r.success ? setS(r.data) : setError(r.error)));
  }, []);
  if (!s) return <FormError error={error} />;
  const set = (k: keyof NotifySettingsView, v: unknown) => setS((x) => (x ? { ...x, [k]: v } : x));
  const text = (k: keyof NotifySettingsView, label: string) => (
    <div>
      <label className={labelCls} htmlFor={`ns-${k}`}>{label}</label>
      <input id={`ns-${k}`} className={fieldCls} value={String(s[k] ?? '')} onChange={(e) => set(k, e.target.value)} />
    </div>
  );
  return (
    <Card title="Vendor discrepancy notifications – settings">
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <Badge tone={s.envOn ? 'green' : 'slate'}>Server switch VENDOR_NOTIFY: {s.envOn ? 'on' : 'off'}</Badge>
        <Badge tone={s.enabled ? 'green' : 'slate'}>Settings switch: {s.enabled ? 'on' : 'off'}</Badge>
        <Badge tone={s.waConfigured ? 'green' : 'amber'}>WhatsApp: {s.waChannel ?? 'not configured – messages queued'}</Badge>
      </div>
      {(!s.envOn || !s.enabled) && (
        <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
          <b>Vendor notices are not going out.</b> Every notice is still made and logged as "not sent". To send them:
          <ol className="ml-4 list-decimal">
            {!s.envOn && <li>Server: add <code>VENDOR_NOTIFY=on</code> to <code>.env.production</code> on the app server and restart (next deploy picks it up).</li>}
            {!s.enabled && <li>Here: tick "Send vendor e-mails / WhatsApp" below and Save.</li>}
            {!s.waConfigured && <li>WhatsApp: the server needs EVOLUTION_API_KEY (office WhatsApp) or the WhatsApp Business keys; e-mail goes without it.</li>}
          </ol>
          Real vendors will receive these mails once both switches are on.
        </div>
      )}
      <form
        className="grid grid-cols-1 gap-3 md:grid-cols-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setError('');
          setMsg('');
          const r = await updateNotifySettingsAction(s);
          if (r.success) {
            setS(r.data);
            setMsg('Saved.');
          } else setError(r.error);
        }}
      >
        <label className="flex items-center gap-2 text-sm md:col-span-3">
          <input type="checkbox" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Send vendor e-mails / WhatsApp (also needs VENDOR_NOTIFY=on on the server)
        </label>
        {text('fromEmail', 'From')}
        {text('purchaseCc', 'Purchase (cc)')}
        {text('gmCc', 'GM (cc, flags)')}
        {text('accountsEmail', 'Accounts (debit notes)')}
        {text('publicBaseUrl', 'Public link base (https://…)')}
        {text('reminderHours', 'Reminder after (hours)')}
        {text('defaultTolPlusMinMm', 'Default tolerance from (+mm)')}
        {text('defaultTolPlusMaxMm', 'Default tolerance to (+mm)')}
        {text('qtyTolPct', 'Qty tolerance %')}
        {text('underweightPct', 'Underweight limit %')}
        {text('waTemplate', 'WhatsApp template')}
        {text('waReminderTemplate', 'WhatsApp reminder template')}
        <div className="md:col-span-3">
          <FormError error={error} />
          {msg && <span className="text-xs text-emerald-700">{msg}</span>}
          <Button type="submit">Save settings</Button>
        </div>
      </form>
    </Card>
  );
}
