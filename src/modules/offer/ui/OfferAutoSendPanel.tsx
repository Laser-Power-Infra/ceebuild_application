'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { markBomChangeAskedByAction, offerPanelAction, releaseHeldOfferAction, setDocketOfferHoldAction, setOfferAutoSendAction, setOfferEmailAction, setPartyOfferHoldAction } from '@/app/actions/offer';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';

// Offer auto-send (Puja 01-12-2026) on the docket costing page: global switch, Hold for Puja (docket /
// party), party mail, server offer PDF and the log of every offer generated (check report, PDF, sent time).

type Panel = Extract<Awaited<ReturnType<typeof offerPanelAction>>, { success: true }>['data'];
const TONE: Record<string, 'green' | 'amber' | 'red' | 'blue' | 'slate'> = { SENT: 'green', WOULD_SEND: 'blue', HELD: 'amber', FAILED: 'red', CLEARED: 'slate' };
const LABEL: Record<string, string> = { SENT: 'Sent', WOULD_SEND: 'Would send (auto-send OFF)', HELD: 'Held for Puja', FAILED: 'Failed', CLEARED: 'Was held – cleared (newer check passed)' };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : '–');

export function OfferAutoSendPanel({ docketId, isAdmin, canEdit }: { docketId: number; isAdmin: boolean; canEdit: boolean }) {
  const [p, setP] = useState<Panel | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const load = useCallback(async () => {
    const r = await offerPanelAction(docketId);
    if (r.success) {
      setP(r.data);
      setEmail(r.data.offerEmail ?? '');
    } else setError(r.error);
  }, [docketId]);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (f: () => Promise<{ success: boolean; error?: string }>) => {
    setBusy(true);
    setError('');
    const r = await f();
    setBusy(false);
    if (!r.success) setError(r.error ?? 'Failed');
    await load();
  };
  if (!p) return <section className={card}>{error ? <FormError error={error} /> : <p className="text-xs">Loading offer auto-send…</p>}</section>;
  return (
    <section id="offer-auto-send" className={card}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Offer to the party (automatic)</h2>
        <Badge tone={p.globalOn ? 'green' : 'slate'}>OFFER_AUTO_SEND {p.globalOn ? 'ON' : 'OFF'}</Badge>
        {p.docketHold && <Badge tone="amber">Hold for Puja – docket</Badge>}
        {p.partyHold && <Badge tone="amber">Hold for Puja – party</Badge>}
        <a className="ml-auto text-xs font-semibold text-blue-800 underline" href={`/api/offers/${docketId}/pdf`} target="_blank" rel="noreferrer">
          Offer PDF (server)
        </a>
      </div>
      <p className="mb-2 text-xs text-slate-700">
        All BOM checks pass = the offer PDF is generated and mailed to the party automatically (Puja&apos;s approval not needed). Any failed check = held for Puja; her Approve generates and sends it. While OFFER_AUTO_SEND is OFF nothing is mailed: the offer is generated and logged as &quot;would send&quot;.
        {p.mailGuard ? ` Mail on this server: ${p.mailGuard}.` : ''}
      </p>
      {p.followups.length > 0 && (
        <div className="mb-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
          <div className="font-semibold">Follow-up (buyer WhatsApp → 11:00 mail → 16:00 mail → Arpan → validity decision)</div>
          <ul className="ml-4 list-disc">
            {p.followups.slice(0, 8).map((f) => (
              <li key={`${f.offerSendId}-${f.step}`}>
                {when(f.at)} · {f.step === 'ORDER_ACK' ? 'Order acknowledgement' : f.step} · <b>{f.status}</b>
                {f.note ? ` – ${f.note.slice(0, 160)}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.validity && (
        <div className="mb-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Offer still valid?</span>
            <Badge tone={p.validity.valid ? 'green' : 'red'}>{p.validity.valid ? `Yes – till ${p.validity.validTill}` : `No – expired ${p.validity.validTill}`}</Badge>
            <span className="text-slate-600">({p.validity.days} days from {when(p.validity.sentAt)})</span>
          </div>
          {p.changeReview && (
            <div className="mt-1">
              BOM change after the offer – {p.changeReview.askedBy === 'PARTY' ? 'party request' : 'our side'}: <b>{p.changeReview.outcome}</b>
              {p.changeReview.newVaPct !== null ? ` · VA now ${p.changeReview.newVaPct}%` : ''} – {p.changeReview.note}
              {p.changeReview.options.length > 0 && (
                <ul className="ml-4 list-disc">
                  {p.changeReview.options.slice(0, 8).map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {canEdit && (
            <div className="mt-1 flex flex-wrap gap-2">
              <span className="text-slate-600">Next BOM change asked by:</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => markBomChangeAskedByAction(docketId, 'PARTY', ''))}>
                Party request (revised offer)
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => markBomChangeAskedByAction(docketId, 'OUR_SIDE', ''))}>
                Our side (offer kept, re-cost)
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="mb-2 flex flex-wrap items-end gap-2 text-xs">
        <label className="flex flex-col">
          Party mail {p.to.length ? `(now: ${p.to.join(', ')} – ${p.toSource})` : '(none found – add it)'}
          <input className="mt-1 h-8 w-72 rounded border border-slate-300 px-2 text-sm" placeholder="blank = enquiry mail sender" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!canEdit} />
        </label>
        {canEdit && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => setOfferEmailAction(docketId, email))}>
            Save mail
          </Button>
        )}
      </div>
      {isAdmin && (
        <div className="mb-2 flex flex-wrap items-end gap-2 text-xs">
          <label className="flex flex-col">
            Hold reason
            <input className="mt-1 h-8 w-60 rounded border border-slate-300 px-2 text-sm" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => setDocketOfferHoldAction(docketId, !p.docketHold, reason))}>
            {p.docketHold ? 'Release docket hold' : 'Hold for Puja – this docket'}
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !p.partyName} onClick={() => void run(() => setPartyOfferHoldAction(p.partyName, !p.partyHold, reason))}>
            {p.partyHold ? `Release party hold (${p.partyName})` : `Hold for Puja – party ${p.partyName ?? ''}`}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void run(() => releaseHeldOfferAction(docketId))} title="Generate the offer now on the latest approved BOM check and send it (holds do not apply to your release)">
            {busy ? <Loader2 className="animate-spin" /> : <Send />} Approve &amp; send offer
          </Button>
          <Button
            size="sm"
            variant={p.globalOn ? 'destructive' : 'outline'}
            disabled={busy}
            onClick={() => window.confirm(p.globalOn ? 'Switch OFFER_AUTO_SEND OFF (no offer is mailed to any party)?' : 'Switch OFFER_AUTO_SEND ON? Offers that pass all checks will be MAILED TO THE PARTY automatically.') && void run(() => setOfferAutoSendAction(!p.globalOn))}
          >
            Global auto-send: switch {p.globalOn ? 'OFF' : 'ON'}
          </Button>
        </div>
      )}
      {p.partyHold && p.partyHoldReason && <p className="text-xs text-amber-800">Party hold: {p.partyHoldReason}</p>}
      {p.docketHold && p.docketHoldReason && <p className="text-xs text-amber-800">Docket hold: {p.docketHoldReason}</p>}
      {error && <FormError error={error} />}
      {p.log.length === 0 ? (
        <p className="text-xs text-slate-600">No offer generated yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>#</th>
                <th className={th}>When</th>
                <th className={th}>How</th>
                <th className={th}>Result</th>
                <th className={th}>To</th>
                <th className={th}>Value</th>
                <th className={th}>Check report</th>
                <th className={th}>PDF</th>
              </tr>
            </thead>
            <tbody>
              {p.log.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className={td}>{r.id}</td>
                  <td className={`${td} text-xs`}>{r.sentAt ? `sent ${when(r.sentAt)}` : when(r.createdAt)}</td>
                  <td className={`${td} text-xs`}>{r.mode === 'AUTO' ? 'Automatic' : `Puja approved${r.decidedBy ? ` (${r.decidedBy})` : ''}`}</td>
                  <td className={`${td} text-xs`}>
                    <Badge tone={TONE[r.status] ?? 'slate'}>{LABEL[r.status] ?? r.status}</Badge>
                    <div className="mt-1 max-w-sm">{r.reason}</div>
                    {r.error && <div className="text-rose-800">{r.error}</div>}
                  </td>
                  <td className={`${td} text-xs`}>{r.to ?? '–'}</td>
                  <td className={`${td} text-xs`}>{r.value !== null ? `Rs ${r.value.toLocaleString('en-IN')}` : '–'}</td>
                  <td className={`${td} text-xs`}>
                    {r.runId ? <a className="text-blue-800 underline" href={`/costing/docket/${docketId}/bom-check/${r.runId}`}>run #{r.runId}</a> : '–'} {r.checks}
                  </td>
                  <td className={`${td} text-xs`}>{r.pdfUrl ? <a className="text-blue-800 underline" href={r.pdfUrl} target="_blank" rel="noreferrer">PDF</a> : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
