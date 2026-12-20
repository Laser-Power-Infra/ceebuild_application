'use client';

import { isAdminRole } from '@/lib/auth/session';
import { can, isFactoryLogin } from '@/lib/auth/permissions';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { useCallback, useEffect, useState } from 'react';
import { VendorPicker } from '@/modules/vendor/ui/VendorPicker';
import { VendorNoticesPanel } from '@/modules/vendor/ui/VendorNoticesPanel';
import { FilePlus2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import {
  addReceiptAction,
  createSupplementaryIndentAction,
  deleteReceiptAction,
  latestCuttingPlanAction,
  listOrderReceiptsAction,
  receiptOptionsAction,
  receiptMappingAction,
  runReplanAction,
  updateLotAction,
} from '@/app/actions/rm';
import {
  DECISION_LABELS,
  LENGTH_STATUS_LABELS,
  OVERRIDE_DECISIONS,
  USABLE_DECISIONS,
  type CuttingPlanView,
  type ReceiptLotView,
  type ReceiptMappingView,
  type ReceiptOptions,
  type ReceiptView,
} from '../columns';
import { Badge, Card, Notice, PatternTable, SimpleTable, type Tone } from './parts';
import { DECISION_TONE, LotMappingPanel } from './LotMappingPanel';
import { CuttingPlanTables, ReceiptLotsTable } from './ReceiptTables';
import { canReallocate } from './LotAllocation';
import { MarkDrawingIndex } from '@/modules/drawingmap/ui/MarkDrawingIndex';
import { KantaRecordCell, KantaSlips, newMoveKey } from '@/modules/factory/ui/KantaSlips';
import { kantaFill } from '@/lib/factory/kantaSlip';
import { postUpload } from '@/lib/factory/uploadFile';
import { FilePickButtons } from '@/modules/factory/ui/FilePickButtons';
import type { MovementView } from '@/modules/factory/server/kantaSlips';

const today = () => new Date().toISOString().slice(0, 10);
const LEN_TONE: Record<string, Tone> = { OK: 'green', SHORT: 'red', OVER_TOL: 'amber' };

type LotDraft = { indentLineId: string; section: string; orderedLengthMm: string; measuredLengthMm: string; nos: string; wtKg: string; heatNo: string; location: string };
const emptyLot = (): LotDraft => ({ indentLineId: '', section: '', orderedLengthMm: '', measuredLengthMm: '', nos: '', wtKg: '', heatNo: '', location: '' });
const RM_TYPES = ['RM_SUPPLIER', 'BOUGHT_OUT'];

function previewStatus(l: LotDraft, tol: number): 'OK' | 'SHORT' | 'OVER_TOL' | null {
  const o = Number(l.orderedLengthMm);
  const m = Number(l.measuredLengthMm);
  if (!Number.isInteger(o) || !Number.isInteger(m) || o <= 0 || m <= 0) return null;
  return m < o ? 'SHORT' : m > o + tol ? 'OVER_TOL' : 'OK';
}

/** RM received (measured lengths) + re-plan of the order on what actually arrived. */
export function ReceiptTab({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const canEdit = can(role, 'receipt.edit');
  const [receipts, setReceipts] = useState<ReceiptView[] | null>(null);
  const [plan, setPlan] = useState<CuttingPlanView | null>(null);
  const [opts, setOpts] = useState<ReceiptOptions | null>(null);
  const [mapping, setMapping] = useState<ReceiptMappingView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editLot, setEditLot] = useState<ReceiptLotView | null>(null);

  const load = useCallback(async () => {
    const [r, p, o, m] = await Promise.all([listOrderReceiptsAction(orderId), latestCuttingPlanAction(orderId), receiptOptionsAction(orderId), receiptMappingAction(orderId)]);
    if (m.success) setMapping(m.data);
    if (r.success) setReceipts(r.data);
    else setError(r.error);
    if (p.success) setPlan(p.data);
    if (o.success) setOpts(o.data);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, ok?: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error ?? 'Failed');
    if (ok) setNotice(ok);
    await load();
    onChanged?.();
  };

  if (receipts === null) return <p className="text-sm text-slate-500">Loading receipts…</p>;

  const allLots = receipts.flatMap((r) => r.lots);
  const usable = allLots.filter((l) => (USABLE_DECISIONS as readonly string[]).includes(l.decision));
  const res = plan?.result;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <Kpi label="Receipts" value={fmtNum(receipts.length, 0)} />
        <Kpi label="Bars received" value={fmtNum(allLots.reduce((a, l) => a + l.nos, 0), 0)} />
        <Kpi label="Usable bars" value={fmtNum(usable.reduce((a, l) => a + l.nos, 0), 0)} tone="green" />
        <Kpi label="Short lots" value={fmtNum(allLots.filter((l) => l.lengthStatus === 'SHORT').length, 0)} tone={allLots.some((l) => l.lengthStatus === 'SHORT') ? 'red' : undefined} />
        <Kpi label="Wt received (MT)" value={fmtNum(usable.reduce((a, l) => a + (l.wtKg ?? 0), 0) / 1000, 3)} />
      </div>

      <FormError error={error} />
      {notice && <Notice tone="amber">{notice}</Notice>}

      <Card
        title="RM receipts"
        actions={
          canEdit ? (
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add receipt
            </Button>
          ) : (
            <span className="text-xs text-slate-500">Sign in to add receipts</span>
          )
        }
      >
        <p className="mb-3 text-xs text-slate-500">
          Enter only what actually came, lot by lot: section, measured length, nos (heat no and weight optional). Nothing is rejected at entry: every lot is auto-mapped
          against the open demand and decided as a whole lot (Accept / Accept – re-planned with a debit note / Reject). Admin can override with a remark.
        </p>
        {receipts.length === 0 && <p className="text-sm text-slate-600">No RM received yet.</p>}
        {receipts.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            {receipts.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5">
                <strong>{r.receiptNo}</strong>
                <span className="text-slate-600">
                  {new Date(r.receiptDate).toLocaleDateString('en-IN')}
                  {r.supplier ? ` · ${r.supplier}` : ''}
                  {r.invoiceNo ? ` · inv ${r.invoiceNo}` : ''}
                  {r.indentNo ? ` · against ${r.indentNo}` : ''}
                  {r.vehicleNo ? ` · ${r.vehicleNo}` : ''}
                  {` · mill TC ${r.millTc ? '✓' : '✗'}`}
                  {r.photos ? ` · ${r.photos} photo(s)` : ''}
                </span>
                <KantaRecordCell stage="RM_INWARD" refKind="RM_RECEIPT" refId={r.id} canEdit={canEdit} title={`Kanta slips – receipt ${r.receiptNo}`} />
                {isAdminRole(role) && (
                  <button
                    type="button"
                    aria-label={`Delete receipt ${r.receiptNo}`}
                    className="rounded p-0.5 text-slate-400 hover:text-rose-600"
                    onClick={() => {
                      if (window.confirm(`Delete receipt ${r.receiptNo} and its lots? It stays in the audit log.`)) void run(() => deleteReceiptAction(r.id));
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        {receipts.length > 0 && <ReceiptLotsTable receipts={receipts} kgm={opts?.sectionKgm ?? {}} canDecide={can(role, 'lot.decide')} onEdit={setEditLot} orderLabel={isFactoryLogin(role) ? worksOrderNo(orderId) : (opts?.orderLabel ?? `Order ${orderId}`)} canRealloc={canReallocate(role)} factory={isFactoryLogin(role)} onChanged={() => { void load(); onChanged?.(); }} />}
      </Card>

      <VendorNoticesPanel orderId={orderId} role={role} receipts={receipts} reload={receipts} />
      <LotMappingPanel receipts={receipts} mapping={mapping} orderId={orderId} canRequest={!can(role, 'lot.decide') && can(role, 'receipt.edit')} />
      <MarkDrawingIndex orderId={orderId} />

      <Card
        title="Cutting plan on RM received (re-plan)"
        actions={
          canEdit ? (
            <Button disabled={busy || usable.length === 0} onClick={() => void run(() => runReplanAction(orderId))}>
              <RefreshCw /> {busy ? 'Planning…' : 'Re-plan'}
            </Button>
          ) : null
        }
      >
        <p className="mb-3 text-xs text-slate-500">
          Whole bars are first cut to exact multiples of a mark; the rest is placed by best fit (longest pieces first, on the bar that leaves the least). Pieces that still
          cannot be cut are the shortfall for a supplementary indent.
        </p>
        {!plan && <p className="text-sm text-slate-600">No cutting plan yet. {usable.length === 0 ? 'Add an RM receipt first.' : 'Click Re-plan.'}</p>}
        {plan && res && (
          <div className="flex flex-col gap-4">
            <div className="text-xs text-slate-500">
              Plan #{plan.id} · {new Date(plan.createdAt).toLocaleString('en-IN')} · by {plan.createdByName ?? '–'}
            </div>
            {plan.stale && <Notice tone="amber">Receipts, lot decisions or the BOM changed after this plan. Click Re-plan to update it.</Notice>}
            {res.warnings.length > 0 && (
              <Notice tone="amber">
                <ul className="list-disc pl-4">
                  {res.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Notice>
            )}
            <div className="flex flex-wrap gap-3">
              <Kpi label="Pieces required" value={fmtNum(res.marks.reduce((a, m) => a + m.required, 0), 0)} />
              <Kpi label="Pieces cuttable" value={fmtNum(res.piecesPlanned, 0)} tone="green" />
              <Kpi label="Pieces short" value={fmtNum(res.piecesShort, 0)} tone={res.piecesShort ? 'red' : 'green'} />
              <Kpi label={`Offcuts ≥ ${plan.settings.minOffcutMm} mm`} value={fmtNum(res.offcuts.reduce((a, o) => a + o.count, 0), 0)} />
            </div>

            {res.piecesShort > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm">
                <span className="text-rose-800">
                  {res.piecesShort} pieces cannot be cut from the RM received
                  {res.supplementary ? ` → supplementary indent: ${res.supplementary.totals.bars + res.supplementary.totals.bufferBars} bars, ${fmtNum(res.supplementary.totals.wtKg / 1000, 3)} MT.` : '.'}
                </span>
                <div className="flex-1" />
                {plan.supplementaryIndentNo ? (
                  <span className="text-xs font-semibold text-slate-700">Indent {plan.supplementaryIndentNo} made (see RM Indent tab)</span>
                ) : (
                  can(role, 'indent.edit') &&
                  res.supplementary &&
                  !plan.stale && (
                    <Button disabled={busy} onClick={() => void run(() => createSupplementaryIndentAction(plan.id), 'Supplementary indent created as a draft on the RM Indent tab.')}>
                      <FilePlus2 /> Create supplementary indent
                    </Button>
                  )
                )}
              </div>
            )}

            <CuttingPlanTables plan={plan} orderLabel={isFactoryLogin(role) ? worksOrderNo(orderId) : (opts?.orderLabel ?? `Order ${orderId}`)} />

            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Offcuts ≥ {plan.settings.minOffcutMm} mm (keep for reuse)</h4>
                <SimpleTable
                  head={['Section', 'Length (mm)', 'Pieces']}
                  align={['left', 'right', 'right']}
                  empty="No usable offcuts."
                  rows={res.offcuts.map((o) => [o.sectionLabel, fmtNum(o.lengthMm, 0), fmtNum(o.count, 0)])}
                />
              </div>
              <div>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Bars not needed by this order</h4>
                <SimpleTable
                  head={['Section', 'Length (mm)', 'Bars']}
                  align={['left', 'right', 'right']}
                  empty="Every received bar is used."
                  rows={res.unusedBars.map((u) => [u.sectionLabel, fmtNum(u.lengthMm, 0), fmtNum(u.count, 0)])}
                />
              </div>
            </div>

          </div>
        )}
      </Card>

      {adding && opts && (
        <AddReceiptModal
          orderId={orderId}
          opts={opts}
          money={can(role, 'money.view')}
          onClose={() => setAdding(false)}
          onSaved={(warning) => {
            setAdding(false);
            setNotice(warning ?? '');
            void load();
            onChanged?.();
          }}
        />
      )}

      {editLot && (
        <LotDecisionModal
          lot={editLot}
          role={role}
          onClose={() => setEditLot(null)}
          onSaved={() => {
            setEditLot(null);
            void load();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

/** Puja 10-12-2026 ("TC not added"): one checked file per request (PDF / photo, 20 MB), the plain reason on failure. */
const uploadReceiptFile = (file: File) => postUpload('/api/rm-receipts/upload', file);

function AddReceiptModal({ orderId, opts, money, onClose, onSaved }: { orderId: number; opts: ReceiptOptions; money: boolean; onClose: () => void; onSaved: (warning: string | null) => void }) {
  const [v, setV] = useState({ receiptNo: '', date: today(), vehicleNo: '', invoiceNo: '', invoiceRate: '', millTcMake: '', bundlingOk: '', spacersOk: '', handlingRemarks: '', indentId: opts.indents.find((i) => i.status === 'ISSUED')?.id ? String(opts.indents.find((i) => i.status === 'ISSUED')!.id) : '', remarks: '' });
  const [vendorId, setVendorId] = useState<number | null>(null);
  const pickVendor = useCallback((id: number | null) => setVendorId(id), []);
  const [photos, setPhotos] = useState<{ key: string; name: string }[]>([]);
  const [millTc, setMillTc] = useState<{ key: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  // Rule 218 (Puja 10-12-2026): kanta slips next to the photos; net goes into the remarks, vehicle when empty – check it.
  const [moveKey] = useState(() => newMoveKey());
  const onSlips = (m: MovementView) =>
    setV((s) => {
      const f = kantaFill(m.net, { vehicle: s.vehicleNo, note: s.remarks });
      return f ? { ...s, vehicleNo: f.vehicle ?? s.vehicleNo, remarks: (f.note ?? s.remarks).slice(0, 1000) } : s;
    });
  const [lots, setLots] = useState<LotDraft[]>([emptyLot()]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const setLot = (i: number, k: keyof LotDraft, value: string) => setLots((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: value } : l)));
  const poLines = opts.poLines.filter((p) => !v.indentId || String(p.indentId) === v.indentId);
  // Puja 10-12-2026: each file on its own request; a failure is shown next to its own box (TC / photos), never lost.
  const [fileErr, setFileErr] = useState<{ tc: string; photo: string }>({ tc: '', photo: '' });
  const upload = async (files: File[], kind: 'photo' | 'tc') => {
    if (!files.length) return;
    setUploading(true);
    setFileErr((s) => ({ ...s, [kind]: '' }));
    const bad: string[] = [];
    for (const f of files) {
      try {
        const u = await uploadReceiptFile(f);
        if (kind === 'tc') setMillTc(u);
        else setPhotos((p) => [...p, u]);
      } catch (e) {
        bad.push((e as Error).message);
      }
    }
    if (bad.length) setFileErr((s) => ({ ...s, [kind]: bad.join(' ') }));
    setUploading(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const r = await addReceiptAction(orderId, { ...v, vendorId, photos, millTcKey: millTc?.key ?? '', millTcName: millTc?.name ?? '', invoiceRate: money ? v.invoiceRate : '', lots, moveKey });
    setSaving(false);
    if (r.success) onSaved(r.data.warning);
    else setError(r.error);
  };

  return (
    <Modal title="Add RM receipt" onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls} htmlFor="rc-no">Receipt / GRN no</label>
            <input id="rc-no" required maxLength={100} className={fieldCls} value={v.receiptNo} onChange={set('receiptNo')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-date">Receipt date</label>
            <input id="rc-date" type="date" required className={fieldCls} value={v.date} onChange={set('date')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-sup">Supplier (vendor master)</label>
            <VendorPicker id="rc-sup" required types={RM_TYPES} value={vendorId} onChange={pickVendor} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-veh">Vehicle no</label>
            <input id="rc-veh" maxLength={30} className={fieldCls} value={v.vehicleNo} onChange={set('vehicleNo')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-inv">Supplier invoice no</label>
            <input id="rc-inv" maxLength={100} className={fieldCls} value={v.invoiceNo} onChange={set('invoiceNo')} />
          </div>
          {money && (
            <div>
              <label className={labelCls} htmlFor="rc-rate">Invoice rate (Rs/kg)</label>
              <input id="rc-rate" inputMode="decimal" className={fieldCls} value={v.invoiceRate} onChange={set('invoiceRate')} />
            </div>
          )}
          <div>
            <span className={labelCls}>Mill TC (PDF / photo, up to 20 MB)</span>
            <FilePickButtons size="xs" busy={uploading ? 'Uploading…' : ''} takeLabel={millTc ? 'Replace – photo' : 'Take photo of TC'} onFiles={(fs) => void upload(fs.slice(0, 1), 'tc')} onError={(t) => setFileErr((s) => ({ ...s, tc: t }))} />
            {millTc && <span className="ml-1 text-[11px] text-emerald-700">✓ {millTc.name}</span>}
            {fileErr.tc && <p role="alert" className="mt-1 rounded bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800">{fileErr.tc}</p>}
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-make">Make on mill TC</label>
            <input id="rc-make" maxLength={100} className={fieldCls} value={v.millTcMake} onChange={set('millTcMake')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-bund">Sections segregated &amp; bundled?</label>
            <select id="rc-bund" className={fieldCls} value={v.bundlingOk} onChange={set('bundlingOk')}>
              <option value="">Not checked / one section only</option>
              <option value="YES">Yes – OK</option>
              <option value="NO">No – not segregated / bundled</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-spc">Flats on wooden spacers (sling clearance)?</label>
            <select id="rc-spc" className={fieldCls} value={v.spacersOk} onChange={set('spacersOk')}>
              <option value="">Not checked / no flats</option>
              <option value="YES">Yes – OK</option>
              <option value="NO">No – no spacers / no clearance</option>
            </select>
            {(v.bundlingOk === 'NO' || v.spacersOk === 'NO') && <span className="text-[11px] text-rose-700">Recorded as a discrepancy and sent to the vendor with the receipt notice.</span>}
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-hr">Unloading remarks</label>
            <input id="rc-hr" maxLength={500} className={fieldCls} value={v.handlingRemarks} onChange={set('handlingRemarks')} />
          </div>
          <div>
            <span className={labelCls}>Photos of the material</span>
            <FilePickButtons size="xs" multiple busy={uploading ? 'Uploading…' : ''} onFiles={(fs) => void upload(fs, 'photo')} onError={(t) => setFileErr((s) => ({ ...s, photo: t }))} />
            {photos.length > 0 && <span className="ml-1 text-[11px] text-emerald-700">{photos.length} photo(s)</span>}
            {fileErr.photo && <p role="alert" className="mt-1 rounded bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800">{fileErr.photo}</p>}
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-ind">Against indent</label>
            <select id="rc-ind" className={fieldCls} value={v.indentId} onChange={set('indentId')}>
              <option value="">–</option>
              {opts.indents.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.indentNo} ({i.kind.toLowerCase()}, {i.status.toLowerCase()})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="rc-rem">Remarks</label>
            <input id="rc-rem" maxLength={1000} className={fieldCls} value={v.remarks} onChange={set('remarks')} />
          </div>
          <div className="col-span-full">
            <KantaSlips stage="RM_INWARD" moveKey={moveKey} onChange={onSlips} />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className={labelCls}>Lots (one row per section + length)</span>
            <span className="text-[11px] text-slate-500">Tolerance +0 / +{opts.tolPlusMm} mm</span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  {['PO line', 'Section', 'Ordered (mm)', 'Measured (mm)', 'Nos', 'Weighbridge kg (info)', 'Heat no', 'Location', 'Length', ''].map((h) => (
                    <th key={h} className="px-1 pb-1 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lots.map((l, i) => {
                  const st = previewStatus(l, opts.tolPlusMm);
                  const lengths = opts.orderedLengths.filter((o) => o.sectionKey === l.section);
                  return (
                    <tr key={i}>
                      <td className="px-1 py-1">
                        <select
                          aria-label={`Lot ${i + 1} PO line`}
                          className={`${fieldCls} w-48`}
                          value={l.indentLineId}
                          onChange={(e) => {
                            const p = opts.poLines.find((x) => String(x.id) === e.target.value);
                            setLots((ls) => ls.map((x, j) => (j === i ? { ...x, indentLineId: e.target.value, ...(p ? { section: p.sectionKey, orderedLengthMm: String(p.barLengthMm) } : {}) } : x)));
                          }}
                        >
                          <option value="">(match section + length)</option>
                          {poLines.map((p) => (
                            <option key={p.id} value={p.id}>{p.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-1">
                        <select aria-label={`Lot ${i + 1} section`} className={fieldCls} value={l.section} onChange={(e) => setLot(i, 'section', e.target.value)}>
                          <option value="">Choose…</option>
                          {opts.sections.map((s) => (
                            <option key={s.sectionKey} value={s.sectionKey}>{s.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-1">
                        <input aria-label={`Lot ${i + 1} ordered length`} list={`ord-${i}`} inputMode="numeric" className={`${fieldCls} w-28`} value={l.orderedLengthMm} onChange={(e) => setLot(i, 'orderedLengthMm', e.target.value)} />
                        <datalist id={`ord-${i}`}>
                          {lengths.map((o) => (
                            <option key={o.barLengthMm} value={o.barLengthMm} />
                          ))}
                        </datalist>
                      </td>
                      <td className="px-1 py-1">
                        <input aria-label={`Lot ${i + 1} measured length`} inputMode="numeric" className={`${fieldCls} w-28`} value={l.measuredLengthMm} onChange={(e) => setLot(i, 'measuredLengthMm', e.target.value)} />
                      </td>
                      <td className="px-1 py-1">
                        <input aria-label={`Lot ${i + 1} nos`} inputMode="numeric" className={`${fieldCls} w-20`} value={l.nos} onChange={(e) => setLot(i, 'nos', e.target.value)} />
                      </td>
                      <td className="px-1 py-1">
                        <input aria-label={`Lot ${i + 1} weight`} inputMode="decimal" className={`${fieldCls} w-24`} value={l.wtKg} onChange={(e) => setLot(i, 'wtKg', e.target.value)} />
                      </td>
                      <td className="px-1 py-1">
                        <input aria-label={`Lot ${i + 1} heat no`} maxLength={50} className={`${fieldCls} w-24`} value={l.heatNo} onChange={(e) => setLot(i, 'heatNo', e.target.value)} />
                      </td>
                      <td className="px-1 py-1">
                        <input aria-label={`Lot ${i + 1} location`} maxLength={100} placeholder="Yard / rack" className={`${fieldCls} w-28`} value={l.location} onChange={(e) => setLot(i, 'location', e.target.value)} />
                      </td>
                      <td className="px-1 py-1 whitespace-nowrap">{st ? <Badge tone={LEN_TONE[st]}>{LENGTH_STATUS_LABELS[st]}</Badge> : <span className="text-xs text-slate-400">–</span>}</td>
                      <td className="px-1 py-1">
                        {lots.length > 1 && (
                          <button type="button" aria-label={`Remove lot ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => setLots((ls) => ls.filter((_, j) => j !== i))}>
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Button type="button" variant="outline" className="mt-2" onClick={() => setLots((ls) => [...ls, emptyLot()])}>
            <Plus /> Add lot
          </Button>
          {lots.some((l) => previewStatus(l, opts.tolPlusMm) === 'SHORT') && (
            <p className="mt-2 text-xs font-medium text-amber-800">Short lots are not rejected at entry: they are re-nested against the open demand and decided as a whole lot on save.</p>
          )}
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving || uploading}>{saving ? 'Saving…' : uploading ? 'Uploading…' : 'Save receipt'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function LotDecisionModal({ lot, role, onClose, onSaved }: { lot: ReceiptLotView; role: string; onClose: () => void; onSaved: () => void }) {
  const isAdmin = isAdminRole(role);
  const [decision, setDecision] = useState<string>(lot.overrideRemark ? lot.decision : 'AUTO');
  const [remark, setRemark] = useState(lot.overrideRemark ?? '');
  const [dn, setDn] = useState(lot.debitNoteNo ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const shortLot = lot.lengthStatus === 'SHORT';
  const overriding = decision !== 'AUTO' && decision !== lot.decision;
  return (
    <Modal title={`Lot: ${lot.sectionLabel ?? lot.sectionKey} · ${lot.measuredLengthMm}/${lot.orderedLengthMm} mm · ${lot.nos} nos`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          const r = await updateLotAction(lot.id, { decision, remark, debitNoteNo: dn });
          setSaving(false);
          if (r.success) onSaved();
          else setError(r.error);
        }}
      >
        <p className="text-xs text-slate-600">
          Auto decision: <strong>{lot.autoDecision ? DECISION_LABELS[lot.autoDecision] : 'pending'}</strong>. {lot.decisionReason}
        </p>
        {isAdmin && (
          <div>
            <label className={labelCls} htmlFor="lot-dec">Decision (whole lot)</label>
            <select id="lot-dec" className={fieldCls} value={decision} onChange={(e) => setDecision(e.target.value)}>
              <option value="AUTO">Auto (as mapped)</option>
              {OVERRIDE_DECISIONS.map((d) => (
                <option key={d} value={d} disabled={shortLot && d === 'ACCEPTED'}>
                  Override: {DECISION_LABELS[d]}
                  {shortLot && d === 'ACCEPTED' ? ' (not allowed: short)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        {isAdmin && decision !== 'AUTO' && (
          <div>
            <label className={labelCls} htmlFor="lot-rm">Override remark (goes to the Audit Log)</label>
            <input id="lot-rm" maxLength={1000} required={overriding} className={fieldCls} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </div>
        )}
        {(lot.decision === 'ACCEPTED_REPLANNED' || lot.decision === 'DEBIT_NOTE' || decision === 'ACCEPTED_REPLANNED') && (
          <div>
            <label className={labelCls} htmlFor="lot-dn">Debit note no{lot.debitKg ? ` (${lot.debitKg} kg${lot.debitAmount !== null ? `, Rs ${lot.debitAmount}` : ''})` : ''}</label>
            <input id="lot-dn" maxLength={100} className={fieldCls} value={dn} onChange={(e) => setDn(e.target.value)} />
          </div>
        )}
        {!isAdmin && <p className="text-xs text-slate-500">Only an Admin can override the lot decision.</p>}
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
