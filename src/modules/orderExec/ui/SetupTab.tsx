'use client';

import { useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import {
  addOtherTermAction,
  decideReviewAction,
  deleteReviewRowAction,
  deviationLetterAction,
  getOrderSetupAction,
  kickoffAction,
  runContractReviewAction,
  saveOrderSettingsAction,
  setSetupLockAction,
  submitReviewAction,
  updateReviewRowAction,
} from '@/app/actions/orderExec';
import { DECISIONS, DECISION_LABEL, aiCheck } from '@/lib/orderExec/contractReview';
import { Badge, Card, dmy, downloadPdf, inputCls, run, td, th, useLoad } from './shared';

const STATUS_TONE: Record<string, string> = { DRAFT: 'grey', SUBMITTED: 'amber', APPROVED: 'green', RETURNED: 'red' };
const yn = (v: boolean | null) => (v === null ? '' : v ? 'true' : 'false');

/** Order → Overview → Order set-up / contract review (spec 7C). */
export function SetupTab({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const { data, error, setError, reload } = useLoad(() => getOrderSetupAction(orderId), [orderId]);
  const canEdit = can(role, 'setup.edit');
  const admin = can(role, 'setup.approve');
  const [busy, setBusy] = useState(false);
  const [clause, setClause] = useState('');
  const [remark, setRemark] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');

  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>, ok?: (d: T) => void) => {
    setBusy(true);
    const e = await run(p, async (d) => {
      ok?.(d);
      await reload();
      onChanged?.();
    });
    setBusy(false);
    setError(e);
  };

  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  const s = data.setup;
  const editable = canEdit && (!s.locked || admin) && (s.reviewStatus !== 'APPROVED' || admin);
  const std = data.rows.filter((r) => !r.isOtherTerm);
  const other = data.rows.filter((r) => r.isOtherTerm);

  return (
    <div className="flex flex-col gap-4 py-3">
      <FormError error={error} />
      {msg && <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">{msg}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-slate-600">Contract review:</span>
        <Badge tone={STATUS_TONE[s.reviewStatus]}>{s.reviewStatus}</Badge>
        {s.locked && <Badge tone="blue">Settings locked{s.lockedByName ? ` by ${s.lockedByName}` : ''}</Badge>}
        {s.kickoffAt && <Badge tone="green">Kick-off {dmy(s.kickoffAt)} · {s.kickoffByName}</Badge>}
        {s.approvedByName && <span className="text-slate-500">Approved by {s.approvedByName} {dmy(s.approvedAt)}</span>}
        {s.reviewStatus === 'RETURNED' && s.approvalRemark && <span className="text-rose-700">Returned: {s.approvalRemark}</span>}
        <span className="text-slate-500">· Forecast completion {dmy(data.forecast)}</span>
        {!data.hasExtraction && <Badge tone="amber">PO not read by AI – values from the PO details</Badge>}
      </div>

      <Card title="Order settings" right={s.locked && !admin ? <span className="text-xs text-slate-500">Locked after approval</span> : null}>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs">
            <span className="mb-1 block font-semibold text-slate-700">Our drawings need client approval</span>
            <select className={inputCls} disabled={!editable || busy} value={yn(s.drawingsNeedClientApproval)} onChange={(e) => act(saveOrderSettingsAction(orderId, { drawingsNeedClientApproval: e.target.value }))}>
              <option value="">– not set –</option>
              <option value="true">Yes (e.g. LCC)</option>
              <option value="false">No (internal drawings, e.g. Lanarsy)</option>
            </select>
          </label>
          <label className="text-xs">
            <span className="mb-1 block font-semibold text-slate-700">QAP required</span>
            <select className={inputCls} disabled={!editable || busy} value={yn(s.qapRequired)} onChange={(e) => act(saveOrderSettingsAction(orderId, { qapRequired: e.target.value }))}>
              <option value="">– not set –</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          </label>
          <SettingInput label="Inspection load (MT per call)" value={s.inspectionLoadMt} disabled={!editable || busy} onSave={(v) => act(saveOrderSettingsAction(orderId, { inspectionLoadMt: v }))} />
          <SettingInput label="Contract completion date" type="date" value={s.contractDate} disabled={!editable || busy} onSave={(v) => act(saveOrderSettingsAction(orderId, { contractDate: v }))} />
          <SettingInput label="LD % per week" value={s.ldRatePctWeek} disabled={!editable || busy} onSave={(v) => act(saveOrderSettingsAction(orderId, { ldRatePctWeek: v }))} />
          <SettingInput label="LD cap %" value={s.ldMaxPct} disabled={!editable || busy} onSave={(v) => act(saveOrderSettingsAction(orderId, { ldMaxPct: v }))} />
          <label className="text-xs">
            <span className="mb-1 block font-semibold text-slate-700">LD on</span>
            <select className={inputCls} disabled={!editable || busy} value={s.ldBasis ?? ''} onChange={(e) => act(saveOrderSettingsAction(orderId, { ldBasis: e.target.value }))}>
              <option value="">– from clause –</option>
              <option value="UNDELIVERED">Undelivered value</option>
              <option value="CONTRACT">Contract value</option>
            </select>
          </label>
          <p className="text-xs text-slate-500 sm:col-span-2">
            LD clause captured: {s.ldClause ? <span className="text-slate-800">{s.ldClause}</span> : <Badge tone="amber">none in PO</Badge>}
          </p>
        </div>
      </Card>

      <Card
        title="Contract review – AI reads PO → rows per parameter"
        right={
          canEdit && (
            <>
              <Button size="sm" variant="outline" disabled={busy || !editable} onClick={() => act(runContractReviewAction(orderId, data.rows.length > 0), (r) => setMsg(r.skipped ? 'Rows already exist.' : `${r.created} rows proposed from the PO.`))}>
                {data.rows.length ? 'Re-read PO (replace rows)' : 'Run contract review'}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(deviationLetterAction(orderId), (d) => downloadPdf(d.base64, d.fileName))}>
                Compile deviation letter
              </Button>
            </>
          )
        }
      >
        {data.rows.length === 0 ? (
          <p className="text-sm text-slate-500">No review yet. “Run contract review” builds one row per contract parameter from the PO already read by AI (no new AI call).</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr>
                  {['Parameter', 'PO says', 'Our standard', 'AI check', 'Accept / Reject / Deviation', 'AI deviation comment', 'Final', ''].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...std, ...other].map((r) => (
                  <tr key={r.id} className={`border-t border-slate-100 ${r.decision === 'DEVIATION' ? 'bg-amber-50/50' : r.decision === 'REJECT' ? 'bg-rose-50/50' : ''}`}>
                    <td className={`${td} font-semibold`}>{r.label}</td>
                    <td className={`${td} max-w-xs whitespace-pre-wrap`}>{r.poValue ?? <span className="text-slate-400">not stated</span>}</td>
                    <td className={`${td} max-w-xs text-slate-600`}>{r.standardValue ?? '–'}</td>
                    <td className={td}>
                      <Badge tone={aiCheck(r).tone}>{aiCheck(r).label}</Badge>
                    </td>
                    <td className={td}>
                      <select className={inputCls} disabled={!editable || busy} value={r.decision ?? ''} onChange={(e) => act(updateReviewRowAction(r.id, { decision: e.target.value }))} aria-label={`Decision for ${r.label}`}>
                        <option value="">– decide –</option>
                        {DECISIONS.map((d) => (
                          <option key={d} value={d}>{DECISION_LABEL[d]}</option>
                        ))}
                      </select>
                    </td>
                    <td className={`${td} max-w-sm text-xs text-slate-600`}>{r.aiComment ?? '–'}</td>
                    <td className={td}>
                      <textarea
                        className={`${inputCls} w-56`}
                        rows={2}
                        disabled={!editable || busy}
                        defaultValue={r.finalComment ?? ''}
                        placeholder={r.aiComment ? 'blank = use AI comment' : ''}
                        onBlur={(e) => e.target.value !== (r.finalComment ?? '') && act(updateReviewRowAction(r.id, { finalComment: e.target.value }))}
                        aria-label={`Comment for ${r.label}`}
                      />
                    </td>
                    <td className={td}>
                      {r.isOtherTerm && editable && (
                        <button type="button" className="text-xs text-rose-700 underline" onClick={() => act(deleteReviewRowAction(r.id))}>
                          remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {editable && data.rows.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input className={`${inputCls} w-96`} placeholder={`Non-standard clause → Other term ${other.length + 1}`} value={clause} onChange={(e) => setClause(e.target.value)} />
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !clause.trim()}
              onClick={() =>
                act(addOtherTermAction(orderId, { clause }), () => {
                  setClause('');
                })
              }
            >
              Add other term
            </Button>
          </div>
        )}
      </Card>

      <Card title="Puja approves → settings lock → kick-off">
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (s.reviewStatus === 'DRAFT' || s.reviewStatus === 'RETURNED') && (
            <Button size="sm" disabled={busy} onClick={() => act(submitReviewAction(orderId), (c) => setMsg(c.result === 'HOLD' ? `Submitted. Credit check at acceptance: HOLD – ${c.reasons.join(' ')}` : 'Submitted for Puja’s approval. Credit check at acceptance: OK.'))}>
              Submit for Puja’s approval
            </Button>
          )}
          {admin && s.reviewStatus === 'SUBMITTED' && (
            <>
              <input className={`${inputCls} w-64`} placeholder="Remark (needed to return)" value={remark} onChange={(e) => setRemark(e.target.value)} />
              <Button size="sm" disabled={busy} onClick={() => act(decideReviewAction(orderId, true, remark))}>
                Approve (locks settings)
              </Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => act(decideReviewAction(orderId, false, remark))}>
                Return
              </Button>
            </>
          )}
          {admin && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(setSetupLockAction(orderId, !s.locked))}>
              {s.locked ? 'Unlock settings' : 'Lock settings'}
            </Button>
          )}
          {canEdit && s.reviewStatus === 'APPROVED' && !s.kickoffAt && (
            <>
              <input className={`${inputCls} w-64`} placeholder="Kick-off note (who attended, key points)" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button size="sm" disabled={busy} onClick={() => act(kickoffAction(orderId, note))}>
                Record kick-off
              </Button>
            </>
          )}
          {s.kickoffNote && <span className="text-xs text-slate-600">Kick-off: {s.kickoffNote}</span>}
          {s.letterAt && <span className="text-xs text-slate-500">Letter generated {dmy(s.letterAt)}</span>}
        </div>
      </Card>
    </div>
  );
}

function SettingInput({ label, value, onSave, disabled, type = 'number' }: { label: string; value: number | string | null; onSave: (v: string) => void; disabled: boolean; type?: string }) {
  return (
    <label className="text-xs">
      <span className="mb-1 block font-semibold text-slate-700">{label}</span>
      <input
        key={String(value ?? '')}
        type={type}
        step="any"
        className={inputCls}
        disabled={disabled}
        defaultValue={value === null ? '' : String(value)}
        onBlur={(e) => e.target.value !== (value === null ? '' : String(value)) && onSave(e.target.value)}
      />
    </label>
  );
}
