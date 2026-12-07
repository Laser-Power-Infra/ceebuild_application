import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { pageRequires } from '@/lib/useCanEdit';
import { getReceivablesSummary } from '@/modules/finance/server/outstanding';
import { getFinanceOverview } from '@/modules/finance/server/profit';
import { collectedTile } from '@/modules/finance/server/collections';
import { listRegister } from '@/modules/registers/server/query';
import type { RegisterRow } from '@/modules/registers/columns';
import { hubLang } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { inr, inrShort, shortDate } from '@/lib/ui/format';
import { drillHref } from '@/lib/ui/drill';
import { Screen, PageHead, Primary, Card, Chip, Tbl, Lnk, Tile, Mod, RuleTag } from '@/components/hub/ui';

export const metadata = { title: 'Money · Ceebuild' };
export const dynamic = 'force-dynamic';

const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[money]', e); return fb; });
const s = (v: unknown) => (v == null || v === '' ? null : String(v));

/** Financial year (Apr–Mar) of a yyyy-mm month key. */
const fyOf = (m: string) => (Number(m.slice(5, 7)) >= 4 ? Number(m.slice(0, 4)) : Number(m.slice(0, 4)) - 1);

/** Money (App Preview): billed, collected, receivable, overdue from Tally; receivable by client; receipts; bank items. */
export default async function Page() {
  await pageRequires('billing.view');
  const user = await getSessionUser().catch(() => null);
  const lang = await hubLang(user);
  const [rec, fin, coll] = await Promise.all([
    safe(getReceivablesSummary(), null),
    isAdminRole(user?.role) || hasAnyRole(user?.role, ['Accounts', 'User']) ? safe(getFinanceOverview(), null) : Promise.resolve(null),
    safe(listRegister('collection', null, { page: 1, pageSize: 15, sort: { key: 'receiptDate', dir: 'desc' }, search: '', filters: {} }).then((p) => p.rows), [] as RegisterRow[]),
  ]);
  const trend = fin?.trend ?? [];
  const nowM = new Date().toISOString().slice(0, 7);
  const fy = fyOf(nowM);
  const billedFy = trend.length ? trend.filter((t) => fyOf(t.month) === fy).reduce((a, t) => a + t.billed, 0) : null;
  // Collected = Tally T09 customer receipts of this month, same function as Home and the drill (fix list 11, 06-12-2026).
  const collT = await safe(collectedTile(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)), null);
  const loaded = !!rec?.loaded;
  const clients = (rec?.byClient ?? []).slice().sort((a, b) => b.amount - a.amount).slice(0, 8);
  return (
    <Screen>
      <PageHead eyebrow={`Money · ${tr(lang, 'Accounts', 'अकाउंट्स')}`} title="Billed, collected and owed" action={<Primary href="/finance/reconciliation" icon="money">Allocate receipt</Primary>} />
      <div className="grid tiles" id="money-tiles">
        <Tile label={`Billed (FY ${fy}-${String(fy + 1).slice(2)})`} value={inrShort(billedFy)} spark={trend.slice(-8).map((t) => t.billed)} href={drillHref('billed-fy', '/money')} src={billedFy == null ? 'Tally sales (T01) not loaded' : 'Tally sales (T01), linked to orders'} />
        <Tile label={`Collected (${new Date().toLocaleString('en-IN', { month: 'short' })})`} value={collT ? inrShort(collT.thisMonth) : '–'} spark={collT?.spark} href={drillHref('collected-month', '/money')} src={collT ? `Tally receipts (T09), customers · last month ${inrShort(collT.lastMonth)}` : 'Tally receipts (T09) not loaded'} />
        <Tile label="Receivable" value={loaded ? inrShort(rec!.ageing.total) : '–'} href={drillHref('receivable', '/money')} src={loaded ? `Tally T10 as on ${shortDate(rec!.asOnDate)}` : rec?.note ?? 'Tally T10 not loaded'} />
        <Tile label="Overdue" value={loaded ? inrShort(rec!.ageing.overdue) : '–'} valueColor="var(--bad)" href={drillHref('overdue', '/money')} src="Due = invoice date + credit days" />
      </div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <Card id="receivable-client" title="Receivable by client" right={<span className="legend"><Chip s="green">Not due</Chip><Chip s="red">Overdue</Chip></span>}>
          {clients.length ? clients.map((c) => (
            <div key={c.client} style={{ marginBottom: 10 }}>
              <div className="small" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{c.client}</b><span className="num">{inrShort(c.amount)} · {c.bills} bills</span></div>
              <div className="seg" style={{ marginTop: 4 }}>
                <span style={{ flex: Math.max(0.001, c.amount - c.overdue), background: 'var(--ok)', height: 10 }} />
                <span style={{ flex: Math.max(0.001, c.overdue), background: 'var(--bad)', height: 10 }} />
              </div>
            </div>
          )) : <p className="small muted">– {rec?.note ?? 'Tally receivables (T10) not loaded.'}</p>}
          <p className="small muted">The four Laser Tally ledgers are one client with four states. <RuleTag n={33} /></p>
        </Card>
        <Card id="receipts" title="Receipts">
          <Tbl
            head={['Date', 'Against', 'Mode', 'Amount']}
            rows={coll.map((c) => [shortDate(s(c.receiptDate)), <Lnk key="i" href={`/orders/${c.orderId}?tab=billing`}>{s(c.invoiceNo) ?? s(c.poNumber)}</Lnk>, s(c.mode) ?? '–', inr(c.amount == null ? null : Number(c.amount))])}
            empty="No receipts entered."
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>Unallocated Tally receipts go to one "To map" list: <Link className="lnk" href="/accounts/mapping">pick the invoice once</Link>.</p>
        </Card>
      </div>
      <Card title="Bank, BG / LC and payables" style={{ marginTop: 14 }}>
        <div className="modules">
          <Mod href="/accounts/payments" icon="money">Payables & payment plan</Mod>
          <Mod href="/accounts/banking" icon="money">Banking (BG / LC / BOE)</Mod>
          <Mod href="/accounts/lc-bg" icon="invoice">LC / BG documents</Mod>
          <Mod href="/accounts/cashflow" icon="review">13-week cash flow</Mod>
          <Mod href="/accounts/bill-match" icon="galv">Galvaniser / job-work bills</Mod>
          <Mod href="/accounts/statutory-checks" icon="rules">GST / TDS, ITC-04</Mod>
          <Mod href="/finance" icon="review">Profit per order</Mod>
          <Mod href="/finance/tally" icon="tc">Tally data</Mod>
        </div>
        <p className="small muted" style={{ margin: '8px 0 0' }}>Accounts has its own login and sees money; Production never sees rates or values.</p>
      </Card>
    </Screen>
  );
}
