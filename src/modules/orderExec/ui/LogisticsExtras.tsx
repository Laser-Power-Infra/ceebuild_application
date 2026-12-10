'use client';

import { useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import {
  acceptBillLineAction,
  addTripPhotoAction,
  approveDetentionAction,
  deleteTransporterBillAction,
  listTransporterBillsAction,
  logisticsBoardAction,
  passTransporterBillAction,
  rematchTransporterBillAction,
  savePodAction,
  saveTransporterBillAction,
  saveTripLogAction,
  trackingExtAction,
  tripLogsAction,
} from '@/app/actions/logisticsExtras';
import { Badge, Card, dmy, inputCls, rs, run, useLoad } from './shared';
import type { TrackingExtView, TripLogView } from '../server/logisticsExtras';
import { KantaRecordCell } from '@/modules/factory/ui/KantaSlips';

// WP11 r3 (Puja 01-12-2026 mail D): gate arrival / detention + truck photo, delay / POD shortfall, transporter bills trip-wise.

async function upload(file: File): Promise<string> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/logistics/upload', { method: 'POST', body: fd });
  const j = (await res.json().catch(() => ({}))) as { key?: string; error?: string };
  if (!res.ok || !j.key) throw new Error(j.error ?? 'Upload failed');
  return j.key;
}
const fileUrl = (k: string) => `/api/attachments/${encodeURIComponent(k)}`;
/** ISO -> "yyyy-mm-ddThh:mm" in IST for datetime-local inputs. */
const local = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(0, 16) : '');
const shortDt = (iso: string | null) => (iso ? `${dmy(local(iso).slice(0, 10))} ${local(iso).slice(11, 16)}` : '–');

type IndentLite = { id: number; indentNo: string; status: string; ownVehicle: boolean; vehicleNo: string | null };
type DispatchLite = { dispatchId: number; poNumber: string; tracking: { id: number; status: string; eta: string | null; packagesInvoice: number | null; packagesLr: number | null } | null };

export function LogisticsExtras({ role, indents, dispatches, allOrders }: { role: string; indents: IndentLite[]; dispatches: DispatchLite[]; allOrders: boolean }) {
  const money = can(role, 'money.view');
  const canIndent = can(role, 'vehicle.indent');
  const canEdit = can(role, 'logistics.edit');
  const canApprove = can(role, 'logistics.approve');
  const live = indents.filter((v) => v.status !== 'CANCELLED');
  const indentIds = live.map((v) => v.id);
  const trackingIds = dispatches.map((d) => d.tracking?.id).filter((x): x is number => !!x);
  const logs = useLoad(() => tripLogsAction(indentIds), [indentIds.join(',')]);
  const ext = useLoad(() => trackingExtAction(trackingIds), [trackingIds.join(',')]);
  const board = useLoad(() => logisticsBoardAction(), []);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>, ok?: (d: T) => void) => {
    setErr(
      await run(p, async (d) => {
        ok?.(d);
        await Promise.all([logs.reload(), ext.reload(), board.reload()]);
      }),
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <FormError error={err || logs.error || ext.error} />
      {msg && <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">{msg}</p>}
      {allOrders && board.data && (
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge tone={board.data.delayed ? 'red' : 'green'}>{board.data.delayed} dispatch(es) delayed</Badge>
          {money && <Badge tone={board.data.unbilledTrips ? 'amber' : 'grey'}>{board.data.unbilledTrips} hired trip(s) done, no transporter bill</Badge>}
        </div>
      )}

      <Card title="Gate arrival, loading, detention and truck photo">
        {!live.length ? (
          <p className="text-sm text-slate-500">No vehicle indent.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {live.map((v) => (
              <TripRow
                key={`${v.id}:${logs.data ? 'loaded' : 'wait'}`}
                v={v}
                log={logs.data?.find((l) => l.vehicleIndentId === v.id) ?? null}
                canEdit={canIndent && !['CANCELLED'].includes(v.status)}
                canApprove={canApprove && money}
                money={money}
                onSave={(input) => act(saveTripLogAction(v.id, input), (r) => setMsg(`${v.indentNo}: ${r.detention.text}`))}
                onPhoto={async (f) => {
                  try {
                    const key = await upload(f);
                    await act(addTripPhotoAction(v.id, key), () => setMsg(`${v.indentNo}: truck photo saved`));
                  } catch (e) {
                    setErr((e as Error).message);
                  }
                }}
                onApprove={(a) => act(approveDetentionAction(v.id, a))}
              />
            ))}
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">Detention = time from gate arrival to gate out beyond the free hours, per started day at the detention rate (Execution settings, Logistics). Only approved detention is payable on the transporter bill.</p>
      </Card>

      <Card title="In transit: delay and POD">
        {!dispatches.filter((d) => d.tracking).length ? (
          <p className="text-sm text-slate-500">No tracked dispatch.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {dispatches
              .filter((d) => d.tracking)
              .map((d) => (
                <PodRow
                  key={`${d.dispatchId}:${ext.data ? 'loaded' : 'wait'}`}
                  d={d}
                  ext={ext.data?.find((e) => e.trackingId === d.tracking!.id) ?? null}
                  canEdit={canEdit}
                  onSave={async (input, file) => {
                    try {
                      const podKey = file ? await upload(file) : null;
                      await act(savePodAction(d.tracking!.id, { ...input, podKey }), (r) => setMsg(r.complaintId ? `${r.text} – complaint opened` : r.text));
                    } catch (e) {
                      setErr((e as Error).message);
                    }
                  }}
                />
              ))}
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">Daily run: location / ETA update mail on long hauls only, delay alert to Puja when the ETA slips or passes, POD request on the ETA day. Fewer packages on the POD than dispatched opens a complaint (Complaints register).</p>
      </Card>

      {allOrders && money && <TransporterBills canEdit={canEdit} canApprove={canApprove} onMsg={setMsg} />}
    </div>
  );
}

type Log = TripLogView;

function TripRow({ v, log, canEdit, canApprove, money, onSave, onPhoto, onApprove }: { v: IndentLite; log: Log | null; canEdit: boolean; canApprove: boolean; money: boolean; onSave: (i: Record<string, unknown>) => void; onPhoto: (f: File) => void; onApprove: (a: boolean) => void }) {
  const [x, setX] = useState({ gateInAt: local(log?.gateInAt ?? null), loadingStartAt: local(log?.loadingStartAt ?? null), loadingDoneAt: local(log?.loadingDoneAt ?? null), gateOutAt: local(log?.gateOutAt ?? null) });
  const fields: [keyof typeof x, string][] = [
    ['gateInAt', 'Gate arrival'],
    ['loadingStartAt', 'Loading start'],
    ['loadingDoneAt', 'Loading done'],
    ['gateOutAt', 'Gate out'],
  ];
  return (
    <div className="rounded-lg border border-slate-200 p-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{v.indentNo}</span>
        <span className="text-slate-500">{v.vehicleNo ?? 'vehicle no. not entered'}</span>
        {log && <Badge tone={log.detentionHours !== null && /^Detention/.test(log.detentionText) ? 'amber' : 'grey'}>{log.detentionText}</Badge>}
        {log?.detentionApproved && <Badge tone="green">detention approved – {log.detentionApprovedByName}</Badge>}
        {canApprove && money && log && log.detentionRs ? (
          <button type="button" className="text-blue-700 underline" onClick={() => onApprove(!log.detentionApproved)}>
            {log.detentionApproved ? 'withdraw approval' : `approve ${rs(log.detentionRs)}`}
          </button>
        ) : null}
        {(log?.photoKeys ?? []).map((k, i) => (
          <a key={k} className="text-blue-700 underline" href={fileUrl(k)} target="_blank" rel="noreferrer">
            photo {i + 1}
          </a>
        ))}
        {/* Rule 218 (Puja 10-12-2026): kanta slips of this vehicle (empty / loaded) next to the truck photos. */}
        <KantaRecordCell stage="VEHICLE_TRIP" refKind="VEHICLE_INDENT" refId={v.id} canEdit={canEdit} title={`Kanta slips – ${v.indentNo}${v.vehicleNo ? ` · ${v.vehicleNo}` : ''}`} />
      </div>
      {canEdit ? (
        <div className="mt-1 flex flex-wrap items-end gap-1">
          {fields.map(([k, label]) => (
            <label key={k} className="flex flex-col">
              <span className="text-[10px] text-slate-500">{label}</span>
              <input type="datetime-local" className={inputCls} value={x[k]} onChange={(e) => setX({ ...x, [k]: e.target.value })} />
            </label>
          ))}
          <Button size="sm" variant="outline" onClick={() => onSave(x)}>
            Save times
          </Button>
          <label className="cursor-pointer text-blue-700 underline">
            truck photo
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && onPhoto(e.target.files[0])} />
          </label>
        </div>
      ) : (
        <p className="mt-1 text-slate-600">{fields.map(([k, label]) => `${label} ${shortDt((log?.[k] as string | null) ?? null)}`).join(' · ')}</p>
      )}
    </div>
  );
}

type Ext = TrackingExtView;

function PodRow({ d, ext, canEdit, onSave }: { d: DispatchLite; ext: Ext | null; canEdit: boolean; onSave: (i: Record<string, unknown>, f: File | null) => void }) {
  const t = d.tracking!;
  const [x, setX] = useState({ receivedOn: ext?.podReceivedOn ?? '', packages: ext?.podPackages?.toString() ?? '', remarks: '' });
  const [file, setFile] = useState<File | null>(null);
  return (
    <div className="rounded-lg border border-slate-200 p-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{d.poNumber}</span>
        <span>ETA {dmy(t.eta)}{ext?.originalEta && ext.originalEta !== t.eta ? ` (first ${dmy(ext.originalEta)})` : ''}</span>
        <span className="text-slate-500">dispatched {t.packagesInvoice ?? t.packagesLr ?? '–'} pkgs</span>
        {ext?.longHaul && <Badge tone="blue">long haul – daily update</Badge>}
        {ext && ext.delayDays > 0 && <Badge tone="red">{ext.delayDays} day(s) late</Badge>}
        {ext?.podRequestedAt && !ext.podReceivedOn && <Badge tone="amber">POD requested</Badge>}
        {ext?.podText && <Badge tone={ext.podShortfall > 0 ? 'red' : 'green'}>{ext.podText}</Badge>}
        {ext?.complaintNo && <Badge tone="red">complaint {ext.complaintNo}</Badge>}
        {ext?.podKey && (
          <a className="text-blue-700 underline" href={fileUrl(ext.podKey)} target="_blank" rel="noreferrer">
            POD copy
          </a>
        )}
        {/* Rule 218: the dispatch's kanta slips (from the dispatch entry, or attached here) next to the POD copy. */}
        <KantaRecordCell stage="DISPATCH" refKind="DISPATCH" refId={d.dispatchId} canEdit={canEdit} title={`Kanta slips – dispatch ${d.poNumber}`} />
      </div>
      {canEdit && !ext?.podReceivedOn && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <label>
            POD date <input type="date" className={inputCls} value={x.receivedOn} onChange={(e) => setX({ ...x, receivedOn: e.target.value })} />
          </label>
          <input className={`${inputCls} w-28`} placeholder="Packages received" value={x.packages} onChange={(e) => setX({ ...x, packages: e.target.value })} />
          <input className={`${inputCls} w-48`} placeholder="Remarks" value={x.remarks} onChange={(e) => setX({ ...x, remarks: e.target.value })} />
          <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="POD copy" />
          <Button size="sm" variant="outline" onClick={() => onSave(x, file)}>
            Save POD
          </Button>
        </div>
      )}
    </div>
  );
}

type BillLineForm = { lrNo: string; vehicleNo: string; tripDate: string; amountRs: string; detentionRs: string };
const emptyLine = (): BillLineForm => ({ lrNo: '', vehicleNo: '', tripDate: '', amountRs: '', detentionRs: '' });
const LINE_TONE: Record<string, string> = { MATCHED: 'green', VARIANCE: 'red', NO_TRIP: 'red', DUPLICATE: 'red', NOT_APPROVED: 'amber' };
const BILL_TONE: Record<string, string> = { OPEN: 'grey', MATCHED: 'green', VARIANCE: 'red', PASSED: 'blue' };

function TransporterBills({ canEdit, canApprove, onMsg }: { canEdit: boolean; canApprove: boolean; onMsg: (m: string) => void }) {
  const bills = useLoad(() => listTransporterBillsAction(), []);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ transporter: '', billNo: '', billDate: '', remarks: '' });
  const [lines, setLines] = useState<BillLineForm[]>([emptyLine()]);
  const [file, setFile] = useState<File | null>(null);
  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>, ok?: (d: T) => void) => setErr(await run(p, async (d) => { ok?.(d); await bills.reload(); }));
  return (
    <Card title="Transporter bills – matched trip-wise">
      <FormError error={err || bills.error} />
      {canEdit && (
        <div className="mb-3 rounded-lg border border-slate-200 p-2 text-xs">
          <div className="flex flex-wrap gap-1">
            <input className={`${inputCls} w-40`} placeholder="Transporter" value={f.transporter} onChange={(e) => setF({ ...f, transporter: e.target.value })} />
            <input className={`${inputCls} w-28`} placeholder="Bill no." value={f.billNo} onChange={(e) => setF({ ...f, billNo: e.target.value })} />
            <input type="date" className={inputCls} value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} aria-label="Bill date" />
            <input className={`${inputCls} w-48`} placeholder="Remarks" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
            <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="Bill copy" />
          </div>
          {lines.map((l, i) => (
            <div key={i} className="mt-1 flex flex-wrap gap-1">
              <span className="w-5 text-slate-500">{i + 1}</span>
              <input className={`${inputCls} w-24`} placeholder="LR no." value={l.lrNo} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, lrNo: e.target.value } : x)))} />
              <input className={`${inputCls} w-28`} placeholder="Vehicle no." value={l.vehicleNo} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, vehicleNo: e.target.value } : x)))} />
              <input type="date" className={inputCls} value={l.tripDate} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, tripDate: e.target.value } : x)))} aria-label="Trip date" />
              <input className={`${inputCls} w-24`} placeholder="Freight Rs" value={l.amountRs} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amountRs: e.target.value } : x)))} />
              <input className={`${inputCls} w-24`} placeholder="Detention Rs" value={l.detentionRs} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, detentionRs: e.target.value } : x)))} />
            </div>
          ))}
          <div className="mt-1 flex gap-2">
            <button type="button" className="text-blue-700 underline" onClick={() => setLines([...lines, emptyLine()])}>
              + trip line
            </button>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  const fileKey = file ? await upload(file) : null;
                  await act(saveTransporterBillAction(null, { ...f, fileKey, lines }), (r) => {
                    onMsg(`Bill saved – ${r.status}`);
                    setF({ transporter: '', billNo: '', billDate: '', remarks: '' });
                    setLines([emptyLine()]);
                  });
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              Save and match
            </Button>
          </div>
        </div>
      )}
      {!bills.data?.length ? (
        <p className="text-sm text-slate-500">{bills.data ? 'No transporter bill entered.' : 'Loading…'}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {bills.data.map((b) => (
            <div key={b.id} className="rounded-lg border border-slate-200 p-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">
                  {b.transporter} · {b.billNo}
                </span>
                <span>{dmy(b.billDate)}</span>
                <span>{rs(b.totalRs)}</span>
                <Badge tone={BILL_TONE[b.status]}>{b.status === 'PASSED' ? `Passed – ${b.passedByName}` : b.status}</Badge>
                {b.fileKey && (
                  <a className="text-blue-700 underline" href={fileUrl(b.fileKey)} target="_blank" rel="noreferrer">
                    bill copy
                  </a>
                )}
                {canEdit && b.status !== 'PASSED' && (
                  <>
                    <button type="button" className="text-blue-700 underline" onClick={() => act(rematchTransporterBillAction(b.id))}>
                      re-match
                    </button>
                    <button type="button" className="text-rose-700 underline" onClick={() => window.confirm(`Delete bill ${b.billNo}?`) && act(deleteTransporterBillAction(b.id))}>
                      delete
                    </button>
                  </>
                )}
                {canApprove && b.status === 'MATCHED' && (
                  <button type="button" className="text-emerald-700 underline" onClick={() => act(passTransporterBillAction(b.id))}>
                    pass for payment
                  </button>
                )}
              </div>
              <table className="mt-1 w-full">
                <tbody>
                  {b.lines.map((l) => (
                    <tr key={l.id} className="border-t border-slate-100">
                      <td className="py-1 pr-2">{l.slNo}</td>
                      <td className="pr-2">LR {l.lrNo ?? '–'}</td>
                      <td className="pr-2">{l.vehicleNo ?? '–'}</td>
                      <td className="pr-2">{dmy(l.tripDate)}</td>
                      <td className="pr-2">{rs(l.amountRs)}{l.detentionRs ? ` + ${rs(l.detentionRs)}` : ''}</td>
                      <td className="pr-2">{l.indentNo ?? '–'}</td>
                      <td className="pr-2">
                        <Badge tone={l.accepted ? 'blue' : LINE_TONE[l.matchStatus]}>{l.accepted ? 'ACCEPTED' : l.matchStatus}</Badge> <span className="text-slate-600">{l.matchNote}</span>
                        {l.acceptNote && <span className="text-slate-500"> · {l.acceptNote}</span>}
                      </td>
                      <td>
                        {canApprove && b.status !== 'PASSED' && !l.accepted && !['MATCHED', 'DUPLICATE'].includes(l.matchStatus) && (
                          <button
                            type="button"
                            className="text-blue-700 underline"
                            onClick={() => {
                              const note = window.prompt('Reason for accepting this line');
                              if (note) void act(acceptBillLineAction(l.id, note));
                            }}
                          >
                            accept
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
