import Link from 'next/link';
import { Card, Chip, Tile, RuleTag, type Status } from '@/components/hub/ui';
import { FilterHead } from '@/components/hub/FilterHead';
import { filterHref } from '@/lib/ui/drillFilter';
import { LASER_PURCHASE_HREF } from '@/lib/legacy/laserPurchase';
import { GAP_CATS, GRN_VERDICT_LABEL, fmtRs, gapCatLabel, type GapCat, type GrnVerdict } from '@/lib/legacy/laserPriceGap';
import type { GrnCheckData, PriceGapData } from '@/modules/legacy/server/laserPriceGap';

// Rule 63 (Puja 21-12-2026): sub-tabs of Sales › Project purchase history (Laser) – ?view=gap / ?view=grn.

const n0 = (x: number | null | undefined, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : x.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
const kgTxt = (kg: number | null | undefined) => (kg === null || kg === undefined ? '–' : Math.abs(kg) >= 1000 ? `${n0(kg / 1000, 2)} MT` : `${n0(kg)} kg`);
const th = 'whitespace-nowrap px-2 py-1 font-semibold text-slate-700';
const td = 'whitespace-nowrap px-2 py-1 text-slate-700';
const tdr = `${td} text-right tabular-nums`;

export function PriceGapView({ d, snap, asOf, cat, who }: { d: PriceGapData; snap: number | null; asOf: string; cat: GapCat | null; who: 'market' | 'ceebuild' | 'all' }) {
  const href = (extra: Record<string, string | number | null>, anchor: string | null = 'gap-rows') => filterHref(LASER_PURCHASE_HREF, { snap, view: 'gap', ...extra }, anchor);
  const totalMarket = d.totals.reduce((s, t) => s + t.marketValueRs, 0);
  const totalGap = d.totals.reduce((s, t) => s + t.gapRs, 0);
  const list = d.lines
    .filter((l) => (!cat || l.cat === cat) && (who === 'all' || (who === 'market' ? l.market : !l.market)))
    .sort((a, b) => (b.gapRs ?? -Infinity) - (a.gapRs ?? -Infinity) || (b.valueCr ?? 0) - (a.valueCr ?? 0));
  const listValue = list.reduce((s, l) => s + (l.valueCr ?? 0) * 1e7, 0);
  const tileOf = cat ? d.totals.find((t) => t.cat === cat) : null;
  const tileValue = who === 'market' ? (tileOf ? tileOf.marketValueRs : totalMarket) : null;
  const listGap = list.reduce((s, l) => s + (l.gapRs ?? 0), 0);
  return (
    <>
      <p className="mb-2 text-xs text-slate-600">
        Target items (Puja 21-12-2026): {GAP_CATS.map((c) => c.label).join(', ')}. Laser PO lines of these items that are <b>not</b> a Ceebuild order = bought from the market. Laser&apos;s rate = ORDER VALUE ÷ NET ORD QTY in the PO unit
        (tab “{d.tab === 'bal-mc' ? 'Bal MC vs contract' : 'PO detail'}”; a line repeated with the unit blank is counted once). Our cost = Ceebuild&apos;s latest applied costing of the same item type (cost ÷ billed kg, or ÷ sets); an item type with no costing takes its latest approved drawing (Approved Drawing Library) costed for one set today at Costing Master rates, ex-works;
        neither = “No Ceebuild costing yet”, never an estimate. Gap = Laser&apos;s rate − our cost, × qty. <RuleTag n={63} />
      </p>
      <div className="tiles">
        <Tile label="Market purchases – target items" value={fmtRs(totalMarket)} href={href({ who: 'market' })} src="Laser POs not mapped to a Ceebuild order" info="Order value of the target-item PO lines bought from other vendors; opens the lines (list total = tile)." asOf={asOf}>
          <span className="text-[10px] text-slate-500">gap {fmtRs(totalGap)}</span>
        </Tile>
        {d.totals.map((t) => (
          <Tile key={t.cat} label={t.label} value={fmtRs(t.marketValueRs)} href={href({ cat: t.cat, who: 'market' })} src={`${t.marketLines} market lines · ${t.marketPos} POs`} info={`Market purchases of ${t.label}: ${t.marketLines} lines, ${t.marketPos} POs. Gap over ${t.compared} compared lines: ${fmtRs(t.gapRs)}.`} asOf={asOf}>
            <span className={`text-[10px] ${t.gapRs > 0 ? 'text-emerald-700' : 'text-slate-500'}`}>{t.compared ? `gap ${fmtRs(t.gapRs)}` : t.cost ? 'not comparable' : 'no costing yet'}</span>
          </Tile>
        ))}
      </div>

      <Card title="Target items – market price vs our cost" style={{ marginTop: 8 }}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-left">
                <th className={th}>Item</th>
                <th className={`${th} text-right`}>Market lines / POs</th>
                <th className={`${th} text-right`}>Market value</th>
                <th className={`${th} text-right`}>Market kg</th>
                <th className={`${th} text-right`}>Market Rs/kg</th>
                <th className={`${th} text-right`}>From Ceebuild (value)</th>
                <th className={`${th} text-right`}>Ceebuild Rs/kg</th>
                <th className={th}>Our cost</th>
                <th className={`${th} text-right`}>Gap (compared lines)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.totals.map((t) => (
                <tr key={t.cat}>
                  <td className={td}>
                    <Link className="lnk" href={href({ cat: t.cat, who: 'market' })}>
                      {t.label}
                    </Link>
                  </td>
                  <td className={tdr}>
                    {n0(t.marketLines)} / {n0(t.marketPos)}
                  </td>
                  <td className={tdr}>{fmtRs(t.marketValueRs)}</td>
                  <td className={tdr}>{t.marketKg ? kgTxt(t.marketKg) : '–'}</td>
                  <td className={tdr}>{n0(t.marketRatePerKg, 2)}</td>
                  <td className={tdr}>
                    {t.ceebuildLines ? (
                      <Link className="lnk" href={href({ cat: t.cat, who: 'ceebuild' })}>
                        {fmtRs(t.ceebuildValueRs)}
                      </Link>
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className={tdr}>{n0(t.ceebuildRatePerKg, 2)}</td>
                  <td className={td} title={t.cost?.source}>
                    {t.cost ? (
                      <>
                        {t.cost.perKg !== null ? `Rs ${n0(t.cost.perKg, 2)}/kg` : ''}
                        {t.cost.perKg !== null && t.cost.perUnit !== null ? ' · ' : ''}
                        {t.cost.perUnit !== null ? `Rs ${n0(t.cost.perUnit)}/set${t.cost.kgPerUnit ? ` (${n0(t.cost.kgPerUnit, 1)} kg)` : ''}` : ''}
                        <span className="block max-w-[260px] truncate text-[10px] text-slate-500">{t.cost.source}</span>
                      </>
                    ) : (
                      <><Chip s="amber">No Ceebuild costing yet</Chip><span className="block text-[10px] text-slate-500">add its approved drawing to the library</span></>
                    )}
                  </td>
                  <td className={`${tdr} ${t.gapRs > 0 ? 'font-semibold text-emerald-700' : ''}`}>{t.compared ? `${fmtRs(t.gapRs)} (${t.compared})` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d.skipped.length > 0 && (
          <p className="mt-1 text-[11px] text-amber-700">
            Approved drawings not costed: {d.skipped.map((x) => `${x.drawingNo} (${x.itemType}) – ${x.why}`).join('; ')}.
          </p>
        )}
        <p className="mt-1 text-[11px] text-slate-500">Gap above 0 = Laser paid the market more than it costs us to make – order these from Ceebuild. A per-set comparison assumes the same size of set: check the item name against our costing&apos;s kg / set.</p>
      </Card>

      <div className="mt-3 flex flex-wrap items-center gap-1 text-xs">
        {(['market', 'ceebuild', 'all'] as const).map((w) => (
          <Link key={w} href={href({ cat, who: w })} className={`rounded-full border px-3 py-1 ${w === who ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>
            {w === 'market' ? 'Bought from market' : w === 'ceebuild' ? 'Supplied by Ceebuild' : 'All lines'}
          </Link>
        ))}
        <span className="mx-1 text-slate-400">|</span>
        <Link href={href({ who })} className={`rounded-full border px-3 py-1 ${!cat ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>
          All items
        </Link>
        {GAP_CATS.map((c) => (
          <Link key={c.key} href={href({ cat: c.key, who })} className={`rounded-full border px-3 py-1 ${cat === c.key ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>
            {c.label}
          </Link>
        ))}
      </div>
      <div className="mt-2">
        <FilterHead
          id="gap-rows"
          back={href({}, null)}
          tile={cat ? gapCatLabel(cat) : 'Market purchases – target items'}
          figure={fmtRs(listValue)}
          n={list.length}
          noun={['PO line', 'PO lines']}
          filter={`${who === 'market' ? 'bought from the market' : who === 'ceebuild' ? 'supplied by Ceebuild' : 'all vendors'} · gap ${fmtRs(listGap)} · biggest gap first`}
          check={tileValue !== null ? { tile: tileValue, list: listValue, tol: 1, fmt: (x) => fmtRs(x) } : null}
          why0="no Laser PO line of this item in the snapshot."
        />
      </div>
      <Card style={{ marginTop: 8 }}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-left">
                <th className={th}>Laser PO (VRNO)</th>
                <th className={th}>Item</th>
                <th className={th}>Target</th>
                <th className={`${th} text-right`}>Qty</th>
                <th className={th}>Unit</th>
                <th className={`${th} text-right`}>Value</th>
                <th className={`${th} text-right`}>Laser rate</th>
                <th className={`${th} text-right`}>Our cost</th>
                <th className={`${th} text-right`}>Gap / unit</th>
                <th className={`${th} text-right`}>Gap %</th>
                <th className={`${th} text-right`}>Gap Rs</th>
                <th className={th}>Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((l, i) => (
                <tr key={`${l.vrno}-${l.itemCode}-${i}`}>
                  <td className={td}>
                    {l.orderId ? (
                      <span className="flex items-center gap-1">
                        <Link className="lnk font-semibold" href={`/orders/${l.orderId}`}>
                          {l.vrno}
                        </Link>
                        <Chip s="green">Ceebuild</Chip>
                      </span>
                    ) : (
                      l.vrno
                    )}
                  </td>
                  <td className="max-w-[320px] px-2 py-1 text-slate-700" title={l.itemCode ?? ''}>
                    {l.itemName}
                  </td>
                  <td className={td}>{gapCatLabel(l.cat)}</td>
                  <td className={tdr}>{n0(l.qty, 2)}</td>
                  <td className={td}>{l.unit.label}</td>
                  <td className={tdr}>{fmtRs((l.valueCr ?? 0) * 1e7)}</td>
                  <td className={tdr}>{l.rate !== null ? `${n0(l.rate, 2)}${l.ratePerKg !== null && l.unit.toKg !== 1 ? ` (${n0(l.ratePerKg, 2)}/kg)` : ''}` : '–'}</td>
                  <td className={tdr}>{n0(l.ourRate, 2)}</td>
                  <td className={`${tdr} ${(l.gapPerUnit ?? 0) > 0 ? 'text-emerald-700' : (l.gapPerUnit ?? 0) < 0 ? 'text-rose-700' : ''}`}>{n0(l.gapPerUnit, 2)}</td>
                  <td className={tdr}>{l.gapPct !== null ? `${n0(l.gapPct, 1)} %` : '–'}</td>
                  <td className={`${tdr} font-semibold`}>{l.gapRs !== null ? fmtRs(l.gapRs) : '–'}</td>
                  <td className="px-2 py-1 text-[11px] text-slate-500">{l.why}</td>
                </tr>
              ))}
            </tbody>
            {list.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
                  <td className="px-2 py-1" colSpan={5}>
                    Total {n0(list.length)} lines
                  </td>
                  <td className={tdr}>{fmtRs(listValue)}</td>
                  <td colSpan={4} />
                  <td className={tdr}>{fmtRs(listGap)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {!list.length && <p className="px-2 py-3 text-xs text-slate-500">No line.</p>}
      </Card>
    </>
  );
}

const VERDICT_TONE: Record<GrnVerdict, Status> = { OK: 'green', GRN_SHORT: 'amber', GRN_EXCESS: 'red', NOT_SENT: 'grey', NO_GRN_DATA: 'grey', NOT_KG: 'grey' };

export function GrnCheckView({ d, snap, asOf, v }: { d: GrnCheckData; snap: number | null; asOf: string; v: GrnVerdict | null }) {
  const href = (extra: Record<string, string | number | null>, anchor: string | null = 'grn-rows') => filterHref(LASER_PURCHASE_HREF, { snap, view: 'grn', ...extra }, anchor);
  const count = (x: GrnVerdict) => d.orders.filter((o) => o.verdict === x).length;
  const list = v ? d.orders.filter((o) => o.verdict === v) : d.orders;
  const verdicts = Object.keys(GRN_VERDICT_LABEL) as GrnVerdict[];
  return (
    <>
      <p className="mb-2 text-xs text-slate-600">
        Laser POs that are Ceebuild orders: Laser&apos;s DI and GRN qty (tab “PO detail”, else “Pending GRN vs DI” for lines PO detail lacks – PO detail holds at most 998 rows) against what we sent = the order&apos;s dispatched kg (higher of app
        dispatches and Tally sales + dispatches before Tally). Compared in kg only (KG / MT lines); tolerance {d.tolPct} % (recon settings). <RuleTag n={63} />
      </p>
      <div className="tiles">
        <Tile label="Ceebuild POs in Power BI" value={n0(d.orders.length)} href={href({})} src="PO detail + Pending GRN vs DI" asOf={asOf} info="Laser POs mapped to one Ceebuild order that have a line in PO detail or Pending GRN vs DI." />
        {verdicts.map((x) => (
          <Tile key={x} label={GRN_VERDICT_LABEL[x]} value={n0(count(x))} href={href({ v: x })} src="GRN check" asOf={asOf} info={`Orders with verdict “${GRN_VERDICT_LABEL[x]}”.`} />
        ))}
      </div>
      <div className="mt-3">
        <FilterHead id="grn-rows" back={href({}, null)} tile={v ? GRN_VERDICT_LABEL[v] : 'Ceebuild POs in Power BI'} n={list.length} noun={['order', 'orders']} filter="biggest difference first" check={{ tile: v ? count(v) : d.orders.length, list: list.length }} why0="no Ceebuild order with this result." />
      </div>
      <Card style={{ marginTop: 8 }}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-left">
                <th className={th}>Order (Laser PO)</th>
                <th className={`${th} text-right`}>Laser lines (kg / other)</th>
                <th className={`${th} text-right`}>Laser DI</th>
                <th className={`${th} text-right`}>Laser GRN</th>
                <th className={`${th} text-right`}>We sent</th>
                <th className={`${th} text-right`}>Tally invoiced</th>
                <th className={`${th} text-right`}>App dispatches</th>
                <th className={`${th} text-right`}>GRN − sent</th>
                <th className={th}>Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((o) => (
                <tr key={o.orderId}>
                  <td className={td}>
                    <Link className="lnk font-semibold" href={`/orders/${o.orderId}`}>
                      {o.po}
                    </Link>
                    <span className="block text-[10px] text-slate-400">{[...new Set(o.lines.map((l) => l.from))].join(' + ') || '–'}</span>
                  </td>
                  <td className={tdr}>
                    {n0(o.lines.length - o.otherUnitLines)} / {n0(o.otherUnitLines)}
                  </td>
                  <td className={tdr}>{kgTxt(o.diKg)}</td>
                  <td className={tdr}>{kgTxt(o.grnKg)}</td>
                  <td className={tdr}>{kgTxt(o.sentKg)}</td>
                  <td className={tdr}>{kgTxt(o.tallyKg)}</td>
                  <td className={tdr}>{kgTxt(o.appKg)}</td>
                  <td className={`${tdr} ${o.verdict === 'GRN_EXCESS' ? 'text-rose-700' : o.verdict === 'GRN_SHORT' ? 'text-amber-700' : ''}`}>
                    {o.diffKg !== null ? `${kgTxt(o.diffKg)}${o.diffPct !== null ? ` (${n0(o.diffPct, 1)} %)` : ''}` : '–'}
                  </td>
                  <td className={td}>
                    <Chip s={VERDICT_TONE[o.verdict]}>{GRN_VERDICT_LABEL[o.verdict]}</Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!list.length && <p className="px-2 py-3 text-xs text-slate-500">No order.</p>}
      </Card>
    </>
  );
}
