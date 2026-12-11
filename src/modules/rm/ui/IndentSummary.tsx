'use client';

import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { fmtNum } from '@/components/ServerTable';
import { LENGTH_TYPE_LABEL, ORDER_STATUS_LABEL, type IndentSummary, type LengthRow, type OrderStatus, type SupplierRule, fullLengthFlag } from '@/lib/planning/indentView';
import { Badge, Card, SimpleTable, type Tone } from './parts';
import { FilterTable, type FtCol } from './FilterTable';

const mt = (kg: number) => fmtNum(kg / 1000, 3);
const rs = (v: number | null) => (v === null ? '–' : `₹ ${fmtNum(v, 0)}`);
export const ORDER_STATUS_TONE: Record<OrderStatus, Tone> = { NOT_ORDERED: 'red', ORDERED: 'blue', PARTLY_RECEIVED: 'amber', RECEIVED: 'green', FROM_STOCK: 'slate' };
const STOCK_KIND_LABEL: Record<IndentSummary['stockUsed'][number]['kind'], string> = { FULL: 'Full bar', OFFCUT: 'Offcut', RECEIVED: 'Received bars', ALLOCATED: 'Approved allocation (pieces)' };

/**
 * First view of the RM indent (Puja 28-11): item-wise tonnage at the top (required / from stock / to
 * buy), then one block per section with every distinct length, its type, source, pcs / bars / MT,
 * pieces per bar, expected scrap, "Ordered to", and a drill-down to the order and BOM marks.
 */
export function IndentSummaryView({ summary, money, rule }: { summary: IndentSummary; money: boolean; rule: SupplierRule }) {
  const [section, setSection] = useState('');
  const [source, setSource] = useState<'' | 'NEW' | 'STOCK'>('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const blocks = useMemo(
    () =>
      summary.sections
        .filter((s) => !section || s.sectionKey === section)
        .map((s) => ({ ...s, rows: s.rows.filter((r) => !source || r.source === source) }))
        .filter((s) => s.rows.length),
    [summary, section, source],
  );
  const toggle = (k: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const itemCols: FtCol<IndentSummary['items'][number]>[] = [
    { key: 'section', label: 'Section', value: (r) => r.sectionLabel, filter: 'select' },
    { key: 'item', label: 'Item / drawing', value: (r) => r.item, filter: 'select' },
    { key: 'pcsCustom', label: 'Pcs custom length', value: (r) => r.pcsCustom, align: 'right', total: true },
    { key: 'perBar', label: 'Custom pcs / bar', value: (r) => r.customPerBar.join(', ') || null },
    { key: 'pcsStandard', label: 'Pcs standard length', value: (r) => r.pcsStandard, align: 'right', total: true },
    { key: 'pcsStock', label: 'Pcs from store stock', value: (r) => r.pcsStock, align: 'right', total: true },
    { key: 'netMt', label: 'MT required (pieces)', value: (r) => r.netKg / 1000, align: 'right', total: true, decimals: 3 },
    { key: 'stockMt', label: 'MT from stock', value: (r) => r.stockNetKg / 1000, align: 'right', total: true, decimals: 3 },
    { key: 'buyMt', label: 'MT to buy', value: (r) => r.buyNetKg / 1000, align: 'right', total: true, decimals: 3 },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Card title="Summary – MT required, from stock, to buy">
        <div className="grid gap-4 xl:grid-cols-2">
          <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Section-wise (bars)</h4>
            <SimpleTable
              head={['Section', 'MT required', 'MT from stock', 'MT to buy', 'Pieces MT']}
              align={['left', 'right', 'right', 'right', 'right']}
              rows={[
                ...summary.tonnage.map((t) => [t.sectionLabel, mt(t.requiredKg), mt(t.stockKg), mt(t.buyKg), mt(t.netKg)]),
                [<strong key="t">Total</strong>, <strong key="r">{mt(summary.totals.requiredKg)}</strong>, <strong key="s">{mt(summary.totals.stockKg)}</strong>, <strong key="b">{mt(summary.totals.buyKg)}</strong>, mt(summary.totals.netKg)],
              ]}
            />
          </div>
          <div className="flex flex-col gap-4">
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Ordered to (per supplier)</h4>
              <SimpleTable
                head={money ? ['Supplier', 'MT', 'Ordered value', 'MT without rate'] : ['Supplier', 'MT']}
                align={['left', 'right', 'right', 'right']}
                rows={summary.bySupplier.map((s) => (money ? [s.supplier, mt(s.kg), rs(s.value), s.rateMissingKg ? mt(s.rateMissingKg) : '–'] : [s.supplier, mt(s.kg)]))}
              />
            </div>
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Old stock used against the order: {mt(summary.stockUsedKg)} MT
              </h4>
              <SimpleTable
                head={['Stock line', 'Section', 'Length (mm)', 'Kind', 'Bars used', 'Pieces', 'kg']}
                align={['left', 'left', 'right', 'left', 'right', 'right', 'right']}
                empty="No store stock used."
                rows={summary.stockUsed.map((s) => [s.ref, s.sectionLabel, fmtNum(s.lengthMm, 0), STOCK_KIND_LABEL[s.kind], fmtNum(s.barsUsed, 0), fmtNum(s.pieces, 0), fmtNum(s.kg, 1)])}
              />
            </div>
          </div>
        </div>
        <h4 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Item-wise split (pieces: custom / standard / store stock)</h4>
        <FilterTable rows={summary.items} cols={itemCols} rowKey={(r) => `${r.sectionKey}|${r.item}`} fileName="indent-item-wise-INTERNAL" />
      </Card>

      <Card
        title="Section-wise lengths"
        actions={
          <div className="flex gap-2 text-xs">
            <select aria-label="Section" className="h-8 rounded border border-slate-300 px-1" value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">All sections</option>
              {summary.sections.map((s) => (
                <option key={s.sectionKey} value={s.sectionKey}>
                  {s.sectionLabel}
                </option>
              ))}
            </select>
            <select aria-label="Source" className="h-8 rounded border border-slate-300 px-1" value={source} onChange={(e) => setSource(e.target.value as '' | 'NEW' | 'STOCK')}>
              <option value="">New purchase + old stock</option>
              <option value="NEW">New purchase</option>
              <option value="STOCK">Old stock</option>
            </select>
          </div>
        }
      >
        {(rule.stepMm > 0 || rule.maxBarMm > 0) && (
          <p className="mb-3 text-xs text-slate-600">
            Supplier rule (Planning settings): {rule.stepMm > 0 ? `custom lengths in ${rule.stepMm} mm steps` : 'no length step'}
            {rule.maxBarMm > 0 ? `, bars up to ${fmtNum(rule.maxBarMm, 0)} mm` : ''}. &quot;Supplier length&quot; shows what to order; red = longer than the supplier delivers.
          </p>
        )}
        <div className="flex flex-col gap-4">
          {blocks.map((b) => (
            <div key={b.sectionKey} className="rounded-lg border border-slate-200">
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                <strong className="text-sm text-slate-900">{b.sectionLabel}</strong>
                <span>
                  {fmtNum(b.pcs, 0)} pcs · {fmtNum(b.bars, 0)} bars · <strong>{mt(b.kg)} MT</strong>
                </span>
                <span>new {mt(b.newKg)} MT</span>
                <span>old stock {mt(b.stockKg)} MT</span>
                <span>scrap {mt(b.scrapKg)} MT</span>
                {b.notOrderedKg > 0 && <Badge tone="red">not ordered {mt(b.notOrderedKg)} MT</Badge>}
                {money && b.orderValue > 0 && <span>ordered value {rs(b.orderValue)}</span>}
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="w-6" />
                      {['Bar length (mm)', 'Length type', 'Source', 'Pcs', 'Bars', 'MT', 'Pcs / bar', 'Scrap (kg)', 'Scrap %', 'Ordered to', 'Status', ...(money ? ['Value'] : []), ...(rule.stepMm > 0 || rule.maxBarMm > 0 ? ['Supplier length'] : [])].map((h) => (
                        <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r) => (
                      <Fragment key={r.key}>
                        <LengthTr r={r} money={money} rule={rule} open={open.has(r.key)} onToggle={() => toggle(r.key)} />
                        {open.has(r.key) && (
                          <tr className="bg-slate-50/60">
                            <td colSpan={14} className="px-8 py-2">
                              <SimpleTable
                                head={['Order', 'Item / drawing', 'BOM mark', 'Piece length (mm)', 'Pcs']}
                                align={['left', 'left', 'left', 'right', 'right']}
                                empty="No marks on these bars."
                                rows={r.marks.map((m) => [m.orderLabel, m.item, m.markNo, fmtNum(m.pieceLengthMm, 0), fmtNum(m.pcs, 0)])}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                    <tr className="border-t-2 border-slate-300 font-semibold">
                      <td />
                      <td className="px-3 py-2">Section total</td>
                      <td />
                      <td />
                      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(b.rows.reduce((a, r) => a + r.pcs, 0), 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(b.rows.reduce((a, r) => a + r.bars, 0), 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{mt(b.rows.reduce((a, r) => a + r.kg, 0))}</td>
                      <td />
                      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(b.rows.reduce((a, r) => a + r.scrapKg, 0), 1)}</td>
                      <td colSpan={5} />
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          {blocks.length === 0 && <p className="text-sm text-slate-600">Nothing to show.</p>}
        </div>
      </Card>
    </div>
  );
}

function LengthTr({ r, money, rule, open, onToggle }: { r: LengthRow; money: boolean; rule: SupplierRule; open: boolean; onToggle: () => void }) {
  return (
    <tr className="border-b border-slate-100 align-top">
      <td className="py-2 pl-2">
        <button type="button" aria-label={open ? 'Hide marks' : 'Show orders and marks'} className="text-slate-400 hover:text-slate-800" onClick={onToggle}>
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.barLengthMm, 0)}</td>
      <td className="px-3 py-2">{LENGTH_TYPE_LABEL[r.lengthType]}</td>
      <td className="px-3 py-2">{r.source === 'STOCK' ? <Badge tone="slate">Old stock</Badge> : <Badge tone="blue">New purchase</Badge>}</td>
      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.pcs, 0)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.bars, 0)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{mt(r.kg)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{r.piecesPerBar ?? '–'}</td>
      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.scrapKg, 1)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.scrapPct, 1)}%</td>
      <td className="px-3 py-2 text-xs">{r.orderedTo.join('; ')}</td>
      <td className="px-3 py-2">
        <span className="flex flex-wrap gap-1">
          {r.statuses.map((s) => (
            <Badge key={s} tone={ORDER_STATUS_TONE[s]}>
              {ORDER_STATUS_LABEL[s]}
            </Badge>
          ))}
        </span>
      </td>
      {money && <td className="px-3 py-2 text-right tabular-nums">{rs(r.orderValue)}</td>}
      {(rule.stepMm > 0 || rule.maxBarMm > 0) && (
        <td className={`px-3 py-2 text-right tabular-nums ${r.overMax ? 'font-semibold text-rose-700' : r.fullLength ? 'font-semibold text-indigo-700' : ''}`}>
          {r.supplierLengthMm === null ? '–' : fmtNum(r.supplierLengthMm, 0)}
          {r.overMax && <div className="text-[11px]">longer than {fmtNum(rule.maxBarMm, 0)} mm: re-plan</div>}
          {r.fullLength && <div className="text-[11px]">{fullLengthFlag(rule.maxBarMm)}</div>}
        </td>
      )}
    </tr>
  );
}
