'use client';

import { useState } from 'react';
import { BomChip } from '@/components/BomChip';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { fieldCls } from '@/components/Modal';
import { Card } from '@/modules/rm/ui/parts';
import { QaComplianceTab } from '@/modules/qa/ui/QaComplianceTab';
import { NcrRegister } from '@/modules/qa/ui/NcrRegister';
import { StatusPill, TemplateBreadcrumb, TemplateHeader, TemplateTable, TemplateTiles } from '@/components/ui/templateF';
import { screenOf } from '@/lib/ui/factoryScreens';
import { fmtKg } from '@/lib/ui/templateF';
import { drillHref } from '@/lib/ui/drill';
import type { QcOverview } from '../server/qc';
import { QcEmailButton } from '@/modules/tmpl/ui/QcEmailButton';
import { worksOrderNo } from '@/lib/orders/worksOrder';

const SCREEN = screenOf('SAT-04');
const TILE_LABEL: Record<string, string> = { due: 'Checks due', done: 'Checks done', ncr: 'NCRs open', flag: "Flags 'TO BE ARRANGED'" };

/**
 * QC tab of Satya's app (spec 7A; template SAT-04 /factory/qc): tiles (checks due / done, NCRs, TO BE ARRANGED
 * flags, lots awaiting 4.1, ready for inspection offer), order / item-wise summary of checks and internal tests,
 * RM lots with TC route and grade, prints (ITR, client ITC, F-13), actions; below, the order's compliance view
 * (flags lot-wise, hold points 4.1 / 7.1, fab-lot release, records) and the NCR register (F-10).
 * Rule 241 (Puja 11-12-2026): orders by their works order no. (WO-<id>) only – no client PO / party on the QC screen.
 */
export function QcPage({ role, orderId, orders, overview }: { role: string; orderId: number | null; orders: { id: number }[]; overview: QcOverview }) {
  const router = useRouter();
  const [tile, setTile] = useState<string | null>(null);
  const t = overview.tiles;
  const order = orders.find((o) => o.id === orderId) ?? null;
  const orderFlags = orderId ? (overview.flaggedOrders.find((f) => f.orderId === orderId)?.flags ?? 0) : 0;
  const printHref = (kind: string) => `/qc-print?kind=${kind}&order=${orderId}`;
  const btn = 'inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50';
  return (
    <div className="space-y-4">
      <TemplateHeader screen={SCREEN.id} title={SCREEN.title} help={SCREEN.help} sub="Order / project-wise and item / section-type-wise summary of checks and internal tests.">
        <select className={`${fieldCls} h-8 max-w-xs py-1`} value={orderId ?? ''} onChange={(e) => router.push(e.target.value ? `/factory/qc?order=${e.target.value}` : '/factory/qc')} aria-label="Order">
          <option value="">All orders</option>
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {worksOrderNo(o.id)}
            </option>
          ))}
        </select>
      </TemplateHeader>

      <div className="space-y-2">
        <TemplateTiles
          money={false}
          active={tile}
          onSelect={(k) => (k === 'awaiting41' || k === 'ready' ? undefined : setTile(k))}
          // Tile rule (Puja 06-12-2026): every tile opens exactly its records (shared list, Back returns here).
          hrefFor={Object.fromEntries(
            ([['due', 'qc-due'], ['done', 'qc-done'], ['ncr', 'qc-ncr'], ['flag', 'qc-flags'], ['awaiting41', 'qc-hold41'], ['ready', 'qc-ready']] as const).map(([k, key]) => [
              k,
              drillHref(key, orderId ? `/factory/qc?order=${orderId}` : '/factory/qc', { order: orderId }),
            ]),
          )}
          tiles={[
            { key: 'due', label: 'Checks due', count: t.checksDue, countLabel: 'check lines', tone: t.checksDue ? 'due' : 'ok' },
            { key: 'done', label: 'Checks done', count: t.checksDone, countLabel: 'check lines', tone: 'ok' },
            { key: 'ncr', label: 'NCRs open', count: t.ncrsOpen, tone: t.ncrsOpen ? 'blocked' : 'ok' },
            { key: 'flag', label: "Flags 'TO BE ARRANGED'", count: t.flags, tone: t.flags ? 'due' : 'ok' },
            { key: 'awaiting41', label: 'Lots awaiting 4.1 release', count: t.awaiting41, countLabel: 'order(s)', tone: t.awaiting41 ? 'due' : 'ok', sub: 'Release on the order compliance view' },
            { key: 'ready', label: 'Ready for inspection offer', count: t.readyOffer, countLabel: 'order(s)', kg: t.readyOfferKg || null, tone: 'info' },
          ]}
        />
        {tile && <TemplateBreadcrumb trail={[{ label: 'All checks', onClick: () => setTile(null) }, { label: TILE_LABEL[tile] ?? tile }]} onBack={() => setTile(null)} />}
      </div>

      <Card
        title={`Summary of checks${order ? ` – ${worksOrderNo(order.id)}` : ' – all orders'}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {orderId ? (
              <>
                <a className={btn} href={printHref('itr')} target="_blank" rel="noreferrer">Internal Test Report (PDF)</a>
                <a className={btn} href={printHref('itc')} target="_blank" rel="noreferrer">Client Internal TC (PDF)</a>
                <a className={btn} href={printHref('f13')} target="_blank" rel="noreferrer">F-13 inspection report (PDF)</a>
                <QcEmailButton orderId={orderId} className={btn} />
                <a href="#ncr" className={btn}>Raise NCR</a>
                <a href="#compliance" className={btn}>Release 4.1 (hold point)</a>
                {orderFlags > 0 ? (
                  <>
                    <span className="inline-flex h-8 cursor-not-allowed items-center rounded-lg border border-rose-300 bg-rose-50 px-2 text-xs font-semibold text-rose-800" title="Blocked while any TO BE ARRANGED flag is open">
                      Raise inspection call – blocked ({orderFlags} flag{orderFlags === 1 ? '' : 's'} open)
                    </span>
                    <a href="#compliance" className="inline-flex h-8 items-center text-xs font-semibold text-blue-700 underline">Close the flags →</a>
                  </>
                ) : (
                  <Link className={btn} href={`/orders/${orderId}?tab=dispatch`} title="QAP orders: only after the client approved the QAP">
                    Raise inspection call
                  </Link>
                )}
              </>
            ) : (
              <span className="text-xs text-slate-500">Pick an order for the prints (ITR, client ITC, F-13) and the actions.</span>
            )}
          </div>
        }
      >
        <TemplateTable
          exportName={`qc-summary${order ? `-${worksOrderNo(order.id)}` : ''}`}
          searchPlaceholder="Search order, item, check"
          tile={tile}
          empty="No sampling check lines for these orders (orders with a QAP only)."
          columns={[
            { key: 'order', label: 'Order' },
            { key: 'item', label: 'Item/section type', filter: false },
            { key: 'stage', label: 'Stage' },
            { key: 'required', label: 'Samples required', align: 'right' },
            { key: 'checked', label: 'Checked', align: 'right' },
            { key: 'pass', label: 'Pass', align: 'right' },
            { key: 'ncr', label: 'NCR', align: 'right' },
            { key: 'flag', label: 'Flag', align: 'right' },
          ]}
          rows={overview.summary.map((s) => ({
            id: s.key,
            values: { order: worksOrderNo(s.orderId), item: s.item, stage: s.stage, required: s.required, checked: s.checked, pass: s.pass, ncr: s.ncr, flag: s.flags },
            tags: [s.checked < s.required ? 'due' : 'done', ...(s.ncr ? ['ncr'] : []), ...(s.flags ? ['flag'] : [])],
            tone: s.ncr ? 'blocked' : s.checked < s.required ? 'due' : undefined,
            cells: {
              order: (
                <span className="flex flex-col items-start gap-0.5">
                  <Link className="font-semibold text-blue-700 hover:underline" href={`/factory/qc?order=${s.orderId}`}>{worksOrderNo(s.orderId)}</Link>
                  <BomChip orderId={s.orderId} />
                </span>
              ),
              checked: <span className={s.checked < s.required ? 'font-semibold text-amber-700' : 'text-emerald-700'}>{s.checked}</span>,
              ncr: s.ncr ? <StatusPill status="NCR open" tone="blocked">{s.ncr}</StatusPill> : '–',
              flag: s.flags ? <StatusPill status="to be arranged" tone="due">{s.flags}</StatusPill> : '–',
            },
          }))}
        />
      </Card>

      <Card title="RM lots – TC route and grade">
        <TemplateTable
          exportName={`qc-rm-lots${order ? `-${worksOrderNo(order.id)}` : ''}`}
          searchPlaceholder="Search lot, heat, status"
          empty="No RM lot received against these orders."
          columns={[
            { key: 'order', label: 'Order' },
            { key: 'lot', label: 'RM lot/heat', filter: false },
            { key: 'route', label: 'TC route (mill/ref mill/NABL)' },
            { key: 'grade', label: 'Grade A/B/C' },
            { key: 'chem', label: 'Chemical', filter: false },
            { key: 'mech', label: 'Mechanical', filter: false },
            { key: 'status', label: 'Status' },
          ]}
          rows={overview.lots.map((l) => ({
            id: l.key,
            values: { order: worksOrderNo(l.orderId), lot: `${l.lot}${l.heatNo ? ` · heat ${l.heatNo}` : ''}`, route: l.tcRoute, grade: l.grade, chem: l.chemical, mech: l.mechanical, status: l.status },
            cells: {
              grade: <StatusPill status={l.grade} tone={l.grade === 'A' ? 'ok' : l.grade === 'B' ? 'due' : 'blocked'} />,
              status: <StatusPill status={l.status} tone={l.status === 'Clear' ? 'ok' : l.status.startsWith('TO BE') || l.status === 'TC pending' ? 'due' : 'blocked'} />,
            },
          }))}
        />
        <p className="mt-1 text-[11px] text-slate-500">Heat flags are internal only – never printed on a client document. Mill TCs: <Link className="text-blue-700 underline" href="/quality/tc">Mill TCs (RM inward)</Link>.</p>
      </Card>

      <div className="flex flex-wrap gap-3 text-xs font-semibold">
        <Link className="text-blue-700 underline" href="/execution?view=quality">Stage / galv / inspection registers</Link>
        <Link className="text-blue-700 underline" href="/factory/galvanising">Galvanising lots</Link>
        <Link className="text-blue-700 underline" href="/quality/lab">Lab &amp; instruments (F-09)</Link>
        <Link className="text-blue-700 underline" href="/production/qa-checks">QA check lines</Link>
        <Link className="text-blue-700 underline" href="/factory/production">Plan stage inspection / post-galv checks</Link>
        <span className="text-slate-400">Ready kg for offer: {fmtKg(t.readyOfferKg)}</span>
      </div>

      {orderId ? (
        <div id="compliance">
          <QaComplianceTab orderId={orderId} role={role} />
        </div>
      ) : null}
      <div id="ncr">
        <Card title={`NCR register (F-10)${orderId ? ' – this order' : ' – all orders'}`}>
          <NcrRegister orderId={orderId ?? undefined} role={role} />
        </Card>
      </div>
    </div>
  );
}
