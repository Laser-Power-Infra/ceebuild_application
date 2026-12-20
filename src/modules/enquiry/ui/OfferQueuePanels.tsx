'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { batchEnquiryDecisionAction, markOfferSentByHandAction, resolveDocketDuplicateAction, sendApprovedOffersAction, syncOffersSentByMailAction } from '@/app/actions/enquiry';
import type { ApprovedNotSent, DocketDuplicate } from '@/lib/enquiry/offerQueue';

// Fix 31 (Puja 06-12-2026): panels on top of the Enquiries page (and the first one in My tasks).

const btn = 'rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const th = 'border-b border-slate-200 px-2 py-1 text-left text-[11px] font-bold uppercase text-slate-700';
const td = 'border-b border-slate-100 px-2 py-1 align-top text-[12px] text-slate-900';
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');

/** (a) Approved – not sent, with Send (Admin). OFFER_AUTO_SEND off = logged "would send", nothing mailed. */
export function ApprovedNotSentPanel({ rows, isAdmin, autoSendOn }: { rows: ApprovedNotSent[]; isAdmin: boolean; autoSendOn: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<Record<number, string>>({});
  if (!rows.length) return null;
  const send = async (docketId: number) => {
    if (!confirm(autoSendOn ? 'Generate the offer and mail it to the party now?' : 'Auto-send is OFF: the offer is generated and logged as "would send" – nothing is mailed. Go on?')) return;
    setBusy(docketId);
    const r = await sendApprovedOffersAction([docketId]);
    setBusy(null);
    setMsg((m) => ({ ...m, [docketId]: r.success ? (r.data[0]?.result ?? 'Done') : r.error }));
    if (r.success) router.refresh();
  };
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const syncMail = async () => {
    setSyncMsg('Checking the mailbox…');
    const r = await syncOffersSentByMailAction();
    if (!r.success) return setSyncMsg(r.error);
    setSyncMsg(r.data.marked.length ? `Found in mail and marked sent: ${r.data.marked.map((m) => `${m.docketNo} (${m.fileName})`).join(', ')}` : `No offer PDF found in mail for these ${r.data.checked} dockets.${r.data.errors.length ? ` ${r.data.errors.join('; ')}` : ''}`);
    router.refresh();
  };
  const markSent = async (docketId: number) => {
    const remark = prompt('Offer already mailed? Write the mail subject / date (recorded in the log):');
    if (!remark) return;
    setBusy(docketId);
    const r = await markOfferSentByHandAction(docketId, remark);
    setBusy(null);
    setMsg((m) => ({ ...m, [docketId]: r.success ? 'Marked sent' : r.error }));
    if (r.success) router.refresh();
  };
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3" id="approved-not-sent">
      <h2 className="text-sm font-semibold text-amber-900">Approved – not sent · {rows.length}</h2>
      {isAdmin && (
        <p className="mb-1 text-[11px] text-amber-900">
          Offers mailed from the mailbox are picked up from mail daily (the offer PDF named with the docket no.).{' '}
          <button type="button" className="rounded border border-amber-400 bg-white px-2 py-0.5 font-semibold" onClick={() => void syncMail()}>Check mail now</button>
          {syncMsg && <span className="ml-2">{syncMsg}</span>}
        </p>
      )}
      <p className="mb-2 text-[11px] text-amber-900">
        The offer is approved but has not gone to the party. {autoSendOn ? 'Send mails it now.' : 'Offer auto-send is OFF: Send only logs "would send" (nothing is mailed).'}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse bg-white">
          <thead>
            <tr><th className={th}>Docket</th><th className={th}>Party</th><th className={th}>Subject</th><th className={th}>Why not sent</th><th className={th} /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.docketId}>
                <td className={`${td} font-semibold`}>
                  <Link className="text-blue-800 hover:underline" href={`/costing/docket/${r.docketId}`}>{r.docketNo ?? `#${r.docketId}`}</Link>
                </td>
                <td className={td}>{r.party ?? '–'}</td>
                <td className={td}>{String(r.subject ?? '').slice(0, 80) || '–'}</td>
                <td className={td}>
                  {r.why}
                  {msg[r.docketId] && <div className="mt-0.5 font-semibold text-slate-800">{msg[r.docketId]}</div>}
                </td>
                <td className={td}>
                  {isAdmin && r.canSend ? (
                    <button className={btn} disabled={busy !== null} onClick={() => void send(r.docketId)}>{busy === r.docketId ? 'Sending…' : 'Send'}</button>
                  ) : (
                    <Link className="text-[11px] text-blue-800 hover:underline" href={`/costing/docket/${r.docketId}`}>Open</Link>
                  )}
                  {isAdmin && (
                    <button className={`${btn} mt-1 block`} disabled={busy !== null} onClick={() => void markSent(r.docketId)}>Already mailed</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** (b) One docket = one enquiry: Admin gives the other enquiry its own number, or marks it the same enquiry. */
export function DocketDuplicatesPanel({ groups }: { groups: DocketDuplicate[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!groups.length) return null;
  const run = async (id: number, action: 'OWN_NUMBER' | 'SAME_ENQUIRY') => {
    if (!confirm(action === 'OWN_NUMBER' ? 'Give this enquiry its own new docket number (items from its mail)?' : 'Mark this mail as the same enquiry (duplicate) of the first one?')) return;
    setBusy(true);
    setErr('');
    const r = await resolveDocketDuplicateAction(id, action);
    setBusy(false);
    if (!r.success) return setErr(r.error);
    router.refresh();
  };
  return (
    <div className="rounded-xl border border-rose-300 bg-rose-50 p-3">
      <h2 className="text-sm font-semibold text-rose-900">Same docket on two enquiries · {groups.length}</h2>
      <p className="mb-2 text-[11px] text-rose-900">One docket number belongs to one enquiry. For each extra enquiry choose: its own docket number, or the same enquiry sent again. Logged.</p>
      {err && <p className="mb-1 text-[11px] font-semibold text-rose-800">{err}</p>}
      <table className="w-full border-collapse bg-white">
        <thead>
          <tr><th className={th}>Docket</th><th className={th}>Enquiry</th><th className={th}>Enquiry no.</th><th className={th}>Received</th><th className={th}>Subject</th><th className={th} /></tr>
        </thead>
        <tbody>
          {groups.flatMap((g) =>
            [g.keep, ...g.others].map((r, i) => (
              <tr key={r.id}>
                <td className={`${td} font-semibold`}>{i === 0 ? <Link className="text-blue-800 hover:underline" href={`/costing/docket/${g.docketId}`}>{g.docketNo ?? `#${g.docketId}`}</Link> : ''}</td>
                <td className={td}>#{r.id} {i === 0 ? <span className="text-[11px] text-slate-600">(keeps the number)</span> : ''}</td>
                <td className={td}>{r.enquiryNo ?? '–'}</td>
                <td className={td}>{dmy(r.mailDate)}</td>
                <td className={td}>{String(r.subject ?? '').slice(0, 80) || '–'}</td>
                <td className={td}>
                  {i > 0 && (
                    <div className="flex flex-wrap gap-1">
                      <button className={btn} disabled={busy} onClick={() => void run(r.id, 'OWN_NUMBER')}>Own docket no.</button>
                      <button className={btn} disabled={busy} onClick={() => void run(r.id, 'SAME_ENQUIRY')}>Same enquiry</button>
                    </div>
                  )}
                </td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

type RegretRow = { id: number; docketId: number | null; docketNo: string | null; party: string | null; subject: string | null; basis: 'DUE' | 'RECEIVED' | 'OFFER_SENT'; basisDate: string; daysPast: number; autoCloseIn: number };

/** (d) Regret? – old overdue enquiries; Puja ticks several and confirms Regret, Lost or Keep open in one action. */
export function RegretBatchPanel({ rows, days, codes }: { rows: RegretRow[]; days: number; codes: { code: string; label: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [decision, setDecision] = useState<'REGRET' | 'LOST' | 'KEEP_OPEN'>('REGRET');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!rows.length) return null;
  const all = sel.size === rows.length;
  const toggle = (id: number) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const go = async () => {
    setBusy(true);
    setMsg('');
    const r = await batchEnquiryDecisionAction([...sel], decision, reason, decision === 'LOST' ? code : null);
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    setMsg(`${r.data.done} enquiry(ies) ${decision === 'KEEP_OPEN' ? `kept open for ${days} more days` : decision === 'LOST' ? 'closed as lost' : 'closed as regret'}${r.data.skipped.length ? ` · ${r.data.skipped.length} already closed` : ''}.`);
    setSel(new Set());
    router.refresh();
  };
  return (
    <div className="rounded-xl border border-slate-300 bg-white p-3">
      <button className="text-sm font-semibold text-slate-900" onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} Regret? – old overdue enquiries · {rows.length}
      </button>
      <p className="text-[11px] text-slate-600">
        Open enquiries past their due date (else received / offer sent) without a PO. Untouched ones close as &quot;Lost – no response (auto)&quot; after {days} days. Tick several and choose one action; Keep open = no auto-close for another {days} days.
      </p>
      {open && (
        <>
          <div className="my-2 flex flex-wrap items-end gap-2 text-[12px]">
            <select className="rounded border border-slate-300 px-2 py-1" value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}>
              <option value="REGRET">Regret</option>
              <option value="LOST">Lost</option>
              <option value="KEEP_OPEN">Keep open</option>
            </select>
            {decision === 'LOST' && (
              <select className="rounded border border-slate-300 px-2 py-1" value={code} onChange={(e) => setCode(e.target.value)}>
                <option value="">Lost reason code…</option>
                {codes.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            )}
            <input className="min-w-[260px] flex-1 rounded border border-slate-300 px-2 py-1" placeholder={decision === 'KEEP_OPEN' ? 'Note (optional)' : 'Reason (required)'} value={reason} onChange={(e) => setReason(e.target.value)} />
            <button className={btn} disabled={busy || !sel.size || (decision !== 'KEEP_OPEN' && !reason.trim()) || (decision === 'LOST' && !code)} onClick={() => void go()}>
              Confirm for {sel.size} ticked
            </button>
          </div>
          {msg && <p className="mb-1 text-[11px] font-semibold text-slate-800">{msg}</p>}
          <div className="max-h-96 overflow-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={th}><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th>
                  <th className={th}>Docket</th><th className={th}>Party</th><th className={th}>Subject</th><th className={th}>Due / received</th><th className={`${th} text-right`}>Days past</th><th className={`${th} text-right`}>Auto-close in</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={sel.has(r.id) ? 'bg-blue-50' : ''}>
                    <td className={td}><input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
                    <td className={td}>{r.docketId ? <Link className="text-blue-800 hover:underline" href={`/costing/docket/${r.docketId}`}>{r.docketNo}</Link> : `Enquiry #${r.id}`}</td>
                    <td className={td}>{r.party ?? '–'}</td>
                    <td className={td}>{String(r.subject ?? '').slice(0, 80) || '–'}</td>
                    <td className={td}>{r.basis === 'DUE' ? 'due' : r.basis === 'OFFER_SENT' ? 'offer sent' : 'received'} {dmy(r.basisDate)}</td>
                    <td className={`${td} text-right tabular-nums`}>{r.daysPast}</td>
                    <td className={`${td} text-right tabular-nums`}>{r.autoCloseIn} d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
