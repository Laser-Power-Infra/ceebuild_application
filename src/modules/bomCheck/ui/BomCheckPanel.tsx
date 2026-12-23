'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2, RefreshCw, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { MoreItems } from '@/components/MoreList';
import { bomCheckRunAction, decideBomCheckAction, docketBomCheckAction, runBomCheckNowAction } from '@/app/actions/bomCheck';
import type { BomCheckRunView } from '../server/query';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';

// BOM auto-check report (Puja 01-12-2026): C1-C12 per run with reason, AI explanation and source
// (drawing file + page); Puja's Approve / Send back on a failed check.

type Tone = 'green' | 'amber' | 'red' | 'slate' | 'blue';
const STATUS_TONE: Record<string, Tone> = { PASS: 'green', FAIL: 'red', NA: 'slate', PENDING: 'amber' };
const RUN_TONE: Record<string, Tone> = { APPROVED_AUTO: 'green', APPROVED_PUJA: 'green', PENDING_PUJA: 'amber', SENT_BACK: 'red' };
const STATUS_TEXT: Record<string, string> = { PASS: 'Pass', FAIL: 'Fail', NA: 'N/A', PENDING: 'Pending – AI unavailable' };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : '–');

type Ref = { file: string; page: number | null; what: string };

export function BomCheckReport({ run, isAdmin, preset, onChanged }: { run: BomCheckRunView; isAdmin: boolean; preset?: 'approve' | 'sendback' | null; onChanged: () => void }) {
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const decide = async (d: 'APPROVE' | 'SEND_BACK', override = false) => {
    setBusy(true);
    setError('');
    const r = await decideBomCheckAction(run.id, d, remarks, override);
    setBusy(false);
    if (!r.success) return setError(r.error);
    // Puja 01-12: Approve also generates the offer and sends it to the party.
    if (r.data.offer) window.alert(r.data.offer);
    setRemarks('');
    onChanged();
  };
  const pending = run.status === 'PENDING_PUJA' && !run.superseded && !run.stale;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-800">
        <Badge tone={RUN_TONE[run.status] ?? 'slate'}>{run.statusLabel}</Badge>
        {run.hardFail && <Badge tone="red">Hard fail – correct the BOM</Badge>}
        {run.superseded && <Badge tone="slate">Superseded</Badge>}
        {run.stale && !run.superseded && <Badge tone="amber">BOM changed since</Badge>}
        <span>
          Run #{run.id} · {when(run.createdAt)} · trigger {run.trigger}
          {run.triggeredBy ? ` by ${run.triggeredBy}` : ''} · {run.counts.pass} pass, {run.counts.fail} fail, {run.counts.na} N/A, {run.counts.pending} pending · AI calls {run.aiCalls}
          {run.explanationSource ? ` · explanation: ${run.explanationSource === 'AI' ? `AI (${run.aiModel ?? ''})` : 'rule text (AI not used)'}` : ''}
          {run.mailStatus && run.mailStatus !== 'NOT_NEEDED' ? ` · mail ${run.mailStatus}${run.mailError ? ` (${run.mailError})` : ''}` : ''}
        </span>
      </div>
      {run.triggerDetail && <p className="text-xs text-slate-600">Changed: {run.triggerDetail}</p>}
      {!run.decidedBy && run.decisionRemarks && <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Why it waits: {run.decisionRemarks}</p>}
      {run.decidedBy && (
        <p className="rounded bg-slate-50 px-2 py-1 text-xs text-slate-800">
          {run.statusLabel} by <b>{run.decidedBy}</b> on {when(run.decidedAt)}
          {run.decisionRemarks ? ` – ${run.decisionRemarks}` : ''}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Check</th>
              <th className={th}>Result</th>
              <th className={th}>Reason (rule)</th>
              <th className={th}>Explanation</th>
              <th className={th}>Source</th>
            </tr>
          </thead>
          <tbody>
            {run.results.map((r) => {
              const refs = (Array.isArray(r.sourceRefs) ? r.sourceRefs : []) as Ref[];
              return (
                <tr key={r.code} className="align-top">
                  <td className={`${td} whitespace-nowrap font-semibold`}>
                    {r.code} {r.title}
                  </td>
                  <td className={td}>
                    <Badge tone={STATUS_TONE[r.status] ?? 'slate'}>{STATUS_TEXT[r.status] ?? r.status}</Badge>
                    {r.hardFail && <div className="mt-1 text-[11px] font-semibold text-rose-800">hard – cannot be approved</div>}
                  </td>
                  <td className={`${td} max-w-xl text-xs`}>
                    {r.reason}
                    <button type="button" className="ml-1 text-blue-800 underline" onClick={() => setOpen(open === r.code ? null : r.code)}>
                      {open === r.code ? 'hide details' : 'details'}
                    </button>
                    {open === r.code && <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-[11px]">{JSON.stringify(r.details, null, 1)}</pre>}
                  </td>
                  <td className={`${td} max-w-md text-xs`}>{r.status === 'FAIL' || r.status === 'PENDING' ? (r.explanation ?? '–') : ''}</td>
                  <td className={`${td} text-[11px]`}>
                    <MoreItems
                      items={refs}
                      limit={6}
                      render={(x, n) => (
                        <div key={n}>
                          {x.file}
                          {x.page ? ` p.${x.page}` : ''}: {x.what}
                        </div>
                      )}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pending && isAdmin && (
        <div className={`flex flex-wrap items-end gap-2 rounded-lg border p-3 ${preset === 'sendback' ? 'border-rose-300 bg-rose-50' : preset === 'approve' ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'}`}>
          <label className="flex grow flex-col text-xs text-slate-800">
            Remarks {run.canOverride ? '(needed to send back or approve by hand)' : run.hardFail ? '' : '(needed to send back)'}
            <input className="mt-1 h-8 rounded border border-slate-300 px-2 text-sm" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </label>
          <Button size="sm" disabled={busy || !!run.approveBlocker} title={run.approveBlocker ?? ''} onClick={() => void decide('APPROVE')}>
            {busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Approve BOM
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !remarks.trim()} onClick={() => void decide('SEND_BACK')}>
            <Undo2 /> Send back
          </Button>
          {run.canOverride && (
            <Button size="sm" variant="outline" className="border-amber-500 text-amber-900" disabled={busy || !remarks.trim()} title="Approve the hard fail by hand – give the reason in Remarks (logged)" onClick={() => void decide('APPROVE', true)}>
              <CheckCircle2 /> Approve anyway (manual override)
            </Button>
          )}
          {run.approveBlocker && <span className="w-full text-xs text-rose-800">{run.approveBlocker}</span>}
        </div>
      )}
      {pending && !isAdmin && <p className="text-xs text-amber-800">Waiting for Puja (Admin) to approve or send back.</p>}
      {error && <FormError error={error} />}
    </div>
  );
}

type PanelData = { gate: { ok: boolean; label: string; reason: string | null; queued: boolean }; latest: BomCheckRunView | null; history: BomCheckRunView[]; mailGuard: string | null };

/** Docket costing page: BOM check status, latest report, history, Run now. */
export function BomCheckPanel({ docketId, isAdmin, canRun }: { docketId: number; isAdmin: boolean; canRun: boolean }) {
  const [data, setData] = useState<PanelData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await docketBomCheckAction(docketId);
    if (r.success) setData(r.data);
    else setError(r.error);
  }, [docketId]);
  useEffect(() => {
    void load();
  }, [load]);
  const runNow = async () => {
    setBusy(true);
    setError('');
    const r = await runBomCheckNowAction(docketId);
    setBusy(false);
    if (!r.success) return setError(r.error);
    await load();
  };
  return (
    <section id="bom-check" className={card}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">BOM check (automatic, C1–C12)</h2>
          {data && <Badge tone={data.gate.ok ? 'green' : 'amber'}>{data.gate.label}</Badge>}
          {data?.gate.queued && <Badge tone="blue">check queued…</Badge>}
        </div>
        {canRun && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void runNow()}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Run check now
          </Button>
        )}
      </div>
      <p className="mb-2 text-xs text-slate-700">
        Runs by itself whenever a BOM of this docket is created or changed. All checks pass = BOM confirmed &quot;Approved – auto&quot; and the offer goes to the party automatically (see below); any failure goes to Puja by mail and the offer is held until she approves (Approve = offer generated and sent). Hard fails (finish, drawing match, section missing) must be corrected. The offer cannot be generated until the BOM is approved.
        {data && !data.gate.ok && data.gate.reason ? <b className="ml-1 text-rose-800">{data.gate.reason}</b> : null}
      </p>
      {error && <FormError error={error} />}
      {!data ? (
        <p className="text-xs text-slate-600">Loading…</p>
      ) : !data.latest ? (
        <p className="text-xs text-slate-600">Not checked yet (docket before the BOM auto-check). Use &quot;Run check now&quot; to check it.</p>
      ) : (
        <>
          <BomCheckReport run={data.latest} isAdmin={isAdmin} onChanged={() => void load()} />
          {data.history.length > 1 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-semibold text-slate-800">History ({data.history.length} runs)</summary>
              <table className="mt-2 w-full border-collapse">
                <thead>
                  <tr>
                    <th className={th}>Run</th>
                    <th className={th}>When</th>
                    <th className={th}>Trigger</th>
                    <th className={th}>Result</th>
                    <th className={th}>Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.map((h) => (
                    <tr key={h.id}>
                      <td className={td}>
                        <Link className="text-blue-800 underline" href={`/costing/docket/${docketId}/bom-check/${h.id}`}>
                          #{h.id}
                        </Link>
                      </td>
                      <td className={`${td} text-xs`}>{when(h.createdAt)}</td>
                      <td className={`${td} text-xs`}>
                        {h.trigger}
                        {h.triggeredBy ? ` (${h.triggeredBy})` : ''}
                      </td>
                      <td className={`${td} text-xs`}>
                        {h.statusLabel} · {h.counts.fail} fail{h.hardFail ? ' (hard)' : ''}
                      </td>
                      <td className={`${td} text-xs`}>{h.decidedBy ? `${h.decidedBy}, ${when(h.decidedAt)}${h.decisionRemarks ? ` – ${h.decisionRemarks}` : ''}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </>
      )}
      {data?.mailGuard && <p className="mt-2 text-[11px] text-slate-500">Mail to Puja: {data.mailGuard}.</p>}
    </section>
  );
}

/** Approval page for one run (link in Puja's mail: ?action=approve / sendback). */
export function BomCheckRunPage({ runId, docketId, isAdmin, action }: { runId: number; docketId: number; isAdmin: boolean; action: 'approve' | 'sendback' | null }) {
  const [run, setRun] = useState<BomCheckRunView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await bomCheckRunAction(runId);
    if (r.success) setRun(r.data);
    else setError(r.error);
  }, [runId]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={`/costing/docket/${docketId}#bom-check`} className="text-xs text-slate-700 hover:text-slate-900">
          ← Docket costing
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-slate-900">BOM check {run ? `– ${run.docketNo ?? `docket #${run.docketId}`}` : ''}</h1>
        {action && <p className="text-sm text-slate-800">{action === 'approve' ? 'Approve this BOM (soft fails only): add a remark if you like and press "Approve BOM".' : 'Send this BOM back: give the remarks and press "Send back".'}</p>}
      </div>
      {error && <FormError error={error} />}
      {run && run.docketId !== docketId && <FormError error="This check belongs to another docket." />}
      <section className={card}>{run ? <BomCheckReport run={run} isAdmin={isAdmin} preset={action} onChanged={() => void load()} /> : <p className="text-xs">Loading…</p>}</section>
    </div>
  );
}
