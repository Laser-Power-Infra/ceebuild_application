'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { attachAnnexureAction, logEnquiryAction } from '@/app/actions/enquiry';
import { parsePastedRows } from '@/modules/dockets/addItems';

// Enquiry annexure / BOQ upload and "Log enquiry" (user 05-12-2026: items not filled on logged enquiries, no provision
// to attach the annexure). Excel / CSV is read as is; PDF / scans by AI. Items go onto the enquiry's docket.

const ACCEPT = '.xlsx,.xlsm,.xls,.csv,.ods,.pdf,.png,.jpg,.jpeg,.webp,.heic';
const field = 'block w-full rounded border border-slate-300 bg-white px-2 py-1 text-sm';
const lbl = 'text-[11px] font-semibold text-slate-700';

/** Attach annexure on one enquiry row. */
export function AttachAnnexureButton({ intakeId, items }: { intakeId: number; items: number }) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const send = async () => {
    const fs = ref.current?.files;
    if (!fs?.length) return;
    setBusy(true);
    setMsg(null);
    const fd = new FormData();
    fd.set('input', JSON.stringify({ intakeId }));
    for (const f of Array.from(fs)) fd.append('files', f);
    const r = await attachAnnexureAction(fd);
    setBusy(false);
    if (ref.current) ref.current.value = '';
    setMsg(r.success ? { ok: true, text: r.data.message } : { ok: false, text: r.error });
    if (r.success) router.refresh();
  };
  return (
    <div className="mt-1">
      <label className={`inline-block cursor-pointer rounded border px-2 py-0.5 text-[11px] font-semibold ${items ? 'border-slate-300 text-slate-700' : 'border-rose-400 bg-rose-50 text-rose-800'}`} title="Excel / CSV / PDF / scan of the annexure or BOQ – its items are added to the docket">
        {busy ? 'Reading…' : items ? 'Attach annexure' : 'Attach annexure (no items yet)'}
        <input ref={ref} type="file" multiple accept={ACCEPT} className="hidden" disabled={busy} onChange={send} />
      </label>
      {msg && <div className={`mt-0.5 max-w-[220px] text-[11px] ${msg.ok ? 'text-emerald-800' : 'text-rose-800'}`}>{msg.text}</div>}
    </div>
  );
}

/** Enquiry logged by hand (phone, WhatsApp, a mail outside the read mailboxes). */
export function LogEnquiryForm({ isAdmin }: { isAdmin: boolean }) {
  const router = useRouter();
  const files = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [v, setV] = useState({ party: '', contact: '', subject: '', enquiryNo: '', receivedOn: '', dueDate: '', utility: '', deliveryState: '', deliveryLocation: '', terms: '', notes: '', pasted: '' });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const rows = v.pasted.trim() ? parsePastedRows(v.pasted) : [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const fd = new FormData();
    const { pasted: _p, ...rest } = v;
    void _p;
    fd.set('input', JSON.stringify({ ...rest, items: rows }));
    for (const f of Array.from(files.current?.files ?? [])) fd.append('files', f);
    const r = await logEnquiryAction(fd);
    setBusy(false);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: r.data.message });
    setV((s) => ({ ...s, party: '', contact: '', subject: '', enquiryNo: '', dueDate: '', pasted: '', notes: '' }));
    if (files.current) files.current.value = '';
    router.refresh();
  };
  if (!open)
    return (
      <div className="flex items-center gap-3">
        <button type="button" id="new" onClick={() => setOpen(true)} className="rounded bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white">
          + Log enquiry (with annexure)
        </button>
        {msg && <span className={`text-sm ${msg.ok ? 'text-emerald-800' : 'text-rose-800'}`}>{msg.text}</span>}
      </div>
    );
  return (
    <form onSubmit={save} className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between">
        <b className="text-sm">Log enquiry</b>
        <button type="button" className="text-xs text-slate-600" onClick={() => setOpen(false)}>Close</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <label><span className={lbl}>Party *</span><input required className={field} value={v.party} onChange={set('party')} /></label>
        <label><span className={lbl}>Contact (name / phone / mail)</span><input className={field} value={v.contact} onChange={set('contact')} /></label>
        <label><span className={lbl}>Subject</span><input className={field} value={v.subject} onChange={set('subject')} /></label>
        <label><span className={lbl}>Enquiry / RFQ no.</span><input className={field} value={v.enquiryNo} onChange={set('enquiryNo')} /></label>
        <label><span className={lbl}>Received on</span><input type="date" className={field} value={v.receivedOn} onChange={set('receivedOn')} /></label>
        <label><span className={lbl}>Reply due</span><input type="date" className={field} value={v.dueDate} onChange={set('dueDate')} /></label>
        <label><span className={lbl}>Utility / end client</span><input className={field} value={v.utility} onChange={set('utility')} /></label>
        <label><span className={lbl}>Delivery state</span><input className={field} value={v.deliveryState} onChange={set('deliveryState')} /></label>
        <label><span className={lbl}>Delivery location</span><input className={field} value={v.deliveryLocation} onChange={set('deliveryLocation')} /></label>
      </div>
      <label className="mt-2 block"><span className={lbl}>Terms asked (price basis, delivery, payment)</span><input className={field} value={v.terms} onChange={set('terms')} /></label>
      <label className="mt-2 block">
        <span className={lbl}>Annexure / BOQ (Excel, CSV, PDF or photo – items are read from it)</span>
        <input ref={files} type="file" multiple accept={ACCEPT} className="block text-sm" />
      </label>
      <label className="mt-2 block">
        <span className={lbl}>Or paste the items from Excel (Description, Qty, Unit … with or without a header row){rows.length ? ` – ${rows.length} row(s)` : ''}</span>
        <textarea rows={4} className={field} value={v.pasted} onChange={set('pasted')} />
      </label>
      <label className="mt-2 block"><span className={lbl}>Notes for costing (finish, drawings to come …)</span><input className={field} value={v.notes} onChange={set('notes')} /></label>
      <div className="mt-2 flex items-center gap-3">
        <button disabled={busy} className="rounded bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Log enquiry'}</button>
        <span className="text-[11px] text-slate-600">{isAdmin ? 'The docket is made at once.' : 'An Admin gives the docket number (Approve); the items go onto it.'}</span>
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-emerald-800' : 'text-rose-800'}`}>{msg.text}</p>}
    </form>
  );
}
