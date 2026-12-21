import { getSessionUser } from '@/lib/auth/server';
import { BomChip } from '@/components/BomChip';
import { listRegister } from '@/modules/registers/server/query';
import type { RegisterRow } from '@/modules/registers/columns';
import { hubLang } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { inr, mt, shortDate } from '@/lib/ui/format';
import Link from 'next/link';
import { DispatchDocsList } from '@/modules/dispatch/ui/DispatchDocsList';
import { Screen, PageHead, Primary, Card, Chip, Tbl, Lnk, Mod, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Dispatch & billing · Ceebuild' };
export const dynamic = 'force-dynamic';

const page = (key: 'di' | 'dispatch' | 'invoice', sort: string) =>
  listRegister(key, null, { page: 1, pageSize: 60, sort: { key: sort, dir: 'desc' }, search: '', filters: {} }).then((p) => p.rows).catch((e) => { console.error('[dispatch]', e); return [] as RegisterRow[]; });
const s = (v: unknown) => (v == null || v === '' ? null : String(v));
const n = (v: unknown) => (v == null || v === '' ? null : Number(v));

/** Dispatch & billing (App Preview): DI → challan → invoice → e-way bill → collection, every number a link. */
type Tab = 'dispatches' | 'di' | 'invoices' | 'docs';
const TABS: [Tab, string, string][] = [['dispatches', 'Dispatches', 'डिस्पैच'], ['di', 'DI', 'DI'], ['invoices', 'Invoices', 'बिल'], ['docs', 'Documents', 'दस्तावेज़']];

/** Puja 21-12-2026: a page with several tables shows them as sub-tabs inside the page – never a new page. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = (TABS.find((t) => t[0] === sp.tab)?.[0]) ?? 'dispatches';
  const user = await getSessionUser().catch(() => null);
  const lang = await hubLang(user);
  const [dis, dispatches, invoices] = await Promise.all([page('di', 'diDate'), page('dispatch', 'dispatchDate'), page('invoice', 'invoiceDate')]);
  const invBy = new Map(invoices.map((i) => [s(i.invoiceNo), i]));
  const collState = (inv: RegisterRow | undefined): [Status, string] => {
    if (!inv) return ['grey', '–'];
    const out = n(inv.outstanding) ?? 0, coll = n(inv.collected) ?? 0, od = n(inv.daysOverdue) ?? 0;
    if (out <= 0.5) return ['green', 'Collected'];
    if (od > 0) return ['red', `${od} days overdue`];
    return coll > 0 ? ['amber', 'Part paid'] : ['grey', `Due ${shortDate(s(inv.dueDate))}`];
  };
  const missingEway = dispatches.filter((d) => !s(d.ewayBillNo)).length;
  return (
    <Screen>
      <PageHead eyebrow="Dispatch & billing" title={tr(lang, 'Dispatch instructions, challans and invoices', 'DI, चालान और बिल')} action={<Primary href="/execution" icon="dispatch">Make dispatch</Primary>} />
      <div className="tabs cb-pagetabs" role="tablist" style={{ marginBottom: 12 }}>
        {TABS.map(([k, en, hi]) => (
          <Link key={k} role="tab" aria-selected={tab === k} href={k === 'dispatches' ? '/dispatch' : `/dispatch?tab=${k}`}>{tr(lang, en, hi)}</Link>
        ))}
      </div>
      {tab === 'docs' && <DispatchDocsList q={sp.q} />}
      {tab === 'dispatches' && (<>
      <Card id="disp-table" title="Dispatches" right={missingEway ? <Chip s="red">{missingEway} without e-way bill</Chip> : <Chip s="green">E-way bills present</Chip>}>
        <Tbl
          head={['Date', 'Challan', 'Order', 'DI', 'Vehicle · LR', 'Wt', 'Invoice', 'E-way bill', 'Collection']}
          rows={dispatches.map((d) => {
            const inv = invBy.get(s(d.invoiceNo));
            const c = collState(inv);
            return [
              shortDate(s(d.dispatchDate)),
              <a key="ch" className="mono" href={`/api/dispatch/challan?id=${d.id}`} target="_blank" rel="noopener" title="Challan + packing list + guarantee certificate">{s(d.challanNo) ?? 'Make challan'}</a>,
              <span key="o"><Lnk href={`/orders/${d.orderId}?tab=dispatch`}>{s(d.poNumber) ?? `#${d.orderId}`}</Lnk> <BomChip orderId={d.orderId} /></span>,
              s(d.diNo) ?? '–',
              <span key="v" className="small">{[s(d.vehicleNo), s(d.lrNo)].filter(Boolean).join(' · ') || '–'}</span>,
              mt(n(d.wtKg)),
              s(d.invoiceNo) ? <Lnk key="i" href={`/orders/${d.orderId}?tab=billing`}>{s(d.invoiceNo)}</Lnk> : <Chip key="i" s="amber">To bill</Chip>,
              s(d.ewayBillNo) ? <span key="e" className="mono">{s(d.ewayBillNo)}</span> : <Chip key="e" s="red">Missing</Chip>,
              <Chip key="c" s={c[0]}>{c[1]}</Chip>,
            ];
          })}
          empty="No dispatches yet."
        />
        <p className="small muted" style={{ margin: '8px 0 0' }}>Invoice no. links the challan, the DI and the e-way bill. A missing e-way bill shows red on the dispatch.</p>
      </Card>
      </>)}
      {tab === 'di' && (
        <Card title="Dispatch instructions (DI)">
          <Tbl
            head={['DI', 'Date', 'Order', 'DI wt', 'Dispatched', 'Intimation']}
            rows={dis.map((d) => [<span key="d" className="mono">{s(d.diNo)}</span>, shortDate(s(d.diDate)), <span key="o"><Lnk href={`/orders/${d.orderId}?tab=di`}>{s(d.poNumber)}</Lnk> <BomChip orderId={d.orderId} /></span>, mt(n(d.wtKg)), mt(n(d.dispatchedKg)), <a key="im" href={`/api/dispatch/intimation?di=${d.id}`} target="_blank" rel="noopener">Intimation</a>])}
            empty="No DI received yet."
          />
        </Card>
      )}
      {tab === 'invoices' && (
        <Card title="Invoices">
          <Tbl
            head={['Invoice', 'Date', 'Order', 'Total', 'Outstanding']}
            rows={invoices.map((i) => [<Lnk key="i" href={`/orders/${i.orderId}?tab=billing`}>{s(i.invoiceNo)}</Lnk>, shortDate(s(i.invoiceDate)), s(i.poNumber), inr(n(i.totalAmount)), (n(i.outstanding) ?? 0) > 0.5 ? <Chip key="x" s={(n(i.daysOverdue) ?? 0) > 0 ? 'red' : 'amber'}>{inr(n(i.outstanding))}</Chip> : <Chip key="x" s="green">Paid</Chip>])}
            empty="No invoices yet."
          />
        </Card>
      )}
      {tab === 'dispatches' && <Card title="More" style={{ marginTop: 14 }}>
        <div className="modules">
          <Mod href="/execution" icon="dispatch">Inspection, DI & dispatch</Mod>
          <Mod href="/execution/by-di" icon="dispatch">Dispatch by DI (entry)</Mod>
          <Mod href="/execution/packing" icon="card">Packing & weight lists</Mod>
          <Mod href="/logistics" icon="dispatch">Vehicle indents</Mod>
          <Mod href="/billing" icon="invoice">Billing & collection</Mod>
          <Mod href="/billing/credit" icon="money">Credit control & LD</Mod>
        </div>
      </Card>}
    </Screen>
  );
}
