'use client';

import { GalvEntryPane } from './GalvEntryPane';
import { BomChip } from '@/components/BomChip';
import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { fmtNum } from '@/components/ServerTable';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { can } from '@/lib/auth/permissions';
import { LOT_STATUS_LABEL, type LotStatus } from '@/lib/registers/galvLots';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import {
  addLotLinkAction,
  addZincIssueAction,
  deleteLotLinkAction,
  deleteZincIssueAction,
  galvOverviewAction,
  proposeLotSplitAction,
} from '@/app/actions/galvLots';
import type { GalvOverview } from '../server/galvLots';
import { isAdminRole } from '@/lib/auth/session';
import { LotZincList, ZincMapAdmin, ZincRatioCell } from './ZincMapParts';
import { TemplateHeader, TemplateTable } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { worksOrderNo } from '@/lib/orders/worksOrder';

const S = FACTORY_SCREENS['FAC-01'];

const STATUS_TONE: Record<LotStatus, 'amber' | 'blue' | 'green' | 'red'> = { AT_GALVANISER: 'amber', PART_RETURNED: 'blue', RETURNED: 'green', OVER_RETURNED: 'red' };
const kg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : fmtNum(n, 0));
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${fmtNum(n, 2)} %`);
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // IST date

/** Galvanising out / in (UI template FAC-01): lots (OUT challan = lot, IN trips linked), black due / zinc due per galvaniser, zinc issued. */
export function GalvLotsPage({ role, lotNos = {}, initial }: { role: string; /** challan id -> G-nn lot no. (tmpl_settings series) */ lotNos?: Record<number, string>; initial?: Awaited<ReturnType<typeof galvOverviewAction>> }) {
  const canEdit = can(role, 'galv.edit');
  const money = can(role, 'money.view');
  const isAdmin = isAdminRole(role);
  const [data, setData] = useState<GalvOverview | null>(okOr(initial, null));
  const [error, setError] = useState(errOf(initial));
  const [openLot, setOpenLot] = useState<number | null>(null);

  const router = useRouter();
  const load = useCallback(async () => {
    const r = await galvOverviewAction();
    if (r.success) setData(r.data);
    else setError(r.error);
  }, []);
  useLoadEffect(load, initial);
  // After a save: this list, and the server-drawn parts of the page (entries log, zinc stock, G-nn lot nos.).
  const reload = useCallback(async () => {
    await load();
    router.refresh();
  }, [load, router]);
  const run = async (p: Promise<{ success: boolean; error?: string }>) => {
    const r = await p;
    if (!r.success) setError(r.error ?? 'Failed');
    else {
      setError('');
      await reload();
    }
    return r.success;
  };

  if (!data) return error ? <FormError error={error} /> : <Skeleton className="h-64" />;
  const lotOpen = data.lots.find((l) => l.id === openLot) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <TemplateHeader
        screen="FAC-01"
        title={S.title}
        sub="Out: lot from items cleared at hold point 4.1 (one OUT challan = one lot; material + zinc on the same challan). In: receipt against the lot (IN challans linked to their lots)."
        help={S.help}
      >
        <a href="/factory/galvanising/challans" className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
          Challans – out / in, weighbridge, zinc, samples, print
        </a>
        <a href="/factory/galvanising/receive" className="inline-flex h-8 items-center rounded-lg border border-blue-300 bg-blue-50 px-2 text-xs font-semibold text-blue-800 hover:bg-blue-100">
          Step-by-step receive (yard)
        </a>
      </TemplateHeader>
      <p className="text-xs text-slate-500">
        Zinc required = black sent × zinc ratio of the lot (decided on the lot by Admin, else the galvaniser&apos;s GI rate contract on the OUT date – item line, else default line – else the % stored on the lot, else Costing
        Master GALV_ZINC_PCT). Zinc issued is mapped to the lots automatically (oldest OUT first); the rest is advance with the galvaniser. Flags: piece short and weight outside the pick-up band are on the challan
        page; zinc above the ratio is flagged red here.
      </p>
      <FormError error={error} />
      {/* User 04-12-2026: add entry pane + pop-up – material live picked from a searchable multi-select list. */}
      <GalvEntryPane canEdit={canEdit} onSaved={() => void reload()} />

      <Card title="Black due and zinc due per galvaniser">
        <SimpleTable
          head={['Galvaniser', 'Lots (open)', 'Black sent kg', 'Black returned kg', 'Black due kg', 'Galv received kg', 'Actual zinc %', 'Zinc ratio % (avg)', 'Zinc required kg', 'Zinc issued kg', ...(money ? ['Zinc issued Rs'] : []), 'Mapped to lots kg', 'Advance with galvaniser kg', 'Zinc due kg']}
          align={['left', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right']}
          empty="No galvanising challans or zinc issues yet."
          rows={data.balances.map((b) => [
            b.party || '(no galvaniser)',
            `${b.lots} (${b.openLots})`,
            kg(b.blackSentKg),
            kg(b.blackReturnedKg),
            <b key="d">{kg(b.blackDueKg)}</b>,
            kg(b.galvReceivedKg),
            <span key="a" className={b.actualZincPct !== null && b.contractZincPct !== null && b.actualZincPct > b.contractZincPct ? 'font-semibold text-rose-700' : ''}>{pct(b.actualZincPct)}</span>,
            pct(b.contractZincPct),
            <span key="r">{kg(b.zincRequiredKg)}{b.lotsWithoutPct > 0 && <span className="block text-[10px] text-amber-700">{b.lotsWithoutPct} lot(s) without %</span>}</span>,
            kg(b.zincIssuedKg),
            ...(money ? [b.zincIssuedRs === null ? '–' : fmtNum(b.zincIssuedRs, 0)] : []),
            kg(b.zincMappedKg),
            <span key="adv" className={(b.zincAdvanceKg ?? 0) > 0 ? 'font-semibold text-amber-700' : ''} title="Zinc issued but not on any lot yet – goes to the next lots as they go OUT">{kg(b.zincAdvanceKg)}</span>,
            <span key="z" className={b.zincDueKg < 0 ? 'font-semibold text-amber-700' : 'font-semibold'} title={b.zincDueKg < 0 ? 'Excess zinc lying with the galvaniser' : 'Zinc still to be issued by us (short on the lots)'}>{kg(b.zincDueKg)}</span>,
          ])}
        />
        <p className="mt-2 text-[11px] text-slate-500">Zinc due = short on the lots after the mapping (still to be issued by us); advance = issued but not on any lot yet (lying with the galvaniser). Actual zinc % in red when above the ratio.</p>
      </Card>

      <ZincMapAdmin data={data} isAdmin={isAdmin} run={run} />

      <Card title="Lots (OUT challans)">
        <TemplateTable
          exportName="galvanising-lots"
          searchPlaceholder="Search lot, order, galvaniser"
          kgKey="sent"
          rootLabel="All lots"
          initialTile="OPEN"
          tiles={[
            { key: 'OPEN', label: 'Open lots', tone: 'due' },
            { key: 'AT_GALVANISER', label: LOT_STATUS_LABEL.AT_GALVANISER, tone: 'due' },
            { key: 'PART_RETURNED', label: LOT_STATUS_LABEL.PART_RETURNED, tone: 'info' },
            { key: 'RETURNED', label: LOT_STATUS_LABEL.RETURNED, tone: 'ok' },
            { key: 'OVER_RETURNED', label: LOT_STATUS_LABEL.OVER_RETURNED, tone: 'blocked' },
            { key: 'ZINC_HIGH', label: 'Zinc above contract %', tone: 'blocked' },
          ]}
          columns={[
            { key: 'lot', label: 'Lot G-nn (OUT challan)' },
            { key: 'date', label: 'Date' },
            { key: 'order', label: 'Orders in lot', filter: true },
            { key: 'party', label: 'Galvaniser', filter: true },
            { key: 'sent', label: 'Black weight sent kg', align: 'right' },
            { key: 'returned', label: 'Black returned kg', align: 'right' },
            { key: 'balance', label: 'Balance kg', align: 'right' },
            { key: 'galv', label: 'Galv received kg', align: 'right' },
            { key: 'trips', label: 'Trips', align: 'right' },
            { key: 'actual', label: 'Actual zinc %', align: 'right' },
            { key: 'contract', label: 'Zinc ratio % (source)', align: 'right' },
            { key: 'zreq', label: 'Zinc required kg', align: 'right' },
            { key: 'zmap', label: 'Zinc mapped kg', align: 'right' },
            { key: 'zshort', label: 'Zinc short (−) / excess kg', align: 'right' },
            { key: 'status', label: 'Status', filter: true },
          ]}
          rows={data.lots.map((l) => {
            const open = l.figures.status === 'AT_GALVANISER' || l.figures.status === 'PART_RETURNED' || l.figures.status === 'OVER_RETURNED';
            const zincHigh = l.figures.zincDiffPct !== null && l.figures.zincDiffPct > 0;
            return {
              id: l.id,
              tags: [l.figures.status, ...(open ? ['OPEN'] : []), ...(zincHigh ? ['ZINC_HIGH'] : [])],
              tone: l.figures.status === 'OVER_RETURNED' || zincHigh ? ('blocked' as const) : undefined,
              values: {
                lot: `${lotNos[l.id] ? `${lotNos[l.id]} ` : ''}${l.challanNo}`,
                date: l.date,
                order: worksOrderNo(l.orderId),
                party: l.party || '',
                sent: l.figures.blackSentKg,
                returned: l.figures.blackReturnedKg,
                balance: l.figures.balanceBlackKg,
                galv: l.figures.galvReceivedKg,
                trips: l.figures.trips,
                actual: l.figures.actualZincPct,
                contract: l.figures.contractZincPct,
                zreq: l.zinc.requiredKg,
                zmap: l.zinc.mappedKg,
                zshort: l.zinc.excessKg > 0 ? l.zinc.excessKg : -l.zinc.shortKg,
                status: LOT_STATUS_LABEL[l.figures.status],
              },
              cells: {
                lot: (
                  <span>
                    {lotNos[l.id] && <b className="mr-1 text-blue-900">{lotNos[l.id]}</b>}
                    <span className={lotNos[l.id] ? 'text-xs text-slate-600' : 'font-bold'}>{l.challanNo}</span>
                  </span>
                ),
                // Puja 10-12-2026: BOM status + link of the lot's order.
                order: (
                  <span className="flex flex-col items-start gap-0.5">
                    {worksOrderNo(l.orderId)}
                    <BomChip orderId={l.orderId} />
                  </span>
                ),
                sent: kg(l.figures.blackSentKg),
                returned: kg(l.figures.blackReturnedKg),
                balance: <b>{kg(l.figures.balanceBlackKg)}</b>,
                galv: kg(l.figures.galvReceivedKg),
                actual: <span className={zincHigh ? 'font-semibold text-rose-700' : ''}>{pct(l.figures.actualZincPct)}</span>,
                contract: <ZincRatioCell lot={l} isAdmin={isAdmin} run={run} />,
                zreq: kg(l.zinc.requiredKg),
                zmap: (
                  <span title={l.zinc.allocs.map((a) => `${a.issueLabel}: ${a.kg} kg (${a.basis === 'AUTO' ? 'auto' : 'manual'})`).join('\n') || 'No zinc issue mapped'}>
                    {kg(l.zinc.mappedKg)}
                    {l.zinc.allocs.length > 0 && <span className="block text-[10px] text-slate-500">{l.zinc.allocs.length} issue(s)</span>}
                  </span>
                ),
                zshort: l.zinc.excessKg > 0 ? <span className="font-semibold text-rose-700">+{kg(l.zinc.excessKg)}</span> : l.zinc.shortKg > 0 ? <span className="font-semibold text-amber-700">−{kg(l.zinc.shortKg)}</span> : '0',
                status: <Badge tone={STATUS_TONE[l.figures.status]}>{LOT_STATUS_LABEL[l.figures.status]}</Badge>,
              },
              action: (
                <button type="button" className="text-xs font-semibold text-blue-700 underline" onClick={() => setOpenLot(openLot === l.id ? null : l.id)}>
                  {openLot === l.id ? 'Hide trips / zinc' : `Trips (${l.links.length}) / zinc`}
                </button>
              ),
            };
          })}
        />
        {lotOpen && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs">
            <div className="mb-1 flex items-center justify-between">
              <b>Receipts (IN challans) against lot {lotOpen.challanNo}</b>
              <button type="button" className="text-slate-600 underline" onClick={() => setOpenLot(null)}>Close</button>
            </div>
            {lotOpen.links.length === 0 ? (
              <p className="text-slate-500">No IN challan linked yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead><tr className="text-left text-slate-500">{['IN challan', 'Date', 'Black kg', 'Galv kg', 'Zinc %', 'Pieces', 'Remarks', ''].map((h) => <th key={h} className="px-2">{h}</th>)}</tr></thead>
                  <tbody>
                    {lotOpen.links.map((k) => (
                      <tr key={k.id}>
                        <td className="px-2">{k.inChallanNo}</td>
                        <td className="px-2">{k.inDate}</td>
                        <td className="px-2 text-right">{kg(k.blackKg)}</td>
                        <td className="px-2 text-right">{kg(k.galvKg)}</td>
                        <td className="px-2 text-right">{k.galvKg ? pct(((k.galvKg - k.blackKg) / k.blackKg) * 100) : '–'}</td>
                        <td className="px-2 text-right">{k.pieces ?? ''}</td>
                        <td className="px-2">{k.remarks ?? ''}</td>
                        <td className="px-2">
                          {canEdit && (
                            <button type="button" className="text-rose-700 underline" onClick={() => { if (confirm('Delete this link?')) void run(deleteLotLinkAction(k.id)); }}>Delete</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <LotZincList lot={lotOpen} isAdmin={isAdmin} run={run} />
          </div>
        )}
      </Card>

      {canEdit && <LinkTrip data={data} onDone={reload} onError={setError} />}

      <ZincIssues data={data} canEdit={canEdit} money={money} run={run} />
    </div>
  );
}

type Row = { outId: string; blackKg: string; galvKg: string; pieces: string };

/** Link an IN challan (trip) to one or more lots. "Propose" spreads its galv kg over the open lots, oldest first. */
function LinkTrip({ data, onDone, onError }: { data: GalvOverview; onDone: () => Promise<void>; onError: (e: string) => void }) {
  const [inId, setInId] = useState('');
  const [rows, setRows] = useState<Row[]>([{ outId: '', blackKg: '', galvKg: '', pieces: '' }]);
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const inn = data.ins.find((i) => String(i.id) === inId);
  const pending = data.ins.filter((i) => i.galvWtKg === null || i.linkedGalvKg < i.galvWtKg - 0.001 || i.lots === 0);
  const lotsFor = data.lots.filter((l) => !inn || ((inn.partyId !== null && l.partyId !== null ? l.partyId === inn.partyId : l.party === inn.party) && l.figures.balanceBlackKg > 0));
  const propose = async () => {
    if (!inId) return;
    const r = await proposeLotSplitAction(inId);
    if (!r.success) return onError(r.error);
    if (!r.data.length) return onError('No open lot of this galvaniser to propose (or the trip is fully linked).');
    setRows(r.data.map((p) => ({ outId: String(p.outId), blackKg: String(p.blackKg), galvKg: String(p.galvKg), pieces: '' })));
  };
  const save = async () => {
    setBusy(true);
    for (const r of rows.filter((x) => x.outId)) {
      const res = await addLotLinkAction({ outChallanId: r.outId, inChallanId: inId, blackKg: r.blackKg, galvKg: r.galvKg, pieces: r.pieces, remarks });
      if (!res.success) {
        setBusy(false);
        await onDone();
        return onError(`Lot ${data.lots.find((l) => String(l.id) === r.outId)?.challanNo ?? r.outId}: ${res.error}`);
      }
    }
    setBusy(false);
    setRows([{ outId: '', blackKg: '', galvKg: '', pieces: '' }]);
    setRemarks('');
    onError('');
    await onDone();
  };
  return (
    <Card title="Link a trip (IN challan) to its lot(s)">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-slate-700">
          IN challan
          <select className={fieldCls} value={inId} onChange={(e) => setInId(e.target.value)}>
            <option value="">Choose…</option>
            {pending.map((i) => (
              <option key={i.id} value={i.id}>
                {i.challanNo} · {i.date} · {i.party || '–'} · {worksOrderNo(i.orderId)} · galv {kg(i.galvWtKg)} kg (linked {kg(i.linkedGalvKg)})
              </option>
            ))}
          </select>
        </label>
        <Button type="button" variant="outline" disabled={!inId} onClick={() => void propose()}>Propose split</Button>
      </div>
      {inId && (
        <div className="mt-3 grid gap-2">
          {rows.map((r, idx) => (
            <div key={idx} className="grid grid-cols-2 gap-2 md:grid-cols-5">
              <select aria-label="Lot" className={fieldCls} value={r.outId} onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, outId: e.target.value } : x)))}>
                <option value="">Lot…</option>
                {lotsFor.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.challanNo} · {l.date} · {worksOrderNo(l.orderId)} · balance {kg(l.figures.balanceBlackKg)} kg
                  </option>
                ))}
              </select>
              <input aria-label="Black kg returned" className={fieldCls} placeholder="Black kg returned" value={r.blackKg} onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, blackKg: e.target.value } : x)))} />
              <input aria-label="Galvanised kg" className={fieldCls} placeholder="Galvanised kg" value={r.galvKg} onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, galvKg: e.target.value } : x)))} />
              <input aria-label="Pieces" className={fieldCls} placeholder="Pieces (optional)" value={r.pieces} onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, pieces: e.target.value } : x)))} />
              <button type="button" className="text-left text-xs text-rose-700 underline" onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== idx) : rows)}>Remove</button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setRows([...rows, { outId: '', blackKg: '', galvKg: '', pieces: '' }])}>Add lot</Button>
            <input aria-label="Remarks" className={`${fieldCls} max-w-sm`} placeholder="Remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            <Button type="button" disabled={busy} onClick={() => void save()}>Save links</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function ZincIssues({ data, canEdit, money, run }: { data: GalvOverview; canEdit: boolean; money: boolean; run: (p: Promise<{ success: boolean; error?: string }>) => Promise<boolean> }) {
  const blank = { issueDate: today(), partyId: '', kg: '', rate: '', outChallanId: '', lotRef: '', docNo: '', remarks: '' };
  const [f, setF] = useState(blank);
  const lots = data.lots.filter((l) => !f.partyId || String(l.partyId) === f.partyId);
  return (
    <Card title="Zinc issued by us">
      {canEdit && (
        <form
          className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-8"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(addZincIssueAction(f))) setF({ ...blank, issueDate: f.issueDate, partyId: f.partyId, rate: f.rate });
          }}
        >
          <input aria-label="Issue date" type="date" className={fieldCls} value={f.issueDate} onChange={(e) => setF({ ...f, issueDate: e.target.value })} />
          <select aria-label="Galvaniser" className={fieldCls} value={f.partyId} onChange={(e) => setF({ ...f, partyId: e.target.value, outChallanId: '' })}>
            <option value="">Galvaniser…</option>
            {data.galvanisers.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <input aria-label="Zinc kg" className={fieldCls} placeholder="Zinc kg (− = returned)" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} />
          {money && <input aria-label="Rate Rs per kg" className={fieldCls} placeholder="Rate Rs/kg" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}
          <select aria-label="Against lot" className={fieldCls} value={f.outChallanId} onChange={(e) => setF({ ...f, outChallanId: e.target.value })}>
            <option value="">Against lot (optional)</option>
            {lots.map((l) => {
              // One zinc issue per lot (galvLots.ts): a lot that already has zinc is shown, not pickable (returns: no lot).
              const had = data.zincIssues.find((z) => z.outChallanId === l.id && z.kg > 0);
              return <option key={l.id} value={l.id} disabled={!!had && Number(f.kg) > 0}>{l.challanNo} · {l.date} · {worksOrderNo(l.orderId)}{had ? ` – zinc already issued ${had.date} (correct that entry)` : ''}</option>;
            })}
          </select>
          <input aria-label="Lot reference" className={fieldCls} placeholder="Lot / challan ref" value={f.lotRef} onChange={(e) => setF({ ...f, lotRef: e.target.value })} />
          <input aria-label="Document no" className={fieldCls} placeholder="Issue slip / challan no." value={f.docNo} onChange={(e) => setF({ ...f, docNo: e.target.value })} />
          <Button type="submit">Add zinc issue</Button>
        </form>
      )}
      <SimpleTable
        head={['Date', 'Galvaniser', 'Kg', ...(money ? ['Rate Rs/kg'] : []), 'Against lot', 'Mapped to lots', 'Advance kg', 'Ref', 'Doc no.', 'By', '']}
        align={['left', 'left', 'right', ...(money ? ['right' as const] : []), 'left', 'left', 'right', 'left', 'left', 'left', 'left']}
        empty="No zinc issued yet."
        rows={data.zincIssues.map((z) => [
          z.date,
          z.party,
          fmtNum(z.kg, 3),
          ...(money ? [z.rate === null ? '–' : fmtNum(z.rate, 2)] : []),
          z.lotLabel ?? '',
          <span key="m" className="text-xs">
            {z.kg < 0 ? 'Return – reduces the advance' : z.allocs.length ? z.allocs.map((a) => `${a.lotLabel.split(' (')[0]} ${fmtNum(a.kg, 1)} kg${a.basis === 'MANUAL' ? ' (manual)' : ''}`).join(' · ') : '–'}
          </span>,
          <span key="a" className={z.advanceKg > 0 ? 'font-semibold text-amber-700' : ''}>{z.kg > 0 ? fmtNum(z.advanceKg, 1) : '–'}</span>,
          z.lotRef ?? '',
          z.docNo ?? '',
          z.createdByName ?? '',
          canEdit ? (
            <button key="d" type="button" className="text-rose-700 underline" onClick={() => { if (confirm('Delete this zinc issue?')) void run(deleteZincIssueAction(z.id)); }}>Delete</button>
          ) : '',
        ])}
      />
    </Card>
  );
}
