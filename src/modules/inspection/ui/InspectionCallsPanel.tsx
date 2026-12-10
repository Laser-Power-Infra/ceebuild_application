'use client';

import { isAdminRole } from '@/lib/auth/session';
import { PartMark } from '@/modules/assembly/ui/PartMark';
import { can } from '@/lib/auth/permissions';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileDown, FileSpreadsheet, Plus, Send, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import {
  approveInspectionCallAction,
  raiseInspectionCallAction,
  cancelInspectionCallAction,
  createInspectionCallAction,
  getOrderInspectionAction,
  markInspectionCallSentAction,
  moveInspectionCallAction,
  recordInspectionMiccAction,
  recordInspectionResultAction,
  sendInspectionCallAction,
  updateInspectionCallAction,
  updateInspectionCallLineAction,
  updateOrderInspectionFieldsAction,
} from '@/app/actions/inspectionCalls';
import { CALL_STATUS_LABEL, type CallStatus } from '@/lib/inspection/core';
import { drawingRefLabel } from '@/lib/drawings/drawingRef';
import type { CallView, OrderInspectionView } from '../types';
import { SALE_ITEMS_HEADING, splitSaleItems, structureKg } from '@/lib/bom/saleItems';
import { ToBeArrangedList } from '@/modules/qa/ui/ToBeArrangedList';
import { sortStageRows } from '@/lib/planning/stagePriority';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';

type Result<T> = { success: true; data: T } | { success: false; error: string };

const fmt = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const dmy = (s: string | null) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '–');
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

const STATUS_TONE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  APPROVED: 'bg-blue-100 text-blue-800',
  SENT: 'bg-indigo-100 text-indigo-800',
  SCHEDULED: 'bg-amber-100 text-amber-800',
  INSPECTED: 'bg-amber-100 text-amber-900',
  ACCEPTED: 'bg-emerald-100 text-emerald-800',
  REWORK: 'bg-rose-100 text-rose-800',
  MICC_RECEIVED: 'bg-emerald-200 text-emerald-900',
  CANCELLED: 'bg-slate-200 text-slate-500 line-through',
};

const th = 'border-b border-slate-200 px-2 py-1 text-left text-[11px] font-semibold text-slate-600';
const td = 'border-b border-slate-100 px-2 py-1 text-xs text-slate-800';

/** Inspection calls of one order (Inspection / MC tab, above the MC register). */
export function InspectionCallsPanel({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const canEdit = can(role, 'inspectionCall.raise');
  const isAdmin = isAdminRole(role);
  const [view, setView] = useState<OrderInspectionView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingOrder, setEditingOrder] = useState(false);

  const load = useCallback(async () => {
    const r = await getOrderInspectionAction(orderId);
    if (r.success) setView(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    load();
  }, [load]);

  /** Run an action, then reload; the message (if any) shows above the panel. */
  const run = useCallback(
    async <T,>(p: Promise<Result<T>>, ok?: string) => {
      setError('');
      setNotice('');
      const r = await p;
      if (!r.success) {
        setError(r.error);
        return false;
      }
      if (ok) setNotice(ok);
      await load();
      onChanged?.();
      return true;
    },
    [load, onChanged],
  );

  if (!view) return <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">{error || 'Loading inspection calls…'}</div>;

  const openCalls = view.calls.filter((c) => c.status !== 'CANCELLED');
  const available = view.marks.reduce((s, m) => s + m.available, 0);

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-semibold text-slate-900">Inspection calls</h2>
        <span className="text-xs text-slate-500">
          {openCalls.length} call(s) · {fmt(available)} ready pcs not yet offered · lead {view.defaults.leadDays} days
          {view.clearedOutsideCalls > 0 ? ` · ${fmt(view.clearedOutsideCalls)} pcs cleared in the MC register without a call` : ''}
        </span>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditingOrder(true)}>
            Inspection contacts
          </Button>
          {canEdit && (
            <Button size="sm" disabled={view.bomMissing} onClick={() => setCreating(true)}>
              <Plus /> New inspection call
            </Button>
          )}
        </div>
      </div>
      {view.projectedReadiness && (
        <p className={`text-xs ${view.projectedReadiness.callDue <= today() && !openCalls.some((c) => ['DRAFT', 'APPROVED', 'SENT', 'SCHEDULED'].includes(c.status)) ? 'font-semibold text-red-700' : 'text-slate-600'}`}>
          Projected readiness ({view.projectedReadiness.lot}): {dmy(view.projectedReadiness.readyFrom)}
          {view.projectedReadiness.readyTo !== view.projectedReadiness.readyFrom ? ` – ${dmy(view.projectedReadiness.readyTo)}` : ''} · {view.projectedReadiness.note} · call due {dmy(view.projectedReadiness.callDue)}
        </p>
      )}
      {view.bomMissing && <p className="text-xs text-amber-700">No BOM on this order yet: calls are made from the BOM marks.</p>}
      {view.toBeArranged.length > 0 && (
        <ToBeArrangedList
          groups={view.toBeArranged}
          title="To be arranged before the next inspection offer"
          note="A call cannot be approved or sent for marks from a lot listed here (order-level items stop every call). Close them on the order's QA records & compliance tab."
        />
      )}
      {view.qapApproval && !view.qapApproval.approved && (
        <p className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">
          Inspection offer blocked – QAP not approved by the client: {view.qapApproval.detail} (Admin can override with a remark.)
        </p>
      )}
      <FormError error={error} />
      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{notice}</div>}

      {view.calls.length === 0 && <p className="text-xs text-slate-500">No inspection call yet.</p>}
      {view.calls.map((c) => (
        <CallCard key={c.id} call={c} orderId={orderId} canEdit={canEdit} isAdmin={isAdmin} n8n={view.n8nConfigured} run={run} />
      ))}

      {creating && (
        <NewCallDialog
          view={view}
          onClose={() => setCreating(false)}
          onSave={async (input) => {
            const ok = await run(createInspectionCallAction(orderId, input), 'Draft call created. Fill the checklist and send it for approval.');
            if (ok) setCreating(false);
            return ok;
          }}
        />
      )}
      {editingOrder && (
        <OrderFieldsDialog
          view={view}
          canEdit={canEdit}
          onClose={() => setEditingOrder(false)}
          onSave={async (input) => {
            const ok = await run(updateOrderInspectionFieldsAction(orderId, input), 'Inspection contacts saved (new calls take them).');
            if (ok) setEditingOrder(false);
            return ok;
          }}
        />
      )}
    </section>
  );
}

// ------------------------------------------------------------------ new call

function NewCallDialog({ view, onClose, onSave }: { view: OrderInspectionView; onClose: () => void; onSave: (input: Record<string, unknown>) => Promise<boolean> }) {
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(view.marks.filter((m) => m.available > 0).map((m) => [m.markNo, String(m.available)])));
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(view.marks.filter((m) => m.available > 0).map((m) => [m.markNo, true])));
  // Pre-filled with the projected readiness (02-12-2026 r3) when it is later than today.
  const [readinessDate, setReadiness] = useState(() => {
    const p = view.projectedReadiness?.readyTo;
    return p && p > today() ? p : today();
  });
  const [proposedDate, setProposed] = useState('');
  const [planningNo, setPlanningNo] = useState(view.defaults.planningNo ?? '');
  const cps = view.qapCheckpoints ?? [];
  const [qapSl, setQapSl] = useState(cps.find((c) => c.kind === 'H' && !c.releasedDate)?.sl ?? '');
  const [saving, setSaving] = useState(false);
  const lines = view.marks.filter((m) => picked[m.markNo] && Number(qty[m.markNo]) > 0).map((m) => ({ markNo: m.markNo, inspQty: Number(qty[m.markNo]) }));
  // Structure kg only: sale items (supplied separately per set / nos) are listed apart and never counted in it.
  const kg = structureKg(view.marks, (m) => (picked[m.markNo] ? (m.unitWtKg ?? 0) * (Number(qty[m.markNo]) || 0) : 0), (m) => m.saleItem);
  const { structure, saleItems } = splitSaleItems(view.marks, (m) => m.saleItem);
  const markRow = (m: OrderInspectionView['marks'][number]) => (
    <tr key={m.markNo} className={m.available > 0 ? '' : 'text-slate-400'}>
      <td className={td}>
        <input type="checkbox" aria-label={`Pick ${m.markNo}`} checked={!!picked[m.markNo]} onChange={(e) => setPicked((p) => ({ ...p, [m.markNo]: e.target.checked }))} />
      </td>
      <td className={`${td} font-semibold`} title={m.saleItem ?? undefined}>{m.markPriority ? <><PriorityBadge p={m.markPriority} title={m.priorityWhy} />{' '}</> : null}<PartMark markNo={m.markNo} partNo={m.partNo} hold={m.supplyHold} /></td>
      <td className={td}>{m.section ?? '–'}</td>
      <td className={td}>{m.lengthMm ?? '–'}</td>
      <td className={td}>{fmt(m.bomQty)}</td>
      <td className={td}>{m.saleItem ? '–' : fmt(m.fabricated)}</td>
      <td className={td}>{m.saleItem ? '–' : fmt(m.stageAccepted)}</td>
      <td className={td}>{m.saleItem ? '–' : fmt(m.galvanised)}</td>
      <td className={`${td} font-semibold`}>{m.saleItem ? '–' : fmt(m.ready)}</td>
      <td className={td}>{fmt(m.alreadyCalled)}</td>
      <td className={`${td} font-semibold ${m.available > 0 ? 'text-emerald-700' : ''}`}>{m.saleItem ? fmt(Math.max(0, m.bomQty - m.alreadyCalled)) : fmt(m.available)}</td>
      <td className={td}>
        <input
          type="number"
          min={0}
          aria-label={`Inspection qty of ${m.markNo}`}
          className="w-20 rounded border border-slate-200 px-1 py-0.5 text-xs"
          value={qty[m.markNo] ?? ''}
          onChange={(e) => {
            setQty((q) => ({ ...q, [m.markNo]: e.target.value }));
            if (Number(e.target.value) > 0) setPicked((p) => ({ ...p, [m.markNo]: true }));
          }}
        />
      </td>
    </tr>
  );

  return (
    <Modal title="New inspection call (draft)" onClose={onClose} wide>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-slate-600">
          Ready = min(stage-accepted, galvanised IN, BOM qty) per mark. Default inspection qty = available ready qty; a part lot or a projected qty
          (up to BOM qty less already called) is allowed, the checklist stays red until the pieces are ready.
        </p>
        <div className="max-h-[45vh] overflow-auto rounded-lg border border-slate-200">
          <table className="w-full">
            <thead className="sticky top-0 bg-slate-50">
              <tr>
                <th className={th}></th>
                <th className={th}>Mark</th>
                <th className={th}>Section</th>
                <th className={th}>L mm</th>
                <th className={th}>BOM qty</th>
                <th className={th}>Fabricated</th>
                <th className={th}>Stage acc.</th>
                <th className={th}>Galvanised</th>
                <th className={th}>Ready</th>
                <th className={th}>Called</th>
                <th className={th}>Available</th>
                <th className={th}>Insp. qty</th>
              </tr>
            </thead>
            <tbody>
              {/* Marks with a priority at the inspection call first (P1 = offered first, backlog 3.9); the call lines keep the BOM order. */}
              {sortStageRows(structure).map(markRow)}
              {saleItems.length > 0 && (
                <tr className="bg-amber-50">
                  <td className={`${td} font-semibold text-amber-900`} colSpan={12}>
                    {SALE_ITEMS_HEADING} – not fabricated or galvanised here, not in the structure kg; offer a qty only if the inspector checks them.
                  </td>
                </tr>
              )}
              {saleItems.map(markRow)}
            </tbody>
          </table>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className={labelCls} htmlFor="ic-ready">Readiness date (projected)</label>
            <input id="ic-ready" type="date" className={fieldCls} value={readinessDate} onChange={(e) => setReadiness(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ic-prop">Proposed inspection date</label>
            <input id="ic-prop" type="date" className={fieldCls} value={proposedDate} onChange={(e) => setProposed(e.target.value)} />
            <p className="mt-1 text-[11px] text-slate-500">Blank = readiness, not before today + {view.defaults.leadDays} lead days.</p>
          </div>
          {cps.length > 0 && (
            <div>
              <label className={labelCls} htmlFor="ic-qap">QAP checkpoint offered</label>
              <select id="ic-qap" className={fieldCls} value={qapSl} onChange={(e) => setQapSl(e.target.value)}>
                <option value="">– none –</option>
                {cps.map((c) => (
                  <option key={c.sl} value={c.sl}>{c.sl} {c.kind === 'H' ? 'HOLD' : 'W'} · {c.title}{c.releasedDate ? ' (released)' : ''}</option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500">Raising the call writes its date / status on this checkpoint (QAP tab). QAP 8.1: at least {view.qapNoticeDays ?? 3} working days&apos; notice (Admin override only).</p>
            </div>
          )}
          <div>
            <label className={labelCls} htmlFor="ic-plan">Planning no</label>
            <input id="ic-plan" className={fieldCls} value={planningNo} onChange={(e) => setPlanningNo(e.target.value)} />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-600">
            {lines.length} mark(s) · {fmt(lines.reduce((s, l) => s + l.inspQty, 0))} pcs · {fmt(kg, 1)} kg
          </span>
          {/* Backlog 3.10: no silent disabled button. */}
          {!lines.length && <span className="text-xs font-semibold text-amber-800">To save: enter the pieces of at least one mark.</span>}
          <Button
            className="ml-auto"
            disabled={saving || !lines.length}
            onClick={async () => {
              setSaving(true);
              await onSave({ lines, readinessDate, proposedDate, planningNo, qapSl });
              setSaving(false);
            }}
          >
            Create draft call
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ order fields

function OrderFieldsDialog({ view, canEdit, onClose, onSave }: { view: OrderInspectionView; canEdit: boolean; onClose: () => void; onSave: (i: Record<string, unknown>) => Promise<boolean> }) {
  const f = view.fields;
  const [d, setD] = useState<Record<string, string>>({
    inspectionLeadDays: f.inspectionLeadDays === null ? '' : String(f.inspectionLeadDays),
    inspectionAddressee: f.inspectionAddressee ?? '',
    inspectionAddress: f.inspectionAddress ?? '',
    inspectionAgency: f.inspectionAgency ?? '',
    inspectionTo: f.inspectionTo ?? '',
    inspectionCc: f.inspectionCc ?? '',
  });
  const field = (k: string, label: string, help: string, area = false) => (
    <div>
      <label className={labelCls} htmlFor={`of-${k}`}>{label}</label>
      {area ? (
        <textarea id={`of-${k}`} rows={2} disabled={!canEdit} className={fieldCls} value={d[k]} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} />
      ) : (
        <input id={`of-${k}`} disabled={!canEdit} className={fieldCls} value={d[k]} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} />
      )}
      <p className="mt-1 text-[11px] text-slate-500">{help}</p>
    </div>
  );
  return (
    <Modal title="Inspection contacts of this order" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {field('inspectionLeadDays', 'Lead days', `Days the client needs before the inspection (blank = default ${view.defaults.leadDays}).`)}
        {field('inspectionAddressee', 'Addressee', `Letter is addressed to (blank = ${view.client ?? 'client'}).`)}
        {field('inspectionAddress', 'Addressee address', 'One line or several.', true)}
        {field('inspectionAgency', 'Utility / TPIA', 'Named in the letter: "forward this call to the department concerned (…)".')}
        {field('inspectionTo', 'Mail to', 'Addresses separated by , or ;')}
        {field('inspectionCc', 'Mail cc', 'Addresses separated by , or ;')}
        {canEdit && (
          <Button onClick={() => onSave({ ...d })} className="self-end">
            Save
          </Button>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ one call

type Runner = <T>(p: Promise<Result<T>>, ok?: string) => Promise<boolean>;

function CallCard({ call: c, orderId, canEdit, isAdmin, n8n, run }: { call: CallView; orderId: number; canEdit: boolean; isAdmin: boolean; n8n: boolean; run: Runner }) {
  const [open, setOpen] = useState(c.status !== 'CANCELLED' && c.status !== 'MICC_RECEIVED');
  const [dialog, setDialog] = useState<null | 'edit' | 'approve' | 'sent' | 'schedule' | 'result' | 'micc' | 'cancel'>(null);
  const draft = c.status === 'DRAFT';
  const showChecklist = draft || c.status === 'APPROVED';
  const red = c.checklist.filter((x) => !x.ok);

  return (
    <div className="rounded-lg border border-slate-200">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left hover:bg-slate-50">
        <span className="text-sm font-semibold text-slate-900">{c.callNo ?? `Draft #${c.id}`}</span>
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_TONE[c.status] ?? ''}`}>{CALL_STATUS_LABEL[c.status as CallStatus] ?? c.status}</span>
        <span className="text-xs text-slate-600">
          {c.lines.length} mark(s) · {fmt(c.totalQty)} pcs · {fmt(c.totalKg, 1)} kg structure{c.saleItemQty ? ` · ${fmt(c.saleItemQty)} pcs sale items (supplied separately)` : ''} · ready {dmy(c.readinessDate)} · proposed {dmy(c.proposedDate)}
          {c.qapSl ? ` · QAP ${c.qapSl}` : ''}
          {c.scheduledDate ? ` · confirmed ${dmy(c.scheduledDate)}` : ''}
          {c.sentDate ? ` · sent ${dmy(c.sentDate)} (${c.sentMode === 'N8N' ? 'mail' : 'by hand'})` : ''}
        </span>
        {showChecklist && (
          <span className={`ml-auto text-[11px] font-semibold ${red.length ? 'text-rose-700' : 'text-emerald-700'}`}>{red.length ? `${red.length} check(s) red` : 'Checklist green'}</span>
        )}
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t border-slate-100 p-3">
          <div className="flex flex-wrap gap-2">
            <a className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50" href={`/api/inspection-calls/${c.id}/letter.pdf`} target="_blank" rel="noreferrer">
              <FileDown className="h-3.5 w-3.5" /> Call letter PDF{draft ? ' (preview)' : ''}
            </a>
            <a className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50" href={`/api/inspection-calls/${c.id}/annexure.xlsx`}>
              <FileSpreadsheet className="h-3.5 w-3.5" /> Annexure-A Excel
            </a>
            <a className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50" href={`/execution/packing?order=${orderId}`}>
              <FileDown className="h-3.5 w-3.5" /> Packing / weight list
            </a>
            {canEdit && draft && <Button size="sm" variant="outline" onClick={() => setDialog('edit')}>Edit details / checklist</Button>}
            {draft && canEdit && (
              <Button
                size="sm"
                disabled={red.length > 0 && !isAdmin}
                title={red.length ? 'Enabled when the lot is ready and the pre-call checklist is green' : 'Numbers the call and mails letter + Annexure-A (cc Soumitra, Puja and you)'}
                onClick={() => {
                  if (red.length) return setDialog('approve');
                  if (window.confirm(`Raise and send this inspection call to ${c.toEmails ?? '(no address)'}? Preview the PDF first. Cc always: techsupport@laserpowerinfra.com, puja.agarwal@laserpowerinfra.com and you.`)) run(raiseInspectionCallAction(c.id, null), 'Inspection call raised.');
                }}
              >
                <Send /> Raise inspection call
              </Button>
            )}
            {draft && red.length > 0 && !isAdmin && <span className="self-center text-[11px] text-rose-700">Checklist must be green to raise the call</span>}
            {c.status === 'APPROVED' && canEdit && (
              <>
                <Button
                  size="sm"
                  disabled={!n8n}
                  title={n8n ? 'Mail the letter + Annexure-A from info@ceebuildcompany.com' : 'Mail (n8n) is not set up on the server'}
                  onClick={() => {
                    if (window.confirm(`Mail ${c.callNo} to ${c.toEmails ?? '(no address)'}${c.ccEmails ? `, cc ${c.ccEmails}` : ''}?`)) run(sendInspectionCallAction(c.id), 'Call mailed through n8n.');
                  }}
                >
                  <Send /> Send
                </Button>
                {!n8n && <span className="self-center text-[11px] text-rose-700">Mail (n8n) is not set up on the server – use “Mark as sent manually”.</span>}
                <Button size="sm" variant="outline" onClick={() => setDialog('sent')}>Mark as sent manually</Button>
                {isAdmin && (
                  <Button size="sm" variant="ghost" onClick={() => window.confirm('Reopen as draft? Approval is removed; the call no stays.') && run(moveInspectionCallAction(c.id, 'DRAFT', {}))}>
                    Reopen draft
                  </Button>
                )}
              </>
            )}
            {canEdit && (c.status === 'SENT' || c.status === 'SCHEDULED') && (
              <Button size="sm" onClick={() => setDialog('schedule')}>{c.status === 'SENT' ? 'Date confirmed' : 'Reschedule'}</Button>
            )}
            {canEdit && c.status === 'SCHEDULED' && (
              <Button size="sm" variant="outline" onClick={() => run(moveInspectionCallAction(c.id, 'INSPECTED', { inspectedDate: today() }))}>Mark inspected</Button>
            )}
            {canEdit && (c.status === 'SCHEDULED' || c.status === 'INSPECTED') && <Button size="sm" onClick={() => setDialog('result')}>Record result</Button>}
            {canEdit && (c.status === 'ACCEPTED' || c.status === 'REWORK') && <Button size="sm" onClick={() => setDialog('micc')}>MICC received</Button>}
            {canEdit && ['DRAFT', 'APPROVED', 'SENT', 'SCHEDULED'].includes(c.status) && (draft || isAdmin) && (
              <Button size="sm" variant="destructive" onClick={() => setDialog('cancel')}>Cancel call</Button>
            )}
          </div>

          <div className="grid gap-2 text-xs text-slate-700 sm:grid-cols-2 lg:grid-cols-3">
            <div><b>To:</b> {c.addresseeName ?? '–'}</div>
            <div><b>Mail:</b> {c.toEmails ?? '–'}{c.ccEmails ? ` · cc ${c.ccEmails}` : ''}</div>
            <div><b>Utility / TPIA:</b> {c.agency ?? '–'}</div>
            <div><b>Contact:</b> {[c.contactPerson, c.contactMobile].filter(Boolean).join(' - ') || '–'}</div>
            <div><b>Planning no:</b> {c.planningNo ?? '–'} · <b>Lead:</b> {c.leadDays ?? '–'} days</div>
            {c.approvedByName && <div><b>Approved:</b> {c.approvedByName}{c.overrideNote ? ` (override: ${c.overrideNote})` : ''}</div>}
            {c.inspector && <div><b>Inspector:</b> {c.inspector}</div>}
            {c.inspectedDate && <div><b>Inspected:</b> {dmy(c.inspectedDate)}{c.resultRemarks ? ` · ${c.resultRemarks}` : ''}</div>}
            {c.miccNo && <div><b>MICC:</b> {c.miccNo} dt {dmy(c.miccDate)}</div>}
            {c.sentCopy && (
              <div>
                <b>Sent copy:</b>{' '}
                <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(c.sentCopy.key)}`} target="_blank" rel="noreferrer">
                  {c.sentCopy.name}
                </a>
                {c.sentMode === 'MANUAL' ? ' (mailed by hand)' : ''}
              </div>
            )}
            {c.cancelReason && <div className="text-rose-700"><b>Cancelled:</b> {c.cancelReason}</div>}
          </div>

          {showChecklist && (
            <ul className="grid gap-1 sm:grid-cols-2">
              {c.checklist.map((x) => (
                <li key={x.key} className={`flex items-start gap-1.5 rounded px-2 py-1 text-xs ${x.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'}`}>
                  {x.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                  <span>
                    <b>{x.label}</b>
                    {x.manual ? ' (tick)' : ''}: {x.detail}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="overflow-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Mark</th>
                  <th className={th} title="Client's approved drawing no. / rev, our part drawing no. in brackets">Drg no / rev (ours)</th>
                  <th className={th}>Section</th>
                  <th className={th}>RM type</th>
                  <th className={th}>L mm</th>
                  <th className={th}>Unit wt</th>
                  <th className={th}>BOM nos</th>
                  <th className={th}>BOM kg</th>
                  <th className={th}>Insp. nos</th>
                  <th className={th}>Insp. kg</th>
                  <th className={th}>Accepted</th>
                  <th className={th}>Rework</th>
                </tr>
              </thead>
              <tbody>
                {c.lines.map((l) => (
                  <tr key={l.id}>
                    <td className={`${td} font-semibold`}>
                      <PartMark markNo={l.markNo} partNo={l.partNo} />
                      {l.exMark && <span className="ml-1 text-[11px] font-normal text-slate-500" title="Galvanised parts reused from store (old mark)">({l.exMark})</span>}
                      {l.saleItem && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-900" title={l.saleItem}>Sale item – supplied separately</span>}
                    </td>
                    <td className={td}>
                      {canEdit && draft ? (
                        <button
                          type="button"
                          className="text-blue-700 hover:underline"
                          onClick={() => {
                            const v = window.prompt(`Approved drawing no for ${l.markNo} (add " / rev" after it)`, [l.drawingNo, l.drawingRev].filter(Boolean).join(' / '));
                            if (v === null) return;
                            const [no, rev] = v.split('/').map((x) => x.trim());
                            run(updateInspectionCallLineAction(l.id, { drawingNo: no ?? '', drawingRev: rev ?? '' }));
                          }}
                        >
                          {drawingRefLabel([l.drawingNo, l.drawingRev].filter(Boolean).join(' / '), l.ourDrawingNo) || 'add'}
                        </button>
                      ) : (
                        drawingRefLabel([l.drawingNo, l.drawingRev].filter(Boolean).join(' / '), l.ourDrawingNo) || '–'
                      )}
                    </td>
                    <td className={td}>{l.section ?? '–'}</td>
                    <td className={td}>{l.rmType ?? '–'}</td>
                    <td className={td}>{l.lengthMm ?? '–'}</td>
                    <td className={td}>{fmt(l.unitWtKg, 3)}</td>
                    <td className={td}>{fmt(l.bomQty)}</td>
                    <td className={td}>{fmt(l.bomKg, 1)}</td>
                    <td className={`${td} font-semibold`}>{fmt(l.inspQty)}</td>
                    <td className={td}>{fmt(l.inspKg, 1)}</td>
                    <td className={td}>{fmt(l.acceptedQty)}</td>
                    <td className={td}>{l.reworkQty ? `${l.reworkQty} (${l.reworkReason ?? ''})` : fmt(l.reworkQty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {dialog === 'edit' && <EditCallDialog call={c} onClose={() => setDialog(null)} run={run} />}
      {dialog === 'approve' && <ApproveDialog call={c} onClose={() => setDialog(null)} run={run} />}
      {dialog === 'sent' && (
        <SimpleDialog
          title={`Mark ${c.callNo} as sent`}
          fields={[{ key: 'date', label: 'Date mailed', type: 'date', initial: today() }]}
          onClose={() => setDialog(null)}
          onSave={(v) => run(markInspectionCallSentAction(c.id, v.date), 'Marked as sent.')}
        />
      )}
      {dialog === 'schedule' && (
        <SimpleDialog
          title={`Confirmed inspection date – ${c.callNo}`}
          fields={[
            { key: 'scheduledDate', label: 'Confirmed inspection date', type: 'date', initial: c.scheduledDate ?? c.proposedDate ?? '' },
            { key: 'inspector', label: 'Inspector', initial: c.inspector ?? '' },
            { key: 'agency', label: 'Inspecting agency (utility / TPIA)', initial: c.agency ?? '' },
          ]}
          onClose={() => setDialog(null)}
          onSave={(v) => run(moveInspectionCallAction(c.id, 'SCHEDULED', v), 'Inspection date saved.')}
        />
      )}
      {dialog === 'result' && <ResultDialog call={c} onClose={() => setDialog(null)} run={run} />}
      {dialog === 'micc' && (
        <SimpleDialog
          title={`MICC received – ${c.callNo}`}
          fields={[
            { key: 'miccNo', label: 'MICC no', initial: '' },
            { key: 'miccDate', label: 'MICC date', type: 'date', initial: today() },
          ]}
          onClose={() => setDialog(null)}
          onSave={(v) => run(recordInspectionMiccAction(c.id, v), 'MICC recorded (MC no set on the register entry).')}
        />
      )}
      {dialog === 'cancel' && (
        <SimpleDialog
          title={`Cancel ${c.callNo ?? `draft #${c.id}`}`}
          fields={[{ key: 'reason', label: 'Reason', initial: '' }]}
          onClose={() => setDialog(null)}
          onSave={(v) => run(cancelInspectionCallAction(c.id, v.reason), 'Call cancelled; its pieces are free for another call.')}
        />
      )}
    </div>
  );
}

function SimpleDialog({
  title,
  fields,
  onClose,
  onSave,
}: {
  title: string;
  fields: { key: string; label: string; type?: string; initial: string }[];
  onClose: () => void;
  onSave: (v: Record<string, string>) => Promise<boolean>;
}) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, f.initial])));
  const [saving, setSaving] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          const ok = await onSave(v);
          setSaving(false);
          if (ok) onClose();
        }}
      >
        {fields.map((f) => (
          <div key={f.key}>
            <label className={labelCls} htmlFor={`sd-${f.key}`}>{f.label}</label>
            <input id={`sd-${f.key}`} type={f.type ?? 'text'} className={fieldCls} value={v[f.key]} onChange={(e) => setV((x) => ({ ...x, [f.key]: e.target.value }))} />
          </div>
        ))}
        <Button type="submit" disabled={saving} className="self-end">Save</Button>
      </form>
    </Modal>
  );
}

function EditCallDialog({ call: c, onClose, run }: { call: CallView; onClose: () => void; run: Runner }) {
  const [d, setD] = useState({
    readinessDate: c.readinessDate ?? '',
    proposedDate: c.proposedDate ?? '',
    leadDays: c.leadDays === null ? '' : String(c.leadDays),
    addresseeName: c.addresseeName ?? '',
    addresseeAddress: c.addresseeAddress ?? '',
    agency: c.agency ?? '',
    toEmails: c.toEmails ?? '',
    ccEmails: c.ccEmails ?? '',
    place: c.place ?? '',
    contactPerson: c.contactPerson ?? '',
    contactMobile: c.contactMobile ?? '',
    planningNo: c.planningNo ?? '',
    calibrationValidTill: c.calibrationValidTill ?? '',
    remarks: c.remarks ?? '',
  });
  const [ticks, setTicks] = useState({ checkQap: c.checkQap, checkCalibration: c.checkCalibration, checkPacking: c.checkPacking });
  const [lineQty, setLineQty] = useState<Record<string, string>>(() => Object.fromEntries(c.lines.map((l) => [l.markNo, String(l.inspQty)])));
  const linesChanged = useMemo(() => c.lines.some((l) => String(l.inspQty) !== lineQty[l.markNo]), [c.lines, lineQty]);
  const text = (k: keyof typeof d, label: string, type = 'text') => (
    <div>
      <label className={labelCls} htmlFor={`ec-${k}`}>{label}</label>
      <input id={`ec-${k}`} type={type} className={fieldCls} value={d[k]} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} />
    </div>
  );
  return (
    <Modal title={`Edit draft #${c.id}`} onClose={onClose} wide>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const input: Record<string, unknown> = { ...d, ...ticks };
          if (linesChanged) input.lines = c.lines.map((l) => ({ markNo: l.markNo, inspQty: Number(lineQty[l.markNo]) || 0 }));
          if (await run(updateInspectionCallAction(c.id, input), 'Draft saved.')) onClose();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {text('readinessDate', 'Readiness date', 'date')}
          {text('proposedDate', 'Proposed inspection date', 'date')}
          {text('leadDays', 'Lead days', 'number')}
          {text('addresseeName', 'Addressee')}
          {text('agency', 'Utility / TPIA')}
          {text('planningNo', 'Planning no')}
          {text('toEmails', 'Mail to')}
          {text('ccEmails', 'Mail cc')}
          {text('contactPerson', 'Contact person')}
          {text('contactMobile', 'Contact mobile')}
        </div>
        <div>
          <label className={labelCls} htmlFor="ec-addr">Addressee address</label>
          <textarea id="ec-addr" rows={2} className={fieldCls} value={d.addresseeAddress} onChange={(e) => setD((x) => ({ ...x, addresseeAddress: e.target.value }))} />
        </div>
        {text('place', 'Place of inspection')}
        <fieldset className="rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-700">Checklist (manual ticks)</legend>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={ticks.checkQap} onChange={(e) => setTicks((t) => ({ ...t, checkQap: e.target.checked }))} /> QAP / type test ready
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={ticks.checkCalibration} onChange={(e) => setTicks((t) => ({ ...t, checkCalibration: e.target.checked }))} /> Calibration certificates valid till
            </label>
            <input type="date" aria-label="Calibration valid till" className="rounded border border-slate-200 px-1 py-0.5 text-xs" value={d.calibrationValidTill} onChange={(e) => setD((x) => ({ ...x, calibrationValidTill: e.target.value }))} />
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={ticks.checkPacking} onChange={(e) => setTicks((t) => ({ ...t, checkPacking: e.target.checked }))} /> Packing list ready
            </label>
          </div>
        </fieldset>
        <fieldset className="rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-700">Lot qty (0 removes the mark)</legend>
          <div className="flex flex-wrap gap-3">
            {c.lines.map((l) => (
              <label key={l.id} className="flex items-center gap-1 text-xs">
                <PartMark markNo={l.markNo} partNo={l.partNo} />
                <input type="number" min={0} className="w-20 rounded border border-slate-200 px-1 py-0.5 text-xs" value={lineQty[l.markNo]} onChange={(e) => setLineQty((q) => ({ ...q, [l.markNo]: e.target.value }))} />
              </label>
            ))}
          </div>
        </fieldset>
        {text('remarks', 'Remarks')}
        <Button type="submit" className="self-end">Save draft</Button>
      </form>
    </Modal>
  );
}

function ApproveDialog({ call: c, onClose, run }: { call: CallView; onClose: () => void; run: Runner }) {
  const [note, setNote] = useState('');
  const red = c.checklist.filter((x) => !x.ok);
  return (
    <Modal title={`Approve draft #${c.id}`} onClose={onClose}>
      <div className="flex flex-col gap-3 text-xs">
        <p>
          {c.lines.length} mark(s), {fmt(c.totalQty)} pcs, {fmt(c.totalKg, 1)} kg, proposed {dmy(c.proposedDate)}. The call gets the next CCPL number on approval.
        </p>
        {red.length > 0 ? (
          <>
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-800">
              <b>Not green:</b>
              <ul className="ml-4 list-disc">
                {red.map((x) => (
                  <li key={x.key}>{x.label}: {x.detail}</li>
                ))}
              </ul>
            </div>
            <label className={labelCls} htmlFor="ap-note">Override remark (Admin, audited)</label>
            <textarea id="ap-note" rows={2} className={fieldCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </>
        ) : (
          <p className="font-semibold text-emerald-700">Checklist all green.</p>
        )}
        <Button
          className="self-end"
          onClick={async () => {
            if (await run(approveInspectionCallAction(c.id, note), 'Call approved.')) onClose();
          }}
        >
          {red.length ? 'Approve with override' : 'Approve'}
        </Button>
      </div>
    </Modal>
  );
}

function ResultDialog({ call: c, onClose, run }: { call: CallView; onClose: () => void; run: Runner }) {
  const [date, setDate] = useState(c.inspectedDate ?? c.scheduledDate ?? today());
  const [remarks, setRemarks] = useState('');
  const [rows, setRows] = useState<Record<number, { acceptedQty: string; reworkQty: string; reworkReason: string }>>(() =>
    Object.fromEntries(c.lines.map((l) => [l.id, { acceptedQty: String(l.inspQty), reworkQty: '0', reworkReason: '' }])),
  );
  const set = (id: number, k: 'acceptedQty' | 'reworkQty' | 'reworkReason', v: string) => setRows((r) => ({ ...r, [id]: { ...r[id], [k]: v } }));
  return (
    <Modal title={`Inspection result – ${c.callNo}`} onClose={onClose} wide>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-slate-600">Accepted pieces go to the Inspection / MC register (DI and dispatch use it). Rework is kept on the call.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="rs-date">Inspection date</label>
            <input id="rs-date" type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rs-rem">Remarks</label>
            <input id="rs-rem" className={fieldCls} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
        </div>
        <table className="w-full">
          <thead className="bg-slate-50">
            <tr>
              <th className={th}>Mark</th>
              <th className={th}>Offered</th>
              <th className={th}>Accepted</th>
              <th className={th}>Rework</th>
              <th className={th}>Rework reason</th>
            </tr>
          </thead>
          <tbody>
            {c.lines.map((l) => (
              <tr key={l.id}>
                <td className={`${td} font-semibold`}><PartMark markNo={l.markNo} partNo={l.partNo} /></td>
                <td className={td}>{fmt(l.inspQty)}</td>
                <td className={td}>
                  <input type="number" min={0} aria-label={`Accepted ${l.markNo}`} className="w-20 rounded border border-slate-200 px-1 py-0.5 text-xs" value={rows[l.id].acceptedQty} onChange={(e) => set(l.id, 'acceptedQty', e.target.value)} />
                </td>
                <td className={td}>
                  <input type="number" min={0} aria-label={`Rework ${l.markNo}`} className="w-20 rounded border border-slate-200 px-1 py-0.5 text-xs" value={rows[l.id].reworkQty} onChange={(e) => set(l.id, 'reworkQty', e.target.value)} />
                </td>
                <td className={td}>
                  <input aria-label={`Rework reason ${l.markNo}`} className="w-full rounded border border-slate-200 px-1 py-0.5 text-xs" value={rows[l.id].reworkReason} onChange={(e) => set(l.id, 'reworkReason', e.target.value)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Button
          className="self-end"
          onClick={async () => {
            const lines = c.lines.map((l) => ({ id: l.id, ...rows[l.id] }));
            if (await run(recordInspectionResultAction(c.id, { inspectedDate: date, remarks, lines }), 'Result saved.')) onClose();
          }}
        >
          Save result
        </Button>
      </div>
    </Modal>
  );
}
