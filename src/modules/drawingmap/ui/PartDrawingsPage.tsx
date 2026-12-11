'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { can } from '@/lib/auth/permissions';
import { boardOrdersAction, findSheetsInPoDocsAction, captureSheetFeaturesAction, markBoardAction, recordFirstOffAction, setNeedsFormingAction } from '@/app/actions/approvedDrawings';
import type { MarkBoard, MarkBoardRow } from '../server/approvedRefs';
import { DrawingLink } from './DrawingLink';
import { ApprovedDrawingCell } from './ApprovedDrawingCell';
import { approvedByLetter } from '@/lib/drawingmap/approvedRef';
import Link from 'next/link';
import { AlertTable, type AlertColumn } from '@/components/ui/AlertTable';
import { AnnexLink } from '@/modules/assembly/ui/AnnexLink';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Production drawing + approved drawing per mark (Puja 01-12-2026, message 7), for Satya's shop floor:
// angle / channel marks already cut come first (hole making, notching, welding next). Forming items
// (flats, clamps, bent, large-radius) need a first-off sample: the verified blank length unlocks the
// batch and becomes the mark's cut length in the daily (cutting) plan.
// Rule 241 (Puja 11-12-2026): the order is picked / shown by its works order no. WO-<id> only.

const field = 'h-9 rounded border border-slate-300 bg-white px-2 text-sm';

export function PartDrawingsPage({ role, initialOrderId }: { role: string | null; initialOrderId: number | null }) {
  const edit = can(role, 'production.edit');
  const [orders, setOrders] = useState<{ id: number; poNumber: string; client: string | null }[]>([]);
  const [orderId, setOrderId] = useState<number | null>(initialOrderId);
  const [board, setBoard] = useState<MarkBoard | null>(null);
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void boardOrdersAction().then((r) => {
      if (!r.success) return setMsg(r.error);
      setOrders(r.data);
      if (!initialOrderId && r.data.length) setOrderId((r.data.find((o) => /lanarsy/i.test(o.client ?? '')) ?? r.data[0]).id); // party-ok: default pick only, not shown
    });
  }, [initialOrderId]);

  const load = useCallback(async () => {
    if (!orderId) return;
    const r = await markBoardAction(orderId);
    if (r.success) setBoard(r.data);
    else setMsg(r.error);
  }, [orderId]);
  useEffect(() => {
    setBoard(null);
    void load();
  }, [load]);

  const rows = useMemo(() => {
    const k = q.trim().toUpperCase();
    return (board?.rows ?? []).filter((r) => !k || [r.markNo, r.section, r.drawingNo, r.description].some((v) => String(v ?? '').toUpperCase().includes(k)));
  }, [board, q]);

  const run = async <T,>(p: Promise<{ success: boolean; error?: string; data?: T }>, ok: string | ((d: T | undefined) => string)) => {
    setBusy(true);
    const r = await p;
    setBusy(false);
    setMsg(r.success ? (typeof ok === 'function' ? ok(r.data) : ok) : (r.error ?? 'Failed'));
    if (r.success) void load();
  };

  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-lg font-semibold">Part &amp; approved drawings</h1>
        <select className={`${field} max-w-md`} value={orderId ?? ''} onChange={(e) => setOrderId(Number(e.target.value) || null)}>
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {worksOrderNo(o.id)}
            </option>
          ))}
        </select>
        {orderId ? <BomChip orderId={orderId} /> : null}
        <input className={field} placeholder="Filter mark / section / drawing" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {/* Rule 217: the order's assembly & part drawing annexure (one PDF, latest revisions). */}
      {orderId ? <AnnexLink key={orderId} orderId={orderId} /> : null}
      {msg && <p className="rounded bg-slate-100 px-3 py-2 text-sm">{msg}</p>}
      {!board ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : (
        <>
          {edit && <button className="mr-2 rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-50" disabled={busy} title="One AI read per approved sheet (cached): holes, slots, notches, bends, welds as the sheet shows them – nothing assumed" onClick={() => { setBusy(true); void captureSheetFeaturesAction(board.orderId).then((r) => { setBusy(false); setMsg(r.success ? r.data.drawings.map((d) => `${d.drawingNo}: ${d.saved} feature(s) saved${d.cached ? ' (cached read)' : ''}${d.note ? ` – ${d.note}` : ''}${d.missing.length ? ` – missing: ${d.missing.slice(0, 6).map((m) => `${m.markNo} (${m.why})`).join(', ')}${d.missing.length > 6 ? ' …' : ''}` : ''}`).join(' | ') : r.error); if (r.success) void load(); }); }}>Capture features from approved sheets</button>}
          {board.missing.length > 0 && edit && <button className="rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-50" disabled={busy} onClick={() => { setBusy(true); void findSheetsInPoDocsAction(board.orderId).then((r) => { setBusy(false); setMsg(r.success ? r.data.message : r.error); if (r.success) void load(); }); }}>Find sheets in PO documents</button>}
          {board.missing.length > 0 && (
            <MissingApprovedAlert missing={board.missing} wo={worksOrderNo(board.orderId)} />
          )}
          <div className="overflow-auto rounded border bg-white">
            <table className="min-w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
                <tr>
                  {['Mark', 'Section', 'Member', 'BOM mm', 'Qty', 'Cut', 'Production drawing', 'Approved drawing', 'Features (sheet)', 'Forming / first-off', 'Plan cut mm'].map((h) => (
                    <th key={h} className="px-2 py-1">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Row key={r.pieceId} r={r} orderId={board.orderId} edit={edit} busy={busy} run={run} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Row({ r, orderId, edit, busy, run }: { r: MarkBoardRow; orderId: number; edit: boolean; busy: boolean; run: <T,>(p: Promise<{ success: boolean; error?: string; data?: T }>, ok: string | ((d: T | undefined) => string)) => Promise<void> }) {
  const [blank, setBlank] = useState('');
  const f = r.firstOff;
  return (
    <tr className={`border-t align-top ${r.approved?.state === 'AVAILABLE' ? '' : approvedByLetter(r.approved ? { ...r.approved, ref: r.approvalRef } : null) ? 'bg-amber-50/40' : 'bg-rose-50/40'}`}>
      <td className="px-2 py-1 font-semibold">{r.markNo}</td>
      <td className="px-2 py-1">{r.section ?? r.sectionKey}</td>
      <td className="px-2 py-1">{r.description}</td>
      <td className="px-2 py-1 text-right tabular-nums">{r.lengthMm}</td>
      <td className="px-2 py-1 text-right tabular-nums">{r.totalQty}</td>
      <td className={`px-2 py-1 text-right tabular-nums ${r.cutPcs > 0 ? 'font-semibold text-green-700' : 'text-slate-400'}`}>{r.cutPcs}</td>
      <td className="px-2 py-1">
        {/* Rule 216: each mark opens its own per-mark sheet; a combined drawing is only a reference. */}
        {r.partDrawing && !r.partDrawing.combined ? <DrawingLink href={r.partDrawing.href} title="Per-mark part drawing">{`${r.partDrawing.drawingNo} r${r.partDrawing.revision}`}</DrawingLink> : r.partDrawing ? <span className="text-amber-700">per-mark sheet not made yet</span> : <span className="text-amber-700">not generated</span>}
        {r.reference && (
          <div className="text-[11px] text-slate-500">
            <a className="underline" href={r.reference.href} target="_blank" rel="noreferrer">{r.reference.label}</a>
          </div>
        )}
      </td>
      <td className="px-2 py-1">
        <ApprovedDrawingCell a={r.approved ? { ...r.approved, ref: r.approvalRef } : { drawingNo: r.drawingNo, revision: null, ref: null, href: null, state: 'MISSING' }} />
      </td>
      <td className="px-2 py-1">
        {r.features.count ? (
          <span className={r.features.toConfirm ? 'text-amber-700' : 'text-green-700'} title={r.features.kinds.join(', ')}>
            {r.features.count} ({r.features.kinds.join(', ').toLowerCase()}){r.features.toConfirm ? ` · ${r.features.toConfirm} to confirm` : ''}
          </span>
        ) : (
          <span className="text-rose-700">Feature data missing – sheet needed</span>
        )}
      </td>
      <td className="px-2 py-1">
        <label className="mr-2 inline-flex items-center gap-1" title={f.flagSet ? 'Set by a user' : 'Default from the section / description'}>
          <input type="checkbox" checked={f.needsForming} disabled={!edit || busy} onChange={(e) => run(setNeedsFormingAction(orderId, r.markNo, e.target.checked), `${r.markNo}: needs forming ${e.target.checked ? 'on' : 'off'}.`)} />
          needs forming{!f.flagSet && <span className="text-slate-400"> (default)</span>}
        </label>
        {f.needsForming &&
          (f.verifiedBlankMm ? (
            <span className="text-green-700">
              first-off OK: blank {f.verifiedBlankMm} mm ({f.sampleBy}, {f.sampleAt ? new Date(f.sampleAt).toLocaleDateString('en-IN') : ''})
            </span>
          ) : (
            <span className="text-amber-700">first-off sample pending – batch locked (1 piece planned; HO approves the sample blank length)</span>
          ))}
        {f.needsForming && edit && (
          <span className="ml-2 inline-flex items-center gap-1">
            <input className="h-7 w-20 rounded border px-1" placeholder="blank mm" inputMode="numeric" value={blank} onChange={(e) => setBlank(e.target.value)} />
            <button className="rounded bg-blue-600 px-2 py-0.5 text-white disabled:opacity-50" disabled={busy || !blank} onClick={() =>
                run(recordFirstOffAction(orderId, r.markNo, Number(blank), ''), (d: { pendingRequestId: number | null } | undefined) =>
                  d?.pendingRequestId ? `${r.markNo}: sample blank ${blank} mm sent to HO for approval (request ${d.pendingRequestId}) – batch stays locked until approved.` : `${r.markNo}: blank length ${blank} mm approved – batch unlocked.`,
                )
              }>
              {f.verifiedBlankMm ? 'Re-verify' : 'Enter sample blank'}
            </button>
          </span>
        )}
      </td>
      <td className={`px-2 py-1 text-right tabular-nums ${r.planCutMm !== r.lengthMm ? 'font-semibold text-blue-700' : ''}`}>{r.planCutMm}</td>
    </tr>
  );
}

// ------------------------------------------------------------ approved drawing not available (display only)

type MissingRow = MarkBoard['missing'][number];
/** Text the server puts on a BOM line without a drawing no. (approvedRefs.markBoard). */
const NO_DRAWING_NO = '(no drawing no. on the BOM line)';
const MISSING_STATE: Record<string, { label: string; cls: string }> = {
  APPROVED_LETTER: { label: 'Approved by letter – sheet to upload', cls: 'bg-amber-100 text-amber-900' },
  AWAITING_FILE: { label: 'In master (no letter) – sheet awaited', cls: 'bg-rose-100 text-rose-800' },
  MISSING: { label: 'Not in master', cls: 'bg-rose-100 text-rose-800' },
};
const missingState = (s: string) => MISSING_STATE[s] ?? { label: s, cls: 'bg-slate-100 text-slate-700' };
const MISSING_COLS: AlertColumn<MissingRow>[] = [
  {
    key: 'drawingNo',
    header: 'Drawing No.',
    sortable: true,
    render: (m) => (m.drawingNo === NO_DRAWING_NO ? <span className="italic text-slate-500">{m.drawingNo}</span> : <span className="font-semibold">{m.drawingNo}</span>),
  },
  {
    key: 'state',
    header: 'Status',
    value: (m) => missingState(m.state).label,
    render: (m) => <span className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${missingState(m.state).cls}`}>{missingState(m.state).label}</span>,
  },
  { key: 'marks', header: 'Marks', sortable: true, total: true, align: 'right' },
  {
    key: 'action',
    header: 'Action',
    noExport: true,
    render: (m) =>
      m.drawingNo === NO_DRAWING_NO ? (
        <span className="text-slate-500">Set the drawing no. on the BOM line first</span>
      ) : (
        <Link href={`/admin/drawings?upload=${encodeURIComponent(m.drawingNo)}`} className="font-semibold text-blue-700 underline">
          Upload sheet
        </Link>
      ),
  },
];

function MissingApprovedAlert({ missing: all, wo }: { missing: MissingRow[]; wo: string }) {
  // Puja 07-12-2026: drawings approved by the client's letter are approved – listed amber "sheet to upload", not red.
  const letter = all.filter((m) => m.state === 'APPROVED_LETTER');
  const missing = all.filter((m) => m.state !== 'APPROVED_LETTER');
  const marks = missing.reduce((s, m) => s + m.marks, 0);
  const lMarks = letter.reduce((s, m) => s + m.marks, 0);
  return (
    <>
    {letter.length > 0 && (
      <AlertTable
        tone="amber"
        title={`Approved by the client's letter – sheet to upload: ${letter.length} drawing${letter.length === 1 ? '' : 's'}, ${lMarks} mark${lMarks === 1 ? '' : 's'}`}
        note={<>These drawings are approved (letter no. / date in the master); production goes ahead. Upload the sheet so the link opens the drawing itself.</>}
        rows={letter}
        columns={MISSING_COLS}
        defaultSort={{ key: 'drawingNo', dir: 'asc' }}
        exportName={`approved_sheet_to_upload_${wo}`}
      />
    )}
    {missing.length > 0 && (
    <AlertTable
      tone="red"
      title={`Approved drawing not available – ${missing.length} drawing${missing.length === 1 ? '' : 's'}, ${marks} mark${marks === 1 ? '' : 's'}`}
      note={
        <>
          Production cards with these items need the approved sheet before release. Upload in{' '}
          <Link href="/admin/drawings" className="font-semibold text-blue-700 underline">
            Approved Drawing Library
          </Link>{' '}
          (File → Upload).
        </>
      }
      rows={missing}
      columns={MISSING_COLS}
      defaultSort={{ key: 'drawingNo', dir: 'asc' }}
      exportName={`approved_drawing_not_available_${wo}`}
    />
    )}
    </>
  );
}
