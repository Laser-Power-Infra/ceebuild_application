import type { ReactNode } from 'react';
import { Card, Chip, Lnk, Tbl, type Status } from '@/components/hub/ui';
import { enterRmOfferAction, sendRmEnquiryAction } from '@/app/actions/rmEnquiry';
import type { rmEnquiryPanel } from '../server/rmEnquiry';

// Purchase home – steel rate enquiry (Puja 06-12-2026): open enquiries with one mail per supplier (Send when not
// auto-sent), offers waiting for Puja, latest offers, "no offer" rows with Fix, and a hand entry for WhatsApp offers.

type Panel = Awaited<ReturnType<typeof rmEnquiryPanel>>;

const inp: React.CSSProperties = { border: '1px solid #CBD5E1', borderRadius: 6, padding: '4px 8px', fontSize: 13, background: '#fff' };
const btn: React.CSSProperties = { border: '1px solid rgb(var(--cb-blue-600))', background: 'rgb(var(--cb-blue-600))', color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer' };
const btn2: React.CSSProperties = { ...btn, background: '#fff', color: 'rgb(var(--cb-blue-700))', padding: '2px 10px', fontSize: 12 };
const row: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end', margin: '8px 0' };
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');

function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="small" style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
      <span className="muted">{label}</span>
      {children}
    </label>
  );
}

const MAIL_TONE: Record<string, Status> = { SENT: 'green', QUEUED: 'amber', DRAFT: 'grey', NO_EMAIL: 'red', FAILED: 'red', CANCELLED: 'grey' };
const MAIL_TEXT: Record<string, string> = { SENT: 'Sent', QUEUED: 'Waiting for n8n', DRAFT: 'Draft – not sent', NO_EMAIL: 'No e-mail in vendor master', FAILED: 'Send failed', CANCELLED: 'Cancelled' };
const QUOTE_TEXT: Record<string, [Status, string]> = {
  AUTO: ['green', 'In Costing Master (auto)'],
  AUTO_NOT_LOWER: ['grey', 'Passed – other regular lower'],
  PENDING: ['amber', 'Waiting for Puja'],
  APPROVED: ['green', 'Approved'],
  REJECTED: ['red', 'Rejected'],
};

export function SteelRatePanel({ p, canEdit, offerMailId }: { p: Panel; canEdit: boolean; offerMailId: number | null }) {
  const offerMail = offerMailId ? p.mails.find((m) => m.id === offerMailId) ?? null : null;
  return (
    <div id="steel-rate" style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
      <Card
        id="steel-enquiries"
        title="Steel rate enquiries"
        right={<span className="small muted">{p.autoSend && p.templateApproved ? 'Auto-send on (n8n, Laser mailbox)' : p.autoSend ? `Auto-send on, but the enquiry text (${p.templateVersion}) is not approved by Puja yet – send by hand` : 'Auto-send off – send by hand'}</span>}
      >
        <p className="small muted">
          Made every day for a steel family whose firm rate is older than the Costing Master limit. One mail per regular supplier ({p.regulars.join(', ')}), sizes and quantity only – no site or client
          names. Mails go only through n8n from the Laser mailbox; replies with the [CB-RATE] tag come back by themselves.
        </p>
        <Tbl
          head={['Enquiry', 'Families', 'Qty', 'Made', 'Supplier', 'Mail', 'Sent', 'Replied', '']}
          rows={p.enquiries.flatMap((e) => {
            const ms = p.mails.filter((m) => m.enquiryId === e.id);
            return (ms.length ? ms : [null]).map((m, i) => [
              i === 0 ? `CB-RATE-${e.id}` : '',
              i === 0 ? e.families.join(', ') : '',
              i === 0 ? `${e.qtyMt} MT` : '',
              i === 0 ? dmy(e.createdAt) : '',
              m?.supplier ?? '–',
              m ? <Chip s={MAIL_TONE[m.status] ?? 'grey'} title={m.error ?? undefined}>{MAIL_TEXT[m.status] ?? m.status}</Chip> : '–',
              m ? dmy(m.sentAt) : '–',
              m ? dmy(m.repliedAt) : '–',
              m && canEdit && (m.status === 'DRAFT' || m.status === 'FAILED') && m.toEmail ? (
                <form action={sendRmEnquiryAction}>
                  <input type="hidden" name="enquiryId" value={e.id} />
                  <input type="hidden" name="mailId" value={m.id} />
                  <button style={btn2}>Send</button>
                </form>
              ) : (
                ''
              ),
            ]);
          })}
          empty="No open steel rate enquiry – every steel family has a fresh firm rate, or the daily job has not run."
        />
        {p.overdue.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {p.overdue.map((o) => (
              <div key={o.mailId} className="small">
                <Chip s="amber">No steel offer from {o.supplier} for {o.days} days</Chip>{' '}
                <Lnk href={`/fix?list=rmreply&k=${encodeURIComponent(`${o.mailId}:${o.sentOn}`)}&back=${encodeURIComponent('/purchase/home#steel-rate')}`}>Fix</Lnk>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card id="steel-offers" title={`Steel offers waiting for Puja (${p.pending.length})`} right={<Lnk href="/approvals">Approvals</Lnk>}>
        <Tbl
          head={['Supplier', 'Size / family', 'Quoted', 'Net Rs/kg', 'Last firm', 'Move', 'Why it waits']}
          rows={p.pending.map((q) => [q.supplier, q.subjectLabel ?? q.subjectKey, q.rateIn ?? '–', q.rateNet ?? '–', q.lastFirm ?? '–', q.movePct === null ? '–' : `${q.movePct > 0 ? '+' : ''}${q.movePct} %`, [...q.fails, ...q.notes].join(' · ')])}
          empty="Nothing waiting – offers that pass every check go into the Costing Master by themselves."
        />
      </Card>

      <Card title="Latest steel offers">
        <Tbl
          head={['Date', 'Supplier', 'Via', 'Size / family', 'Net Rs/kg', 'Status', 'Notes']}
          rows={p.recent.map((q) => {
            const [s, t] = QUOTE_TEXT[q.status] ?? ['grey', q.status];
            return [dmy(q.receivedOn), q.supplier, q.via.toLowerCase(), q.subjectLabel ?? q.subjectKey, q.rateNet ?? '–', <Chip key="s" s={s}>{t}</Chip>, [...q.notes, ...(q.status === 'REJECTED' && q.decisionRemark ? [`Rejected: ${q.decisionRemark}`] : [])].join(' · ')];
          })}
          empty="No steel offer received yet."
        />
      </Card>

      {canEdit && (
        <Card id="steel-offer-entry" title="Enter a steel offer by hand (WhatsApp / phone)">
          <p className="small muted">The same checks as a mailed reply: rate Rs 35–90/kg, GST extra (included is divided by 1.18), ex-works gets freight added, TC, quantity, validity, and the move from the last firm rate.</p>
          <form action={enterRmOfferAction} style={row}>
            <F label="Enquiry">
              <select style={inp} name="enquiryId" defaultValue={offerMail ? String(offerMail.enquiryId) : ''}>
                <option value="">None</option>
                {p.enquiries.map((e) => (
                  <option key={e.id} value={e.id}>CB-RATE-{e.id}</option>
                ))}
              </select>
            </F>
            <F label="Supplier">
              <input style={inp} name="supplier" list="rm-regulars" required defaultValue={offerMail?.supplier ?? ''} />
            </F>
            <datalist id="rm-regulars">{p.regulars.map((r) => <option key={r} value={r} />)}</datalist>
            <F label="Size, or CHANNEL / ANGLE / FLAT / ROD">
              <input style={{ ...inp, width: 150 }} name="size" required placeholder="ISA 50x50x5" />
            </F>
            <F label="Rate Rs/kg">
              <input style={{ ...inp, width: 80 }} name="rate" inputMode="decimal" required />
            </F>
            <F label="GST">
              <select style={inp} name="gst" defaultValue="EXTRA">
                <option value="EXTRA">Extra</option>
                <option value="INCLUDED">Included</option>
                <option value="">Not stated</option>
              </select>
            </F>
            <F label="Basis">
              <select style={inp} name="basis" defaultValue="FOR">
                <option value="FOR">FOR Dhulagarh</option>
                <option value="EX_WORKS">Ex-works</option>
                <option value="">Not stated</option>
              </select>
            </F>
            <F label="TC">
              <select style={inp} name="tc" defaultValue="YES">
                <option value="YES">Yes</option>
                <option value="NO">No</option>
                <option value="">Not stated</option>
              </select>
            </F>
            <F label="Valid (days)">
              <input style={{ ...inp, width: 60 }} name="validity" inputMode="numeric" />
            </F>
            <F label="Qty (MT)">
              <input style={{ ...inp, width: 60 }} name="qty" inputMode="decimal" />
            </F>
            <F label="Date">
              <input style={inp} type="date" name="date" />
            </F>
            <input type="hidden" name="via" value="WHATSAPP" />
            <button style={btn}>Save offer</button>
          </form>
        </Card>
      )}
    </div>
  );
}
