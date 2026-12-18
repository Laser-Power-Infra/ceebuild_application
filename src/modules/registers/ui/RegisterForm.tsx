'use client';

import { useCallback, useEffect, useState } from 'react';
import { VendorPicker } from '@/modules/vendor/ui/VendorPicker';

const GALV_TYPES = ['GALVANISER', 'JOB_WORKER'];
import { Plus, Trash2 } from 'lucide-react';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { addRegisterEntryAction, getDiAction, linkCopiesAction, registerOptionsAction, updateDiAction } from '@/app/actions/registers';
import { CopyUpload, SectionLinesTable, type CopyResult } from './CopyUpload';
import type { SectionLine } from '@/lib/registers/dispatchTrace';
import { HOLD_NOTE, type HoldSummary } from '@/lib/assembly/partNo';
import { SupplyHoldTable } from '@/modules/assembly/ui/SupplyHoldNote';
import { KantaSlips, newMoveKey } from '@/modules/factory/ui/KantaSlips';
import type { KantaStage } from '@/lib/factory/kantaSlip';
import type { MovementView } from '@/modules/factory/server/kantaSlips';
import type { MarkBalance } from '@/lib/dispatch/markLines';
import { DispatchMarkLines, KantaVsMarks, type DispatchLineRow } from './DispatchMarkLines';
import { DiItemLines, type DiLineRow } from './DiItemLines';
import { COLLECTION_MODES, REGISTER_LABELS, SECURITY_KINDS, SECURITY_STATUSES, STAGE_NAMES, type RegisterKey } from '../columns';

type Opts = {
  marks: { mark: string; qty: number; partNo: string | null; hold: boolean }[];
  dis: { id: number; diNo: string }[];
  dispatches: { id: number; label: string; wtKg: number | null }[];
  invoices: { id: number; invoiceNo: string; outstanding: number }[];
  supplyHold?: HoldSummary | null;
  markBal?: MarkBalance[];
  wtTolPct?: number | null;
};

const DEFAULTS: Partial<Record<RegisterKey, Record<string, string>>> = {
  galv: { direction: 'OUT' },
  stage: { stage: STAGE_NAMES[STAGE_NAMES.length - 1] },
  collection: { mode: 'RTGS' },
  security: { kind: 'PBG', status: 'ACTIVE' },
};

const today = () => new Date().toISOString().slice(0, 10);

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className={labelCls} htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

/** Add one entry to a register of an order. */
export function RegisterForm({ register, orderId, onClose, onSaved, editId }: { register: RegisterKey; orderId: number; onClose: () => void; onSaved: (warning: string | null) => void; editId?: number }) {
  const [v, setV] = useState<Record<string, string>>({ date: today(), ...DEFAULTS[register] });
  const [lines, setLines] = useState<{ markNo: string; pieces: string }[]>([{ markNo: '', pieces: '' }]);
  const [opts, setOpts] = useState<Opts>({ marks: [], dis: [], dispatches: [], invoices: [] });
  // Mark-wise dispatch (Puja 18-12-2026): item -> mark -> pieces on this truck.
  const [dLines, setDLines] = useState<DispatchLineRow[]>([{ item: '', markNo: '', pieces: '' }]);
  // DI item lines as printed on the DI (mixed units).
  const [diLines, setDiLines] = useState<DiLineRow[]>([{ description: '', uom: '', qty: '' }]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Copies attached in this form (OCR proposal) – linked to the entry once it is saved.
  const [docIds, setDocIds] = useState<number[]>([]);
  const [secLines, setSecLines] = useState<SectionLine[]>([]);
  const copyRegister = register === 'dispatch' || register === 'invoice' || register === 'galv' ? register : null;
  // Kanta slips (Puja 09-12-2026) on dispatch and galvanising: net fills the weight field (check it), vehicle when empty.
  const [moveKey] = useState(() => newMoveKey());
  const slipStage: KantaStage | null = register === 'dispatch' ? 'DISPATCH' : register === 'galv' ? (v.direction === 'IN' ? 'GALV_IN' : 'GALV_OUT') : null;
  const [move, setMove] = useState<MovementView | null>(null);
  const onSlips = (m: MovementView) => {
    setMove(m);
    if (m.net.state !== 'COMPLETE' || m.net.netKg === null) return;
    const wt = register === 'dispatch' ? 'wtKg' : v.direction === 'IN' ? 'galvWtKg' : 'blackWtKg';
    setV((s) => ({ ...s, [wt]: String(m.net.netKg), ...(register === 'dispatch' && !s.vehicleNo && m.net.vehicleNos[0] ? { vehicleNo: m.net.vehicleNos[0] } : {}) }));
  };
  const onRead = (c: CopyResult) => {
    setDocIds((d) => [...d, c.docId]);
    setV((s) => ({ ...s, ...c.fields }));
    if (c.lines.length) setSecLines(c.lines);
    if (register === 'galv' && c.lines.some((l) => l.markNo)) setLines(c.lines.filter((l) => l.markNo).map((l) => ({ markNo: l.markNo!, pieces: l.pcs !== null ? String(l.pcs) : '' })));
  };

  // Edit an existing DI (Puja 18-12-2026): load its fields and lines into the form.
  useEffect(() => {
    if (!editId || register !== 'di') return;
    void getDiAction(editId).then((r) => {
      if (!r.success) return setError(r.error);
      const { lines: ls, id: _id, orderId: _o, ...f } = r.data;
      setV(f);
      setDiLines(ls.length ? ls : [{ description: '', uom: '', qty: '' }]);
    });
  }, [editId, register]);

  useEffect(() => {
    void registerOptionsAction(orderId).then((r) => r.success && setOpts(r.data));
  }, [orderId]);
  const setGalvaniser = useCallback((id: number | null) => setV((s) => ({ ...s, vendorId: id ? String(id) : '' })), []);

  const input = (key: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input id={`f-${key}`} className={fieldCls} value={v[key] ?? ''} onChange={(e) => setV((s) => ({ ...s, [key]: e.target.value }))} {...props} />
  );
  const select = (key: string, options: readonly { value: string; label: string }[], blank?: string) => (
    <select id={`f-${key}`} className={fieldCls} value={v[key] ?? ''} onChange={(e) => setV((s) => ({ ...s, [key]: e.target.value }))}>
      {blank !== undefined && <option value="">{blank}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
  const plain = (xs: readonly string[]) => xs.map((x) => ({ value: x, label: x }));
  const money = (n: number) => `Rs ${n.toLocaleString('en-IN')}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const payload = register === 'galv' ? { ...v, lines, moveKey } : register === 'di' ? { ...v, diLines } : register === 'dispatch' ? { ...v, moveKey, lines: dLines.map((l) => ({ markNo: l.markNo, pieces: l.pieces, group: l.group ?? null })) } : v;
    // Delivery challan opens right after a dispatch is saved (window opened now so the browser does not block it).
    if (editId && register === 'di') {
      const u = await updateDiAction(editId, { ...v, diLines });
      setSaving(false);
      if (u.success) onSaved(null);
      else setError(u.error);
      return;
    }
    const challanWin = register === 'dispatch' ? window.open('', '_blank') : null;
    const r = await addRegisterEntryAction(register, orderId, payload);
    if (challanWin) {
      const id = r.success ? r.data.id : 0;
      if (id) challanWin.location.href = `/api/dispatch/challan?id=${id}&print=1`;
      else challanWin.close();
    }
    if (r.success && r.data.id && copyRegister && (docIds.length || secLines.length)) {
      const l = await linkCopiesAction(copyRegister, r.data.id, docIds, secLines);
      if (!l.success) {
        setSaving(false);
        return onSaved(`${r.data.warning ? `${r.data.warning} ` : ''}Entry saved; the copy could not be linked: ${l.error}`);
      }
    }
    setSaving(false);
    if (r.success) onSaved(r.data.warning);
    else setError(r.error);
  };

  return (
    <Modal title={editId ? `Edit ${REGISTER_LABELS[register]}` : `Add ${REGISTER_LABELS[register]} entry`} onClose={onClose} wide={register === 'galv' || register === 'dispatch' || register === 'invoice'}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {copyRegister && <CopyUpload register={copyRegister} orderId={orderId} onRead={onRead} />}
          {slipStage && register !== 'dispatch' && (
            <div className="col-span-full">
              <KantaSlips key={moveKey} stage={slipStage} moveKey={moveKey} onChange={onSlips} />
            </div>
          )}
          {register === 'galv' && (
            <>
              {/* Puja 09-12-2026: OUT without challan no. = kanta slip lot, challan pending from Tally (Galvanising page). */}
              <Field id="f-challanNo" label={v.direction === 'IN' ? 'Challan no' : 'Challan no (blank = from Tally later)'}>{input('challanNo', { required: v.direction === 'IN', maxLength: 100 })}</Field>
              <Field id="f-direction" label="Out / In">
                <select id="f-direction" className={fieldCls} value={v.direction} onChange={(e) => setV((s) => ({ ...s, direction: e.target.value }))}>
                  <option value="OUT">Out to galvaniser</option>
                  <option value="IN">Back in (galvanised)</option>
                </select>
              </Field>
              <Field id="f-date" label="Challan date">{input('date', { type: 'date', required: true })}</Field>
              <Field id="f-vendorId" label="Galvaniser (job worker) – vendor master">
                <VendorPicker id="f-vendorId" required galv={v.direction !== 'IN'} types={GALV_TYPES} value={v.vendorId ? Number(v.vendorId) : null} onChange={setGalvaniser} />
              </Field>
              <Field id="f-blackWtKg" label="Black wt (kg)">{input('blackWtKg', { inputMode: 'decimal' })}</Field>
              <Field id="f-galvWtKg" label="Galvanised wt (kg)">{input('galvWtKg', { inputMode: 'decimal' })}</Field>
            </>
          )}
          {register === 'inspection' && (
            <>
              <Field id="f-inspectionNo" label="Inspection no">{input('inspectionNo', { required: true, maxLength: 100 })}</Field>
              <Field id="f-mcNo" label="MC no">{input('mcNo', { maxLength: 100 })}</Field>
              <Field id="f-date" label="Date">{input('date', { type: 'date', required: true })}</Field>
              <Field id="f-piecesCleared" label="Pieces cleared">{input('piecesCleared', { inputMode: 'numeric' })}</Field>
              <Field id="f-wtClearedKg" label="Wt cleared (kg)">{input('wtClearedKg', { inputMode: 'decimal' })}</Field>
            </>
          )}
          {register === 'di' && (
            <>
              <Field id="f-diNo" label="DI no">{input('diNo', { required: true, maxLength: 100 })}</Field>
              <Field id="f-date" label="DI date">{input('date', { type: 'date', required: true })}</Field>
              <Field id="f-clientDiNo" label="Client DI no">{input('clientDiNo', { maxLength: 100 })}</Field>
              <Field id="f-mcNo" label="MC no">{input('mcNo', { maxLength: 100 })}</Field>
              <Field id="f-icNo" label="IC no">{input('icNo', { maxLength: 200 })}</Field>
              <div className="col-span-full grid gap-3 md:grid-cols-2">
                <Field id="f-consignee" label="Consignee (as on the DI)">{input('consignee', { maxLength: 500 })}</Field>
                <Field id="f-deliveryTo" label="Dispatch to – address & site contacts (as on the DI)">{input('deliveryTo', { maxLength: 1000 })}</Field>
              </div>
              <Field id="f-pieces" label="Pieces (only if all lines are nos)">{input('pieces', { inputMode: 'numeric' })}</Field>
              <Field id="f-wtKg" label="Wt (kg, if stated)">{input('wtKg', { inputMode: 'decimal' })}</Field>
              <div className="col-span-full">
                <DiItemLines rows={diLines} onChange={setDiLines} />
              </div>
            </>
          )}
          {register === 'dispatch' && (
            <>
              {opts.supplyHold && (
                <SupplyHoldTable
                  h={opts.supplyHold}
                  className="col-span-full"
                  exportName="supply_hold_dispatch"
                  text={`${opts.supplyHold.lines} BOM line(s), ${opts.supplyHold.qty} pcs / ${opts.supplyHold.kg} kg are excluded from supply – do not load them. Pieces to supply ${opts.supplyHold.supplyQty} of ${opts.supplyHold.totalQty}.`}
                />
              )}
              <Field id="f-date" label="Dispatch date">{input('date', { type: 'date', required: true })}</Field>
              <Field id="f-diId" label="Against DI">
                <select id="f-diId" className={fieldCls} value={v.diId ?? ''} onChange={(e) => setV((s) => ({ ...s, diId: e.target.value }))}>
                  <option value="">— none —</option>
                  {opts.dis.map((d) => (
                    <option key={d.id} value={d.id}>{d.diNo}</option>
                  ))}
                </select>
              </Field>
              <Field id="f-invoiceNo" label="Invoice no (if already made)">{input('invoiceNo', { maxLength: 100 })}</Field>
              <Field id="f-ewayBillNo" label="E-way bill no">{input('ewayBillNo', { maxLength: 50 })}</Field>
              <Field id="f-lrNo" label="LR no">{input('lrNo', { maxLength: 100 })}</Field>
              <Field id="f-vehicleNo" label="Vehicle no">{input('vehicleNo', { maxLength: 50 })}</Field>
              <Field id="f-pieces" label="Pieces (blank = total of marks)">{input('pieces', { inputMode: 'numeric' })}</Field>
              <Field id="f-wtKg" label="Wt (kg; blank = kanta / marks)">{input('wtKg', { inputMode: 'decimal' })}</Field>
              <div className="col-span-full">
                <DispatchMarkLines marks={opts.markBal ?? []} rows={dLines} onChange={setDLines} groups={move?.net.stages ?? []} />
              </div>
              {/* Kanta after the marks (Puja 18-12-2026): the slips re-validate the marks picked, group by group. */}
              <div className="col-span-full">
                <KantaSlips key={moveKey} stage="DISPATCH" moveKey={moveKey} onChange={onSlips} />
                <KantaVsMarks marks={opts.markBal ?? []} rows={dLines} net={move?.net ?? null} tolPct={opts.wtTolPct ?? null} />
              </div>
            </>
          )}
          {register === 'stage' && (
            <>
              <Field id="f-date" label="Date">{input('date', { type: 'date', required: true })}</Field>
              <Field id="f-stage" label="Stage">{select('stage', plain(STAGE_NAMES))}</Field>
              <Field id="f-markNo" label="Mark no (optional)">{input('markNo', { list: 'bom-marks', maxLength: 100 })}</Field>
              <Field id="f-piecesOffered" label="Pieces offered">{input('piecesOffered', { inputMode: 'numeric', required: true })}</Field>
              <Field id="f-piecesAccepted" label="Pieces accepted">{input('piecesAccepted', { inputMode: 'numeric', required: true })}</Field>
              <Field id="f-piecesRejected" label="Pieces rejected">{input('piecesRejected', { inputMode: 'numeric' })}</Field>
              <Field id="f-inspector" label="Inspector">{input('inspector', { maxLength: 100 })}</Field>
            </>
          )}
          {register === 'invoice' && (
            <>
              <Field id="f-invoiceNo" label="Invoice no">{input('invoiceNo', { required: true, maxLength: 100 })}</Field>
              <Field id="f-date" label="Invoice date">{input('date', { type: 'date', required: true })}</Field>
              <Field id="f-dispatchId" label="Against dispatch">
                {select('dispatchId', opts.dispatches.map((d) => ({ value: String(d.id), label: d.label })), '— none —')}
              </Field>
              <Field id="f-ewayBillNo" label="E-way bill no (goes on the dispatch)">{input('ewayBillNo', { maxLength: 50 })}</Field>
              <Field id="f-wtKg" label="Wt (kg, blank = dispatch wt)">{input('wtKg', { inputMode: 'decimal' })}</Field>
              <Field id="f-taxableAmount" label="Taxable value (Rs)">{input('taxableAmount', { inputMode: 'decimal' })}</Field>
              <Field id="f-totalAmount" label="Invoice total incl. GST (Rs)">{input('totalAmount', { inputMode: 'decimal', required: true })}</Field>
              <Field id="f-dueDate" label="Due date (blank = payment terms)">{input('dueDate', { type: 'date' })}</Field>
            </>
          )}
          {register === 'collection' && (
            <>
              <Field id="f-date" label="Receipt date">{input('date', { type: 'date', required: true })}</Field>
              <Field id="f-invoiceId" label="Against invoice">
                {select(
                  'invoiceId',
                  opts.invoices.map((x) => ({ value: String(x.id), label: `${x.invoiceNo} (outstanding ${money(x.outstanding)})` })),
                  '— on account / advance —',
                )}
              </Field>
              <Field id="f-amount" label="Amount received (Rs)">{input('amount', { inputMode: 'decimal', required: true })}</Field>
              <Field id="f-retention" label="Retention (Rs; minus = released)">{input('retention', { inputMode: 'decimal' })}</Field>
              <Field id="f-mode" label="Mode">{select('mode', plain(COLLECTION_MODES))}</Field>
              <Field id="f-reference" label="UTR / LC / cheque no">{input('reference', { maxLength: 100 })}</Field>
            </>
          )}
          {register === 'security' && (
            <>
              <Field id="f-kind" label="Type">{select('kind', plain(SECURITY_KINDS))}</Field>
              <Field id="f-refNo" label="Ref no">{input('refNo', { maxLength: 100 })}</Field>
              <Field id="f-bank" label="Bank">{input('bank', { maxLength: 100 })}</Field>
              <Field id="f-amount" label="Amount (Rs)">{input('amount', { inputMode: 'decimal', required: true })}</Field>
              <Field id="f-issueDate" label="Issue date">{input('issueDate', { type: 'date' })}</Field>
              <Field id="f-expiryDate" label="Expiry / claim date">{input('expiryDate', { type: 'date' })}</Field>
              <Field id="f-status" label="Status">{select('status', plain(SECURITY_STATUSES))}</Field>
              {v.status && v.status !== 'ACTIVE' && <Field id="f-releasedDate" label="Released date">{input('releasedDate', { type: 'date' })}</Field>}
            </>
          )}
        </div>

        {register === 'stage' && (
          <datalist id="bom-marks">
            {opts.marks.map((m) => (
              <option key={m.mark} value={m.mark}>{`${m.partNo ? `Part ${m.partNo} · ` : ''}BOM qty ${m.qty}${m.hold ? ` · ${HOLD_NOTE}` : ''}`}</option>
            ))}
          </datalist>
        )}

        {register === 'galv' && (
          <div>
            <p className={labelCls}>Pieces by mark</p>
            <datalist id="bom-marks">
              {opts.marks.map((m) => (
                <option key={m.mark} value={m.mark}>{`${m.partNo ? `Part ${m.partNo} · ` : ''}BOM qty ${m.qty}${m.hold ? ` · ${HOLD_NOTE}` : ''}`}</option>
              ))}
            </datalist>
            <div className="flex flex-col gap-2">
              {lines.map((l, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    aria-label={`Mark no, line ${i + 1}`}
                    list="bom-marks"
                    placeholder="Mark no"
                    className={fieldCls}
                    value={l.markNo}
                    onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, markNo: e.target.value } : x)))}
                  />
                  <input
                    aria-label={`Pieces, line ${i + 1}`}
                    placeholder="Pieces"
                    inputMode="numeric"
                    className={`${fieldCls} w-32`}
                    value={l.pieces}
                    onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, pieces: e.target.value } : x)))}
                  />
                  <button type="button" aria-label={`Remove line ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setLines((ls) => [...ls, { markNo: '', pieces: '' }])}>
              <Plus /> Add mark
            </Button>
          </div>
        )}

        {copyRegister && copyRegister !== 'galv' && <SectionLinesTable lines={secLines} onChange={setSecLines} />}
        <Field id="f-remarks" label="Remarks">
          <textarea id="f-remarks" rows={2} maxLength={1000} className={fieldCls} value={v.remarks ?? ''} onChange={(e) => setV((s) => ({ ...s, remarks: e.target.value }))} />
        </Field>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </form>
    </Modal>
  );
}
