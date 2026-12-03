'use client';

import { useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import {
  deleteDigitalAssetAction,
  digitalAssetsAction,
  exportDigitalAssetsAction,
  integrationsAction,
  revealPasswordAction,
  saveDigitalAssetAction,
  saveIntegrationAction,
} from '@/app/actions/adminPanel';
import { Btn, Field, PageHead, TextIn, fmtDT, fmtRs, useAdminData } from './common';

const CATS = ['WEBSITE', 'DOMAIN', 'HOSTING', 'DNS', 'EMAIL_DOMAIN', 'APP_LINK', 'SOCIAL', 'B2B', 'PORTAL', 'API_KEY', 'OTHER'];
type Form = Record<string, string | boolean | number[]>;
const blank: Form = { category: 'WEBSITE', name: '', link: '', loginId: '', accountOwner: '', ownerPersonId: '', admins: '', adminPersonIds: [], twofaPhone: '', twofaEmail: '', recoveryInfo: '', registrar: '', hosting: '', dnsProvider: '', expiryDate: '', renewalDate: '', renewalCostRs: '', autoRenew: false, password: '', remarks: '' };
const today = () => new Date().toISOString().slice(0, 10);
const soon = (d: string | null) => !!d && d <= new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

/** Digital assets & access master (Puja only): passwords only in the encrypted vault field. */
export function DigitalAssetsPage() {
  const { data, error, run, busy } = useAdminData(digitalAssetsAction);
  const [f, setF] = useState<Form | null>(null);
  const [shown, setShown] = useState<Record<number, string>>({});
  const set = (k: string, v: string | boolean | number[]) => setF((x) => ({ ...(x ?? blank), [k]: v }));

  const download = async () => {
    const csv = await run(exportDigitalAssetsAction());
    if (csv === null) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `digital-assets-${today()}.csv`;
    a.click();
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Digital assets & access (Puja only)">
        Website, domain (registrar, expiry, hosting, DNS, company email domain), app links, social and B2B accounts, portals (vendor registration, GST, e-way bill, GeM), API keys. Passwords only in the encrypted vault
        field: masked, reveal by the vault owner only, every reveal logged, never in exports / mails / WhatsApp. Staff exit flags &quot;change password&quot; on the accounts the person used.
      </PageHead>
      <FormError error={error} />
      {data && !data.keyConfigured && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">VAULT_KEY is not set on the server: passwords cannot be stored or revealed yet.</div>}
      <div className="flex gap-2">
        <Btn onClick={() => setF({ ...blank })}>Add account / asset</Btn>
        <Btn tone="slate" onClick={() => void download()}>Export (no passwords)</Btn>
      </div>

      {f && (
        <Card title={f.id ? `Edit – ${f.name}` : 'New account / asset'}>
          <div className="grid gap-2 md:grid-cols-4">
            <Field label="Category">
              <select className={fieldCls} value={String(f.category)} onChange={(e) => set('category', e.target.value)}>
                {CATS.map((c) => <option key={c}>{c}</option>)}
              </select>
            </Field>
            {(
              [
                ['name', 'Name'], ['link', 'Link'], ['loginId', 'Login ID'], ['accountOwner', 'Account owner'], ['admins', 'Admins (names / emails)'], ['twofaPhone', '2FA phone'], ['twofaEmail', '2FA email'],
                ['recoveryInfo', 'Recovery (email / codes location)'], ['registrar', 'Registrar'], ['hosting', 'Hosting'], ['dnsProvider', 'DNS'], ['renewalCostRs', 'Renewal cost (Rs)'], ['remarks', 'Remarks'],
              ] as const
            ).map(([k, l]) => (
              <Field key={k} label={l}><TextIn value={String(f[k] ?? '')} onChange={(v) => set(k, v)} /></Field>
            ))}
            <Field label="Owner (person)">
              <select className={fieldCls} value={String(f.ownerPersonId ?? '')} onChange={(e) => set('ownerPersonId', e.target.value)}>
                <option value="">–</option>
                {data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status === 'EXITED' ? ' (exited)' : ''}</option>)}
              </select>
            </Field>
            <Field label="Admins (people)">
              <select multiple className={`${fieldCls} h-20`} value={(f.adminPersonIds as number[]).map(String)} onChange={(e) => set('adminPersonIds', Array.from(e.target.selectedOptions).map((o) => Number(o.value)))}>
                {data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field label="Expiry date"><TextIn type="date" value={String(f.expiryDate ?? '')} onChange={(v) => set('expiryDate', v)} /></Field>
            <Field label="Renewal date"><TextIn type="date" value={String(f.renewalDate ?? '')} onChange={(v) => set('renewalDate', v)} /></Field>
            <Field label={f.id ? 'New password (blank = keep)' : 'Password (vault)'}><TextIn type="password" autoComplete="new-password" value={String(f.password ?? '')} onChange={(v) => set('password', v)} /></Field>
            <label className="flex items-end gap-1 pb-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={!!f.autoRenew} onChange={(e) => set('autoRenew', e.target.checked)} /> Auto-renewal on</label>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn disabled={busy} onClick={async () => { if ((await run(saveDigitalAssetAction(f))) !== null) setF(null); }}>Save</Btn>
            <Btn tone="slate" onClick={() => setF(null)}>Cancel</Btn>
          </div>
        </Card>
      )}

      <Card title={`Accounts (${data?.rows.length ?? 0})`}>
        <SimpleTable
          head={['Account', 'Login / owner', 'Admins / 2FA', 'Expiry / renewal', 'Password', '']}
          rows={(data?.rows ?? []).map((r) => [
            <div key="a">
              <Badge>{r.category}</Badge> <span className="font-medium">{r.name}</span>
              {r.link && <div className="text-[11px]"><a className="text-blue-600 underline" href={r.link} target="_blank" rel="noreferrer">{r.link}</a></div>}
              {(r.registrar || r.hosting || r.dnsProvider) && <div className="text-[11px] text-slate-500">{[r.registrar, r.hosting, r.dnsProvider].filter(Boolean).join(' · ')}</div>}
            </div>,
            <div key="l" className="text-xs">{r.loginId ?? '–'}<div className="text-[11px] text-slate-500">{r.accountOwner ?? ''}</div></div>,
            <div key="d" className="text-xs">{r.admins ?? '–'}<div className="text-[11px] text-slate-500">{[r.twofaPhone, r.twofaEmail].filter(Boolean).join(' · ')}</div></div>,
            <div key="e" className="text-xs">
              <span className={soon(r.expiryDate) ? 'font-semibold text-rose-700' : ''}>{r.expiryDate ?? '–'}</span> / {r.renewalDate ?? '–'}
              <div className="text-[11px] text-slate-500">{fmtRs(r.renewalCostRs)}{r.autoRenew ? ' · auto-renew' : ''}</div>
            </div>,
            <div key="p" className="text-xs">
              <span className="font-mono">{shown[r.id] ?? r.password}</span>
              {r.passwordChangeDue && <div><Badge tone="red">change password (staff exit)</Badge></div>}
              {r.hasPassword && !shown[r.id] && (
                <button type="button" className="ml-2 text-[11px] text-blue-700 underline" onClick={async () => { const p = await run(revealPasswordAction(r.id)); if (p !== null) { setShown((s) => ({ ...s, [r.id]: p })); setTimeout(() => setShown((s) => { const x = { ...s }; delete x[r.id]; return x; }), 30_000); } }}>
                  reveal (logged)
                </button>
              )}
            </div>,
            <div key="b" className="flex gap-1">
              <Btn small tone="slate" onClick={() => setF({ ...blank, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null ? '' : (v as string)])), adminPersonIds: r.adminPersonIds, autoRenew: r.autoRenew, ownerPersonId: r.ownerPersonId ? String(r.ownerPersonId) : '', renewalCostRs: r.renewalCostRs === null ? '' : String(r.renewalCostRs), password: '', id: String(r.id) } as Form)}>Edit</Btn>
              <Btn small tone="red" onClick={() => confirm(`Remove ${r.name}?`) && void run(deleteDigitalAssetAction(r.id))}>Remove</Btn>
            </div>,
          ])}
        />
      </Card>
      <Card title="Reveal log (last 50)">
        <SimpleTable head={['When', 'Account', 'By']} empty="No reveals yet." rows={(data?.reveals ?? []).map((v) => [fmtDT(v.at), v.asset, v.userName ?? ''])} />
      </Card>
    </div>
  );
}

/** Integrations: API keys (encrypted, never shown again) with monthly spend cap and alert %. */
export function IntegrationsPage() {
  const { data, error, run, busy } = useAdminData(integrationsAction);
  const [edit, setEdit] = useState<Record<number, Record<string, string | boolean>>>({});
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Integrations (API keys)">
        Claude (Ask Ceebuild, admin AI mode and Growth posters – posters use the Claude key, no OpenAI key is required), OpenAI image API (optional, only if Growth settings → poster provider = OPENAI), WhatsApp Business. Keys are stored encrypted (VAULT_KEY), shown only as the last 4 characters and never revealed – only
        replaced. Monthly cap with alert % (default 80 %, alert to Puja); a module refuses to call the API once the cap is reached.
      </PageHead>
      <FormError error={error} />
      {data && !data.keyConfigured && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">VAULT_KEY is not set on the server: keys cannot be stored yet.</div>}
      <Card>
        <SimpleTable
          head={['Integration', 'Key', 'New key', 'Monthly cap (Rs)', 'Alert %', 'Spend this month', 'Active', '']}
          rows={(data?.rows ?? []).map((r) => {
            const e = edit[r.id] ?? {};
            const v = (k: string, d: unknown) => (e[k] !== undefined ? e[k] : d);
            const upd = (k: string, x: string | boolean) => setEdit({ ...edit, [r.id]: { ...e, [k]: x } });
            return [
              <div key="n"><div className="font-medium">{r.label}</div><div className="text-[11px] text-slate-500">{r.remarks ?? ''}</div></div>,
              <span key="k" className="font-mono text-xs">{r.key}</span>,
              <input key="nk" type="password" autoComplete="off" aria-label={`New key ${r.provider}`} className="w-40 rounded border border-slate-300 px-1 text-xs" value={String(v('apiKey', ''))} onChange={(x) => upd('apiKey', x.target.value)} />,
              <input key="c" aria-label={`Cap ${r.provider}`} className="w-24 rounded border border-slate-300 px-1 text-right text-xs" value={String(v('monthlyCapRs', r.monthlyCapRs ?? ''))} onChange={(x) => upd('monthlyCapRs', x.target.value)} />,
              <input key="a" aria-label={`Alert ${r.provider}`} className="w-14 rounded border border-slate-300 px-1 text-right text-xs" value={String(v('alertPct', r.alertPct))} onChange={(x) => upd('alertPct', x.target.value)} />,
              <span key="s">{fmtRs(r.spendMonthRs)} {r.capState === 'OVER' ? <Badge tone="red">cap reached</Badge> : r.capState === 'ALERT' ? <Badge tone="amber">alert</Badge> : null}</span>,
              <input key="ac" type="checkbox" aria-label={`Active ${r.provider}`} checked={Boolean(v('active', r.active))} onChange={(x) => upd('active', x.target.checked)} />,
              <Btn key="b" small disabled={busy || !edit[r.id]} onClick={async () => { if ((await run(saveIntegrationAction({ id: r.id, monthlyCapRs: v('monthlyCapRs', r.monthlyCapRs ?? ''), alertPct: v('alertPct', r.alertPct), active: v('active', r.active), remarks: r.remarks, apiKey: v('apiKey', '') }))) !== null) setEdit((x) => { const y = { ...x }; delete y[r.id]; return y; }); }}>Save</Btn>,
            ];
          })}
        />
        <p className="mt-2 text-[11px] text-slate-500">Last change: {(data?.rows ?? []).filter((r) => r.updatedByName).map((r) => `${r.provider} by ${r.updatedByName} ${fmtDT(r.updatedAt)}`).join(' · ') || '–'}</p>
      </Card>
    </div>
  );
}
