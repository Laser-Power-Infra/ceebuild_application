'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { approveBacklogAction, setEnquiryOutcomeAction } from '@/app/actions/enquiry';

const btn = 'rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';

/** Admin buttons on one tracker row: give a backlog enquiry its docket, close (PO / Lost / Regret) or reopen. */
export function EnquiryActions({ id, status, outcome, codes = [] }: { id: number; status: string; outcome: string | null; codes?: { code: string; label: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Lost form (Growth 7D): reason code mandatory, competitor / L1 optional (pricing intelligence).
  const [lost, setLost] = useState(false);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [competitor, setCompetitor] = useState('');
  const [l1, setL1] = useState('');
  const [ours, setOurs] = useState('');
  const [item, setItem] = useState('');
  const run = async (fn: () => Promise<{ success: boolean; error?: string }>) => {
    setBusy(true);
    setErr('');
    const r = await fn();
    setBusy(false);
    if (!r.success) setErr(r.error ?? 'Failed');
    else router.refresh();
  };
  const close = (o: 'PO' | 'LOST' | 'REGRET') => {
    if (o === 'LOST') {
      setLost(true);
      return;
    }
    const note = o === 'PO' ? '' : prompt(o === 'REGRET' ? 'Reason for the regret (approved by Puja):' : 'Why was it lost (price / delivery / other)?');
    if (o !== 'PO' && !note) return;
    void run(() => setEnquiryOutcomeAction(id, o, note ?? ''));
  };
  return (
    <div className="flex flex-wrap gap-1">
      {(status === 'BACKLOG' || status === 'ORDER_REQUEST') && !outcome && (
        <button
          className={btn}
          disabled={busy}
          onClick={() => confirm('Give this enquiry a docket number (Quotation No.) and make its draft prices?') && void run(() => approveBacklogAction(id))}
        >
          Approve → docket
        </button>
      )}
      {!outcome ? (
        <>
          <button className={btn} disabled={busy} onClick={() => close('PO')}>PO</button>
          <button className={btn} disabled={busy} onClick={() => close('LOST')}>Lost</button>
          <button className={btn} disabled={busy} onClick={() => close('REGRET')}>Regret</button>
        </>
      ) : (
        <>
          <button className={btn} disabled={busy} onClick={() => void run(() => setEnquiryOutcomeAction(id, null, null))}>Reopen</button>
          {outcome === 'REGRET' && <RegretLetterLink id={id} />}
        </>
      )}
      {lost && !outcome && (
        <div className="mt-1 flex w-60 flex-col gap-1 rounded border border-rose-200 bg-rose-50 p-1.5 text-[11px]">
          <select className="rounded border border-slate-300 px-1 py-0.5" value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">Lost reason code (required)</option>
            {codes.map((c) => (
              <option key={c.code} value={c.code}>{c.label}</option>
            ))}
          </select>
          <input className="rounded border border-slate-300 px-1 py-0.5" placeholder="Why lost (required)" value={note} onChange={(e) => setNote(e.target.value)} />
          <input className="rounded border border-slate-300 px-1 py-0.5" placeholder="Competitor (L1), if known" value={competitor} onChange={(e) => setCompetitor(e.target.value)} />
          <div className="flex gap-1">
            <input className="w-1/2 rounded border border-slate-300 px-1 py-0.5" placeholder="L1 Rs/kg" inputMode="decimal" value={l1} onChange={(e) => setL1(e.target.value)} />
            <input className="w-1/2 rounded border border-slate-300 px-1 py-0.5" placeholder="Our Rs/kg" inputMode="decimal" value={ours} onChange={(e) => setOurs(e.target.value)} />
          </div>
          <input className="rounded border border-slate-300 px-1 py-0.5" placeholder="Main item (for similar-quote match)" value={item} onChange={(e) => setItem(e.target.value)} />
          <div className="flex gap-1">
            <button
              className={btn}
              disabled={busy || !code || !note.trim()}
              onClick={() => void run(() => setEnquiryOutcomeAction(id, 'LOST', note, { reasonCode: code, competitor, l1RatePerKg: l1, ourRatePerKg: ours, itemHint: item }))}
            >
              Save Lost
            </button>
            <button className={btn} disabled={busy} onClick={() => setLost(false)}>Cancel</button>
          </div>
        </div>
      )}
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
    </div>
  );
}

/** Regret letter PDF (r4): download only, the app never mails it. */
export function RegretLetterLink({ id }: { id: number }) {
  return (
    <a className={btn} href={`/api/costing/enquiries/${id}/regret-letter`} target="_blank" rel="noopener noreferrer" title="Regret letter to the party (PDF) – download and send by hand">
      Regret letter (PDF)
    </a>
  );
}

/**
 * Draft offer page (r4): "Regret" with the reason (recorded on the enquiry + edit log, Admin only), then
 * the regret letter PDF. `suggest` pre-fills the reason (mandatory utility without an approved drawing).
 */
export function RegretAction({ id, outcome, suggest }: { id: number; outcome: string | null; suggest: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (outcome === 'REGRET') return <RegretLetterLink id={id} />;
  if (outcome) return null;
  const regret = async () => {
    const note = prompt('Reason for the regret (printed in the regret letter; approved by Puja):', suggest);
    if (!note?.trim()) return;
    setBusy(true);
    setErr('');
    const r = await setEnquiryOutcomeAction(id, 'REGRET', note.trim());
    setBusy(false);
    if (!r.success) setErr(r.error ?? 'Failed');
    else router.refresh();
  };
  return (
    <span className="inline-flex items-center gap-2">
      <button className={btn} disabled={busy} onClick={() => void regret()}>
        Regret enquiry…
      </button>
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
    </span>
  );
}
