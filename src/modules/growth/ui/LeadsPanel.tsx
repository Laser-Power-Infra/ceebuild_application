'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ActionResult } from '@/lib/actionResult';
import { ignoreLeadAction, leadToEnquiryAction, pullLeadsNowAction, saveLeadSourceAction, saveSocialChannelAction } from '@/app/actions/logisticsExtras';

// WP12 r3: lead sources (keys from env, OFF by default), leads -> Enquiries, social channel settings.

const btn = 'rounded border border-slate-300 bg-white px-2 py-0.5 text-[12px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const inp = 'rounded border border-slate-300 px-2 py-0.5 text-[12px]';

function useAct() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const act = async <T,>(p: () => Promise<ActionResult<T>>, ok?: (d: T) => string) => {
    setBusy(true);
    setErr('');
    setMsg('');
    const r = await p();
    setBusy(false);
    if (!r.success) return setErr(r.error);
    if (ok) setMsg(ok(r.data));
    router.refresh();
  };
  return { busy, err, msg, act };
}
function Note({ err, msg }: { err: string; msg: string }) {
  return err ? <span className="text-[12px] text-rose-700">{err}</span> : msg ? <span className="text-[12px] text-emerald-700">{msg}</span> : null;
}

export interface SourceRow {
  code: string;
  label: string;
  enabled: boolean;
  autoEnquiry: boolean;
  firstPullHours: number;
  maxWindowHours: number;
  configured: boolean;
  missingEnv: string[];
  lastPulledAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastCount: number | null;
  migrated: boolean;
}

export function LeadSourceRow({ s, admin }: { s: SourceRow; admin: boolean }) {
  const { busy, err, msg, act } = useAct();
  const [hours, setHours] = useState(String(s.firstPullHours));
  return (
    <tr className="border-t border-slate-100 text-[12px]">
      <td className="px-2 py-1 font-semibold">{s.label}</td>
      <td className="px-2 py-1">{s.configured ? <span className="text-emerald-700">key set</span> : <span className="text-amber-700">key not set: {s.missingEnv.join(', ')}</span>}</td>
      <td className="px-2 py-1">{s.enabled ? 'ON' : 'OFF'}</td>
      <td className="px-2 py-1">{s.lastPulledAt ? `${new Date(s.lastPulledAt).toLocaleString('en-IN')} · ${s.lastStatus}${s.lastCount !== null ? ` · ${s.lastCount}` : ''}${s.lastError ? ` · ${s.lastError}` : ''}` : '–'}</td>
      <td className="px-2 py-1">
        {admin && s.migrated && (
          <span className="flex flex-wrap items-center gap-1">
            <button className={btn} disabled={busy || (!s.enabled && !s.configured)} onClick={() => act(() => saveLeadSourceAction(s.code, { enabled: !s.enabled }), () => 'Saved')}>
              {s.enabled ? 'Switch off' : 'Switch on'}
            </button>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={s.autoEnquiry} disabled={busy} onChange={(e) => act(() => saveLeadSourceAction(s.code, { autoEnquiry: e.target.checked }), () => 'Saved')} /> auto enquiry
            </label>
            {s.code !== 'WEBSITE' && (
              <>
                <input className={`${inp} w-14`} value={hours} onChange={(e) => setHours(e.target.value)} aria-label="First pull hours" />
                <button className={btn} disabled={busy} onClick={() => act(() => saveLeadSourceAction(s.code, { firstPullHours: hours }), () => 'Saved')}>
                  first pull h
                </button>
              </>
            )}
            <Note err={err} msg={msg} />
          </span>
        )}
      </td>
    </tr>
  );
}

export function PullNowButton() {
  const { busy, err, msg, act } = useAct();
  return (
    <span className="inline-flex items-center gap-2">
      <button className={btn} disabled={busy} onClick={() => act(() => pullLeadsNowAction(), (d) => d.sources.map((x) => `${x.code}: ${'skipped' in x && x.skipped ? x.skipped : 'error' in x && x.error ? x.error : `${'received' in x ? x.received : 0} received`}`).join(' · '))}>
        Pull now
      </button>
      <Note err={err} msg={msg} />
    </span>
  );
}

export function LeadActions({ id, status, hasEnquiry }: { id: number; status: string; hasEnquiry: boolean }) {
  const { busy, err, msg, act } = useAct();
  if (hasEnquiry) return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {status !== 'IGNORED' && (
        <button className={btn} disabled={busy} onClick={() => act(() => leadToEnquiryAction(id), () => 'Enquiry created')}>
          Make enquiry
        </button>
      )}
      {status !== 'IGNORED' && (
        <button
          className={btn}
          disabled={busy}
          onClick={() => {
            const note = window.prompt('Why ignore this lead? (spam, not our product …)');
            if (note) void act(() => ignoreLeadAction(id, note), () => 'Ignored');
          }}
        >
          Ignore
        </button>
      )}
      <Note err={err} msg={msg} />
    </span>
  );
}

export interface ChannelRow {
  platform: string;
  label: string;
  phase: number;
  enabled: boolean;
  accountRef: string | null;
  tokenEnv: string | null;
  adminName: string | null;
  dailyLimit: number;
  notes: string | null;
  tokenSet: boolean;
}

export function ChannelRowForm({ c, admin }: { c: ChannelRow; admin: boolean }) {
  const { busy, err, msg, act } = useAct();
  const [x, setX] = useState({ accountRef: c.accountRef ?? '', tokenEnv: c.tokenEnv ?? '', adminName: c.adminName ?? '', dailyLimit: String(c.dailyLimit) });
  return (
    <tr className="border-t border-slate-100 text-[12px]">
      <td className="px-2 py-1 font-semibold">
        {c.label} {c.phase > 1 && <span className="text-slate-500">(phase {c.phase})</span>}
        {c.notes && <div className="font-normal text-slate-500">{c.notes}</div>}
      </td>
      <td className="px-2 py-1">{c.enabled ? 'ON' : 'OFF'}</td>
      <td className="px-2 py-1">{c.tokenSet ? <span className="text-emerald-700">token set</span> : <span className="text-amber-700">token not set</span>}</td>
      <td className="px-2 py-1">
        {admin ? (
          <span className="flex flex-wrap items-center gap-1">
            <input className={`${inp} w-56`} placeholder="Account / page / location id" value={x.accountRef} onChange={(e) => setX({ ...x, accountRef: e.target.value })} />
            <input className={`${inp} w-44`} placeholder="Token env NAME" value={x.tokenEnv} onChange={(e) => setX({ ...x, tokenEnv: e.target.value })} />
            <input className={`${inp} w-28`} placeholder="Admin" value={x.adminName} onChange={(e) => setX({ ...x, adminName: e.target.value })} />
            <input className={`${inp} w-12`} value={x.dailyLimit} onChange={(e) => setX({ ...x, dailyLimit: e.target.value })} aria-label="Posts per day" />
            <button className={btn} disabled={busy} onClick={() => act(() => saveSocialChannelAction(c.platform, { ...x, dailyLimit: Number(x.dailyLimit) }), () => 'Saved')}>
              Save
            </button>
            <button className={btn} disabled={busy} onClick={() => act(() => saveSocialChannelAction(c.platform, { enabled: !c.enabled }), () => 'Saved')}>
              {c.enabled ? 'Switch off' : 'Switch on'}
            </button>
            <Note err={err} msg={msg} />
          </span>
        ) : (
          <span>{[c.accountRef, c.adminName].filter(Boolean).join(' · ') || '–'}</span>
        )}
      </td>
    </tr>
  );
}
