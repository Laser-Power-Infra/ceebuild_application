'use client';

import { isAdminRole } from '@/lib/auth/session';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Plus, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import {
  approveDrawingAction,
  createDrawingAction,
  deleteDrawingAction,
  drawingChecksAction,
  drawingLinesAction,
  linkDrawingFromMailAction,
  listDrawingsAction,
  setDrawingEditorAction,
  technicalUsersAction,
  updateDrawingFieldAction,
} from '@/app/actions/costing';
import { CATEGORY_LABELS, type Category } from '@/lib/costing/calc';
import type { BomLineDraft } from '@/lib/costing/drawings';
import type { DrawingCheckRow, DrawingLineRow, DrawingRow } from '../server/drawings';
import { Badge, DraftLinesEditor, DrawingExtractor, card, inr, td, th } from './shared';
import { latestLink } from '@/lib/drawingmap/links';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { UploadDrawingDialog } from '@/modules/drawingmap/ui/UploadDrawingDialog';

const empty = { utility: '', state: '', itemType: '', drawingNo: '', revision: '0', approvalLetterNo: '', approvalDate: '', remarks: '', supersedePrevious: true };

export function DrawingLibraryPage({ role }: { role: string }) {
  const isAdmin = isAdminRole(role);
  // Admin or a named technical user may add / edit drawings; only an Admin approves or deletes.
  const [canEdit, setCanEdit] = useState(false);
  const [techUsers, setTechUsers] = useState<null | { id: number; name: string; username: string; role: string; drawingEditor: boolean }[]>(null);
  const [rows, setRows] = useState<DrawingRow[]>([]);
  // Remarks edited on the screen (Puja 09-12-2026): text box per row, no browser prompt; saved with user + date (edit_logs).
  const [remEdit, setRemEdit] = useState<null | { id: number; text: string; saving: boolean }>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [showSuperseded, setShowSuperseded] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [lines, setLines] = useState<Record<number, DrawingLineRow[]>>({});
  const [form, setForm] = useState<typeof empty | null>(null);
  const [draft, setDraft] = useState<BomLineDraft[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadFor, setUploadFor] = useState<DrawingRow | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [uploadDone, setUploadDone] = useState(false);
  // Puja 08-12-2026: files not linked because the revision differs (Needs check) + Link from mail per missing sheet.
  const [checks, setChecks] = useState<DrawingCheckRow[]>([]);
  const [mailMsg, setMailMsg] = useState('');
  const [mailBusy, setMailBusy] = useState<string | null>(null);
  const linkFromMail = async (no: string) => {
    setMailBusy(no);
    const r = await linkDrawingFromMailAction(no);
    setMailBusy(null);
    setMailMsg(r.success ? r.data : r.error);
    void load();
  };

  const load = useCallback(async () => {
    const r = await listDrawingsAction();
    if (!r.success) return setError(r.error);
    setRows(r.data.drawings);
    setCanEdit(r.data.canAdd);
    const c = await drawingChecksAction();
    if (c.success) setChecks(c.data);
    setLoaded(true);
  }, []);
  const openTechUsers = async () => {
    const r = await technicalUsersAction();
    if (!r.success) return setError(r.error);
    setTechUsers(r.data);
  };
  useEffect(() => {
    void load();
  }, [load]);

  // "Upload sheet" from the part-drawings alert: /admin/drawings?upload=<drawing no.> – search for it and open
  // the upload for the active drawing, else the Add drawing form pre-filled (once, after the rows load).
  useEffect(() => {
    if (uploadDone || !loaded) return;
    setUploadDone(true);
    const want = new URLSearchParams(window.location.search).get('upload')?.trim();
    if (!want) return;
    setQ(want);
    if (!canEdit) return;
    const hit = rows.find((d) => d.status !== 'SUPERSEDED' && drawingKey(d.drawingNo) === drawingKey(want));
    if (hit) setUploadFor(hit);
    else {
      setForm({ ...empty, drawingNo: want });
      setDraft([]);
      setNote('');
    }
  }, [loaded, uploadDone, rows, canEdit]);

  const toggle = async (id: number) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (!lines[id]) {
      const r = await drawingLinesAction(id);
      if (r.success) setLines((m) => ({ ...m, [id]: r.data }));
      else setError(r.error);
    }
  };

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter(
      (d) => (showSuperseded || d.status !== 'SUPERSEDED') && (!s || [d.utility, d.state, d.itemType, d.drawingNo, d.approvalLetterNo].some((v) => String(v ?? '').toLowerCase().includes(s))),
    );
  }, [rows, q, showSuperseded]);

  const edit = async (d: DrawingRow, field: string, current: string | null, label: string) => {
    const v = window.prompt(label, current ?? '');
    if (v === null) return;
    const r = await updateDrawingFieldAction(d.id, field, v);
    if (!r.success) return setError(r.error);
    void load();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Approved Drawing Library</h1>
          <p className="text-xs text-slate-700">
            Client-approved drawings with their BOM. When an enquiry comes without a drawing, the item BOM is taken from here: same utility + item → same state + item → any approved
            drawing of the item type (reference only – confirm). Add every new approval so the next enquiry can reuse it.
          </p>
        </div>
        <div className="flex gap-2">
          {isAdmin && (
            <Button variant="outline" onClick={() => void openTechUsers()}>
              <Users /> Technical users
            </Button>
          )}
          {canEdit && (
            <Button
              onClick={() => {
                setForm({ ...empty });
                setDraft([]);
                setNote('');
              }}
            >
              <Plus /> Add drawing
            </Button>
          )}
        </div>
      </div>
      <FormError error={error} />
      {mailMsg && <p className="rounded bg-blue-50 px-2 py-1 text-xs text-blue-900">{mailMsg}</p>}
      {/* Puja 08-12-2026: files read as a library drawing but not linked (revision differs) – a person checks them. */}
      {checks.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <div className="mb-1 font-semibold">Needs check – {checks.length} file(s) not linked (drawing no. matches, revision does not)</div>
          <table className="min-w-full">
            <thead>
              <tr className="text-left">
                <th className="pr-3">Drawing no.</th>
                <th className="pr-3">File</th>
                <th className="pr-3">Why</th>
                <th className="pr-3">Found</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <tr key={c.recordId} className="border-t border-amber-200">
                  <td className="pr-3 font-semibold">{c.drawingNo}</td>
                  <td className="pr-3">
                    {c.fileId ? (
                      <a className="text-blue-800 underline" href={`/api/drawings/open?id=${c.fileId}`} target="_blank" rel="noreferrer">
                        {c.fileName || 'open file'}
                      </a>
                    ) : (
                      c.fileName
                    )}
                  </td>
                  <td className="pr-3">{c.why}</td>
                  <td className="pr-3">{c.at.split('-').reverse().join('-')}</td>
                  <td>
                    {canEdit && (
                      <button
                        type="button"
                        className="rounded bg-amber-600 px-1.5 py-0.5 font-semibold text-white hover:bg-amber-700"
                        onClick={() => {
                          const d = rows.find((x) => drawingKey(x.drawingNo) === drawingKey(c.drawingNo) && x.status === 'APPROVED');
                          if (d) setUploadFor(d);
                        }}
                      >
                        Fix – upload the right sheet
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px]">A sheet is linked only when its drawing no. and revision match the library row. Check the file: if the library revision is out of date, change the row&apos;s revision first; otherwise upload the right sheet.</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input className={`${fieldCls} max-w-sm`} placeholder="Search utility, state, item type, drawing no, letter" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input type="checkbox" checked={showSuperseded} onChange={(e) => setShowSuperseded(e.target.checked)} /> Show superseded
        </label>
        <span className="text-xs text-slate-700">{filtered.length} drawing(s)</span>
      </div>

      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1100px] border-collapse">
          <thead>
            <tr>
              <th className={th} />
              <th className={th}>Utility</th>
              <th className={th}>State</th>
              <th className={th}>Item / structure type</th>
              <th className={th}>Drawing no.</th>
              <th className={th}>Rev</th>
              <th className={th}>Approval letter</th>
              <th className={th}>Approved via (item)</th>
              <th className={th}>Status</th>
              <th className={`${th} text-right`}>Lines</th>
              <th className={`${th} text-right`}>Set wt (kg)</th>
              <th className={`${th} text-right`}>Used</th>
              <th className={th}>File</th>
              {isAdmin && <th className={th} />}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td className={`${td} py-6 text-center text-slate-700`} colSpan={14}>No drawings yet. Add the approved drawings (e.g. SBPDCL letter 2333 dt 28-07-2025) with their BOM.</td>
              </tr>
            )}
            {filtered.map((d) => (
              <Fragment key={d.id}>
                <tr className={d.status === 'SUPERSEDED' ? 'text-slate-700' : ''}>
                  <td className={td}>
                    <button type="button" aria-label="Show BOM lines" onClick={() => void toggle(d.id)} className="rounded p-0.5 hover:bg-slate-100">
                      {open === d.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </td>
                  <td className={td}>{d.utility}</td>
                  <td className={td}>{d.state ?? '–'}</td>
                  <td className={`${td} font-semibold`}>
                    {d.itemType}
                    {d.saleUnit ? <span className="ml-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800" title="Per-piece sale item: indent and offer in sets / nos, never bars / kg">PC / set item ({d.saleUnit === 'SET' ? 'set' : 'nos'})</span> : null}
                    {canEdit && (
                      <select
                        aria-label="Sale unit"
                        className="ml-1 rounded border border-slate-300 px-1 text-[11px] font-normal"
                        value={d.saleUnit ?? ''}
                        onChange={async (e) => {
                          const r = await updateDrawingFieldAction(d.id, 'saleUnit', e.target.value);
                          if (!r.success) return setError(r.error);
                          void load();
                        }}
                      >
                        <option value="">kg / structure</option>
                        <option value="SET">PC / set item – set</option>
                        <option value="NOS">PC / set item – nos</option>
                      </select>
                    )}
                  </td>
                  <td className={td}>
                    {d.drawingNo}
                    {remEdit?.id === d.id ? (
                      <div className="mt-1 flex flex-col gap-1">
                        <textarea
                          className="w-72 rounded border border-slate-300 p-1 text-xs"
                          rows={3}
                          maxLength={1000}
                          value={remEdit.text}
                          onChange={(e) => setRemEdit({ ...remEdit, text: e.target.value })}
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={remEdit.saving}
                            className="rounded bg-blue-700 px-2 py-0.5 text-xs font-semibold text-white disabled:opacity-50"
                            onClick={async () => {
                              setRemEdit({ ...remEdit, saving: true });
                              const r = await updateDrawingFieldAction(d.id, 'remarks', remEdit.text);
                              if (!r.success) {
                                setRemEdit({ ...remEdit, saving: false });
                                return setError(r.error);
                              }
                              setRemEdit(null);
                              void load();
                            }}
                          >
                            Save remark
                          </button>
                          <button type="button" className="text-xs text-slate-600 hover:underline" onClick={() => setRemEdit(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-0.5 max-w-xs text-[11px] text-slate-600">
                        {d.remarks ? <span title={d.remarks}>{d.remarks.length > 90 ? `${d.remarks.slice(0, 90)}…` : d.remarks}</span> : null}
                        {d.remarks && d.remarksBy ? <span className="text-slate-400"> – {d.remarksBy}, {d.remarksAt?.split('-').reverse().join('-')}</span> : null}
                        {canEdit && (
                          <button type="button" className="ml-1 text-xs text-blue-800 hover:underline" onClick={() => setRemEdit({ id: d.id, text: d.remarks ?? '', saving: false })}>
                            {d.remarks ? 'edit remark' : '+ remark'}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                  <td className={td}>{d.revision}</td>
                  <td className={td}>
                    {[d.approvalLetterNo, d.approvalDate && `dt ${d.approvalDate}`].filter(Boolean).join(' ') || '–'}
                    {canEdit && (
                      <button type="button" className="ml-1 text-xs text-blue-800 hover:underline" onClick={() => void edit(d, 'approvalLetterNo', d.approvalLetterNo, 'Approval letter no.')}>
                        edit
                      </button>
                    )}
                  </td>
                  {/* Puja 08-12-2026: the approval reference shown apart from the drawing no. (letter 2333 approves the item drawing). */}
                  <td className={td}>
                    {d.approvedVia ?? '–'}
                    {isAdmin && (
                      <button type="button" className="ml-1 text-xs text-blue-800 hover:underline" onClick={() => void edit(d, 'approvedVia', d.approvedVia, 'Approved via (item) – drawing no. of the approved item drawing (blank = none)')}>
                        edit
                      </button>
                    )}
                  </td>
                  <td className={td}>
                    {d.status === 'APPROVED' ? <Badge tone="green">Approved</Badge> : d.status === 'PENDING' ? <Badge tone="amber">Pending approval</Badge> : <Badge tone="slate">Superseded</Badge>}
                    {d.status === 'PENDING' && isAdmin && (
                      <button
                        type="button"
                        className="ml-1 inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-800 hover:underline"
                        onClick={async () => {
                          const r = await approveDrawingAction(d.id);
                          if (!r.success) return setError(r.error);
                          void load();
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> approve
                      </button>
                    )}
                    {d.status !== 'PENDING' && isAdmin && (
                      <button
                        type="button"
                        className="ml-1 text-xs text-blue-800 hover:underline"
                        onClick={async () => {
                          const r = await updateDrawingFieldAction(d.id, 'status', d.status === 'APPROVED' ? 'SUPERSEDED' : 'APPROVED');
                          if (!r.success) return setError(r.error);
                          void load();
                        }}
                      >
                        {d.status === 'APPROVED' ? 'supersede' : 'restore'}
                      </button>
                    )}
                  </td>
                  <td className={`${td} text-right`}>{d.lineCount}</td>
                  <td className={`${td} text-right`}>{inr(d.setWtKg, 3)}</td>
                  <td className={`${td} text-right`}>{d.usedBy}</td>
                  <td className={td}>
                    {/* Puja 08-12-2026: a plain Open button on every linked drawing; none = red File missing + Fix. */}
                    {d.fileCount > 0 ? (
                      <span className="inline-flex items-center gap-1">
                        <a className="inline-flex h-6 items-center rounded bg-blue-700 px-2 text-xs font-semibold text-white hover:bg-blue-800" href={latestLink('APPROVED', d.drawingNo)} target="_blank" rel="noreferrer">
                          Open
                        </a>
                        <span className="text-[11px] text-slate-500">
                          {d.fileRev !== null ? `rev ${d.fileRev}` : ''}
                          {d.fileCount > 1 ? ` · ${d.fileCount} sheets` : ''}
                        </span>
                        {canEdit && (
                          <button type="button" className="text-[11px] text-blue-800 hover:underline" onClick={() => setUploadFor(d)}>
                            replace
                          </button>
                        )}
                      </span>
                    ) : d.status === 'APPROVED' && (d.approvedVia || /^https?:\/\//i.test(d.fileLink ?? '')) ? (
                      // Approved via (item) / the approval's Drive copy: Open shows that sheet (Puja 08-12-2026).
                      <span className="inline-flex items-center gap-1">
                        <a className="inline-flex h-6 items-center rounded bg-blue-700 px-2 text-xs font-semibold text-white hover:bg-blue-800" href={latestLink('APPROVED', d.drawingNo)} target="_blank" rel="noreferrer">
                          Open
                        </a>
                        <span className="text-[11px] text-slate-500">{d.approvedVia ? `via ${d.approvedVia}` : 'Drive copy'}</span>
                        {canEdit && (
                          <button type="button" className="text-[11px] text-blue-800 hover:underline" onClick={() => setUploadFor(d)}>
                            upload own sheet
                          </button>
                        )}
                      </span>
                    ) : d.status === 'APPROVED' ? (
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-800">{/letter 375 sheet awaited/i.test(d.remarks ?? '') ? 'File missing – letter 375 sheet awaited' : 'File missing'}</span>
                        {canEdit && (
                          <>
                            <button type="button" className="rounded bg-amber-600 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700" onClick={() => setUploadFor(d)}>
                              Fix – Upload
                            </button>
                            <button type="button" disabled={mailBusy === d.drawingNo} className="rounded bg-amber-600 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50" onClick={() => void linkFromMail(d.drawingNo)}>
                              {mailBusy === d.drawingNo ? 'Searching…' : 'Link from mail'}
                            </button>
                          </>
                        )}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">no file</span>
                    )}
                  </td>
                  {isAdmin && (
                    <td className={td}>
                      <button
                        type="button"
                        aria-label={`Delete drawing ${d.drawingNo}`}
                        className="rounded p-1 text-slate-700 hover:text-rose-600"
                        onClick={async () => {
                          if (!window.confirm(`Delete drawing ${d.drawingNo} rev ${d.revision}? Item BOMs made from it keep their lines. Prefer "supersede".`)) return;
                          const r = await deleteDrawingAction(d.id);
                          if (!r.success) return setError(r.error);
                          void load();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
                {open === d.id && (
                  <tr>
                    <td colSpan={14} className="bg-slate-50 p-3">
                      {d.remarks && <p className="mb-2 text-xs text-slate-700">{d.remarks}</p>}
                      <table className="w-full border-collapse bg-white">
                        <thead>
                          <tr>
                            <th className={th}>#</th>
                            <th className={th}>Mark</th>
                            <th className={th}>Description</th>
                            <th className={th}>Section</th>
                            <th className={`${th} text-right`}>Length mm</th>
                            <th className={`${th} text-right`}>Qty / set</th>
                            <th className={`${th} text-right`}>kg / set</th>
                            <th className={th}>Category</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(lines[d.id] ?? []).map((l) => (
                            <tr key={l.id}>
                              <td className={td}>{l.rowNo}</td>
                              <td className={td}>{l.markNo ?? ''}</td>
                              <td className={td}>{l.description ?? ''}</td>
                              <td className={td}>{l.section ?? ''}</td>
                              <td className={`${td} text-right`}>{l.lengthMm ?? ''}</td>
                              <td className={`${td} text-right`}>{l.qtyPerSet ?? ''}</td>
                              <td className={`${td} text-right`}>{l.kg === null ? '–' : inr(l.kg, 3)}</td>
                              <td className={td}>{CATEGORY_LABELS[l.category as Category] ?? l.category}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {uploadFor && (
        <UploadDrawingDialog
          approvedDrawingId={uploadFor.id}
          drawingNo={uploadFor.drawingNo}
          kinds={['APPROVED']}
          onClose={() => setUploadFor(null)}
          onSaved={() => {
            setUploadFor(null);
            void load();
          }}
        />
      )}

      {form && (
        <Modal title="Add approved drawing" wide onClose={() => setForm(null)}>
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ['utility', 'Utility *', 'SBPDCL'],
                  ['state', 'State', 'Bihar'],
                  ['itemType', 'Item / structure type *', 'V Cross Arm 11 kV'],
                  ['drawingNo', 'Drawing no. *', 'SBPDCL/11KV/VCA-01'],
                  ['revision', 'Revision', '0'],
                  ['approvalLetterNo', 'Approval letter no.', 'SBPDCL letter 2333'],
                ] as const
              ).map(([k, label, ph]) => (
                <div key={k}>
                  <label className={labelCls} htmlFor={`d-${k}`}>{label}</label>
                  <input id={`d-${k}`} className={fieldCls} placeholder={ph} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                </div>
              ))}
              <div>
                <label className={labelCls} htmlFor="d-date">Approval date</label>
                <input id="d-date" type="date" className={fieldCls} value={form.approvalDate} onChange={(e) => setForm({ ...form, approvalDate: e.target.value })} />
              </div>
              <div className="col-span-2 sm:col-span-4">
                <label className={labelCls} htmlFor="d-rem">Remarks</label>
                <input id="d-rem" className={fieldCls} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
              </div>
              <p className="col-span-2 text-[11px] text-slate-500 sm:col-span-4">The drawing file is uploaded after saving (File column → upload); no links are typed.</p>
              <label className="col-span-2 flex items-center gap-2 text-xs sm:col-span-4">
                <input type="checkbox" checked={form.supersedePrevious} onChange={(e) => setForm({ ...form, supersedePrevious: e.target.checked })} /> Mark older revisions of this drawing no. as Superseded
              </label>
            </div>
            <div className="border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs font-semibold text-slate-700">BOM lines</p>
              <DrawingExtractor
                onLines={(l, n, file) => {
                  setDraft(l);
                  setNote(n);
                  if (!form.drawingNo) setForm((f) => (f ? { ...f, drawingNo: file.name.replace(/\.[^.]+$/, '').slice(0, 100) } : f));
                }}
              />
              {note && <p className="mt-2 rounded bg-blue-50 px-2 py-1 text-xs text-blue-900">{note}</p>}
              <div className="mt-2">
                <DraftLinesEditor lines={draft} onChange={setDraft} />
              </div>
            </div>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setForm(null)}>Cancel</Button>
              <Button
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  const r = await createDrawingAction(form, draft);
                  setSaving(false);
                  if (!r.success) return setError(r.error);
                  setError('');
                  setForm(null);
                  void load();
                }}
              >
                {saving ? 'Saving…' : 'Save drawing'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {techUsers && (
        <Modal title="Technical users (may add drawings)" onClose={() => setTechUsers(null)}>
          <p className="mb-3 text-xs text-slate-700">Ticked users can add drawings to the library; their drawings stay “Pending approval” until an Admin approves them. Admins can always add. Delete is Admin only.</p>
          <div className="flex flex-col gap-1">
            {techUsers.map((u) => (
              <label key={u.id} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-50">
                <input
                  type="checkbox"
                  disabled={isAdminRole(u.role)}
                  checked={isAdminRole(u.role) || u.drawingEditor}
                  onChange={async (e) => {
                    const r = await setDrawingEditorAction(u.id, e.target.checked);
                    if (!r.success) return setError(r.error);
                    void openTechUsers();
                  }}
                />
                <span className="font-medium text-slate-900">{u.name}</span>
                <span className="text-xs text-slate-700">{u.username} · {u.role}</span>
              </label>
            ))}
          </div>
          <FormError error={error} />
        </Modal>
      )}
    </div>
  );
}
