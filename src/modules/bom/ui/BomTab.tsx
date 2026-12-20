'use client';

import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { guardedLoad } from '@/lib/ui/loadGuard';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, History, RotateCcw, Upload } from 'lucide-react';
import { ServerTable, Kpi, fmtNum } from '@/components/ServerTable';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { bomValidationAction, confirmBomAction, currentUploadAction, listPiecesAction, listPiecesFacetAction, reopenBomAction, updatePieceAction } from '@/app/actions/bom';
import { FLAGS, PIECE_COLUMNS, SCOPE_FILTERS, type FlagKey, type PieceRow, type PiecesMeta } from '../columns';
import { BomHistoryModal, RowActionSelect, RowScopeModal, ScopeBadges, useRowScopeRight, type RowAction } from './BomRowScope';
import type { UploadSummary } from '../server/query';
import type { BomValidationView } from '../server/validation';
import { BomImport } from './BomImport';
import { BomValidationPanel } from './BomValidationPanel';
import { BomAiValidate } from './BomAiValidate';
import { opsActions } from '@/lib/opsSlice';
import { useAppDispatch, useAppSelector } from '@/lib/store';
import { markBoardAction } from '@/app/actions/approvedDrawings';
import type { MarkBoardRow } from '@/modules/drawingmap/server/approvedRefs';
import { DrawingLink } from '@/modules/drawingmap/ui/DrawingLink';
import { ApprovedDrawingCell } from '@/modules/drawingmap/ui/ApprovedDrawingCell';

export function BomTab({ orderId, role, quotedMt, onChanged }: { orderId: number; role: string; quotedMt: number | null; onChanged: () => void }) {
  // Puja 09-12-2026: role checks by capability (combined logins such as "User+Purchase" and Office count); the
  // "✓ Correct BOM" button also for Satya (Factory) – bom.validate, the same roles the server accepts.
  const canEdit = can(role, 'bom.edit');
  const canValidate = can(role, 'bom.validate');
  // Puja 10-12-2026 ("nothing can be validated"): the person validating fixes the draft rows too (bom.validate ⊇ bom.edit);
  // uploading a new version stays with bom.edit.
  const canFix = canValidate;
  const [upload, setUpload] = useState<UploadSummary | null | undefined>(undefined);
  const [val, setVal] = useState<BomValidationView | null>(null);
  const [valTick, setValTick] = useState(0);
  const dispatch = useAppDispatch();
  const tableId = upload ? `bom:${upload.id}` : '';
  const activeFlag = useAppSelector((s) => (tableId ? s.ops.tables[tableId]?.extra?.flag : undefined));
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState('');
  const [reload, setReload] = useState(0);
  // Drawing column (Puja 01-12-2026, message 7): production drawing + approved drawing per BOM line.
  const [drg, setDrg] = useState<Map<number, MarkBoardRow>>(new Map());
  // Rule 228 (Puja 11-12-2026): row actions for Admin / the BOM owner, also on a ✓ Correct BOM; BOM history window.
  const [rowAct, setRowAct] = useState<{ row: PieceRow; action: RowAction } | null>(null);
  const [history, setHistory] = useState(false);
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    // A thrown / timed-out call shows its reason + Retry, never an endless "Loading BOM…" (which also hid the button).
    const r = await guardedLoad(() => currentUploadAction(orderId), { what: 'the BOM' });
    if (r.ok) {
      setUpload(r.data);
      setError('');
    } else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    void markBoardAction(orderId).then((r) => r.success && setDrg(new Map(r.data.rows.map((x) => [x.pieceId, x]))));
  }, [orderId, reload]);
  // "To validate this BOM" checklist; when the stored flags were stale it re-checked them – reload the table tiles too.
  const uploadId = upload?.id;
  const uploadStatus = upload?.status;
  useEffect(() => {
    if (!uploadId) return;
    let gone = false;
    void bomValidationAction(uploadId).then((r) => {
      if (gone) return;
      if (!r.success) return setError(r.error);
      setVal(r.data);
      if (r.data.rechecked) {
        setReload((n) => n + 1);
        void refresh();
      }
    });
    return () => {
      gone = true;
    };
  }, [uploadId, uploadStatus, valTick, refresh]);

  const showRows = (flag: FlagKey | 'any' | null) => {
    if (!tableId) return;
    dispatch(opsActions.setExtra({ id: tableId, key: 'flag', value: flag }));
    document.getElementById('bom-rows')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const scope = useMemo(() => (upload ? { uploadId: String(upload.id) } : undefined), [upload]);
  const locked = upload?.status === 'CORRECT';
  const rowRight = useRowScopeRight(upload?.id ?? null, canEdit);
  const columns = useMemo(() => {
    const cols = PIECE_COLUMNS.map((c) => (c.edit ? { ...c, canEdit: () => canFix && !locked } : c));
    const drawing = {
      key: 'drawing',
      label: 'Drawing',
      kind: 'text' as const,
      width: 300,
      render: (row: PieceRow) => {
        const d = drg.get(row.id);
        if (!d) return <span className="text-slate-400">–</span>;
        return (
          <div className="flex flex-col gap-0.5 text-[11px]">
            {/* Puja 09-12-2026: the drawing no. as printed for the client – approved no. with ours in brackets. */}
            {d.drawingRef && <span className="font-semibold text-slate-800" title="Client's approved drawing no. (our part drawing no.)">{d.drawingRef}</span>}
            {d.partDrawing ? <DrawingLink href={d.partDrawing.href} title="Generated production drawing">{`Production drawing ${d.partDrawing.drawingNo} r${d.partDrawing.revision}`}</DrawingLink> : <span className="text-amber-700">Production drawing not generated</span>}
            <ApprovedDrawingCell a={d.approved ? { ...d.approved, ref: d.approvalRef } : { drawingNo: d.drawingNo, revision: null, ref: null, href: null, state: 'MISSING' }} />
          </div>
        );
      },
    };
    const at = cols.findIndex((c) => c.key === 'section');
    // Rule 228: Scope badges (Removed / Client supply / switched / scope check) + the row menu for Admin / the BOM owner.
    const scopeCol = { key: 'scope', label: 'Scope', kind: 'text' as const, filter: true, width: 200, render: (row: PieceRow) => <ScopeBadges row={row} /> };
    const actCol = {
      key: 'rowAction',
      label: 'Row action',
      kind: 'text' as const,
      width: 190,
      render: (row: PieceRow) => (rowRight?.canAct ? <RowActionSelect row={row} onPick={(action) => setRowAct({ row, action })} /> : <span className="text-slate-300">–</span>),
    };
    const withScope = [...cols.slice(0, at), drawing, ...cols.slice(at)];
    const after = withScope.findIndex((c) => c.key === 'partNo') + 1;
    return [...withScope.slice(0, after), scopeCol, ...(rowRight?.canAct ? [actCol] : []), ...withScope.slice(after)];
  }, [canFix, locked, drg, rowRight]);

  const afterChange = () => {
    void refresh();
    setReload((n) => n + 1);
    setValTick((n) => n + 1);
    onChanged();
  };

  // Open issues after acceptances (the checklist); before it has loaded, the stored flag count.
  const fresh = val && upload && val.uploadId === upload.id ? val : null;
  const openRows = fresh ? fresh.open.rows : (upload?.flagged ?? 0);
  const openBlank = fresh ? fresh.open.blankQty : 0;
  // The server counts a failed order check like an open row (Admin note needed): the window says so and asks the note.
  const failedChecks = (fresh?.orderChecks ?? []).filter((c) => c.status === 'FAIL');
  const needNote = openRows > 0 || failedChecks.length > 0;

  const confirm = async () => {
    if (!upload) return;
    const r = await confirmBomAction(upload.id, note);
    if (!r.success) return setError(r.error);
    setConfirming(false);
    setNote('');
    afterChange();
  };

  if (upload === undefined)
    return error ? (
      <div className="flex flex-col items-start gap-2">
        <FormError error={error} />
        <Button size="sm" variant="outline" onClick={() => void refresh()}>
          <RotateCcw /> Retry
        </Button>
      </div>
    ) : (
      <p className="text-sm text-slate-500">Loading BOM…</p>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
        {upload ? (
          <div className="text-sm">
            <div className="font-bold text-slate-900">
              {upload.fileName}
              {upload.sheetName ? <span className="font-medium text-slate-500"> · sheet {upload.sheetName}</span> : null}
              <span
                className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${locked ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}
              >
                {locked ? '✓ Correct BOM' : 'Draft – being checked'}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              {upload.rowCount} rows · uploaded by {upload.uploadedByName ?? '–'} on {new Date(upload.createdAt).toLocaleString('en-IN')}
              {upload.previousUploads > 0 && ` · replaces ${upload.previousUploads} earlier upload(s)`}
              {!upload.archived && ' · file not archived (S3 not configured)'}
              {locked && upload.confirmedByName && ` · confirmed by ${upload.confirmedByName}`}
              {upload.overrideNote && ` · override: ${upload.overrideNote}`}
              {upload.removed > 0 && ` · ${upload.removed} row(s) removed – not in PO scope`}
              {upload.clientSupply > 0 && ` · ${upload.clientSupply} row(s) client supply`}
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-600">No BOM yet. Upload the client BOM (xlsx) to build the piece list.</p>
        )}
        <div className="flex-1" />
        {upload && !locked && canValidate && !canEdit && (
          <Button onClick={() => setConfirming(true)}>
            <CheckCircle2 /> Correct BOM
          </Button>
        )}
        {upload && !locked && !canValidate && <span className="text-xs text-amber-800">Validated (✓ Correct BOM) by Tanmay / Office / Admin – not by this login</span>}
        {canEdit ? (
          <div className="flex gap-2">
            {upload && !locked && canValidate && (
              <Button onClick={() => setConfirming(true)}>
                <CheckCircle2 /> Correct BOM
              </Button>
            )}
            {/* An Admin override approval can only be reopened by an Admin (enforced on the server too). */}
            {upload && locked && (!upload.overrideNote || isAdminRole(role)) && (
              <Button
                variant="outline"
                onClick={async () => {
                  const r = await reopenBomAction(upload.id);
                  if (r.success) afterChange();
                  else setError(r.error);
                }}
              >
                <RotateCcw /> Reopen
              </Button>
            )}
            <Button variant={upload ? 'outline' : 'default'} onClick={() => setImporting(true)}>
              <Upload /> {upload ? 'Upload new version' : 'Upload BOM'}
            </Button>
          </div>
        ) : canValidate ? (
          <div className="flex items-center gap-2">
            {/* Puja 18-12-2026: re-edit at user level – a BOM user reopens a ✓ Correct BOM (not an Admin override). */}
            {upload && locked && !upload.overrideNote && (
              <Button
                variant="outline"
                onClick={async () => {
                  const r = await reopenBomAction(upload.id);
                  if (r.success) afterChange();
                  else setError(r.error);
                }}
              >
                <RotateCcw /> Reopen
              </Button>
            )}
            <span className="text-xs text-slate-500">A new BOM version is uploaded by Office / Admin</span>
          </div>
        ) : (
          <span className="text-xs text-slate-500">Sign in to upload or edit the BOM</span>
        )}
        {upload && (
          <Button variant="outline" onClick={() => setHistory(true)}>
            <History /> BOM history
          </Button>
        )}
      </div>

      {upload && upload.sectionMasterCount === 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
          Section master not filled: the kg/m and approved-section checks are skipped until the GTP sections are added in{' '}
          <a href="/admin/sections" className="underline">GTP sections</a>.
        </div>
      )}
      <FormError error={error} />
      {notice && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          <span>{notice}</span>
          <button type="button" className="font-semibold underline" onClick={() => setNotice('')}>
            Close
          </button>
        </div>
      )}
      {/* Rule 228: rows not found in the PO's bill of quantities – listed for Admin / the BOM owner (Remove in the row menu); never removed by themselves, never a block. */}
      {upload && upload.scopeCheck > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <b>Scope check – not in PO BOQ: {upload.scopeCheck} row(s)</b> are not found in the PO&apos;s bill of quantities. Check them (tile below) and use{' '}
          <i>Row action › Remove – not in PO scope</i> where they are not in the PO scope{rowRight && !rowRight.canAct ? ` (Admin or the BOM owner ${upload.uploadedByName ?? ''})` : ''}. They do not block “✓ Correct BOM”.
        </div>
      )}

      {upload && (
        <BomAiValidate
          key={`${upload.id}-${locked}`}
          uploadId={upload.id}
          draft={!locked}
          canValidate={canValidate}
          onDone={() => {
            setError('');
            afterChange();
          }}
          onError={setError}
        />
      )}

      {upload && val && val.uploadId === upload.id && (
        <BomValidationPanel
          view={val}
          canFix={canFix}
          canValidate={canValidate}
          admin={isAdminRole(role)}
          activeFlag={activeFlag}
          showRows={showRows}
          onChanged={() => {
            setError('');
            afterChange();
          }}
          onConfirm={() => setConfirming(true)}
          onError={setError}
        />
      )}

      {upload && scope && (
        <div id="bom-rows" className="scroll-mt-4">
        <ServerTable<PieceRow, PiecesMeta>
          tableId={tableId}
          columns={columns}
          rowId={(r) => String(r.id)}
          scope={scope}
          reloadToken={reload}
          fetchPage={listPiecesAction}
          fetchFacet={listPiecesFacetAction}
          searchPlaceholder="Search mark, section, description, issue"
          rowClassName={(r) => (r.scopeRemoved ? 'bg-slate-100 text-slate-400' : r.flagged ? 'bg-rose-50' : r.clientSupply ? 'bg-sky-50' : undefined)}
          onEdit={async (row, column, value) => {
            const r = await updatePieceAction(row.id, column.key, value);
            if (!r.success) {
              setError(r.error);
              return false;
            }
            setError('');
            void refresh();
            setValTick((n) => n + 1);
            onChanged();
            return true;
          }}
          header={({ meta, total, extra, setExtra }) => (
            <div className="flex flex-wrap gap-3">
              <Kpi label="Pieces (rows)" value={fmtNum(total, 0)} />
              <Kpi label="BOM weight (MT)" value={fmtNum((meta?.totalWtKg ?? 0) / 1000, 3)} />
              <Kpi label="Quoted (MT)" value={fmtNum(quotedMt, 3)} />
              <Kpi
                label="Rows with issues"
                value={fmtNum(meta?.flagged, 0)}
                tone={meta?.flagged ? 'red' : 'green'}
                active={extra.flag === 'any'}
                onClick={() => setExtra('flag', extra.flag === 'any' ? null : 'any')}
              />
              {FLAGS.map((f) => (
                <Kpi
                  key={f.key}
                  label={f.label}
                  value={fmtNum(meta?.flagCounts[f.key], 0)}
                  tone={meta?.flagCounts[f.key] ? 'red' : undefined}
                  active={extra.flag === f.key}
                  onClick={() => setExtra('flag', extra.flag === f.key ? null : f.key)}
                />
              ))}
              {/* Rule 228: scope tiles (scope check amber, never a block on ✓ Correct BOM). */}
              {SCOPE_FILTERS.map((s) => (
                <Kpi
                  key={s.key}
                  label={s.key === 'client' && meta?.clientWtKg ? `${s.label} (${fmtNum(meta.clientWtKg / 1000, 3)} MT)` : s.key === 'removed' && meta?.removedWtKg ? `${s.label} (${fmtNum(meta.removedWtKg / 1000, 3)} MT)` : s.label}
                  value={fmtNum(meta?.scopeCounts?.[s.key], 0)}
                  tone={s.key === 'check' && meta?.scopeCounts?.check ? 'amber' : undefined}
                  active={extra.scope === s.key}
                  onClick={() => setExtra('scope', extra.scope === s.key ? null : s.key)}
                />
              ))}
            </div>
          )}
        />
        </div>
      )}

      {importing && (
        <BomImport
          orderId={orderId}
          onClose={() => setImporting(false)}
          onImported={() => {
            setImporting(false);
            afterChange();
          }}
        />
      )}

      {confirming && upload && (
        <Modal title="Mark BOM as correct" onClose={() => setConfirming(false)}>
          <div className="flex flex-col gap-3 text-sm">
            {openBlank > 0 ? (
              <p className="font-bold text-rose-700">
                {openBlank} row(s) have no quantity. Type the Sets or the Total qty first (step 1 of “To validate this BOM”) – a quantity is never assumed, not even with an Admin override.
              </p>
            ) : needNote ? (
              <>
                {openRows > 0 && <p className="font-bold text-rose-700">{openRows} row(s) still have issues.</p>}
                {failedChecks.map((c) => (
                  <p key={c.code} className="font-bold text-rose-700">{c.code} {c.title}: {c.reason}</p>
                ))}
                {isAdminRole(role) ? (
                  <div>
                    <label className={labelCls} htmlFor="override-note">Admin override: why is the BOM correct anyway?</label>
                    <textarea id="override-note" className={fieldCls} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
                  </div>
                ) : (
                  <p className="text-slate-600">Fix them or accept them with a reason under “To validate this BOM”, or ask an Admin to confirm with an override note.</p>
                )}
              </>
            ) : (
              <p>
                No issues left{val?.accepted.length ? ` (${val.accepted.length} accepted with a reason – they go into the log with this confirmation)` : ''}. Mark this BOM as the correct one for the order? Editing will be locked until it is reopened.
              </p>
            )}
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button disabled={openBlank > 0 || (needNote && (!isAdminRole(role) || !note.trim()))} onClick={confirm}>
                <CheckCircle2 /> Confirm
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {rowAct && (
        <RowScopeModal
          row={rowAct.row}
          action={rowAct.action}
          locked={locked}
          onClose={() => setRowAct(null)}
          onDone={(message) => {
            setRowAct(null);
            setNotice(message);
            setError('');
            afterChange();
          }}
        />
      )}
      {history && <BomHistoryModal orderId={orderId} onClose={() => setHistory(false)} />}
    </div>
  );
}
