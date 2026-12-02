'use client';

import { useState } from 'react';
import { qcEmailPdfAction } from '@/app/actions/tmpl';

/**
 * SAT-04 "Email PDF": QC summary PDF made on the server and mailed through the app's mail helper. With
 * QC Email PDF auto-send OFF (default) it is saved as a draft only – nothing is mailed.
 */
export function QcEmailButton({ orderId, className }: { orderId: number; className: string }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const send = async () => {
    setBusy(true);
    setMsg('');
    const r = await qcEmailPdfAction({ orderId, to });
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    const d = r.data;
    setMsg(d.status === 'SENT' ? `Mailed to ${d.to.join(', ')}.` : d.status === 'DRAFT' ? `Draft saved (#${d.id}) – not mailed: ${d.error ?? 'auto-send OFF'}.` : `Not sent: ${d.error ?? 'mail failed'} (draft #${d.id} kept).`);
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <a className={className} href={`/api/production/qc-summary-pdf?order=${orderId}`} target="_blank" rel="noreferrer">QC summary (PDF)</a>
      <button type="button" className={className} onClick={() => setOpen(!open)}>Email PDF</button>
      {open && (
        <span className="inline-flex items-center gap-1">
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="To (blank = settings recipients)" className="h-8 w-56 rounded-lg border border-slate-300 px-2 text-xs" />
          <button type="button" disabled={busy} onClick={() => void send()} className="h-8 rounded-lg bg-blue-700 px-2 text-xs font-semibold text-white disabled:opacity-50">{busy ? 'Making PDF…' : 'Make & send'}</button>
        </span>
      )}
      {msg && <span className="text-[11px] text-slate-700">{msg}</span>}
    </span>
  );
}
