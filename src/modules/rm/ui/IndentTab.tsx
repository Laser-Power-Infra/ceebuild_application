'use client';

import { isAdminRole } from '@/lib/auth/session';
import { SupplyHoldNote } from '@/modules/assembly/ui/SupplyHoldNote';
import { useCallback, useEffect, useState } from 'react';
import { Ban, CheckCircle2, Download, Play, Trash2 } from 'lucide-react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { strategyLabel, type Strategy } from '@/lib/planning/cutting';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { boughtOutOnBomAction, cancelIndentAction, deleteIndentAction, exportIndentExcelAction, exportIndentSupplierCopyAction, generateIndentAction, issueIndentAction, listOrderIndentsAction, stockFirstPreviewAction } from '@/app/actions/rm';
import type { StockFirstPreview } from '@/lib/rm/stockFirst';
import { getPlanSettingsAction } from '@/app/actions/settings';
import type { PlanSettingsValues } from '@/modules/settings/types';
import type { IndentDetail } from '../columns';
import { SupplierComparative } from './SupplierComparative';
import { Badge, Card, ComparisonTable, LINE_TYPE_LABEL, Notice, PatternTable, SettingsNote, SimpleTable, type Tone } from './parts';
import { can } from '@/lib/auth/permissions';
import { BalanceTable, IndentSummaryView } from './IndentSummary';
import { IndentRegisterTable } from './IndentRegister';
import { IndentLinesTable } from './IndentLinesTable';
import { ErpIndentPanel } from './ErpIndentPanel';
import { IssuedIndentDriftNote } from './IssuedIndentDriftNote';
import { IndentSplitPanel } from './IndentSplitPanel';
import { ProvisionalTag } from '@/modules/orders/ui/ProvisionalTag';
import { isPoAwaitedNo } from '@/lib/orders/poAwaited';
import { IndentDrawingPanel } from '@/modules/drawingmap/ui/IndentDrawingPanel';
import { DraftLinesToApprove, VALIDATE_LINES_ID } from '@/modules/drawingmap/ui/DraftLinesToApprove';

export const STATUS_TONE: Record<string, Tone> = { DRAFT: 'amber', ISSUED: 'green', CANCELLED: 'slate', LEGACY: 'slate' };
/** Status words of the order's indent list (Puja 11-12-2026: a draft reads "Draft – not issued" – it is on no other list). */
const statusWord = (s: string) => (s === 'DRAFT' ? 'Draft – not issued' : s.toLowerCase());

function downloadCsv(ind: IndentDetail) {
  // INTERNAL (Ordered to / status); suppliers get the Supplier copy.
  const head = ['Indent no', 'Section', 'Bar length (mm)', 'Type', 'For mark', 'Pieces/bar', 'Bars', 'Buffer bars', 'Total bars', 'kg/m', 'Weight (kg)', 'Ordered to', 'Status'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = ind.lines.map((l) =>
    [ind.indentNo, l.sectionLabel, l.barLengthMm, LINE_TYPE_LABEL[l.lineType], l.forMark ?? '', l.piecesPerBar ?? '', l.bars, l.bufferBars, l.bars + l.bufferBars, l.kgPerM, l.wtKg, l.orderedToLabel, l.status].map(esc).join(','),
  );
  const blob = new Blob([[head.map(esc).join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${ind.indentNo}-INTERNAL.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function downloadBase64(base64: string, fileName: string, type: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Logical RM indent of one order: generate from the ✓ Correct BOM, compare Mixed vs 6 m, issue. */
export function IndentTab({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const canEdit = isAdminRole(role) || role === 'User';
  const [indents, setIndents] = useState<IndentDetail[] | null>(null);
  const [settings, setSettings] = useState<PlanSettingsValues | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [strategy, setStrategy] = useState<Strategy>('MIXED');
  const [remarks, setRemarks] = useState('');
  const [cancelling, setCancelling] = useState<IndentDetail | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // Stock first (Puja 11-12-2026): step 1 of the Generate window = free stock that goes to this order first.
  const [preview, setPreview] = useState<StockFirstPreview | null>(null);
  const [previewErr, setPreviewErr] = useState('');
  const [notice, setNotice] = useState<{ text: string; tone: 'green' | 'amber' } | null>(null);
  // Bumped on every reload: the "every line – from stock / to buy" register below re-reads with it.
  const [version, setVersion] = useState(0);
  const [bo, setBo] = useState<{ id: number; mark: string | null; item: string; qty: number; kg: number | null }[]>([]);
  useEffect(() => {
    void boughtOutOnBomAction(orderId).then((r) => r.success && setBo(r.data));
  }, [orderId, version]);

  const load = useCallback(async () => {
    const [r, s] = await Promise.all([listOrderIndentsAction(orderId), getPlanSettingsAction()]);
    setVersion((v) => v + 1);
    if (r.success) {
      setIndents(r.data);
      // Opened with #validate-lines (/plan "Approve", My tasks): the draft primary indent whose lines are to approve.
      const wantDraft = typeof window !== 'undefined' && window.location.hash === `#${VALIDATE_LINES_ID}` ? r.data.find((i) => i.kind === 'PRIMARY' && i.status === 'DRAFT') : undefined;
      setSelected((cur) => (cur && r.data.some((i) => i.id === cur) ? cur : (wantDraft ?? r.data.find((i) => i.status !== 'CANCELLED') ?? r.data[0])?.id ?? null));
    } else setError(r.error);
    if (s.success) setSettings(s.data);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!generating) return;
    let live = true;
    setPreview(null);
    setPreviewErr('');
    void stockFirstPreviewAction(orderId, strategy).then((r) => {
      if (!live) return;
      if (r.success) setPreview(r.data);
      else setPreviewErr(r.error);
    });
    return () => {
      live = false;
    };
  }, [generating, strategy, orderId]);

  const generate = async () => {
    setBusy(true);
    setError('');
    const r = await generateIndentAction(orderId, strategy, remarks);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setGenerating(false);
    setRemarks('');
    setSelected(null);
    setNotice({ text: r.data.message, tone: r.data.tone });
    await load();
    onChanged?.();
  };

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, after?: () => void) => {
    setBusy(true);
    setError('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error ?? 'Failed');
    after?.();
    await load();
    onChanged?.();
  };

  if (indents === null) return <p className="text-sm text-slate-500">Loading indents…</p>;
  const ind = indents.find((i) => i.id === selected) ?? null;
  const issuedPrimary = indents.find((i) => i.kind === 'PRIMARY' && i.status === 'ISSUED');

  return (
    <div className="flex flex-col gap-4">
      <SupplyHoldNote orderId={orderId} context="indent" />
      <IssuedIndentDriftNote orderId={orderId} reloadKey={version} />
      <Card
        title="Logical RM indent"
        actions={
          canEdit ? (
            <Button onClick={() => setGenerating(true)} disabled={busy}>
              <Play /> Generate indent
            </Button>
          ) : (
            <span className="text-xs text-slate-500">Sign in to generate indents</span>
          )
        }
      >
        <p className="mb-3 text-xs text-slate-500">
          Made from the order&apos;s ✓ Correct BOM (while the BOM is not validated: from the draft BOM – marked &quot;BOM not validated&quot;, not issuable, made again automatically once the BOM is ✓ Correct). High-volume marks get custom bars that are an exact multiple of the piece (+ end allowance); the rest is nested on 6 m bars
          (first-fit decreasing). Supply tolerance is plus only, never negative. Pieces per bar are decided on the ordered length + {settings?.nestPlusMm ?? 20} mm (the supplier gives +20 to +30 mm); store / offcut bars are used only at {settings?.stockMinYieldPct ?? 60}% yield or more.
        </p>
        {settings && <SettingsNote settings={settings} confirmed={settings.confirmed} isAdmin={isAdminRole(role)} />}
        <div className="mt-3">
          <FormError error={error} />
        </div>
        {notice && (
          <div className="mt-3">
            <Notice tone={notice.tone}>{notice.text}</Notice>
          </div>
        )}
        {indents.length > 0 && (
          <div className="mt-3">
            <SimpleTable
              head={['Indent no', 'Kind', 'Plan', 'Status', 'Bars', 'MT', 'Created', 'Issued']}
              align={['left', 'left', 'left', 'left', 'right', 'right', 'left', 'left']}
              rows={indents.map((i) => [
                <button
                  key="n"
                  type="button"
                  onClick={() => setSelected(i.id)}
                  className={`font-semibold hover:underline ${i.id === selected ? 'text-blue-700' : 'text-slate-800'}`}
                >
                  {i.indentNo}
                </button>,
                i.kind === 'PRIMARY' ? 'Primary' : 'Supplementary',
                strategyLabel(i.strategy),
                <span key="s" className="inline-flex flex-wrap gap-1">
                  <Badge tone={STATUS_TONE[i.status]}>{statusWord(i.status)}</Badge>
                  {i.plannedOnDraftBom && i.status === 'DRAFT' && <Badge tone="red">BOM not validated – not issuable</Badge>}
                </span>,
                fmtNum(i.totalBars, 0),
                fmtNum(i.totalWtKg / 1000, 3),
                `${new Date(i.createdAt).toLocaleDateString('en-IN')} · ${i.createdByName ?? '–'}`,
                i.issuedAt ? `${new Date(i.issuedAt).toLocaleDateString('en-IN')} · ${i.issuedByName ?? '–'}` : '–',
              ])}
            />
          </div>
        )}
        {indents.length === 0 && <p className="mt-3 text-sm text-slate-600">No indent yet for this order.</p>}
      </Card>

      {indents.some((i) => i.status === 'ISSUED') && (
        // Puja 11-12-2026: the same register as RM Indent (/planning/indent) for this order – every line of the issued
        // indent + issued supplementary indents (a draft is not on the register: it is the list above until issued),
        // required = from stock + already cut + to buy, stock lots used, hold; filters as on /planning/indent.
        <Card title="Every issued indent line – required, from stock, already cut, to buy (issued indent + supplementary)">
          <IndentRegisterTable orderId={orderId} reloadKey={version} />
        </Card>
      )}

      {bo.length > 0 && !indents.some((i) => i.status === 'ISSUED') && (
        // Puja 17-12-2026: bought-outs belong to the indent too – here until it is issued, then on the register above.
        <Card title={`Bought-out items of this order – ${bo.length} to buy with the indent`}>
          <SimpleTable head={['Mark', 'Item', 'Nos', 'kg']} align={['left', 'left', 'right', 'right']} rows={bo.map((b) => [b.mark ?? '–', b.item, fmtNum(b.qty, 0), b.kg ? fmtNum(b.kg, 1) : '–'])} />
          <p className="mt-2 text-xs text-slate-500">They go to the purchase list under the indent no. when the indent is issued.</p>
        </Card>
      )}

      {ind && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900">{ind.indentNo}</h3>
            <Badge tone={STATUS_TONE[ind.status]}>{statusWord(ind.status)}</Badge>
            <Badge tone="blue">{ind.kind === 'PRIMARY' ? 'Primary' : 'Supplementary'}</Badge>
            <span className="text-xs text-slate-500">{strategyLabel(ind.strategy)}</span>
            {ind.remarks && <span className="text-xs text-slate-500">· {ind.remarks}</span>}
            <div className="flex-1" />
            <Button variant="outline" onClick={() => downloadCsv(ind)} title="Internal: not for suppliers">
              <Download /> CSV (internal)
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              title="Internal indent workbook, tracked by the indent no. (no party name / PO no.): INDENT, SECTION SUMMARY, CHANGES-HOLD, OFFCUT USED, NOTES"
              onClick={async () => {
                setBusy(true);
                setError('');
                const r = await exportIndentExcelAction(ind.id);
                setBusy(false);
                if (r.success) downloadBase64(r.data.base64, r.data.fileName, XLSX_MIME);
                else setError(r.error);
              }}
            >
              <Download /> Excel (internal)
            </Button>
            {/* Issued indents only (Puja 11-12-2026): a draft's requirement never goes to a supplier. */}
            {ind.status === 'ISSUED' && (
              <Button
                variant="outline"
                disabled={busy}
                title="To send to suppliers: sections, lengths, nos, weight and terms only – no client, party, PO or project names"
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  const r = await exportIndentSupplierCopyAction(ind.id);
                  setBusy(false);
                  if (r.success) downloadBase64(r.data.base64, r.data.fileName, XLSX_MIME);
                  else setError(r.error);
                }}
              >
                <Download /> Supplier copy
              </Button>
            )}
            {ind.kind === 'PRIMARY' && ind.status === 'DRAFT' && (
              // Puja 11-12-2026 (rule 230): a draft is not on "Indent lines to approve" – its lines are approved right
              // here ("Lines to approve" below), before the issue.
              <a
                href={`#${VALIDATE_LINES_ID}`}
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(VALIDATE_LINES_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
                title="Lines to approve (below): accept / fix the draft's lines before it is issued"
              >
                Validate lines
              </a>
            )}
            {canEdit && ind.status === 'DRAFT' && (
              <Button
                disabled={busy || (ind.kind === 'PRIMARY' && !!issuedPrimary) || !!ind.plannedOnDraftBom}
                title={
                  ind.plannedOnDraftBom
                    ? 'Planned on the draft BOM – not issuable. Made again automatically once the BOM is ✓ Correct.'
                    : ind.kind === 'PRIMARY' && issuedPrimary
                      ? `Cancel ${issuedPrimary.indentNo} first`
                      : 'Lock this indent and send it to purchase'
                }
                onClick={() => {
                  if (!window.confirm(`Issue ${ind.indentNo}? Issued indents cannot be changed. The stock it is met from is allocated now and planned for production.`)) return;
                  void run(async () => {
                    const r = await issueIndentAction(ind.id);
                    // Rule 237: what was allocated from stock and planned (cards made / released / held with the reason).
                    if (r.success && r.data.metFromStock) setNotice({ text: r.data.metFromStock, tone: 'green' });
                    return r;
                  });
                }}
              >
                <CheckCircle2 /> Issue
              </Button>
            )}
            {canEdit && ind.status !== 'CANCELLED' && (
              <Button variant="outline" disabled={busy} onClick={() => setCancelling(ind)}>
                <Ban /> Cancel
              </Button>
            )}
            {isAdminRole(role) && ind.status === 'DRAFT' && (
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Delete draft ${ind.indentNo}? It stays in the audit log.`)) void run(() => deleteIndentAction(ind.id), () => setSelected(null));
                }}
              >
                <Trash2 /> Delete
              </Button>
            )}
          </div>

          {/* reloadKey: "X of Y lines confirmed" follows an accept / fix in Lines to approve below. */}
          {ind.kind === 'PRIMARY' && ind.status !== 'CANCELLED' && <IndentDrawingPanel key={`${ind.id}-${ind.status}`} orderId={orderId} indentId={ind.id} role={role} reloadKey={version} onIssued={() => void load().then(() => onChanged?.())} />}
          {ind.kind === 'PRIMARY' && ind.status === 'DRAFT' && <DraftLinesToApprove orderId={orderId} indentId={ind.id} role={role} reloadKey={version} onChanged={() => void load().then(() => onChanged?.())} />}
          {ind.plannedOnDraftBom && ind.status === 'DRAFT' && (
            <Notice tone="red">
              BOM not validated – draft indent from the draft BOM, not issuable. Once Tanmay marks the BOM ✓ Correct this draft is made again from it automatically (stock first) and cancelled.
            </Notice>
          )}
          {!ind.settings.confirmed && <Notice tone="amber">Made with planning settings not yet confirmed by the plant (end allowance, buffer %). Regenerate once they are confirmed.</Notice>}
          {ind.warnings.length > 0 && (
            <Notice tone="amber">
              <ul className="list-disc pl-4">
                {ind.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Notice>
          )}

          <div className="flex flex-wrap gap-3">
            <Kpi label="Bars to order" value={fmtNum(ind.totalBars, 0)} />
            <Kpi label="Indent weight (MT)" value={fmtNum(ind.totalWtKg / 1000, 3)} />
            {ind.comparison && (
              <>
                <Kpi label="Yield" value={`${fmtNum((ind.strategy !== 'STANDARD' ? ind.comparison.mixed : ind.comparison.standard).totals.yieldPct, 1)}%`} tone="green" />
                <Kpi label="Mixed saves vs 6 m (MT)" value={fmtNum(ind.comparison.savingKg / 1000, 3)} tone={ind.comparison.savingKg > 0 ? 'green' : undefined} />
              </>
            )}
          </div>

          <IndentSummaryView summary={ind.summary} money={ind.money} rule={ind.rule} />

          {ind.comparison && (
            <Card title="Mixed vs 6 m-only">
              <ComparisonTable comparison={ind.comparison} />
            </Card>
          )}

          <Card title="Indent lines – Ordered to">
            {isPoAwaitedNo(ind.order.poNumber) && (
              <p className="mb-2 text-xs text-violet-900">
                <ProvisionalTag po={ind.order.poNumber} /> These lines are for an order whose client PO has not come yet; they may be ordered / taken from stock now (backlog 3.10).
              </p>
            )}
            <IndentLinesTable ind={ind} canOrder={can(role, 'indent.order')} onSaved={() => void load()} />
            {/* Backlog 3.10: part of a line from store stock (same section + bar length) – a stock-assign request Puja approves. */}
            <IndentSplitPanel indentId={ind.id} canAsk={can(role, 'stock.edit') || can(role, 'indent.order')} onSaved={() => void load()} />
          </Card>

          {ind.status === 'ISSUED' && <ErpIndentPanel indentId={ind.id} canEdit={can(role, 'indent.order')} />}

          {can(role, 'money.view') && <SupplierComparative indentId={ind.id} />}

          <Card title="Bar cutting patterns">
            <PatternTable patterns={ind.patterns} />
          </Card>
        </>
      )}

      {generating && (
        <Modal title="Generate RM indent" onClose={() => setGenerating(false)} wide>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void generate();
            }}
          >
            {preview?.bomDraft && (
              // Puja 11-12-2026 "Draft indent from draft BOM".
              <Notice tone="amber">
                BOM not validated – the draft indent is made from the draft BOM and is not issuable. Once Tanmay marks the BOM ✓ Correct it is made again from it automatically and this draft is cancelled.
              </Notice>
            )}
            <StockFirstStepView preview={preview} error={previewErr} strategy={strategy} />
            <fieldset className="flex flex-col gap-2 text-sm">
              <legend className={labelCls}>Step 2 – Plan</legend>
              <label className="flex items-start gap-2">
                <input type="radio" name="strategy" checked={strategy === 'MIXED'} onChange={() => setStrategy('MIXED')} className="mt-1" />
                <span>
                  <strong>Mixed</strong> – custom exact-multiple lengths for high-volume marks, rest on 6 m bars
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="strategy" checked={strategy === 'COMMON'} onChange={() => setStrategy('COMMON')} className="mt-1" />
                <span>
                  <strong>Common lengths (6–7 m)</strong> – every piece length gets one common bar length (mixed / new lengths up to the max bar), least bar metres
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="strategy" checked={strategy === 'STANDARD'} onChange={() => setStrategy('STANDARD')} className="mt-1" />
                <span>
                  <strong>6 m only</strong> – every piece nested on standard bars
                </span>
              </label>
              <p className="text-xs text-slate-500">Both are calculated; the comparison is saved with the indent either way.</p>
            </fieldset>
            <div>
              <label className={labelCls} htmlFor="ind-remarks">
                Remarks
              </label>
              <input id="ind-remarks" className={fieldCls} value={remarks} maxLength={1000} onChange={(e) => setRemarks(e.target.value)} />
            </div>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={() => setGenerating(false)}>
                Close
              </Button>
              <Button type="submit" disabled={busy || (!preview && !previewErr) || preview?.step === 'BLOCKED'}>
                <Play />{' '}
                {busy
                  ? 'Planning…'
                  : !preview && !previewErr
                    ? 'Checking stock…'
                    : preview?.bomDraft
                      ? 'Generate draft from the draft BOM (not issuable)'
                      : preview?.step === 'GENERATE_STOCK_ON_ISSUE'
                        ? 'Generate draft (stock allocated on issue)'
                        : 'Generate draft'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {cancelling && (
        <Modal title={`Cancel ${cancelling.indentNo}`} onClose={() => setCancelling(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => cancelIndentAction(cancelling.id, reason), () => {
                setCancelling(null);
                setReason('');
              });
            }}
          >
            <div>
              <label className={labelCls} htmlFor="cancel-reason">
                Reason
              </label>
              <textarea id="cancel-reason" required className={fieldCls} rows={3} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            </div>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={() => setCancelling(null)}>
                Back
              </Button>
              <Button variant="destructive" type="submit" disabled={busy || !reason.trim()}>
                <Ban /> Cancel indent
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

const APPROVALS_HREF = '/production/approval-requests';

/** Step 1 of the Generate window (Puja 11-12-2026): free stock that goes to this order before the indent is planned. */
function StockFirstStepView({ preview: p, error, strategy }: { preview: StockFirstPreview | null; error: string; strategy: Strategy }) {
  const list = (rows: { mark: string; cutLengthMm: number; pcs: number; source: string }[]) => rows.map((r) => `${r.mark} ${r.cutLengthMm} mm × ${r.pcs} (${r.source})`).join(', ');
  return (
    <fieldset className="flex flex-col gap-2 text-sm">
      <legend className={labelCls}>Step 1 – Stock first</legend>
      {error ? (
        <Notice tone="amber">Could not check the stock: {error}. Generate still nets the free stock the order would get (allocated on issue).</Notice>
      ) : !p ? (
        <p className="text-xs text-slate-500">Checking free stock (store bars, offcuts, cut pieces, finished parts) for this order…</p>
      ) : (
        <>
          {p.block && (
            <Notice tone="amber">
              {p.block}{' '}
              {p.isAdmin && (
                <a href={APPROVALS_HREF} className="font-semibold underline">
                  Open Approvals
                </a>
              )}
            </Notice>
          )}
          {p.pending.length > 0 && <p className="text-xs text-slate-600">Waiting for decision: {list(p.pending)}.</p>}
          {p.proposed.length > 0 ? (
            <>
              <p className="text-xs text-slate-700">
                Free stock for this order:{' '}
                <strong>
                  {p.summary.pcs} pcs of {p.summary.marks} mark{p.summary.marks === 1 ? '' : 's'} ({fmtNum(p.summary.kg, 0)} kg)
                </strong>{' '}
                – would be met from stock: the draft nets it (buys only the rest) but nothing is allocated for a draft. On <strong>Issue</strong> it is allocated to the order by rule (clear
                lines at once, in Puja&apos;s review; UPCL-earmarked / not open / wastage above the limit wait for Puja) and put on production planning (cutting jobs + cards, released through the
                usual gates). Matched across all live orders by priority (High &gt; Normal &gt; Low, then due date) with the least leftover.
              </p>
              <SimpleTable
                head={['Mark', 'Cut (mm)', 'Pcs', 'From', 'Bars', 'Leftover / scrap']}
                align={['left', 'right', 'right', 'left', 'right', 'right']}
                rows={p.proposed.map((r, i) => [
                  <span key={`m${i}`} className="font-semibold">
                    {r.mark}
                  </span>,
                  fmtNum(r.cutLengthMm, 0),
                  fmtNum(r.pcs, 0),
                  r.source,
                  r.bars === null ? '–' : fmtNum(r.bars, 0),
                  `${fmtNum(r.leftoverMm, 0)} mm · ${r.scrapKg === null ? '–' : `${fmtNum(r.scrapKg, 1)} kg`} · ${fmtNum(r.scrapPct, 1)}%`,
                ])}
              />
            </>
          ) : (
            !p.block && <p className="text-xs text-slate-500">Nothing in stock for this order – the indent is generated as usual.</p>
          )}
          {p.notOffered.length > 0 && <p className="text-xs text-slate-500">Not offered again (Puja rejected this stock for the order earlier): {list(p.notOffered)}.</p>}
          {p.approved.length > 0 && <p className="text-xs text-slate-600">Already from stock (approved, netted off the indent): {list(p.approved)}.</p>}
          {p.storeBars.length > 0 && (
            <p className="text-xs text-slate-600">
              Store bars the indent will still use (bars assigned to the order first, free bars only at {p.minYieldPct}% yield or more):{' '}
              {p.storeBars.map((b) => `${b.source} – ${b.bars} bar${b.bars === 1 ? '' : 's'} → ${b.pieces} pcs${b.assigned ? ' (assigned)' : ''}`).join(', ')}.
            </p>
          )}
          {p.receivedBars.length > 0 && (
            <>
              <p className="text-xs text-slate-700">
                <strong>Received bars given to this order</strong> (lot allocation – received on another order&apos;s indent or given by priority / by hand): its pieces are cut from these first and
                come off the indent; the bars stay with this order once the indent is issued.
              </p>
              <SimpleTable
                head={['Received lot', 'Section', 'Length (mm)', 'Bars', 'Bars counted', 'Pcs']}
                align={['left', 'left', 'right', 'right', 'right', 'right']}
                rows={p.receivedBars.map((r) => [r.source, r.section, fmtNum(r.lengthMm, 0), fmtNum(r.bars, 0), r.barsUsed === null ? '–' : fmtNum(r.barsUsed, 0), r.pieces === null ? '–' : fmtNum(r.pieces, 0)])}
              />
            </>
          )}
          {p.issuedIndent && p.proposed.length > 0 && <Notice tone="amber">Indent {p.issuedIndent} is already issued – it is never changed; what stock covers now shows as excess on it for Puja / Purchase.</Notice>}
          {p.indentAfter && (
            <p className="text-xs text-slate-600">
              Then to buy ({strategyLabel(strategy)}
              {p.receivedBars.some((r) => (r.barsUsed ?? 0) > 0) ? ', after the received bars given to this order' : ''}
              {p.balance?.some((r) => r.alreadyCutPcs > 0) ? ', after the pieces already cut' : ''}): {fmtNum(p.indentAfter.bars, 0)} bars / {fmtNum(p.indentAfter.mt, 3)} MT.
            </p>
          )}
          {p.balance && p.balance.length > 0 && (
            // Puja 11-12-2026 (OZ26D08-001): line-wise – section, length, required, from stock, already cut, to buy.
            <>
              <p className="text-xs text-slate-700">
                <strong>Line-wise</strong> – required (BOM pieces) = from stock + already cut (cutting entries booked to this order; pieces already under from stock counted once) + to buy:
              </p>
              <BalanceTable rows={p.balance} fileName={`indent-line-balance-${p.poNumber.replace(/[^A-Za-z0-9-]+/g, '_')}`} />
            </>
          )}
          {p.planNote && <p className="text-xs font-medium text-amber-800">{p.planNote}</p>}
        </>
      )}
    </fieldset>
  );
}
