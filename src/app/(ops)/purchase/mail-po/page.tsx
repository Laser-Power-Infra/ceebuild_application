import { Screen, PageHead, Card, Tbl, Lnk } from '@/components/hub/ui';
import { Msg } from '@/modules/stores/ui/kit';
import { vendorOptions } from '@/modules/purchase/server/section';
import { listMailPoLines, mailPoIndentChoices } from '@/modules/purchase/server/mailPo';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';
import { mailPoAction } from '@/app/actions/purchaseSection';

export const metadata = { title: 'PO placed by mail · Ceebuild' };
export const dynamic = 'force-dynamic';

const ROWS = 12;
const todayYmd = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

/**
 * Record a PO placed by mail (Puja 06-12-2026: Aanchal R-PO-138 was ordered by mail and never in the app, so every
 * section read "0 ordered"). Each line lands on the order's indent line it covers (Draft indents too), else an extra
 * indent line is made; the ordered qty then counts in Raw material on indents (/purchase) and Open POs.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  // Tracked by the indent no. only (Puja 11-12-2026, rule 240): the line picks its indent (value = the order the indent
  // belongs to), the booked lines show the indent no. – no client PO no. / client name / state / order link.
  const [vendors, choices, done] = await Promise.all([
    vendorOptions().catch(() => []),
    mailPoIndentChoices().catch(() => []),
    listMailPoLines().catch(() => []),
  ]);
  const inp = { style: { border: '1px solid #CBD5E1', borderRadius: 6, padding: '4px 8px', fontSize: 13, background: '#fff', width: '100%' } as React.CSSProperties };
  return (
    <Screen>
      <PageHead eyebrow="Purchase" title="PO placed by mail" action={<Lnk href="/purchase#pend-ind">Raw material on indents →</Lnk>} />
      <Msg msg={sp.msg ? sp.msg : sp.err ? `ERR:${sp.err}` : undefined} />
      <Card title="Record a PO placed by mail">
        <p className="small muted" style={{ margin: '0 0 8px' }}>
          For POs ordered by mail (not made from the indent screen). Pick the indent; each line goes on its indent line of the same section and length (or the
          length rounded up to the supplier step), Draft indents too; a line already on another PO is never taken over. No such line = an extra indent line
          is made on the open indent (else a new issued indent &quot;by mail&quot;). Tracked by the indent no. only – raise the indent first if it is not listed. Every change is logged.
        </p>
        <form action={mailPoAction}>
          <input type="hidden" name="back" value="/purchase/mail-po" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, marginBottom: 10 }}>
            <label className="small">PO no.<input name="poNo" required placeholder="R-PO-138" {...inp} /></label>
            <label className="small">Supplier (vendor master)
              <select name="vendorId" required {...inp}>
                <option value="">– pick –</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            <label className="small">PO date<input name="poDate" type="date" required defaultValue={todayYmd()} {...inp} /></label>
            <label className="small">Rate Rs/kg<input name="rate" inputMode="decimal" placeholder="49.80" {...inp} /></label>
            <label className="small">Tolerance<input name="tolText" placeholder="+20/+30 mm" {...inp} /></label>
          </div>
          <table className="tbl">
            <thead><tr><th>#</th><th>Indent</th><th>Section</th><th>Length mm</th><th>Bars</th><th>Mark (optional)</th></tr></thead>
            <tbody>
              {Array.from({ length: ROWS }, (_, k) => (
                <tr key={k}>
                  <td>{k + 1}</td>
                  <td>
                    <select name={`order${k}`} {...inp}>
                      <option value="">–</option>
                      {choices.map((c) => <option key={c.orderId} value={c.orderId}>{c.label}</option>)}
                    </select>
                  </td>
                  <td><input name={`section${k}`} placeholder="ISA 75x75x6" {...inp} /></td>
                  <td><input name={`length${k}`} inputMode="numeric" placeholder="4700" {...inp} /></td>
                  <td><input name={`bars${k}`} inputMode="numeric" placeholder="84" {...inp} /></td>
                  <td><input name={`mark${k}`} placeholder="–" {...inp} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="submit" style={{ marginTop: 10, border: '1px solid rgb(var(--cb-blue-600))', background: 'rgb(var(--cb-blue-600))', color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Record PO</button>
        </form>
      </Card>
      <Card title={`Lines booked from mail POs · ${done.length}`} style={{ marginTop: 14 }}>
        <Tbl
          head={['PO', 'Supplier', 'Date', 'Rs/kg', 'Indent', 'Section', 'Length mm', 'Bars', 'kg', 'Mark', 'Note']}
          rows={done.map((l) => [l.poNo ?? '–', l.vendor ?? '–', dmy(l.date), l.rate ?? '–', l.indentStatus === 'ISSUED' ? <Lnk key="o" href={indentRegisterHref(l.indentNo)}>{l.indent}</Lnk> : l.indent, l.section, l.lengthMm, l.bars, l.kg === null ? '–' : Math.round(l.kg).toLocaleString('en-IN'), l.mark ?? '–', <span key="n" className="small">{l.note}</span>])}
          empty="No mail PO recorded yet."
        />
      </Card>
    </Screen>
  );
}
