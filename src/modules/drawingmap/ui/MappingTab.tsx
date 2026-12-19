'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Download, FileCog, PencilLine, RotateCcw, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { latestLink } from '@/lib/drawingmap/links';
import { guardedLoad } from '@/lib/ui/loadGuard';
import { acceptPartLinesAction, correctPartLineAction, generateMissingDrawingsAction, orderMappingAction, resetPartLineAction } from '@/app/actions/drawingmap';
import { Badge, Card, LINE_TYPE_LABEL, Notice, type Tone } from '@/modules/rm/ui/parts';
import type { OrderMapping } from '../server/load';
import { STAGES, type MappingRow } from '../types';
import { DrawingLink } from './DrawingLink';
import { ToConfirmLinks, uploadHref } from './ApprovedDrawingCell';
import { toConfirmForMark } from '@/lib/drawingmap/toConfirm';
import { UploadDrawingDialog } from './UploadDrawingDialog';
import { QuotedVsApprovedPanel } from './QuotedVsApprovedPanel';
import { ApprovalDrawingsPanel } from './ApprovalDrawingsPanel';
import { AssemblyDrawingsPanel } from '@/modules/assembly/ui/AssemblyDrawingsPanel';
import { PartApprovalPanel } from './PartApprovalPanel';
import { AutoPartDrawingsLine } from './AutoPartDrawingsLine';

const VAL_TONE: Record<MappingRow['validationState'], Tone> = { PENDING: 'amber', ACCEPTED: 'green', CORRECTED: 'blue', RECHECK: 'red' };
const VAL_LABEL: Record<MappingRow['validationState'], string> = { PENDING: 'Pending', ACCEPTED: 'Accepted', CORRECTED: 'Corrected', RECHECK: 'Re-check (changed)' };
const STATUS_FILTERS = {
  all: 'All lines',
  flagged: 'Flagged (blocks the indent)',
  missing: 'Drawing mapping missing',
  mismatch: 'Mismatch / revised',
  pending: 'Validation pending / re-check',
  validated: 'Validated',
} as const;
type StatusFilter = keyof typeof STATUS_FILTERS;

export const INDENT_STATE_LABEL: Record<string, string> = { VALIDATED: 'Validated', UNVALIDATED: 'Unvalidated', REGENERATE: 'Corrected – generate again', NOT_REQUIRED: '–' };
export const INDENT_STATE_TONE: Record<string, Tone> = { VALIDATED: 'green', UNVALIDATED: 'amber', REGENERATE: 'red', NOT_REQUIRED: 'slate' };

export function approvedHref(r: MappingRow, orderId: number) {
  return r.approved?.file ? latestLink('APPROVED', r.approved.drawingNo, { sheet: r.approved.file.sheet, orderId }) : null;
}
export function productionHref(r: MappingRow, orderId: number) {
  const p = r.production;
  if (!p || !p.hasFile) return null;
  return p.source === 'GENERATED' ? latestLink('FAB', p.drawingNo) : latestLink('PRODUCTION', p.drawingNo, { sheet: p.sheet, orderId });
}

/**
 * Order tab "Drawings & mapping" (MD review 28-11): one row per BOM line / mark across the BOM, the
 * approved drawing, the production (part) drawing and the indent / job cards, with the drawing stage
 * per item, flags, and production's validation (the view Satya validates).
 */
export function MappingTab({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const [m, setM] = useState<OrderMapping | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [item, setItem] = useState('');
  const [drawing, setDrawing] = useState('');
  const [mark, setMark] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [upload, setUpload] = useState(false);
  const [correcting, setCorrecting] = useState<MappingRow | null>(null);
  const canValidate = can(role, 'parts.validate');
  const canUpload = can(role, 'drawings.edit');

  const [loadError, setLoadError] = useState('');
  // Never an endless "Loading…" (Puja 09-12-2026, PO AWAITED – ADV-33SETS): a thrown / timed-out call shows why + Retry.
  const load = useCallback(async () => {
    setLoadError('');
    const r = await guardedLoad(() => orderMappingAction(orderId), { what: 'the item mapping' });
    if (!r.ok) return setLoadError(r.error);
    setM(r.data);
    setPicked(new Set());
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    if (!m) return [];
    const d = drawing.trim().toUpperCase();
    const k = mark.trim().toUpperCase();
    return m.rows.filter((r) => {
      if (item && r.itemKey !== item) return false;
      if (d && ![r.approvedNo, r.production?.drawingNo].some((x) => (x ?? '').toUpperCase().includes(d))) return false;
      if (k && !r.markNo.includes(k) && !(r.approved?.mark ?? '').includes(k)) return false;
      if (status === 'flagged') return r.blocking;
      if (status === 'missing') return r.flags.some((f) => f.code === 'MAPPING_MISSING');
      if (status === 'mismatch') return r.flags.some((f) => f.code.endsWith('_MISMATCH') || f.code === 'REVISED');
      if (status === 'pending') return r.validationState === 'PENDING' || r.validationState === 'RECHECK';
      if (status === 'validated') return r.validationState === 'ACCEPTED' || r.validationState === 'CORRECTED';
      return true;
    });
  }, [m, item, drawing, mark, status]);

  const act = async (fn: () => Promise<{ success: boolean; error?: string }>, ok: string) => {
    setBusy(true);
    setError('');
    setMsg('');
    // A failed / timed-out call must never leave the buttons greyed out ("bulk accept hangs", 05-12-2026).
    let r: { success: boolean; error?: string };
    try {
      r = await fn();
    } catch (e) {
      r = { success: false, error: `Not saved – ${e instanceof Error ? e.message : 'the server did not answer'}. Reload and try again.` };
    } finally {
      setBusy(false);
    }
    if (!r.success) return setError(r.error ?? 'Failed');
    setMsg(ok);
    await load();
    onChanged?.();
  };

  if (!m)
    return loadError ? (
      <div className="flex flex-col items-start gap-2">
        <Notice tone="red">{loadError}</Notice>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          <RotateCcw /> Retry
        </Button>
      </div>
    ) : (
      <p className="text-sm text-slate-500">{error || 'Loading the item mapping…'}</p>
    );
  if (!m.bomUploadId) return <Notice tone="amber">No BOM yet: the production drawings start from the order&apos;s BOM lines.</Notice>;
  const acceptable = rows.filter((r) => !r.blocking && r.validationState !== 'ACCEPTED' && r.validationState !== 'CORRECTED');
  const drawingNos = [...new Set(m.rows.map((r) => r.approvedNo).filter((x): x is string => !!x))];

  return (
    <div className="flex flex-col gap-4">
      {/* Backlog 1.9: one status line of the automatic part drawings. */}
      <div className="flex justify-end gap-2">
        <a href={`/api/orders/${orderId}/drawing-set`} target="_blank" rel="noreferrer">
          <Button size="sm" variant="outline">
            <Download /> Drawing set (PDF) – master list + approved + part drawings
          </Button>
        </a>
        <a href={`/api/orders/${orderId}/bom-export`} download>
          <Button size="sm" variant="outline">
            <Download /> Export BOM (Excel)
          </Button>
        </a>
      </div>
      <AutoPartDrawingsLine orderId={orderId} refreshKey={m} />
      {/* User 04-12-2026: the first thing on this tab is the item-wise list of production drawings to approve (tabs, no empty boxes on top). */}
      <PartApprovalPanel orderId={orderId} onChanged={() => { void load(); onChanged?.(); }} />
      <details className="rounded-xl border border-slate-200 bg-white p-3">
        <summary className="cursor-pointer text-sm font-semibold text-slate-700">Full mapping: BOM → approved drawing → production drawing → indent / job card, GA and assembly drawings</summary>
        <div className="mt-3 flex flex-col gap-4">
      <ApprovalDrawingsPanel orderId={orderId} role={role} />
      <AssemblyDrawingsPanel orderId={orderId} role={role} />
      <QuotedVsApprovedPanel orderId={orderId} />
      <Card
        title="Item mapping: BOM → approved drawing → production drawing → indent / job card"
        actions={
          canUpload ? (
            <div className="flex gap-2">
              {m.rows.some((r) => !r.production) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  title="Generates a production drawing (section, cut length, qty, parent approved drawing) for every BOM line without a production drawing, stores the PDF and links it"
                  onClick={() =>
                    act(async () => {
                      const r = await generateMissingDrawingsAction(orderId);
                      return r.success ? { success: true } : r;
                    }, 'Missing production drawings generated, stored and linked.')
                  }
                >
                  <FileCog /> Generate missing production drawings
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setUpload(true)}>
                <Upload /> Upload drawing
              </Button>
            </div>
          ) : null
        }
      >
        <p className="mb-3 text-xs text-slate-500">
          Drawings are linked automatically by drawing no. / sheet / mark when uploaded (here, in the Approved Drawing Library, or with the PO mail). Links open the latest revision. A line without both drawings is
          flagged &quot;Drawing mapping missing&quot;; BOM vs drawing differences in section, length or qty are flagged. Flagged lines block the indent issue; production validates every line before the indent
          can be issued.
        </p>
        <div className="flex flex-wrap gap-3">
          <Kpi label="BOM lines" value={fmtNum(m.totals.lines, 0)} />
          <Kpi label="Drawing mapping missing" value={fmtNum(m.totals.missing, 0)} tone={m.totals.missing ? 'red' : 'green'} onClick={() => setStatus('missing')} active={status === 'missing'} />
          <Kpi label="Mismatch" value={fmtNum(m.totals.mismatched, 0)} tone={m.totals.mismatched ? 'red' : 'green'} onClick={() => setStatus('mismatch')} active={status === 'mismatch'} />
          <Kpi label="Validated" value={`${m.totals.validated} / ${m.totals.lines}`} tone={m.totals.validated === m.totals.lines ? 'green' : 'amber'} onClick={() => setStatus('validated')} active={status === 'validated'} />
          {m.indent && (
            <Kpi
              label={`Indent ${m.indent.indentNo}`}
              value={m.indent.status === 'DRAFT' ? INDENT_STATE_LABEL[m.indent.validation.state] : m.indent.status.toLowerCase()}
              tone={m.indent.status !== 'DRAFT' ? undefined : m.indent.validation.state === 'VALIDATED' ? 'green' : m.indent.validation.state === 'REGENERATE' ? 'red' : 'amber'}
            />
          )}
        </div>
        {m.bomStatus !== 'CORRECT' && <p className="mt-2 text-xs text-amber-800">The BOM is still a draft (not &quot;✓ Correct&quot;).</p>}
      </Card>

      <Card title="Drawing stage per item">
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="px-2 py-1 font-bold">Item</th>
                <th className="px-2 py-1 text-right font-bold">Lines</th>
                {STAGES.map((s) => (
                  <th key={s} className="px-2 py-1 font-bold">{s}</th>
                ))}
                <th className="px-2 py-1 text-right font-bold">Flagged</th>
              </tr>
            </thead>
            <tbody>
              {m.items.map((it) => (
                <tr key={it.itemKey} className="border-t border-slate-100">
                  <td className="px-2 py-1">
                    <button type="button" className="text-left font-semibold text-blue-700 hover:underline" onClick={() => setItem(item === it.itemKey ? '' : it.itemKey)}>
                      {it.itemLabel}
                    </button>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{it.lines}</td>
                  {[`${it.approvedLinked}/${it.lines}`, it.itemDrawing ? 'yes' : 'no', `${it.partDrawings}/${it.lines}`, `${it.validated}/${it.lines}`].map((v, i) => (
                    <td key={i} className="px-2 py-1">
                      <Badge tone={i < it.stage ? 'green' : i === it.stage ? 'amber' : 'slate'}>{v}</Badge>
                    </td>
                  ))}
                  <td className={`px-2 py-1 text-right tabular-nums ${it.flagged ? 'font-bold text-rose-700' : ''}`}>{it.flagged}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className={labelCls} htmlFor="mp-item">Item</label>
          <select id="mp-item" className={fieldCls} value={item} onChange={(e) => setItem(e.target.value)}>
            <option value="">All items</option>
            {m.items.map((i) => (
              <option key={i.itemKey} value={i.itemKey}>{i.itemLabel}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="mp-dwg">Drawing</label>
          <input id="mp-dwg" className={fieldCls} placeholder="e.g. HT-015" value={drawing} onChange={(e) => setDrawing(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="mp-mark">Mark</label>
          <input id="mp-mark" className={fieldCls} value={mark} onChange={(e) => setMark(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="mp-status">Status</label>
          <select id="mp-status" className={fieldCls} value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            {Object.entries(STATUS_FILTERS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <span className="pb-2 text-xs text-slate-500">{rows.length} line(s)</span>
        <div className="flex-1" />
        {canValidate && (
          <>
            <Button size="sm" variant="outline" disabled={busy || acceptable.length === 0} onClick={() => setPicked(new Set(acceptable.map((r) => r.pieceId)))}>
              Select all open ({acceptable.length})
            </Button>
            <Button size="sm" disabled={busy || picked.size === 0} onClick={() => void act(() => acceptPartLinesAction(orderId, [...picked]), `${picked.size} line(s) accepted.`)}>
              <Check /> Accept selected ({picked.size})
            </Button>
          </>
        )}
      </div>
      <FormError error={error || loadError} />
      {msg && <p role="status" className="text-xs font-bold text-emerald-700">{msg}</p>}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-[1500px] text-[11px]">
          <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
            <tr>
              {canValidate && <th className="px-2 py-1" />}
              {['Item', 'Mark', 'Member', 'Section', 'Length', 'Qty/set', 'Sets', 'Total', 'Wt kg', 'Approved drawing (no · rev · sheet · mark)', 'Production drawing', 'Indent line', 'Job card', 'Flags', 'Validation'].map((h) => (
                <th key={h} className="px-2 py-1 font-bold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const ah = approvedHref(r, orderId);
              const ph = productionHref(r, orderId);
              const done = r.validationState === 'ACCEPTED' || r.validationState === 'CORRECTED';
              return (
                <tr key={r.pieceId} className={`border-t border-slate-100 align-top ${r.blocking ? 'bg-rose-50/60' : ''}`}>
                  {canValidate && (
                    <td className="px-2 py-1">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.markNo}`}
                        disabled={r.blocking || done}
                        checked={picked.has(r.pieceId)}
                        onChange={(e) => {
                          const n = new Set(picked);
                          if (e.target.checked) n.add(r.pieceId);
                          else n.delete(r.pieceId);
                          setPicked(n);
                        }}
                      />
                    </td>
                  )}
                  <td className="max-w-[10rem] px-2 py-1 text-slate-600">{r.itemLabel}</td>
                  <td className="whitespace-nowrap px-2 py-1 font-semibold">
                    {r.markNo}
                    {r.partCode && (
                      <a href="/planning/part-codes" className="block text-[11px] font-normal text-indigo-700 hover:underline" title="Common part code (geometry shared with other marks / orders)">
                        Part {r.partCode}
                      </a>
                    )}
                  </td>
                  <td className="max-w-[10rem] px-2 py-1">{r.description ?? '–'}</td>
                  <td className="whitespace-nowrap px-2 py-1">{r.section ?? r.sectionKey ?? '–'}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.lengthMm ?? '–'}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.qtyPerSet ?? '–'}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.sets ?? '–'}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.totalQty ?? '–'}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.totalWtKg === null ? '–' : fmtNum(r.totalWtKg, 1)}</td>
                  <td className="px-2 py-1">
                    {r.approved ? (
                      <div className="flex flex-col">
                        {ah ? <DrawingLink href={ah}>{r.approved.drawingNo}</DrawingLink> : <span>{r.approved.drawingNo}</span>}
                        <span className="text-slate-500">
                          rev {r.approved.file?.revision ?? r.approved.revision}
                          {r.approved.file?.sheet ? ` · sh ${r.approved.file.sheet}` : ''} · mark {r.approved.mark}
                        </span>
                        <span className="text-slate-500">
                          {r.approved.section ?? r.approved.sectionKey ?? '–'} · {r.approved.lengthMm ?? '–'} mm · {r.approved.qtyPerSet ?? '–'}/set
                        </span>
                      </div>
                    ) : (
                      // Puja 10-12-2026: never a bare drawing no. – red "not available – upload", plus any client file
                      // attached to this mark / the order "to confirm" (drawing no. / revision not clear).
                      <div className="flex flex-col gap-0.5">
                        <span className="font-semibold text-rose-700">
                          Approved drawing not available{r.approvedNo ? ` (${r.approvedNo})` : ''} –{' '}
                          <a href={uploadHref(r.approvedNo)} className="underline">
                            upload
                          </a>
                        </span>
                        <ToConfirmLinks files={toConfirmForMark(m?.toConfirm ?? [], r.markNo)} />
                      </div>
                    )}
                    {r.approved && <ToConfirmLinks files={toConfirmForMark(m?.toConfirm ?? [], r.markNo)} />}
                  </td>
                  <td className="px-2 py-1">
                    {r.production ? (
                      <div className="flex flex-col">
                        {ph ? <DrawingLink href={ph}>{r.production.drawingNo}</DrawingLink> : <span>{r.production.drawingNo}</span>}
                        <span className="text-slate-500">
                          rev {r.production.rev} · {r.production.source === 'GENERATED' ? r.production.status.toLowerCase() : 'uploaded'}
                          {r.production.lengthMm !== null ? ` · cut ${r.production.lengthMm} mm` : ''}
                        </span>
                        {r.production.features && (
                          <span className="text-slate-500">
                            holes {r.production.features.holes + r.production.features.slots} · notches {r.production.features.notches} · bends {r.production.features.bends} · welds {r.production.features.welds}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400">–</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">
                    {r.indent.length
                      ? r.indent.map((i, n) => (
                          <div key={n}>
                            {fmtNum(i.barLengthMm, 0)} × {i.piecesPerBar}/bar · {LINE_TYPE_LABEL[i.lineType] ?? i.lineType} · {i.bars} bar(s)
                          </div>
                        ))
                      : '–'}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">{r.jobs.length ? r.jobs.map((j) => <div key={j.jobNo}>{j.jobNo} ({j.pieces} pcs)</div>) : '–'}</td>
                  <td className="max-w-[16rem] px-2 py-1">
                    {r.flags.length === 0 ? (
                      <Badge tone="green">OK</Badge>
                    ) : (
                      r.flags.map((f, i) => (
                        <div key={i} className={f.blocking ? 'font-semibold text-rose-700' : 'text-amber-700'}>
                          {f.text}
                        </div>
                      ))
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">
                    <Badge tone={VAL_TONE[r.validationState]}>{VAL_LABEL[r.validationState]}</Badge>
                    {r.validation && (
                      <div className="text-slate-500" title={r.validation.remark ?? ''}>
                        {r.validation.byName} {new Date(r.validation.at).toLocaleDateString('en-IN')}
                        {r.validation.remark ? ` · ${r.validation.remark.slice(0, 40)}` : ''}
                      </div>
                    )}
                    {canValidate && (
                      <div className="mt-1 flex gap-1">
                        {!done && (
                          <Button size="sm" variant="outline" disabled={busy || r.blocking} title={r.blocking ? 'Resolve the drawing flags first' : 'Accept this line'} onClick={() => void act(() => acceptPartLinesAction(orderId, [r.pieceId]), `${r.markNo} accepted.`)}>
                            <Check />
                          </Button>
                        )}
                        <Button size="sm" variant="outline" disabled={busy} title="Correction with remark (changes the BOM line)" onClick={() => setCorrecting(r)}>
                          <PencilLine />
                        </Button>
                        {r.validation && (
                          <Button size="sm" variant="outline" disabled={busy} title="Withdraw the validation" onClick={() => void act(() => resetPartLineAction(orderId, r.pieceId), `${r.markNo} back to pending.`)}>
                            <RotateCcw />
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
        </div>
      </details>

      {upload && (
        <UploadDrawingDialog
          orderId={orderId}
          drawingNos={drawingNos}
          onClose={() => setUpload(false)}
          onSaved={(s) => {
            setUpload(false);
            setMsg(s);
            void load();
          }}
        />
      )}
      {correcting && (
        <CorrectionDialog
          row={correcting}
          busy={busy}
          onClose={() => setCorrecting(null)}
          onSave={(v) =>
            void act(() => correctPartLineAction(orderId, correcting.pieceId, v), `${correcting.markNo} corrected. Generate the indent again.`).then(() => setCorrecting(null))
          }
        />
      )}
    </div>
  );
}

function CorrectionDialog({ row, busy, onClose, onSave }: { row: MappingRow; busy: boolean; onClose: () => void; onSave: (v: { lengthMm: string; totalQty: string; remark: string }) => void }) {
  const [lengthMm, setLength] = useState(String(row.lengthMm ?? ''));
  const [totalQty, setQty] = useState(String(row.totalQty ?? ''));
  const [remark, setRemark] = useState('');
  return (
    <Modal title={`Correction · ${row.markNo}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ lengthMm, totalQty, remark });
        }}
      >
        <p className="text-xs text-slate-600">
          {row.section} · BOM {row.lengthMm} mm × {row.totalQty} pcs
          {row.approved ? ` · drawing ${row.approved.drawingNo} mark ${row.approved.mark}: ${row.approved.lengthMm ?? '–'} mm, ${row.approved.qtyPerSet ?? '–'}/set` : ''}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="cr-len">Length (mm)</label>
            <input id="cr-len" className={fieldCls} inputMode="numeric" value={lengthMm} onChange={(e) => setLength(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="cr-qty">Total qty (pcs)</label>
            <input id="cr-qty" className={fieldCls} inputMode="numeric" value={totalQty} onChange={(e) => setQty(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="cr-rem">Remark (required)</label>
          <textarea id="cr-rem" className={fieldCls} rows={3} required value={remark} maxLength={1000} onChange={(e) => setRemark(e.target.value)} />
        </div>
        <p className="text-[11px] text-slate-500">The BOM line is changed and logged; a draft indent made before this must be generated again.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={busy || !remark.trim()}>
            <PencilLine /> Save correction
          </Button>
        </div>
      </form>
    </Modal>
  );
}
