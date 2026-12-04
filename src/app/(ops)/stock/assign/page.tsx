import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { assignCandidates } from '@/modules/satya/server/assign';
import { stockAssignForm } from '@/app/actions/stores';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card, Tbl, Chip } from '@/components/hub/ui';

export const metadata = { title: 'Assign stock · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Assign a free / unassigned stock row to an order (user 04-12-2026): orders that can use it, pieces per bar, scrap %; Puja approves. */
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; msg?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  const id = Number(sp.id) || 0;
  const data = id ? await assignCandidates(id).catch((e: Error) => e) : new Error('Pick a stock row from the stock tiles.');
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Stock', 'स्टॉक')} title={tr(lang, 'Assign to an order', 'ऑर्डर पर दें')} action={<Link className="secondary" href="/purchase">{tr(lang, 'Back to stock', 'स्टॉक पर वापस')}</Link>} />
      <Msg msg={sp.msg} />
      {data instanceof Error ? (
        <p className="small" style={{ color: 'var(--bad)' }}>{data.message}</p>
      ) : (
        <Card title={`${data.row.section} · ${data.row.lengthMm} mm × ${data.row.qty}${data.row.assignedTo ? ` · ${tr(lang, 'now assigned to', 'अभी')} ${data.row.assignedTo}` : ''}`} icon="stock">
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Open pcs', 'बाकी पीस'), tr(lang, 'Lengths needed', 'लंबाई'), tr(lang, 'Pcs per bar', 'पीस प्रति बार'), tr(lang, 'Scrap %', 'स्क्रैप %'), '']}
            rows={data.candidates.map((c) => [
              <span key="o"><b>{c.poNumber}</b>{c.client ? <div className="small muted">{c.client}</div> : null}</span>,
              c.openPcs,
              c.lengths.slice(0, 6).join(', '),
              c.piecesPerBar,
              <Chip key="s" s={c.scrapPct <= 5 ? 'green' : c.scrapPct <= 15 ? 'amber' : 'red'}>{c.scrapPct} %</Chip>,
              <form key="f" action={stockAssignForm} className="flex gap-1">
                <input type="hidden" name="_back" value={`/stock/assign?id=${data.row.id}`} />
                <input type="hidden" name="stockId" value={data.row.id} />
                <input type="hidden" name="orderId" value={c.orderId} />
                <input name="pcs" type="number" min={1} max={data.row.qty} defaultValue={data.row.qty} className={`${field} w-16`} />
                <button className={btn}>{tr(lang, 'Ask Puja', 'पूजा जी से मंज़ूरी')}</button>
              </form>
            ])}
            empty={tr(lang, 'No open order needs this section at this length.', 'इस लंबाई का किसी ऑर्डर में काम नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Lowest scrap first; a higher-scrap order can still be chosen. The bars are held from every plan, card and production entry until Puja approves; then they are reserved to the order.', 'कम स्क्रैप पहले; ज़्यादा स्क्रैप वाला भी चुन सकते हैं। पूजा जी की मंज़ूरी तक बार किसी प्लान / कार्ड में नहीं जाएगा।')}</p>
        </Card>
      )}
    </Screen>
  );
}
