'use client';

import { useState } from 'react';
import { BomChip } from '@/components/BomChip';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Card } from '@/modules/rm/ui/parts';
import { DrawingLink, StatusPill, TemplateTable, type TemplateRow } from '@/components/ui/templateF';
import type { TColumn, TileDef } from '@/lib/ui/templateF';
import { addCutPieceAction, requestAllocationAction, verifyCutPieceAction } from '@/app/actions/satya';
import type { OpenStockData } from '../types';
import { BlockNote } from '@/components/hub/BlockNote';
import { worksOrderNo } from '@/lib/orders/worksOrder';

const kgf = (kg: number | null) => (kg === null ? '–' : `${Math.round(kg).toLocaleString('en-IN')} kg`);
const PRIORITY: Record<number, string> = { 1: 'High', 2: 'Normal', 3: 'Low' };
const SOURCE: Record<string, string> = { FREE_BAR: 'Free bar', OFFCUT: 'Offcut', CUT_PIECE: 'Cut piece' };

/** Pieces cut from one stock bar (cutting pattern of SAT-05): pcs spread over the bars used. */
export const piecesPerBar = (pcs: number, bars: number) => (bars > 0 ? Math.ceil(pcs / bars) : 0);

const MATCH_COLS: TColumn[] = [
  { key: 'order', label: 'Order (priority)' },
  { key: 'mark', label: 'Part/mark' },
  { key: 'section', label: 'Section' },
  { key: 'required', label: 'Required length × pcs', filter: false },
  { key: 'bar', label: 'Stock bar (line, length, pcs)', filter: false },
  { key: 'pattern', label: 'Cutting pattern', filter: false },
  { key: 'offcut', label: 'Offcut', align: 'right', filter: false },
  { key: 'kg', label: 'Kg', align: 'right', filter: false },
  { key: 'grade', label: 'Traceability grade' },
  { key: 'tc', label: 'TC/NABL flag' },
];
const PENDING_COLS: TColumn[] = [
  { key: 'order', label: 'Order' },
  { key: 'mark', label: 'Mark' },
  { key: 'pcs', label: 'Pcs', align: 'right', filter: false },
  { key: 'kg', label: 'Kg', align: 'right', filter: false },
  { key: 'from', label: 'From', filter: false },
  { key: 'status', label: 'Status' },
  { key: 'flags', label: 'Flags', filter: false },
];
const CUT_COLS: TColumn[] = [
  { key: 'id', label: '#', filter: false },
  { key: 'section', label: 'Section' },
  { key: 'length', label: 'Length', align: 'right', filter: false },
  { key: 'pcs', label: 'Pcs', align: 'right', filter: false },
  { key: 'partCode', label: 'Part code' },
  { key: 'mark', label: 'Mark' },
  { key: 'trace', label: 'Traceability', filter: false },
];

/** Can start now from stock (template SAT-05, spec 7D): matches, Puja's approval per order, unassigned cut pieces. */
export function OpenStockPage({ data, canEdit, approvalsHref }: { data: OpenStockData; canEdit: boolean; approvalsHref?: string | null }) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [f, setF] = useState<Record<string, string>>({});
  const allowance = data.allowanceMm ?? 3;
  const verifyPending = data.allocations.some((a) => a.verificationPending) || data.cutPieces.some((c) => c.verificationPending);
  const firstOfOrder = new Set<string>();

  const approve = async (oid: number) => {
    setError('');
    const r = await requestAllocationAction(oid, '');
    if (!r.success) return setError(r.error);
    setMsg(`${worksOrderNo(oid)}: ${r.data.lines} line(s), ${r.data.pcs} pcs / ${r.data.kg} kg sent to Puja for approval (request #${r.data.requestId}).`);
    router.refresh();
  };

  // A second request for an order already with Puja is refused by the server: say so instead of the button.
  const pendingReq = new Map(data.pending.filter((p) => p.status === 'PENDING').map((p) => [p.orderId, p.requestId]));
  const matchRows: TemplateRow[] = data.allocations.map((a, i) => {
    const prio = PRIORITY[a.priorityRank ?? 2] ?? 'Normal';
    const perBar = piecesPerBar(a.pcs, a.bars);
    const first = !firstOfOrder.has(String(a.orderId));
    firstOfOrder.add(String(a.orderId));
    const lines = data.allocations.filter((x) => x.orderId === a.orderId).length;
    return {
      id: `${a.orderId}-${a.bomPieceId}-${a.sourceKind}-${a.sourceId}-${i}`,
      tags: [a.sourceKind, ...(a.nablOpen ? ['NABL'] : []), ...(a.verificationPending ? ['VERIFY'] : []), `P${a.priorityRank ?? 2}`],
      tone: a.nablOpen ? 'due' : undefined,
      values: {
        order: `${worksOrderNo(a.orderId)} (${prio})`,
        mark: `${a.partCode ? `${a.partCode} / ` : ''}${a.markNo}`,
        section: a.sectionKey,
        required: `${a.cutLengthMm} mm × ${a.pcs}`,
        bar: `${a.sourceLabel} · ${a.sourceLengthMm} mm × ${a.bars}`,
        pattern: `${perBar} × ${a.cutLengthMm} mm per bar (+${allowance} mm per cut)`,
        offcut: a.leftoverMm,
        kg: a.kg === null ? null : Math.round(a.kg),
        grade: a.grade ?? '',
        tc: a.nablOpen ? 'NABL test to be arranged' : 'OK',
      },
      cells: {
        order: (
          <span>
            <span className="font-semibold">{worksOrderNo(a.orderId)}</span> <StatusPill status={prio} tone={prio === 'High' ? 'blocked' : prio === 'Low' ? 'neutral' : 'info'} /> <BomChip orderId={a.orderId} />
          </span>
        ),
        mark: (
          <span>
            {a.partCode ? <span className="block text-[11px] text-slate-500">{a.partCode}</span> : null}
            {a.markNo} <DrawingLink orderId={a.orderId} mark={a.markNo} />
          </span>
        ),
        bar: (
          <span className="text-xs">
            {SOURCE[a.sourceKind] ?? a.sourceKind}: {a.sourceLabel}
            <span className="block text-slate-500">
              {a.sourceLengthMm} mm × {a.bars} {a.bars === 1 ? 'bar' : 'bars'}
            </span>
          </span>
        ),
        pattern: (
          <span className="text-xs">
            {perBar} × {a.cutLengthMm} mm / bar
            <span className="block text-slate-500">+{allowance} mm per cut</span>
          </span>
        ),
        offcut: `${a.leftoverMm} mm`,
        kg: kgf(a.kg),
        grade: (
          <span className="text-xs">
            {a.grade ?? 'grade –'}
            {a.heatNo ? ` · heat ${a.heatNo}` : ''}
            {a.verificationPending && (
              <span className="block">
                <StatusPill status="physical verification pending" tone="due" />
              </span>
            )}
          </span>
        ),
        tc: a.nablOpen ? (
          <span className="inline-flex flex-col gap-1">
            <StatusPill status="NABL TEST TO BE ARRANGED" tone="due" />
            <Link href={`/orders/${a.orderId}?tab=qa`} className="text-xs font-semibold text-blue-700 underline">Attach NABL report →</Link>
          </span>
        ) : <StatusPill status="OK" tone="ok" />,
      },
      action:
        first && canEdit && pendingReq.has(a.orderId) ? (
          <BlockNote inline text={`Request #${pendingReq.get(a.orderId) ?? '–'} already waiting for Puja`} clears="Puja approves or rejects it" href={approvalsHref} label="Approvals" who="Puja" />
        ) : first && canEdit ? (
          <span className="inline-flex flex-col items-end gap-1">
            <Button size="sm" variant="outline" onClick={() => void approve(a.orderId)} title="Sends the whole order's matched lines to Puja">
              Approve allocation ({lines})
            </Button>
            <Link href={`/factory/production?stage=CUTTING&order=${a.orderId}`} className="text-xs font-semibold text-blue-700 underline">
              Send to cutting plan
            </Link>
          </span>
        ) : undefined,
    };
  });

  const tiles: TileDef[] = [
    { key: 'FREE_BAR', label: 'Free bars', countLabel: 'lines' },
    { key: 'OFFCUT', label: 'Offcuts', countLabel: 'lines' },
    { key: 'CUT_PIECE', label: 'Cut pieces', countLabel: 'lines' },
    { key: 'P1', label: 'High priority orders', countLabel: 'lines', tone: 'blocked' },
    { key: 'NABL', label: 'NABL to be arranged', countLabel: 'lines', tone: 'due' },
    { key: 'VERIFY', label: 'Verification pending', countLabel: 'lines', tone: 'due' },
  ];

  const pendingRows: TemplateRow[] = data.pending.map((p) => ({
    id: p.id,
    values: {
      order: worksOrderNo(p.orderId),
      mark: p.markNo,
      pcs: p.pcs,
      kg: p.kg === null ? null : Math.round(p.kg),
      from: `${p.sourceKind.toLowerCase().replace('_', ' ')} ${p.sourceLengthMm} mm × ${p.bars}`,
      status: p.status === 'PENDING' ? 'Waiting for Puja' : 'Approved – From stock',
      flags: [p.grade, p.heatNo && `heat ${p.heatNo}`, p.nablOpen && 'NABL to be arranged', p.verificationPending && 'physical verification pending'].filter(Boolean).join(' · '),
    },
    cells: {
      order: (
        <span>
          {worksOrderNo(p.orderId)} <BomChip orderId={p.orderId} />
        </span>
      ),
      mark: (
        <span>
          {p.markNo} <DrawingLink orderId={p.orderId} mark={p.markNo} />
        </span>
      ),
      kg: kgf(p.kg),
      status: (
        <span className="inline-flex flex-col gap-1">
          <StatusPill status={p.status === 'PENDING' ? `waiting for Puja (#${p.requestId ?? '–'})` : 'approved – From stock'} tone={p.status === 'APPROVED' ? 'ok' : 'due'} />
          {p.status === 'PENDING' && approvalsHref && <Link href={approvalsHref} className="text-xs font-semibold text-blue-700 underline">Approvals →</Link>}
        </span>
      ),
    },
  }));

  const cutRows: TemplateRow[] = data.cutPieces.map((c) => ({
    id: c.id,
    tone: c.verificationPending ? 'due' : undefined,
    values: {
      id: c.id,
      section: c.section,
      length: c.lengthMm,
      pcs: c.pcs,
      partCode: c.partCode ?? '',
      mark: c.markNo ?? '',
      trace: [c.grade, c.heatNo && `heat ${c.heatNo}`, c.nablOpen && 'NABL to be arranged', c.location && `@ ${c.location}`].filter(Boolean).join(' · '),
    },
    cells: { length: `${c.lengthMm} mm` },
    action: c.verificationPending ? (
      canEdit ? (
        <button
          type="button"
          className="text-xs font-semibold text-blue-700 underline"
          onClick={async () => {
            const r = await verifyCutPieceAction(c.id);
            if (!r.success) setError(r.error);
            else router.refresh();
          }}
        >
          Mark physically verified
        </button>
      ) : (
        <BlockNote inline text="Verification pending" clears="Stores marks it physically verified here" who="stock editor" />
      )
    ) : (
      <StatusPill status="verified" tone="ok" />
    ),
  }));

  return (
    <div className="space-y-4">
      {verifyPending && <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">Stock as per app – physical verification pending</div>}
      {(msg || error) && <div className={`rounded-lg px-3 py-2 text-sm font-semibold ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}`}>{error || msg}</div>}
      <Card title={`Can start now from stock – ${data.summary.mt} MT across ${data.summary.orders} order(s)`}>
        <p className="mb-2 text-xs text-slate-500">
          Free uncut bars, usable offcuts and unassigned cut pieces matched to open orders&apos; uncovered BOM pieces: same section &amp; grade, length ≥ cut + {allowance} mm per cut, best fit, common part codes first, order priority.
          Re-run on every visit (after inward, new orders, BOM revisions, production entries). Puja approves the allocation; the stock then becomes Uncut assigned and the RM indent line shows &quot;From stock&quot;.
        </p>
        <TemplateTable columns={MATCH_COLS} rows={matchRows} tiles={tiles} kgKey="kg" rootLabel="All matches" exportName="Can start now from stock" searchPlaceholder="Search order, mark, section, heat" empty="No open stock matches an uncovered BOM piece now." />
      </Card>

      <Card title="Allocations waiting / approved">
        <TemplateTable columns={PENDING_COLS} rows={pendingRows} exportName="Stock allocations" searchPlaceholder="Search order / mark" empty="None." />
      </Card>

      <Card title="Unassigned cut pieces (Cut not assigned)">
        {canEdit && (
          <form
            className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-8"
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              const r = await addCutPieceAction(f);
              if (!r.success) return setError(r.error);
              setMsg(`Cut piece row #${r.data.id} added (physical verification pending).`);
              setF({});
              router.refresh();
            }}
          >
            {[
              ['sectionKey', 'Section key'],
              ['lengthMm', 'Length mm'],
              ['pcs', 'Pcs'],
              ['partCode', 'Part code'],
              ['markNo', 'Mark (if marked)'],
              ['heatNo', 'Heat no.'],
              ['location', 'Location'],
            ].map(([k, l]) => (
              <div key={k}>
                <label className={labelCls}>{l}</label>
                <input className={fieldCls} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              </div>
            ))}
            <div className="flex items-end">
              <Button type="submit" size="sm">
                Add
              </Button>
            </div>
          </form>
        )}
        <TemplateTable columns={CUT_COLS} rows={cutRows} exportName="Unassigned cut pieces" searchPlaceholder="Search section, part code, mark, heat" actionLabel="Verification" empty="No unassigned cut pieces." />
      </Card>
      <FormError error={error} />
    </div>
  );
}

/** Home tile: "Can start now from stock – X MT across N orders". */
export function StartNowTile({ summary }: { summary: { mt: number; orders: number } | null }) {
  if (!summary || summary.orders === 0) return null;
  return (
    <a href="/factory/from-stock" className="mx-4 mt-4 flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 hover:bg-emerald-100">
      Can start now from stock – {summary.mt} MT across {summary.orders} order{summary.orders === 1 ? '' : 's'}
      <span className="text-xs font-normal text-emerald-700">(Puja approves the allocation once per order) →</span>
    </a>
  );
}
