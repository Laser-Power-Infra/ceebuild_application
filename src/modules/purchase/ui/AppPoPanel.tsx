import { Card, Tbl } from '@/components/hub/ui';
import { ackAppPoAction, runAppPoAction, sendAppPoAction } from '@/app/actions/purchasePo';

type Row = { id: number; po_no: string; indent_no: string | null; vendor_name: string; status: string; send_status: string | null; send_note: string | null; total_kg: number | null; total_value: number | null; promised_on: Date | null; tally_voucher_no: string | null; created_at: Date };

const kg = (n: number | null) => (n === null ? '–' : Math.round(n).toLocaleString('en-IN'));

/** Our purchase POs (rule 372): made in the app from issued indents, mailed from Puja's Laser mailbox, linked to Tally. */
export function AppPoPanel({ rows, canEdit }: { rows: Row[] | null; canEdit: boolean }) {
  return (
    <Card
      id="app-po"
      title={`Our purchase POs · ${rows ? rows.length : '–'}`}
      right={
        canEdit ? (
          <form action={runAppPoAction}>
            <button className="btn sm">Run now</button>
          </form>
        ) : null
      }
    >
      <Tbl
        head={['PO no.', 'Indent', 'Supplier', 'Status', 'Mail', 'Kg', 'Value Rs', 'Promised', 'Tally PO', '']}
        empty={rows ? 'No POs yet – they are made when an indent is issued.' : 'Not loaded'}
        rows={(rows ?? []).map((r) => [
          <a key="p" href={`/api/purchase/po-pdf?id=${r.id}`} target="_blank" rel="noreferrer">{r.po_no}</a>,
          r.indent_no ?? '–',
          r.vendor_name,
          r.status.replace(/_/g, ' ').toLowerCase(),
          r.send_status ? `${r.send_status.toLowerCase().replace(/_/g, ' ')}${r.send_note ? ` – ${r.send_note}` : ''}` : '–',
          kg(r.total_kg),
          kg(r.total_value),
          r.promised_on ? r.promised_on.toISOString().slice(0, 10) : '–',
          r.tally_voucher_no ?? 'not yet',
          canEdit ? (
            <span key="a" style={{ display: 'flex', gap: 6 }}>
              {['APPROVED', 'PENDING_APPROVAL'].includes(r.status) && r.send_status !== 'SENT' && (
                <form action={sendAppPoAction}>
                  <input type="hidden" name="poId" value={r.id} />
                  <button className="btn sm">Send</button>
                </form>
              )}
              {['SENT', 'APPROVED', 'ACKNOWLEDGED'].includes(r.status) && (
                <form action={ackAppPoAction} style={{ display: 'flex', gap: 4 }}>
                  <input type="hidden" name="poId" value={r.id} />
                  <input type="date" name="promised" aria-label="Promised date" />
                  <button className="btn sm">Ack</button>
                </form>
              )}
            </span>
          ) : null,
        ])}
      />
    </Card>
  );
}
