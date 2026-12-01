'use client';

import { useState } from 'react';
import { VENDOR_RESPONSES, VENDOR_RESPONSE_LABEL } from '../types';

const field = 'w-full rounded border border-slate-300 px-2 py-1.5 text-sm';

/** Vendor's acknowledgement + reply (public page, no login). */
export function VendorAckForm({ token }: { token: string }) {
  const [name, setName] = useState('');
  const [response, setResponse] = useState('');
  const [reply, setReply] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg('');
        const res = await fetch(`/api/vendor-ack/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, response, reply }) });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setBusy(false);
        setMsg(res.ok ? 'Thank you – your acknowledgement has been recorded.' : (body.error ?? 'Could not save, please try again.'));
      }}
    >
      <h2 className="font-semibold">Acknowledge and reply</h2>
      <label className="text-xs font-semibold" htmlFor="ack-name">Your name</label>
      <input id="ack-name" required maxLength={120} className={field} value={name} onChange={(e) => setName(e.target.value)} />
      <label className="text-xs font-semibold" htmlFor="ack-resp">Your response</label>
      <select id="ack-resp" required className={field} value={response} onChange={(e) => setResponse(e.target.value)}>
        <option value="">Choose…</option>
        {VENDOR_RESPONSES.map((r) => (
          <option key={r} value={r}>{VENDOR_RESPONSE_LABEL[r]}</option>
        ))}
      </select>
      <label className="text-xs font-semibold" htmlFor="ack-reply">Reply (optional)</label>
      <textarea id="ack-reply" maxLength={2000} rows={3} className={field} value={reply} onChange={(e) => setReply(e.target.value)} />
      <button type="submit" disabled={busy} className="self-start rounded bg-blue-700 px-4 py-1.5 font-semibold text-white disabled:opacity-50">
        {busy ? 'Saving…' : 'Submit'}
      </button>
      {msg && <p className="text-sm text-slate-700">{msg}</p>}
    </form>
  );
}
