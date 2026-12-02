'use client';

import { useState } from 'react';
import { fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { addComplianceDocAction, addWorkerAction, attachComplianceFileAction, setWorkerActiveAction } from '@/app/actions/vendors';
import { COMPLIANCE_DOC_LABEL, COMPLIANCE_DOC_TYPES, complianceGaps, type ComplianceDocType } from '@/lib/vendor/contractor';
import { Badge, Card } from '@/modules/rm/ui/parts';
import type { ComplianceDocView, WorkerView } from '../types';

/** Uploads a compliance file to S3 (vendor-compliance/) and returns its key. */
async function uploadDoc(file: File): Promise<{ key: string; name: string }> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/vendor-docs/upload', { method: 'POST', body: fd });
  const j = (await res.json().catch(() => ({}))) as { key?: string; name?: string; error?: string };
  if (!res.ok || !j.key) throw new Error(j.error || 'Upload failed');
  return { key: j.key, name: j.name ?? file.name };
}

const STATUS_TONE = { EXPIRED: 'red', EXPIRING: 'amber', VALID: 'green', NO_DATE: 'slate' } as const;
const STATUS_LABEL = { EXPIRED: 'Expired', EXPIRING: 'Expiring ≤ 30 days', VALID: 'Valid', NO_DATE: 'No expiry date' } as const;

/** Contractor billing master (Puja 01-12-2026): workers with their machines / processes and compliance documents with validity. */
export function ContractorPanels({ id, isAdmin, workers, docs, onChanged, onError }: { id: number; isAdmin: boolean; workers: WorkerView[]; docs: ComplianceDocView[]; onChanged: () => Promise<void>; onError: (e: string) => void }) {
  const [w, setW] = useState({ name: '', processes: '', machines: '', remarks: '' });
  const [d, setD] = useState({ docType: 'LABOUR_LICENCE', docNo: '', validFrom: '', validTo: '', remarks: '' });
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const gaps = complianceGaps(docs, new Date().toISOString().slice(0, 10));
  return (
    <>
      <Card title="Workers at the factory (machines / processes)">
        {workers.length === 0 ? (
          <p className="text-sm text-slate-600">No workers entered.</p>
        ) : (
          <table className="min-w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500">{['Name', 'Processes', 'Machines', 'Remarks', 'Status', ''].map((h) => <th key={h} className="px-1 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {workers.map((x) => (
                <tr key={x.id} className={`border-t border-slate-100 ${x.active ? '' : 'text-slate-400'}`}>
                  <td className="px-1 py-0.5">{x.name}</td>
                  <td className="px-1">{x.processes.join(', ')}</td>
                  <td className="px-1">{x.machines.join(', ')}</td>
                  <td className="px-1">{x.remarks ?? ''}</td>
                  <td className="px-1">{x.active ? 'Active' : 'Left'}</td>
                  <td className="px-1">
                    {isAdmin && (
                      <button type="button" className="text-blue-700 underline" onClick={async () => { const r = await setWorkerActiveAction(x.id, !x.active); if (r.success) await onChanged(); else onError(r.error); }}>
                        {x.active ? 'Mark left' : 'Re-activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {isAdmin && (
          <form
            className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await addWorkerAction(id, w);
              if (r.success) {
                setW({ name: '', processes: '', machines: '', remarks: '' });
                await onChanged();
              } else onError(r.error);
            }}
          >
            <input aria-label="Worker name" className={fieldCls} placeholder="Worker name" value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} />
            <input aria-label="Processes" className={fieldCls} placeholder="Processes (comma separated)" value={w.processes} onChange={(e) => setW({ ...w, processes: e.target.value })} />
            <input aria-label="Machines" className={fieldCls} placeholder="Machines (comma separated)" value={w.machines} onChange={(e) => setW({ ...w, machines: e.target.value })} />
            <input aria-label="Worker remarks" className={fieldCls} placeholder="Remarks" value={w.remarks} onChange={(e) => setW({ ...w, remarks: e.target.value })} />
            <Button type="submit" variant="outline">Add worker</Button>
          </form>
        )}
      </Card>
      <Card title="Compliance documents (validity)">
        {gaps.length > 0 && <p className="mb-2 text-xs font-semibold text-red-700">{gaps.join(' · ')}</p>}
        {docs.length === 0 ? (
          <p className="text-sm text-slate-600">No documents entered.</p>
        ) : (
          <table className="min-w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500">{['Document', 'No.', 'Valid from', 'Valid to', 'Status', 'File', 'Remarks'].map((h) => <th key={h} className="px-1 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {docs.map((x) => (
                <tr key={x.id} className="border-t border-slate-100">
                  <td className="px-1 py-0.5">{COMPLIANCE_DOC_LABEL[x.docType as ComplianceDocType] ?? x.docType}</td>
                  <td className="px-1">{x.docNo ?? ''}</td>
                  <td className="px-1">{x.validFrom ?? ''}</td>
                  <td className="px-1">{x.validTo ?? ''}</td>
                  <td className="px-1"><Badge tone={STATUS_TONE[x.status]}>{STATUS_LABEL[x.status]}</Badge></td>
                  <td className="px-1">
                    {x.hasFile ? (
                      <a className="text-blue-700 underline" href={`/api/vendor-docs/file?id=${x.id}`} target="_blank" rel="noreferrer">{x.fileName || 'View'}</a>
                    ) : (
                      <span className="text-red-700">No file</span>
                    )}
                    {isAdmin && (
                      <label className="ml-2 cursor-pointer text-blue-700 underline">
                        {x.hasFile ? 'Replace' : 'Upload'}
                        <input
                          type="file"
                          accept="application/pdf,image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (!f) return;
                            try {
                              const up = await uploadDoc(f);
                              const r = await attachComplianceFileAction(x.id, up.key, up.name);
                              if (r.success) await onChanged();
                              else onError(r.error);
                            } catch (err) {
                              onError(err instanceof Error ? err.message : 'Upload failed');
                            }
                          }}
                        />
                      </label>
                    )}
                  </td>
                  <td className="px-1">{x.remarks ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {isAdmin && (
          <form
            className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-7"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const up = file ? await uploadDoc(file) : null;
                const r = await addComplianceDocAction(id, { ...d, fileKey: up?.key ?? null, fileName: up?.name ?? null });
                if (r.success) {
                  setD({ ...d, docNo: '', validFrom: '', validTo: '', remarks: '' });
                  setFile(null);
                  setFileInputKey((k) => k + 1);
                  await onChanged();
                } else onError(r.error);
              } catch (err) {
                onError(err instanceof Error ? err.message : 'Upload failed');
              } finally {
                setBusy(false);
              }
            }}
          >
            <select aria-label="Document type" className={fieldCls} value={d.docType} onChange={(e) => setD({ ...d, docType: e.target.value })}>
              {COMPLIANCE_DOC_TYPES.map((t) => <option key={t} value={t}>{COMPLIANCE_DOC_LABEL[t]}</option>)}
            </select>
            <input aria-label="Document no" className={fieldCls} placeholder="Licence / registration no." value={d.docNo} onChange={(e) => setD({ ...d, docNo: e.target.value })} />
            <input aria-label="Valid from" type="date" className={fieldCls} value={d.validFrom} onChange={(e) => setD({ ...d, validFrom: e.target.value })} />
            <input aria-label="Valid to" type="date" className={fieldCls} value={d.validTo} onChange={(e) => setD({ ...d, validTo: e.target.value })} />
            <input aria-label="Document remarks" className={fieldCls} placeholder="Remarks (latest challan month …)" value={d.remarks} onChange={(e) => setD({ ...d, remarks: e.target.value })} />
            <input key={fileInputKey} aria-label="Document file" type="file" accept="application/pdf,image/*" className={fieldCls} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Button type="submit" variant="outline" disabled={busy}>{busy ? 'Saving…' : 'Add document'}</Button>
          </form>
        )}
      </Card>
    </>
  );
}
