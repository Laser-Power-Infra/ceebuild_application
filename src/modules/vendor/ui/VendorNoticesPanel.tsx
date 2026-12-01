'use client';

import { useCallback, useEffect, useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { listOrderNoticesAction, recheckReceiptAction, setNoticeOutcomeAction } from '@/app/actions/vendors';
import { Badge, Card, type Tone } from '@/modules/rm/ui/parts';
import { OUTCOMES, OUTCOME_LABEL, VENDOR_RESPONSE_LABEL, type NoticeView } from '../types';

const DEC_TONE: Record<string, Tone> = { REJECTED: 'red', ON_HOLD: 'amber', ACCEPTED_DEBIT: 'blue' };
const DEC_TEXT: Record<string, string> = { REJECTED: 'Rejected – whole size lot', ON_HOLD: 'On hold', ACCEPTED_DEBIT: 'Accepted with debit' };
const MSG_TONE: Record<string, Tone> = { SENT: 'green', FAILED: 'red', BLOCKED: 'slate', PENDING_NOT_CONFIGURED: 'amber', NO_ADDRESS: 'red' };
const rs = (n: number | null) => (n === null ? '–' : `Rs ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

/**
 * Receipt screen: the vendor discrepancy notices of the order (7 receipt checks), every message sent
 * or queued, the vendor's acknowledgement, and the outcome (replaced / debit note / accepted).
 */
export function VendorNoticesPanel({ orderId, role, receipts, reload }: { orderId: number; role: string; receipts: { id: number; receiptNo: string }[]; reload: unknown }) {
  const [rows, setRows] = useState<NoticeView[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState<NoticeView | null>(null);
  const load = useCallback(async () => {
    const r = await listOrderNoticesAction(orderId);
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load, reload]);
  if (rows === null) return null;
  const money = can(role, 'money.view');
  const withNotice = new Set(rows.map((r) => r.receiptId));
  return (
    <Card title={`Vendor discrepancy notices (${rows.length})`}>
      <p className="mb-2 text-xs text-slate-500">
        Every receipt is checked against its PO line at entry: length below ordered (reject the size lot), above ordered + agreed tolerance (D20 debit), length not
        ordered, qty ±2 %, section / thickness, underweight, mill TC. Any failure mails the vendor's quality address (cc purchase + GM) and sends the WhatsApp template
        with an acknowledge link. No acknowledgement in 24 h → reminder + flag to the GM.
      </p>
      <FormError error={error} />
      {rows.length === 0 && <p className="text-sm text-slate-600">No discrepancy raised on this order.</p>}
      <div className="flex flex-col gap-3">
        {rows.map((n) => (
          <div key={n.id} className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{n.noticeNo}</strong>
              <span className="text-slate-600">GRN {n.receiptNo} · {n.vendorName ?? 'vendor not set'}</span>
              {n.decision && <Badge tone={DEC_TONE[n.decision] ?? 'slate'}>{DEC_TEXT[n.decision] ?? n.decision}</Badge>}
              <Badge tone={n.status === 'CLOSED' ? 'green' : n.status === 'ACKNOWLEDGED' ? 'blue' : 'amber'}>{n.status === 'OPEN' ? 'Awaiting vendor' : n.status === 'ACKNOWLEDGED' ? 'Acknowledged' : `Closed – ${n.outcome ? OUTCOME_LABEL[n.outcome as keyof typeof OUTCOME_LABEL] : ''}`}</Badge>
              {money && n.debitAmount ? <span className="text-xs font-semibold">Debit {rs(n.debitAmount)}</span> : null}
              {n.flaggedAt && <Badge tone="red">Flagged to GM</Badge>}
              <div className="flex-1" />
              <a className="text-xs text-blue-700 underline" href={n.ackPath} target="_blank" rel="noreferrer">Vendor page</a>
              {n.debitNoteNo && money && (
                <a className="text-xs text-blue-700 underline" href={`/api/vendor-notices/${n.id}/debit-note`} target="_blank" rel="noreferrer">
                  {n.debitNoteNo} PDF
                </a>
              )}
              {can(role, 'receipt.edit') && n.status !== 'CLOSED' && (
                <Button variant="outline" disabled={busy} onClick={async () => { setBusy(true); const r = await recheckReceiptAction(n.receiptId); setBusy(false); if (!r.success) setError(r.error); await load(); }}>
                  Re-check
                </Button>
              )}
              {can(role, 'lot.decide') && n.status !== 'CLOSED' && <Button onClick={() => setClosing(n)}>Outcome…</Button>}
            </div>
            <table className="mt-2 min-w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500">
                  {['Check', 'Section', 'Ordered', 'Received', 'Discrepancy', 'Decision', ...(money ? ['Debit'] : [])].map((h) => (
                    <th key={h} className="px-1 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {n.items.map((i) => (
                  <tr key={i.id} className="border-t border-slate-100">
                    <td className="px-1 py-0.5">{i.label}</td>
                    <td className="px-1">{i.sectionLabel ?? '–'}</td>
                    <td className="px-1">{i.orderedLengthMm ? `${i.orderedLengthMm} mm` : ''}{i.orderedQty !== null ? ` × ${i.orderedQty}` : ''}</td>
                    <td className="px-1">{i.receivedLengthMm ? `${i.receivedLengthMm} mm` : ''}{i.receivedQty !== null ? ` × ${i.receivedQty}` : ''}</td>
                    <td className="px-1">{i.discrepancy}</td>
                    <td className="px-1">{DEC_TEXT[i.decision] ?? i.decision}</td>
                    {money && <td className="px-1 text-right">{i.debitAmount ? rs(i.debitAmount) : ''}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {n.ackAt && (
              <p className="mt-2 text-xs text-slate-700">
                Vendor: <strong>{n.vendorResponse ? VENDOR_RESPONSE_LABEL[n.vendorResponse as keyof typeof VENDOR_RESPONSE_LABEL] : ''}</strong> – {n.ackName}, {new Date(n.ackAt).toLocaleString('en-IN')}
                {n.vendorReply ? `: “${n.vendorReply}”` : ''}
              </p>
            )}
            {n.outcomeRemarks && <p className="mt-1 text-xs text-slate-600">Outcome remarks: {n.outcomeRemarks} ({n.outcomeByName})</p>}
            <div className="mt-2 flex flex-wrap gap-1">
              {n.messages.map((m) => (
                <span key={m.id} title={m.error ?? ''} className="inline-flex items-center gap-1 text-[11px]">
                  <Badge tone={MSG_TONE[m.status] ?? 'slate'}>{m.channel === 'EMAIL' ? 'Mail' : 'WhatsApp'} {m.kind.toLowerCase()} · {m.status.replace(/_/g, ' ').toLowerCase()}</Badge>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      {can(role, 'receipt.edit') && receipts.some((r) => !withNotice.has(r.id)) && (
        <p className="mt-2 text-[11px] text-slate-500">Receipts without a notice passed all checks (or have no PO line to compare with).</p>
      )}
      {closing && (
        <OutcomeModal
          n={closing}
          money={money}
          onClose={() => setClosing(null)}
          onSaved={async () => {
            setClosing(null);
            await load();
          }}
        />
      )}
    </Card>
  );
}

function OutcomeModal({ n, money, onClose, onSaved }: { n: NoticeView; money: boolean; onClose: () => void; onSaved: () => void }) {
  const [outcome, setOutcome] = useState<string>(n.debitAmount ? 'DEBIT_NOTE' : 'REPLACED');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Outcome – ${n.noticeNo}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await setNoticeOutcomeAction(n.id, { outcome, remarks });
          setBusy(false);
          if (r.success) onSaved();
          else setError(r.error);
        }}
      >
        <div>
          <label className={labelCls} htmlFor="no-out">Outcome</label>
          <select id="no-out" className={fieldCls} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            {OUTCOMES.map((o) => (
              <option key={o} value={o} disabled={o === 'DEBIT_NOTE' && !money}>{OUTCOME_LABEL[o]}</option>
            ))}
          </select>
        </div>
        {outcome === 'DEBIT_NOTE' && <p className="text-xs text-slate-600">A debit note PDF ({rs(n.debitAmount)} before GST) is generated, mailed to the vendor with accounts in copy (when mail is switched on) and its no. is put on the lots.</p>}
        <div>
          <label className={labelCls} htmlFor="no-rem">Remarks</label>
          <input id="no-rem" className={fieldCls} maxLength={1000} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>Close notice</Button>
        </div>
      </form>
    </Modal>
  );
}
