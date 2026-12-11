'use client';

import { Pencil } from 'lucide-react';
import { fmtNum } from '@/components/ServerTable';
import { describePattern } from '@/lib/planning/cutting';
import { FULL_LENGTH_MM, itemOfMark } from '@/lib/planning/indentView';
import { DECISION_LABELS, LENGTH_STATUS_LABELS, type CuttingPlanView, type ReceiptLotView, type ReceiptView } from '../columns';
import { Badge, type Tone } from './parts';
import { FilterTable, type FtCol, type FtToggle } from './FilterTable';
import { DECISION_TONE } from './LotMappingPanel';
import { AllocatedTo, ReallocateButton } from './LotAllocation';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { EntryDeleteCell, useEntryDeleteStates } from '@/modules/stores/ui/EntryDelete';

const LEN_TONE: Record<string, Tone> = { OK: 'green', SHORT: 'red', OVER_TOL: 'amber' };
const MATCH_TONE: Record<string, Tone> = { OK: 'green', SHORT: 'amber', EXCESS: 'red', NOT_ON_INDENT: 'slate' };
const MATCH_LABEL: Record<string, string> = { OK: 'As ordered', SHORT: 'Short vs order', EXCESS: 'Excess vs order', NOT_ON_INDENT: 'Not on the indent' };

type LotRow = ReceiptLotView & { receipt: ReceiptView };
const lotKg = (l: LotRow, kgm: Record<string, number>) => l.wtKg ?? (l.measuredLengthMm / 1000) * l.nos * (kgm[l.sectionKey] ?? 0);

/** Every lot of every receipt: sort / filter / totals / Excel, matched against the supplier order. */
export function ReceiptLotsTable({
  receipts,
  kgm,
  canDecide,
  onEdit,
  orderLabel,
  canRealloc = false,
  factory = false,
  onChanged,
}: {
  receipts: ReceiptView[];
  kgm: Record<string, number>;
  canDecide: boolean;
  onEdit: (l: ReceiptLotView) => void;
  orderLabel: string;
  canRealloc?: boolean;
  /** Rule 241: Factory / QC login – other orders by works order no. (WO-29), never the PO. */
  factory?: boolean;
  onChanged?: () => void;
}) {
  const rows: LotRow[] = receipts.flatMap((r) => r.lots.map((l) => ({ ...l, receipt: r })));
  // Entry delete with Admin approval (Puja 07-12-2026): Request delete / Delete (Admin) per lot.
  const del = useEntryDeleteStates('RM_LOT', rows.map((l) => l.id));
  const cols: FtCol<LotRow>[] = [
    { key: 'receiptNo', label: 'Receipt', value: (l) => l.receipt.receiptNo, filter: 'select' },
    { key: 'date', label: 'Date', value: (l) => l.receipt.receiptDate },
    { key: 'order', label: 'Order / client', value: () => orderLabel, exportOnly: true },
    { key: 'supplier', label: 'Supplier', value: (l) => l.receipt.supplier, filter: 'select' },
    { key: 'indentNo', label: 'Against indent', value: (l) => l.receipt.indentNo, exportOnly: true },
    { key: 'section', label: 'Section', value: (l) => l.sectionLabel ?? l.sectionKey, filter: 'select' },
    { key: 'ordered', label: 'Ordered (mm)', value: (l) => l.orderedLengthMm, align: 'right', filter: 'range' },
    { key: 'measured', label: 'Measured (mm)', value: (l) => l.measuredLengthMm, align: 'right' },
    {
      key: 'diff',
      label: 'Diff',
      value: (l) => l.measuredLengthMm - l.orderedLengthMm,
      align: 'right',
      render: (l) => <span className={l.measuredLengthMm < l.orderedLengthMm ? 'font-semibold text-rose-700' : ''}>{`${l.measuredLengthMm - l.orderedLengthMm > 0 ? '+' : ''}${l.measuredLengthMm - l.orderedLengthMm}`}</span>,
    },
    { key: 'nos', label: 'Bars', value: (l) => l.nos, align: 'right', total: true },
    { key: 'mt', label: 'MT (standard)', value: (l) => lotKg(l, kgm) / 1000, align: 'right', total: true, decimals: 3 },
    // Weighbridge kg typed at receipt: information only, with its difference to the standard kg (Puja 06-12-2026).
    {
      key: 'weighed',
      label: 'Weighbridge kg (info)',
      value: (l) => l.weighedKg ?? null,
      align: 'right',
      render: (l) => {
        if (l.weighedKg == null) return <span className="text-slate-400">–</span>;
        const std = lotKg(l, kgm);
        const d = l.weighedKg - std;
        return <span title="Typed weighbridge figure – not used as the lot kg">{fmtNum(l.weighedKg, 0)}{std > 0 ? <span className="text-slate-500"> ({d >= 0 ? '+' : ''}{fmtNum(d, 0)} kg, {d >= 0 ? '+' : ''}{fmtNum((d / std) * 100, 1)} %)</span> : null}</span>;
      },
    },
    {
      key: 'heatNo',
      label: 'Heat no',
      value: (l) => l.heatNo,
      render: (l) => (
        <span>
          {l.heatNo ?? '–'}
          {l.nablFlag && <span className="ml-1 whitespace-nowrap rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">NABL TEST TO BE ARRANGED</span>}
        </span>
      ),
    },
    { key: 'length', label: 'Length', value: (l) => LENGTH_STATUS_LABELS[l.lengthStatus], filter: 'select', render: (l) => <Badge tone={LEN_TONE[l.lengthStatus]}>{LENGTH_STATUS_LABELS[l.lengthStatus]}</Badge> },
    {
      key: 'decision',
      label: 'Status',
      value: (l) => DECISION_LABELS[l.decision],
      filter: 'select',
      render: (l) => (
        <span className="flex flex-wrap items-center gap-1">
          <Badge tone={DECISION_TONE[l.decision]}>{DECISION_LABELS[l.decision]}</Badge>
          {l.debitNoteNo && <span className="text-xs text-slate-500">DN {l.debitNoteNo}</span>}
          {/* Why it waits (Puja 06-12-2026): "Pending – BOM draft (validate BOM)", vendor-hold remark … */}
          {(l.decision === 'PENDING' || l.decision === 'VENDOR_HOLD') && (l.overrideRemark || l.decisionReason) && (
            <span className="block max-w-xs text-[11px] text-amber-800" title={l.overrideRemark ?? l.decisionReason ?? ''}>
              {(l.decision === 'VENDOR_HOLD' ? (l.remarks ?? l.decisionReason) : l.decisionReason)?.split(':')[0]}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'allocated',
      label: 'Allocated to',
      value: (l) => (l.allocations ?? []).map((a) => `${a.orderId ? (factory ? worksOrderNo(a.orderId) : a.poNumber) : 'Free stock'}: ${a.bars} bars (${a.basis})`).join('; ') || null, // party-ok: office order page only (factory = WO no.)
      render: (l) => (
        <span className="flex flex-col gap-1">
          <AllocatedTo allocations={l.allocations} factory={factory} />
          {canRealloc && l.decision !== 'REJECTED' && l.decision !== 'DELETED' && <ReallocateButton lotId={l.id} label={`${l.receipt.receiptNo} · ${l.sectionLabel ?? l.sectionKey} ${l.measuredLengthMm} mm × ${l.nos}`} onDone={() => onChanged?.()} factory={factory} />}
        </span>
      ),
    },
    { key: 'orderedTo', label: 'Ordered to', value: (l) => l.orderMatch?.orderedTo ?? 'Not yet ordered', filter: 'select', render: (l) => <span className="text-xs">{l.orderMatch?.orderedTo ?? '–'}</span> },
    {
      key: 'vsOrder',
      label: 'vs supplier order',
      value: (l) => (l.orderMatch ? MATCH_LABEL[l.orderMatch.flag] : null),
      filter: 'select',
      render: (l) =>
        l.orderMatch ? (
          <span title={l.orderMatch.message}>
            <Badge tone={MATCH_TONE[l.orderMatch.flag]}>{MATCH_LABEL[l.orderMatch.flag]}</Badge>
            <span className="block text-[11px] text-slate-500">{l.orderMatch.message}</span>
          </span>
        ) : (
          '–'
        ),
    },
    {
      key: 'entryDelete',
      label: 'Delete',
      value: (l) => del.states?.rows[l.id]?.note ?? null,
      noExport: true,
      render: (l) => (
        <EntryDeleteCell kind="RM_LOT" id={l.id} st={del.states?.rows[l.id]} ready={del.states?.ready ?? true} label={`${l.receipt.receiptNo} · ${l.sectionLabel ?? l.sectionKey} ${l.measuredLengthMm} mm × ${l.nos}`} refresh={() => (del.reload(), onChanged?.())} />
      ),
    },
    {
      key: 'edit',
      label: '',
      value: () => null,
      noExport: true,
      render: (l) =>
        canDecide && l.decision !== 'DELETED' ? (
          <button type="button" aria-label="Change decision" className="rounded p-1 text-slate-400 hover:text-blue-700" onClick={() => onEdit(l)}>
            <Pencil className="h-3.5 w-3.5" />
          </button>
        ) : null,
    },
  ];
  const toggles: FtToggle<LotRow>[] = [
    { key: 'full', label: `Full length (> ${FULL_LENGTH_MM / 1000} m)`, test: (l) => l.orderedLengthMm > FULL_LENGTH_MM },
    { key: 'flag', label: 'Short / excess vs order', test: (l) => l.orderMatch?.flag === 'SHORT' || l.orderMatch?.flag === 'EXCESS' },
  ];
  return <FilterTable rows={rows} cols={cols} toggles={toggles} rowKey={(l) => l.id} fileName="rm-receipt-lots" empty="No RM received yet." />;
}

// ------------------------------------------------------------- cutting plan

export type CutStatus = 'Planned' | 'Reserved' | 'Cut' | 'Pending' | 'Not to be cut';
const CUT_TONE: Record<CutStatus, Tone> = { Planned: 'blue', Reserved: 'amber', Cut: 'green', Pending: 'red', 'Not to be cut': 'slate' };

/** Status of a mark: cut (all pieces booked), reserved (in the production plan), pending (short), planned. */
export function markCutStatus(m: { required: number; short: number }, prog: { reserved: number; cut: number } | undefined): CutStatus {
  if (prog && prog.cut >= m.required && m.required > 0) return 'Cut';
  if (m.short > 0 && !(prog && prog.reserved + prog.cut >= m.required)) return 'Pending';
  if (prog && prog.reserved > 0) return 'Reserved';
  return 'Planned';
}

type MarkRow = CuttingPlanView['result']['marks'][number] & { status: CutStatus; reserved: number; cut: number };
type BarRow = { key: string; sectionKey: string; sectionLabel: string; barLengthMm: number; source: string; cuts: string; marks: string[]; bars: number; pcs: number; offcutMm: number; status: CutStatus };

export function CuttingPlanTables({ plan, orderLabel }: { plan: CuttingPlanView; orderLabel: string }) {
  const res = plan.result;
  const kgm = plan.sectionKgm;
  const prog = (mark: string) => plan.markProgress[mark.toUpperCase()];
  const marks: MarkRow[] = res.marks.map((m) => ({ ...m, status: markCutStatus(m, prog(m.markNo)), reserved: prog(m.markNo)?.reserved ?? 0, cut: prog(m.markNo)?.cut ?? 0 }));
  const statusOf = new Map(marks.map((m) => [m.markNo, m.status]));
  const bars: BarRow[] = [
    ...res.patterns.map((p, i) => {
      const ms = [...new Set(p.cuts.map((c) => c.markNo))];
      const st = ms.map((m) => statusOf.get(m) ?? 'Planned');
      const status: CutStatus = st.every((s) => s === 'Cut') ? 'Cut' : st.some((s) => s === 'Reserved' || s === 'Cut') ? 'Reserved' : 'Planned';
      return { key: `p${i}`, sectionKey: p.sectionKey, sectionLabel: p.sectionLabel, barLengthMm: p.barLengthMm, source: p.source === 'EXACT' ? 'Exact multiple' : 'Best fit', cuts: describePattern(p), marks: ms, bars: p.count, pcs: p.cuts.length * p.count, offcutMm: p.offcutMm, status };
    }),
    ...res.unusedBars.map((u, i) => ({ key: `u${i}`, sectionKey: u.sectionKey, sectionLabel: u.sectionLabel, barLengthMm: u.lengthMm, source: 'Received, no piece planned', cuts: '–', marks: [], bars: u.count, pcs: 0, offcutMm: u.lengthMm, status: 'Not to be cut' as CutStatus })),
  ];
  const mt = (sectionKey: string, mm: number, n: number) => ((mm / 1000) * n * (kgm[sectionKey] ?? 0)) / 1000;

  const markCols: FtCol<MarkRow>[] = [
    { key: 'section', label: 'Section', value: (m) => m.sectionLabel, filter: 'select' },
    { key: 'order', label: 'Order / client', value: () => orderLabel, exportOnly: true },
    { key: 'item', label: 'Item', value: (m) => itemOfMark(m.markNo), filter: 'select' },
    { key: 'mark', label: 'Mark', value: (m) => m.markNo },
    { key: 'length', label: 'Length (mm)', value: (m) => m.lengthMm, align: 'right', filter: 'range' },
    { key: 'required', label: 'Required', value: (m) => m.required, align: 'right', total: true },
    { key: 'planned', label: 'Cuttable', value: (m) => m.planned, align: 'right', total: true },
    { key: 'short', label: 'Short', value: (m) => m.short, align: 'right', total: true, render: (m) => <span className={m.short ? 'font-semibold text-rose-700' : 'text-emerald-700'}>{fmtNum(m.short, 0)}</span> },
    { key: 'reserved', label: 'Reserved', value: (m) => m.reserved, align: 'right', total: true },
    { key: 'cut', label: 'Cut', value: (m) => m.cut, align: 'right', total: true },
    { key: 'mt', label: 'MT (pieces)', value: (m) => mt(m.sectionKey, m.lengthMm, m.required), align: 'right', total: true, decimals: 3 },
    { key: 'status', label: 'Status', value: (m) => m.status, filter: 'select', render: (m) => <Badge tone={CUT_TONE[m.status]}>{m.status}</Badge> },
  ];
  const barCols: FtCol<BarRow>[] = [
    { key: 'section', label: 'Section', value: (b) => b.sectionLabel, filter: 'select' },
    { key: 'order', label: 'Order / client', value: () => orderLabel, exportOnly: true },
    { key: 'item', label: 'Item', value: (b) => [...new Set(b.marks.map(itemOfMark))].join(', ') || null, values: (b) => [...new Set(b.marks.map(itemOfMark))], filter: 'select', exportOnly: true },
    { key: 'barLength', label: 'Bar length (mm)', value: (b) => b.barLengthMm, align: 'right', filter: 'range' },
    { key: 'source', label: 'Source', value: (b) => b.source, filter: 'select' },
    { key: 'cuts', label: 'Cuts', value: (b) => b.cuts, render: (b) => <span className="font-mono text-xs">{b.cuts}</span> },
    { key: 'bars', label: 'Bars', value: (b) => b.bars, align: 'right', total: true },
    { key: 'pcs', label: 'Pcs', value: (b) => b.pcs, align: 'right', total: true },
    { key: 'mt', label: 'MT', value: (b) => mt(b.sectionKey, b.barLengthMm, b.bars), align: 'right', total: true, decimals: 3 },
    { key: 'offcut', label: 'Offcut / bar (mm)', value: (b) => b.offcutMm, align: 'right' },
    { key: 'status', label: 'Status', value: (b) => b.status, filter: 'select', render: (b) => <Badge tone={CUT_TONE[b.status]}>{b.status}</Badge> },
  ];
  const fullToggle: FtToggle<BarRow>[] = [{ key: 'full', label: `Full length (> ${FULL_LENGTH_MM / 1000} m)`, test: (b) => b.barLengthMm > FULL_LENGTH_MM }];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Cutting plan – bars (planned / reserved / cut / not to be cut)</h4>
        <FilterTable rows={bars} cols={barCols} toggles={fullToggle} rowKey={(b) => b.key} fileName="cutting-plan-bars" />
      </div>
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Planned vs required per mark</h4>
        <FilterTable rows={marks} cols={markCols} rowKey={(m) => `${m.sectionKey}|${m.markNo}|${m.lengthMm}`} fileName="cutting-plan-marks" />
      </div>
    </div>
  );
}
