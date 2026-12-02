'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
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
  setLotZincPctAction,
} from '@/app/actions/galvLots';
import type { GalvOverview } from '../server/galvLots';

const STATUS_TONE: Record<LotStatus, 'amber' | 'blue' | 'green' | 'red'> = { AT_GALVANISER: 'amber', PART_RETURNED: 'blue', RETURNED: 'green', OVER_RETURNED: 'red' };
const kg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : fmtNum(n, 0));
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${fmtNum(n, 2)} %`);
const today = () => new Date().toISOString().slice(0, 10);

/** Galvanising lots (OUT challan = lot, IN trips linked), black due / zinc due per galvaniser, zinc issued. */
export function GalvLotsPage({ role }: { role: string }) {
  const canEdit = can(role, 'galv.edit');
  const money = can(role, 'money.view');
  const [data, setData] = useState<GalvOverview | null>(null);
  const [error, setError] = useState('');
  const [openLot, setOpenLot] = useState<number | null>(null);
  const [lotFilter, setLotFilter] = useState<'open' | 'all'>('open');
  const [party, setParty] = useState('');

  const load = useCallback(async () => {
    const r = await galvOverviewAction();
    if (r.success) setData(r.data);
    else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (p: Promise<{ success: boolean; error?: string }>) => {
    const r = await p;
    if (!r.success) setError(r.error ?? 'Failed');
    else {
      setError('');
      await load();
    }
    return r.success;
  };

  const lots = useMemo(
    () => (data?.lots ?? []).filter((l) => (lotFilter === 'all' || l.figures.status === 'AT_GALVANISER' || l.figures.status === 'PART_RETURNED' || l.figures.status === 'OVER_RETURNED') && (!party || l.party === party)),
    [data, lotFilter, party],
  );
  if (!data) return error ? <FormError error={error} /> : <Skeleton className="h-64" />;
  const partyNames = [...new Set(data.lots.map((l) => l.party).filter(Boolean))].sort();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Galvanising lots &amp; zinc</h1>
        <a href="/execution/galvanising/challans" className="text-sm text-blue-700 underline">Challan details – zinc sent, weighbridge, receipt by section, sample checks →</a>
        <p className="text-xs text-slate-500">
          Each OUT challan is a lot. IN challans (trips) are linked to their lot(s) with the black kg returned and the galvanised kg received, so a lot coming back in several trips is tracked.
          Zinc required = black sent × contract zinc % (typed on the lot, else Costing Master GALV_ZINC_PCT of the galvaniser).
        </p>
      </div>
      <FormError error={error} />

      <Card title="Black due and zinc due per galvaniser">
        <SimpleTable
          head={['Galvaniser', 'Lots (open)', 'Black sent kg', 'Black returned kg', 'Black due kg', 'Galv received kg', 'Actual zinc %', 'Contract zinc %', 'Zinc required kg', 'Zinc issued kg', ...(money ? ['Zinc issued Rs'] : []), 'Zinc due kg']}
          align={['left', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right']}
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
            <span key="z" className={b.zincDueKg < 0 ? 'font-semibold text-amber-700' : 'font-semibold'} title={b.zincDueKg < 0 ? 'Excess zinc lying with the galvaniser' : 'Zinc still to be issued by us'}>{kg(b.zincDueKg)}</span>,
          ])}
        />
        <p className="mt-2 text-[11px] text-slate-500">Zinc due &gt; 0 = still to be issued by us; &lt; 0 = excess zinc lying with the galvaniser. Actual zinc % in red when above the contract %.</p>
      </Card>

      <Card
        title="Lots (OUT challans)"
        actions={
          <div className="flex gap-2">
            <select aria-label="Galvaniser" className={fieldCls} value={party} onChange={(e) => setParty(e.target.value)}>
              <option value="">All galvanisers</option>
              {partyNames.map((p) => <option key={p}>{p}</option>)}
            </select>
            <select aria-label="Lots shown" className={fieldCls} value={lotFilter} onChange={(e) => setLotFilter(e.target.value as 'open' | 'all')}>
              <option value="open">Open lots</option>
              <option value="all">All lots</option>
            </select>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
                {['Lot (OUT challan)', 'Date', 'PO', 'Galvaniser', 'Black sent', 'Black returned', 'Balance', 'Galv received', 'Trips', 'Actual %', 'Contract %', 'Status', ''].map((h) => <th key={h} className="whitespace-nowrap px-2 py-1.5 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {lots.length === 0 && <tr><td colSpan={13} className="px-2 py-6 text-center text-slate-500">No lots.</td></tr>}
              {lots.map((l) => (
                <Fragment key={l.id}>
                  <tr className="border-b border-slate-100 align-top">
                    <td className="px-2 py-1 font-semibold">{l.challanNo}</td>
                    <td className="px-2 py-1">{l.date}</td>
                    <td className="px-2 py-1">{l.poNumber}</td>
                    <td className="px-2 py-1">{l.party || '–'}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{kg(l.figures.blackSentKg)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{kg(l.figures.blackReturnedKg)}</td>
                    <td className="px-2 py-1 text-right font-semibold tabular-nums">{kg(l.figures.balanceBlackKg)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{kg(l.figures.galvReceivedKg)}</td>
                    <td className="px-2 py-1 text-right">{l.figures.trips}</td>
                    <td className={`px-2 py-1 text-right tabular-nums ${l.figures.zincDiffPct !== null && l.figures.zincDiffPct > 0 ? 'font-semibold text-rose-700' : ''}`}>{pct(l.figures.actualZincPct)}</td>
                    <td className="px-2 py-1 text-right">
                      <ZincPctCell lot={l} canEdit={canEdit} onSave={(v) => run(setLotZincPctAction(l.id, v))} />
                    </td>
                    <td className="px-2 py-1"><Badge tone={STATUS_TONE[l.figures.status]}>{LOT_STATUS_LABEL[l.figures.status]}</Badge></td>
                    <td className="px-2 py-1">
                      <button type="button" className="text-blue-700 underline" onClick={() => setOpenLot(openLot === l.id ? null : l.id)}>
                        {openLot === l.id ? 'Hide trips' : `Trips (${l.links.length})`}
                      </button>
                    </td>
                  </tr>
                  {openLot === l.id && (
                    <tr className="border-b border-slate-100 bg-slate-50/60">
                      <td colSpan={13} className="px-4 py-2">
                        {l.links.length === 0 ? (
                          <p className="text-slate-500">No IN challan linked yet.</p>
                        ) : (
                          <table className="text-xs">
                            <thead><tr className="text-left text-slate-500">{['IN challan', 'Date', 'Black kg', 'Galv kg', 'Zinc %', 'Pieces', 'Remarks', ''].map((h) => <th key={h} className="px-2">{h}</th>)}</tr></thead>
                            <tbody>
                              {l.links.map((k) => (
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
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {canEdit && <LinkTrip data={data} onDone={load} onError={setError} />}

      <ZincIssues data={data} canEdit={canEdit} money={money} run={run} />
    </div>
  );
}

function ZincPctCell({ lot, canEdit, onSave }: { lot: GalvOverview['lots'][number]; canEdit: boolean; onSave: (v: string) => Promise<boolean> }) {
  const [v, setV] = useState(lot.lotZincPct === null ? '' : String(lot.lotZincPct));
  const shown = lot.figures.contractZincPct;
  if (!canEdit)
    return (
      <span title={lot.pctNote ?? undefined}>
        {pct(shown)}
        {lot.pctSource === 'MASTER' && <span className="ml-1 text-[10px] text-slate-400">master</span>}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1" title={lot.pctNote ?? (lot.pctSource === 'MASTER' ? 'From Costing Master – type to override for this lot' : undefined)}>
      <input
        aria-label={`Contract zinc % of lot ${lot.challanNo}`}
        className="w-16 rounded border border-slate-300 px-1 py-0.5 text-right"
        placeholder={shown !== null ? String(shown) : '%'}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => { if (v !== (lot.lotZincPct === null ? '' : String(lot.lotZincPct))) void onSave(v); }}
      />
      {lot.pctSource === 'MASTER' && !v && <span className="text-[10px] text-slate-400">master</span>}
      {lot.pctNote && !v && <span className="text-[10px] text-amber-700">!</span>}
    </span>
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
                {i.challanNo} · {i.date} · {i.party || '–'} · PO {i.poNumber} · galv {kg(i.galvWtKg)} kg (linked {kg(i.linkedGalvKg)})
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
                    {l.challanNo} · {l.date} · PO {l.poNumber} · balance {kg(l.figures.balanceBlackKg)} kg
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
            {lots.map((l) => <option key={l.id} value={l.id}>{l.challanNo} · {l.date} · PO {l.poNumber}</option>)}
          </select>
          <input aria-label="Lot reference" className={fieldCls} placeholder="Lot / challan ref" value={f.lotRef} onChange={(e) => setF({ ...f, lotRef: e.target.value })} />
          <input aria-label="Document no" className={fieldCls} placeholder="Issue slip / challan no." value={f.docNo} onChange={(e) => setF({ ...f, docNo: e.target.value })} />
          <Button type="submit">Add zinc issue</Button>
        </form>
      )}
      <SimpleTable
        head={['Date', 'Galvaniser', 'Kg', ...(money ? ['Rate Rs/kg'] : []), 'Against lot', 'Ref', 'Doc no.', 'By', '']}
        align={['left', 'left', 'right', ...(money ? ['right' as const] : []), 'left', 'left', 'left', 'left', 'left']}
        empty="No zinc issued yet."
        rows={data.zincIssues.map((z) => [
          z.date,
          z.party,
          fmtNum(z.kg, 3),
          ...(money ? [z.rate === null ? '–' : fmtNum(z.rate, 2)] : []),
          z.lotLabel ?? '',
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
