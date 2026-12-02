'use client';

import { useState } from 'react';
import { FormError } from '@/components/Modal';
import { vendorApprovalsAction } from '@/app/actions/adminPanel';
import { applyVendorHoldsAction, recordGstCheckAction, startDocsGraceAction } from '@/app/actions/purchaseExtras';
import { checkGstin } from '@/lib/admin/gstin';
import { Badge, Card, dmy, inputCls, run, td, th, useLoad } from '@/modules/orderExec/ui/shared';

/**
 * Vendor approval – GSTIN check (format + check digit, then "verified on the GST portal" with the
 * portal screenshot uploaded and mismatches flagged), documents-pending grace for existing vendors,
 * expired documents → vendor on hold (GAPS WP8). Mounted under the vendor approval table.
 */
export function VendorChecksPanel({ canEdit }: { canEdit: boolean }) {
  const { data, error, setError, reload } = useLoad(() => vendorApprovalsAction(), []);
  const [g, setG] = useState<{ partyId: number; name: string; gstin: string; legalName: string; tradeName: string; status: string; fileKey: string; fileName: string } | null>(null);
  const [held, setHeld] = useState('');
  if (!data) return <p className="text-sm text-slate-500">{error || 'Loading…'}</p>;
  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>) => setError(await run(p, reload));
  const c = g ? checkGstin(g.gstin) : null;
  return (
    <Card
      title="GSTIN verification, documents pending, holds"
      right={
        canEdit ? (
          <button
            type="button"
            className="rounded bg-rose-700 px-2 py-1 text-xs text-white"
            onClick={async () => {
              const r = await applyVendorHoldsAction();
              if (!r.success) return setError(r.error);
              setHeld(r.data.length ? `On hold: ${r.data.map((x) => `${x.name} (${x.reason})`).join('; ')}` : 'No vendor to put on hold.');
              await reload();
            }}
          >
            Put vendors with expired documents on hold
          </button>
        ) : null
      }
    >
      <FormError error={error} />
      {held && <p className="mb-2 text-xs font-semibold text-slate-700">{held}</p>}
      <p className="mb-2 text-xs text-slate-500">
        The app checks the GSTIN format and check digit. The GST portal check is done by hand (services.gst.gov.in › Search taxpayer): type what the portal shows and upload the screenshot – the app compares it with the vendor master (name, PAN, state, status) and a mismatch blocks the PO. Existing vendors get a one-time grace (Admin settings VENDOR_DOCS_GRACE_DAYS) to collect missing documents – flagged &quot;documents pending&quot;, PO allowed meanwhile.
      </p>
      {g && c && (
        <div className="mb-3 flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
          <b>{g.name}</b>
          <input className={`${inputCls} w-40 font-mono`} value={g.gstin} onChange={(e) => setG({ ...g, gstin: e.target.value.toUpperCase() })} aria-label="GSTIN" />
          {c.problems.length ? <Badge tone="red">{c.problems.join('; ')}</Badge> : <Badge tone="green">format + check digit ok</Badge>}
          <input className={`${inputCls} w-48`} placeholder="Legal name on portal" value={g.legalName} onChange={(e) => setG({ ...g, legalName: e.target.value })} />
          <input className={`${inputCls} w-40`} placeholder="Trade name on portal" value={g.tradeName} onChange={(e) => setG({ ...g, tradeName: e.target.value })} />
          <select className={inputCls} value={g.status} onChange={(e) => setG({ ...g, status: e.target.value })} aria-label="Portal status">
            {['Active', 'Cancelled', 'Suspended', 'Inactive'].map((s) => <option key={s}>{s}</option>)}
          </select>
          <input
            type="file"
            accept="image/*,application/pdf"
            className="text-xs"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const fd = new FormData();
              fd.append('file', f);
              const r = await fetch('/api/record-files/gst', { method: 'POST', body: fd });
              const j = (await r.json().catch(() => ({}))) as { key?: string; name?: string; error?: string };
              if (!r.ok || !j.key) return setError(j.error || 'Upload failed');
              setG({ ...g, fileKey: j.key, fileName: j.name ?? f.name });
            }}
          />
          <button type="button" className="rounded bg-slate-200 px-2 py-1" onClick={() => act(recordGstCheckAction(g.partyId, { gstin: g.gstin, portalVerified: false })).then(() => setG(null))}>Save format check only</button>
          <button type="button" className="rounded bg-emerald-700 px-2 py-1 text-white" onClick={() => act(recordGstCheckAction(g.partyId, { ...g, portalVerified: true })).then(() => setG(null))}>Verified on portal</button>
          <button type="button" className="underline" onClick={() => setG(null)}>cancel</button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead><tr>{['Vendor', 'GSTIN', 'Portal check', 'Documents pending', 'Grace', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {data.rows.map((r) => {
              const gc = r.gstNo ? checkGstin(r.gstNo) : null;
              return (
                <tr key={r.partyId} className="border-t border-slate-100">
                  <td className={td}>{r.name}<div className="text-[11px] text-slate-500">{r.vendorStatus}</div></td>
                  <td className={`${td} font-mono text-xs`}>{r.gstNo ?? '–'}{gc && gc.problems.length ? <div className="font-sans text-[11px] text-rose-700">{gc.problems.join('; ')}</div> : null}</td>
                  <td className={`${td} text-xs`}>
                    {r.gst ? (
                      <>
                        <Badge tone={r.gst.mismatches.length ? 'red' : r.gst.portalVerified ? 'green' : 'amber'}>{r.gst.mismatches.length ? 'mismatch' : r.gst.portalVerified ? 'verified' : 'format only'}</Badge>
                        <div className="text-[11px] text-slate-500">{r.gst.checkedBy}, {dmy(r.gst.checkedOn)}</div>
                        {r.gst.mismatches.map((m) => <div key={m} className="text-[11px] text-rose-700">{m}</div>)}
                      </>
                    ) : '–'}
                  </td>
                  <td className={`${td} text-xs`}>{r.docsPending.length ? <span className="text-amber-700">{r.docsPending.join(', ')}</span> : '–'}</td>
                  <td className={`${td} text-xs`}>{r.graceEndsOn ? `till ${dmy(r.graceEndsOn)}` : '–'}</td>
                  <td className={`${td} whitespace-nowrap text-xs`}>
                    {canEdit && <button type="button" className="text-blue-700 underline" onClick={() => setG({ partyId: r.partyId, name: r.name, gstin: r.gstNo ?? '', legalName: '', tradeName: '', status: 'Active', fileKey: '', fileName: '' })}>GSTIN check</button>}
                    {canEdit && !r.graceEndsOn && r.docReasons.some((x) => / missing$/.test(x)) && (
                      <div><button type="button" className="text-amber-700 underline" onClick={() => act(startDocsGraceAction(r.partyId, { reason: 'Existing vendor – documents pending' }))}>give grace</button></div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
