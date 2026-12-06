'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useState } from 'react';
import { Save } from 'lucide-react';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { runEnquiryAutoLostAction, saveEnquiryAutoLostDaysAction } from '@/app/actions/enquiry';

type Pick = { id: number; basis: 'DUE' | 'RECEIVED' | 'OFFER_SENT'; basisDate: string; daysPast: number; party: string | null; subject: string | null; docketNo: string | null };
const dmy = (s: string) => s.split('-').reverse().join('-');

/** Planning Settings: enquiry auto-close as lost (Puja 06-12-2026) – the days, and a dry run / run now. */
export function AutoLostSettingsForm({ initialDays, role }: { initialDays: number; role: string }) {
  const isAdmin = isAdminRole(role);
  const [days, setDays] = useState(String(initialDays));
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError('');
    setMsg('');
    const r = await runEnquiryAutoLostAction(dryRun);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setPicks(r.data.picks);
    setMsg(dryRun ? `${r.data.picks.length} enquiry(ies) would be closed (limit ${r.data.days} days).` : `${r.data.closed} enquiry(ies) closed as lost.`);
  };

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        setMsg('');
        const r = await saveEnquiryAutoLostDaysAction(days);
        if (!r.success) return setError(r.error);
        setDays(String(r.data.days));
        setMsg('Saved.');
      }}
    >
      <h2 className="text-sm font-semibold text-slate-900">Enquiry auto-close as lost</h2>
      <div className="max-w-xs">
        <label className={labelCls} htmlFor="eal-days">Auto-close after (days past due date)</label>
        <input id="eal-days" type="number" min={1} max={365} disabled={!isAdmin} className={fieldCls} value={days} onChange={(e) => setDays(e.target.value)} />
        <p className="mt-1 text-[11px] text-slate-500">
          Every morning, open enquiries (no PO, not closed) this many days past their due date – or past the day received when there is no due date, or past the offer sent if it went later – are closed as
          &quot;Lost – no response (auto)&quot;. Each close is in the change log; reopen it on the enquiry list.
        </p>
      </div>
      <FormError error={error} />
      {msg && <p className="text-xs font-semibold text-emerald-700">{msg}</p>}
      {isAdmin ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => void run(true)}>Check (dry run)</Button>
          {picks && picks.length > 0 && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void run(false)}>Close these now</Button>
          )}
          <Button type="submit" disabled={busy}>
            <Save /> Save
          </Button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Only an Admin can change this.</p>
      )}
      {picks && picks.length > 0 && (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr><th className="py-1 pr-2">Docket</th><th className="py-1 pr-2">Party</th><th className="py-1 pr-2">Subject</th><th className="py-1 pr-2">{'Due / received'}</th><th className="py-1 pr-2 text-right">Days past</th></tr>
            </thead>
            <tbody>
              {picks.map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="py-1 pr-2">{p.docketNo ?? `Enquiry #${p.id}`}</td>
                  <td className="py-1 pr-2">{p.party ?? '–'}</td>
                  <td className="py-1 pr-2">{String(p.subject ?? '').slice(0, 70)}</td>
                  <td className="py-1 pr-2">{p.basis === 'DUE' ? 'due' : p.basis === 'OFFER_SENT' ? 'offer sent' : 'received'} {dmy(p.basisDate)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{p.daysPast}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </form>
  );
}
