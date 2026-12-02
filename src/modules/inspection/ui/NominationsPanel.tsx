'use client';

import { useState } from 'react';
import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { FormError } from '@/components/Modal';
import { deleteNominationAction, orderNominationsAction, readNominationLetterAction, saveNominationAction } from '@/app/actions/purchaseExtras';
import { NOMINATION_SOURCES, SOURCE_LABEL, type NominationSource } from '@/lib/inspection/nomination';
import { Badge, Card, dmy, inputCls, run, td, th, useLoad } from '@/modules/orderExec/ui/shared';

const EMPTY = { callId: '', agency: '', inspectorName: '', designation: '', mobile: '', email: '', idNo: '', letterNo: '', letterDate: '', inspectionFrom: '', inspectionTo: '', place: '', source: 'UPLOADED' as NominationSource, threadRef: '', fileKey: '', fileName: '', aiRead: false, remarks: '' };

/** Inspection nominations of an order (letter uploaded / from the order thread / QC entry) – GAPS WP9. */
export function NominationsPanel({ orderId, role }: { orderId: number; role: string }) {
  const { data, error, setError, reload } = useLoad(() => orderNominationsAction(orderId), [orderId]);
  const [f, setF] = useState<typeof EMPTY | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = can(role, 'inspectionCall.raise');
  if (!data) return <p className="text-sm text-slate-500">{error || 'Loading…'}</p>;
  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>) => setError(await run(p, reload));
  const pick = (id: string) => {
    const i = data.inspectors.find((x) => String(x.id) === id);
    if (i && f) setF({ ...f, agency: i.agency, inspectorName: i.name, designation: i.designation ?? '', mobile: i.mobile ?? '' });
  };
  return (
    <Card
      title="Inspection nominations (agency / inspector)"
      right={
        <div className="flex gap-3 text-xs">
          <Link className="text-blue-700 underline" href="/quality/inspectors">Inspector register</Link>
          {canEdit && !f && <button type="button" className="text-blue-700 underline" onClick={() => setF({ ...EMPTY })}>+ nomination</button>}
        </div>
      }
    >
      <FormError error={error} />
      {f && (
        <div className="mb-3 flex flex-col gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
          <div className="flex flex-wrap items-end gap-2">
            <select className={inputCls} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as NominationSource })} aria-label="Source">
              {NOMINATION_SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
            </select>
            {f.source === 'UPLOADED' && (
              <>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="text-xs"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const fd = new FormData();
                    fd.append('file', file);
                    const r = await fetch('/api/record-files/nomination', { method: 'POST', body: fd });
                    const j = (await r.json().catch(() => ({}))) as { key?: string; name?: string; error?: string };
                    if (!r.ok || !j.key) return setError(j.error || 'Upload failed');
                    setF({ ...f, fileKey: j.key, fileName: j.name ?? file.name });
                  }}
                />
                {f.fileKey && (
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded bg-slate-700 px-2 py-1 text-white"
                    onClick={async () => {
                      setBusy(true);
                      const r = await readNominationLetterAction(f.fileKey, f.fileName);
                      setBusy(false);
                      if (!r.success) return setError(r.error);
                      const d = r.data;
                      // Only empty fields are filled; QC checks before saving.
                      setF({
                        ...f,
                        aiRead: true,
                        agency: f.agency || d.agency || '',
                        inspectorName: f.inspectorName || d.inspectorName || '',
                        designation: f.designation || d.designation || '',
                        mobile: f.mobile || d.mobile || '',
                        email: f.email || d.email || '',
                        letterNo: f.letterNo || d.letterNo || '',
                        letterDate: f.letterDate || d.letterDate || '',
                        inspectionFrom: f.inspectionFrom || d.inspectionFrom || '',
                        inspectionTo: f.inspectionTo || d.inspectionTo || '',
                        place: f.place || d.place || '',
                      });
                    }}
                  >
                    {busy ? 'Reading…' : 'Read the letter (AI, 1 call)'}
                  </button>
                )}
              </>
            )}
            {f.source === 'THREAD' && (
              <select className={`${inputCls} w-72`} value={f.threadRef} onChange={(e) => setF({ ...f, threadRef: e.target.value })} aria-label="Mail thread">
                <option value="">Pick the mail thread…</option>
                {data.threads.map((t) => <option key={t.threadId} value={t.threadId}>{t.category} · {t.subject ?? t.threadId} {t.lastDate ? `(${dmy(t.lastDate)})` : ''}</option>)}
              </select>
            )}
            <select className={inputCls} value={f.callId} onChange={(e) => setF({ ...f, callId: e.target.value })} aria-label="Inspection call">
              <option value="">Inspection call (optional)</option>
              {data.calls.map((c) => <option key={c.id} value={c.id}>{c.callNo ?? `draft #${c.id}`} · {c.status}</option>)}
            </select>
            <select className={inputCls} value="" onChange={(e) => pick(e.target.value)} aria-label="From register">
              <option value="">From the register…</option>
              {data.inspectors.map((i) => <option key={i.id} value={i.id}>{i.agency} – {i.name}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            {(
              [
                ['agency', 'Agency (client / TPI / dept)', 'w-48'],
                ['inspectorName', 'Inspector name', 'w-40'],
                ['designation', 'Designation', 'w-32'],
                ['mobile', 'Mobile', 'w-28'],
                ['email', 'E-mail', 'w-40'],
                ['idNo', 'ID no.', 'w-24'],
                ['letterNo', 'Letter no.', 'w-28'],
                ['place', 'Place', 'w-32'],
              ] as const
            ).map(([k, ph, w]) => (
              <input key={k} className={`${inputCls} ${w}`} placeholder={ph} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            ))}
            <label>Letter <input type="date" className={inputCls} value={f.letterDate} onChange={(e) => setF({ ...f, letterDate: e.target.value })} /></label>
            <label>From <input type="date" className={inputCls} value={f.inspectionFrom} onChange={(e) => setF({ ...f, inspectionFrom: e.target.value })} /></label>
            <label>To <input type="date" className={inputCls} value={f.inspectionTo} onChange={(e) => setF({ ...f, inspectionTo: e.target.value })} /></label>
          </div>
          <div className="flex gap-2">
            {f.aiRead && <Badge tone="blue">read from the letter – check before saving</Badge>}
            <button type="button" className="rounded bg-emerald-700 px-2 py-1 text-white" onClick={() => act(saveNominationAction(orderId, f)).then(() => setF(null))}>Save nomination</button>
            <button type="button" className="underline" onClick={() => setF(null)}>cancel</button>
          </div>
        </div>
      )}
      {!data.rows.length ? (
        <p className="text-sm text-slate-500">No nomination recorded for this order.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead><tr>{['Agency', 'Inspector', 'Call', 'Letter', 'Inspection', 'Source', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className={td}>{r.agency}</td>
                  <td className={td}>{r.inspectorName}</td>
                  <td className={td}>{r.callNo ?? '–'}</td>
                  <td className={`${td} text-xs`}>{r.letterNo ?? ''} {dmy(r.letterDate)}{r.hasFile ? <> · <a className="text-blue-700 underline" href={`/api/record-files/nomination?id=${r.id}`} target="_blank" rel="noreferrer">letter</a></> : null}</td>
                  <td className={`${td} text-xs`}>{dmy(r.inspectionFrom)}{r.inspectionTo ? ` – ${dmy(r.inspectionTo)}` : ''}{r.place ? <div className="text-[11px] text-slate-500">{r.place}</div> : null}</td>
                  <td className={`${td} text-xs`}><Badge tone={r.source === 'QC_ENTRY' ? 'amber' : 'blue'}>{SOURCE_LABEL[r.source as NominationSource] ?? r.source}</Badge>{r.aiRead ? <div className="text-[11px] text-slate-500">read by AI, checked by {r.createdByName}</div> : <div className="text-[11px] text-slate-500">{r.createdByName}</div>}</td>
                  <td className={`${td} whitespace-nowrap text-xs`}>
                    <a className="text-blue-700 underline" href={`/nomination-print?id=${r.id}`} target="_blank" rel="noreferrer">print</a>
                    {canEdit && <button type="button" className="ml-2 text-rose-700 underline" onClick={() => window.confirm('Remove this nomination?') && act(deleteNominationAction(r.id))}>remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
