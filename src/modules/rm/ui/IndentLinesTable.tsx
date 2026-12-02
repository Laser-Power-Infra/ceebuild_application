'use client';

import { useCallback, useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { VendorPicker } from '@/modules/vendor/ui/VendorPicker';

const RM_TYPES = ['RM_SUPPLIER', 'BOUGHT_OUT'];
import { fmtNum } from '@/components/ServerTable';
import { MoreList } from '@/components/MoreList';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { setIndentLinesOrderedAction } from '@/app/actions/rm';
import { FULL_LENGTH_MM, LENGTH_TYPE_LABEL, fullLengthFlag, ORDERED_TO_KINDS, ORDERED_TO_KIND_LABEL, ORDER_STATUS_LABEL, itemOfMark, lengthTypeOf, type OrderedToKind } from '@/lib/planning/indentView';
import type { IndentDetail, IndentLineView } from '../columns';
import { Badge, LINE_TYPE_LABEL } from './parts';
import { FilterTable, type FtCol, type FtToggle } from './FilterTable';
import { ORDER_STATUS_TONE } from './IndentSummary';

const FLAG_LABEL: Record<IndentLineView['supplyFlag'], string> = { OK: '', SHORT: 'short', EXCESS: 'excess', NOT_ON_INDENT: '' };

/** Indent lines with "Ordered to", sort / filter / Excel, bulk "Ordered to" for Admin / purchase. */
export function IndentLinesTable({ ind, canOrder, onSaved }: { ind: IndentDetail; canOrder: boolean; onSaved: () => void }) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState(false);
  const money = ind.money;
  const ruleOn = ind.rule.stepMm > 0 || ind.rule.maxBarMm > 0;
  const order = `${ind.order.poNumber}${ind.order.client ? ` · ${ind.order.client}` : ''}`;
  const items = (l: IndentLineView) => [...new Set(l.marks.map(itemOfMark))];

  const cols: FtCol<IndentLineView>[] = [
    { key: 'section', label: 'Section', value: (l) => l.sectionLabel, filter: 'select' },
    { key: 'order', label: 'Order / client', value: () => order, filter: 'select', exportOnly: true },
    { key: 'barLengthMm', label: 'Bar length (mm)', value: (l) => l.barLengthMm, align: 'right', filter: 'range' },
    { key: 'source', label: 'Source', value: (l) => (l.ordered.kind === 'STOCK' ? 'Store stock' : LENGTH_TYPE_LABEL[lengthTypeOf(l.lineType, l.barLengthMm)]), filter: 'select' },
    { key: 'type', label: 'Type', value: (l) => LINE_TYPE_LABEL[l.lineType] },
    {
      key: 'item',
      label: 'Item',
      value: (l) => items(l).join(', ') || null,
      values: items,
      filter: 'select',
      render: (l) => {
        const it = items(l);
        return <span className="text-xs">{it.length ? <MoreList items={it} limit={2} /> : '–'}</span>;
      },
    },
    { key: 'marks', label: 'Marks', value: (l) => l.marks.join(', ') || l.forMark, exportOnly: true },
    { key: 'piecesPerBar', label: 'Pcs / bar', value: (l) => l.piecesPerBar, align: 'right' },
    { key: 'totalBars', label: 'Bars', value: (l) => l.bars + l.bufferBars, align: 'right', total: true },
    { key: 'kgPerM', label: 'kg/m', value: (l) => l.kgPerM, align: 'right', decimals: 3, exportOnly: true },
    { key: 'mt', label: 'MT', value: (l) => l.wtKg / 1000, align: 'right', total: true, decimals: 3 },
    { key: 'orderedTo', label: 'Ordered to', value: (l) => l.orderedToLabel, render: (l) => <span className="text-xs">{l.orderedToLabel}</span> },
    { key: 'supplier', label: 'Supplier', value: (l) => l.supplier, filter: 'select', exportOnly: true },
    { key: 'kind', label: 'Ordered to (kind)', value: (l) => ORDERED_TO_KIND_LABEL[l.ordered.kind], filter: 'select', exportOnly: true },
    { key: 'orderRef', label: 'Order ref', value: (l) => l.ordered.ref },
    { key: 'orderDate', label: 'Order date', value: (l) => l.ordered.date },
    { key: 'orderRev', label: 'Indent rev', value: (l) => l.ordered.rev },
    ...(money
      ? ([
          { key: 'orderRate', label: 'Rate (₹/kg)', value: (l) => l.ordered.rate, align: 'right', decimals: 2 },
          { key: 'orderValue', label: 'Ordered value (₹)', value: (l) => l.orderValue, align: 'right', total: true },
        ] as FtCol<IndentLineView>[])
      : []),
    { key: 'orderedBars', label: 'Ordered bars', value: (l) => (l.ordered.kind === 'NOT_ORDERED' ? null : l.orderedBars), align: 'right', total: true },
    { key: 'orderedPcs', label: 'Ordered pcs', value: (l) => (l.ordered.kind === 'NOT_ORDERED' || !l.piecesPerBar ? null : l.orderedBars * l.piecesPerBar), align: 'right', exportOnly: true },
    { key: 'orderedMt', label: 'Ordered MT', value: (l) => (l.ordered.kind === 'NOT_ORDERED' ? null : l.orderedKg / 1000), align: 'right', total: true, decimals: 3 },
    {
      key: 'status',
      label: 'Status',
      value: (l) => ORDER_STATUS_LABEL[l.status],
      filter: 'select',
      render: (l) => <Badge tone={ORDER_STATUS_TONE[l.status]}>{ORDER_STATUS_LABEL[l.status]}</Badge>,
    },
    {
      key: 'received',
      label: 'Received bars',
      value: (l) => l.receivedBars,
      align: 'right',
      total: true,
      render: (l) => (
        <span className={l.supplyFlag === 'EXCESS' ? 'font-semibold text-amber-700' : l.supplyFlag === 'SHORT' ? 'text-rose-700' : ''}>
          {l.receivedBars ? `${fmtNum(l.receivedBars, 0)} / ${fmtNum(l.orderedBars, 0)}` : '–'}
          {FLAG_LABEL[l.supplyFlag] && <span className="ml-1 text-[11px]">({FLAG_LABEL[l.supplyFlag]})</span>}
        </span>
      ),
    },
    ...(money ? ([{ key: 'receivedValue', label: 'Received value (₹, weighment)', value: (l) => l.receivedValue, align: 'right', total: true, exportOnly: true }] as FtCol<IndentLineView>[]) : []),
    ...(ruleOn
      ? ([
          {
            key: 'supplierLength',
            label: 'Supplier length (mm)',
            value: (l) => l.supplierLengthMm,
            align: 'right',
            render: (l) => (
              <span className={l.overMax ? 'font-semibold text-rose-700' : l.fullLength ? 'font-semibold text-indigo-700' : l.supplierLengthMm !== l.barLengthMm ? 'text-amber-700' : ''}>
                {fmtNum(l.supplierLengthMm, 0)}
                {l.overMax && <span className="block text-[11px]">longer than the max bar: re-plan</span>}
                {l.fullLength && <span className="block text-[11px]">{fullLengthFlag(ind.rule.maxBarMm)}</span>}
              </span>
            ),
          },
        ] as FtCol<IndentLineView>[])
      : []),
  ];
  const toggles: FtToggle<IndentLineView>[] = [
    { key: 'full', label: `Full length (> ${(ind.rule.maxBarMm || FULL_LENGTH_MM) / 1000} m)`, test: (l) => l.fullLength || l.barLengthMm > (ind.rule.maxBarMm || FULL_LENGTH_MM) },
    { key: 'notOrdered', label: 'Not yet ordered', test: (l) => l.status === 'NOT_ORDERED' },
    { key: 'held', label: 'Held – below 2 MT', test: (l) => l.ordered.kind === 'HELD' },
    ...(ruleOn ? [{ key: 'overMax', label: 'Over max bar (re-plan)', test: (l: IndentLineView) => l.overMax }] : []),
  ];

  const held = ind.lines.filter((l) => l.ordered.kind === 'HELD');
  return (
    <div className="flex flex-col gap-2">
      {held.length > 0 && (
        <div className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
          Purchase split (rev 4 §5): {held.length} line{held.length === 1 ? '' : 's'} ({[...new Set(held.map((l) => l.sectionLabel))].join(', ')}) held – section below 2 MT. They go to local purchase (Pandeyji) when the section&apos;s cumulative requirement crosses 2 MT on a later indent.
        </div>
      )}
      {canOrder && ind.status !== 'CANCELLED' && (
        <div className="flex items-center gap-2 text-xs">
          <Button size="sm" disabled={selected.size === 0} onClick={() => setEditing(true)}>
            <ShoppingCart /> Ordered to… ({selected.size})
          </Button>
          <span className="text-slate-500">Tick lines, then set supplier / local purchase / from stock, order ref, date{money ? ', rate' : ''} and indent revision.</span>
        </div>
      )}
      <FilterTable
        rows={ind.lines}
        cols={cols}
        toggles={toggles}
        rowKey={(l) => l.id}
        fileName={`${ind.indentNo}-lines-INTERNAL`}
        select={canOrder && ind.status !== 'CANCELLED' ? { selected, onChange: setSelected, id: (l) => l.id } : undefined}
        expand={(l) => (
          <div className="text-xs text-slate-700">
            <div>
              <strong>Marks:</strong> {l.marks.join(', ') || l.forMark || '–'}
            </div>
            {l.orderedByName && (
              <div className="mt-1 text-slate-500">
                Ordered-to set by {l.orderedByName} {l.orderedAt ? `on ${new Date(l.orderedAt).toLocaleString('en-IN')}` : ''}
              </div>
            )}
          </div>
        )}
      />
      {editing && (
        <OrderedToModal
          lines={ind.lines.filter((l) => selected.has(l.id))}
          money={money}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSelected(new Set());
            onSaved();
          }}
        />
      )}
    </div>
  );
}

function OrderedToModal({ lines, money, onClose, onSaved }: { lines: IndentLineView[]; money: boolean; onClose: () => void; onSaved: () => void }) {
  const first = lines[0]?.ordered;
  const [f, setF] = useState({
    kind: (first?.kind ?? 'SUPPLIER') as OrderedToKind,
    name: first?.name ?? '',
    ref: first?.ref ?? '',
    date: first?.date ?? new Date().toISOString().slice(0, 10),
    rate: first?.rate !== null && first?.rate !== undefined ? String(first.rate) : '',
    bars: '',
    rev: first?.rev ?? '',
    note: first?.note ?? '',
    deliveryDate: lines[0]?.deliveryDate ?? '',
  });
  const [vendorId, setVendorId] = useState<number | null>(lines[0]?.vendorId ?? null);
  const pickVendor = useCallback((id: number | null) => setVendorId(id), []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const named = f.kind === 'SUPPLIER' || f.kind === 'QUOTE_AWAITED' || f.kind === 'LOCAL_PURCHASE';
  const detail = f.kind !== 'NOT_ORDERED';
  return (
    <Modal title={`Ordered to – ${lines.length} line${lines.length === 1 ? '' : 's'}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          const r = await setIndentLinesOrderedAction(
            lines.map((l) => l.id),
            { ...f, vendorId, rate: money ? f.rate : '', bars: lines.length === 1 ? f.bars : '' },
          );
          setBusy(false);
          if (!r.success) return setError(r.error);
          onSaved();
        }}
      >
        <div className="text-xs text-slate-600">
          <MoreList items={lines.map((l) => `${l.sectionLabel} ${l.barLengthMm} mm × ${l.bars + l.bufferBars}`)} limit={6} sep="; " />
        </div>
        <div>
          <label className={labelCls} htmlFor="ot-kind">
            Ordered to
          </label>
          <select id="ot-kind" className={fieldCls} value={f.kind} onChange={(e) => set('kind', e.target.value)}>
            {ORDERED_TO_KINDS.map((k) => (
              <option key={k} value={k}>
                {ORDERED_TO_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        {named && f.kind !== 'LOCAL_PURCHASE' && (
          <div>
            <label className={labelCls} htmlFor="ot-vendor">
              Supplier (vendor master – score shown)
            </label>
            <VendorPicker id="ot-vendor" required types={RM_TYPES} value={vendorId} hint={first?.name} onChange={pickVendor} />
          </div>
        )}
        {f.kind === 'LOCAL_PURCHASE' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="ot-name">
                Bought by (purchase)
              </label>
              <input id="ot-name" className={fieldCls} value={f.name} maxLength={120} placeholder="Avirup" onChange={(e) => set('name', e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ot-vendor">
                From vendor (optional)
              </label>
              <VendorPicker id="ot-vendor" types={RM_TYPES} value={vendorId} onChange={pickVendor} />
            </div>
          </div>
        )}
        {detail && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="ot-ref">
                Supplier order ref
              </label>
              <input id="ot-ref" className={fieldCls} value={f.ref} maxLength={100} onChange={(e) => set('ref', e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ot-date">
                Order date
              </label>
              <input id="ot-date" type="date" className={fieldCls} value={f.date} onChange={(e) => set('date', e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ot-rev">
                Indent revision
              </label>
              <input id="ot-rev" className={fieldCls} value={f.rev} maxLength={40} placeholder="Rev 7" onChange={(e) => set('rev', e.target.value)} />
            </div>
            {money && f.kind !== 'STOCK' && (
              <div>
                <label className={labelCls} htmlFor="ot-rate">
                  Rate (₹/kg, excl. GST)
                </label>
                <input id="ot-rate" inputMode="decimal" className={fieldCls} value={f.rate} placeholder="blank = awaited" onChange={(e) => set('rate', e.target.value)} />
              </div>
            )}
            {lines.length === 1 && (
              <div>
                <label className={labelCls} htmlFor="ot-bars">
                  Ordered bars
                </label>
                <input id="ot-bars" inputMode="numeric" className={fieldCls} value={f.bars} placeholder={String(lines[0].bars + lines[0].bufferBars)} onChange={(e) => set('bars', e.target.value)} />
              </div>
            )}
            <div>
              <label className={labelCls} htmlFor="ot-dd">
                Delivery date (schedule)
              </label>
              <input id="ot-dd" type="date" className={fieldCls} value={f.deliveryDate} onChange={(e) => set('deliveryDate', e.target.value)} />
            </div>
            <div className="col-span-2">
              <label className={labelCls} htmlFor="ot-note">
                Note
              </label>
              <input id="ot-note" className={fieldCls} value={f.note} maxLength={200} placeholder="awaiting confirmation / rate awaited" onChange={(e) => set('note', e.target.value)} />
            </div>
          </div>
        )}
        {!money && <p className="text-xs text-slate-500">Rates are kept as they are (not visible to your role).</p>}
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" type="button" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
