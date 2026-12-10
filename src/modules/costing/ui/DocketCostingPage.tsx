'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Calculator, Check, FileDown, FileText, X } from 'lucide-react';
import { FormError } from '@/components/Modal';
import { docketCostingAction, overrideRateAgeAction, reviewManualPricesAction } from '@/app/actions/costing';
import type { DocketRateAge } from '../server/rateAge';
import { RateAgeBanner } from './RateAgeBanner';
import { WeldBasisPanel } from './WeldBasisPanel';
import { MATCH_LABELS, type MatchLevel } from '@/lib/costing/drawings';
import type { DocketCostRow } from '../server/compute';
import { Badge, card, inr, td, th } from './shared';
import { FINISH_LABEL, FINISH_NOT_SPECIFIED, isFinish } from '@/lib/finish';
import { quoteUnit, setsForSqm } from '@/lib/costing/units';
import { QuotationHistory } from './QuotationHistory';
import { AttachBomButton } from './AttachBomButton';
import { BomCheckPanel } from '@/modules/bomCheck/ui/BomCheckPanel';
import { OfferAutoSendPanel } from '@/modules/offer/ui/OfferAutoSendPanel';

type Data = {
  docket: { id: number; docketNo: string | null; partyName: string | null; utility: string | null; state: string | null; deliveryLocation: string | null; deliveryState?: string | null };
  rows: DocketCostRow[];
  total: number;
  offerTotal: number;
  minVaPct: number | null;
  blocked: string[];
  destination?: { state: string | null; source: string | null; note: string };
  freightFlag?: string | null;
  priceExWorks?: boolean;
  rateAge?: DocketRateAge | null;
};

const UNIT_LABEL: Record<string, string> = { KG: 'kg', MT: 'MT', SET: 'set', NOS: 'no.', MTR: 'm' };
const u = (x: string | null) => (x ? (UNIT_LABEL[x] ?? x.toLowerCase()) : '?');

export function DocketCostingPage({ docketId, isAdmin = false, canPdf = false }: { docketId: number; isAdmin?: boolean; canPdf?: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await docketCostingAction(docketId);
    if (r.success) setData(r.data);
    else setError(r.error);
  }, [docketId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data) return <div className="p-6 text-sm text-slate-700">{error || 'Loading…'}</div>;
  const { docket, rows } = data;
  const done = rows.filter((r) => r.costingId).length;
  const manualRows = rows.filter((r) => r.manual);
  const reviewable = manualRows.filter((r) => r.manual?.review !== 'APPROVED');

  const review = async (ids: number[], decision: 'APPROVED' | 'REJECTED', note: string) => {
    if (decision === 'REJECTED' && !note.trim()) {
      setError('Give the remarks for the rejection.');
      return;
    }
    setBusy(true);
    setError('');
    const r = await reviewManualPricesAction(ids, decision, note);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setPicked(new Set());
    setRemarks('');
    await load();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/?tab=dockets" className="inline-flex items-center gap-1 text-xs text-slate-700 hover:text-slate-800">
            <ArrowLeft className="h-3.5 w-3.5" /> Dockets
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-slate-900">Costing – {docket.docketNo ?? `docket #${docket.id}`}</h1>
          <p className="text-xs text-slate-700">
            {docket.partyName} · {docket.utility ?? 'no utility'} · {docket.state ?? ''}
            {docket.deliveryLocation ? ` → ${docket.deliveryLocation}` : ''}
            {data.destination?.state ? ` · freight to ${data.destination.state}` : ''} · {done} of {rows.length} item(s) costed from a BOM
            {manualRows.length ? ` · ${manualRows.length} manual line(s)` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {canPdf && <AttachBomButton docketId={docket.id} onDone={() => void load()} />}
          {canPdf && (
            <a
              href={`/api/costing/docket/${docket.id}/pdf?download=1`}
              title="Internal costing sheet of every item (applied costing, else the latest saved) – not for the customer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              <FileDown className="h-4 w-4" /> Download costing PDF (all items)
            </a>
          )}
          <Link href={`/quotation/${docket.id}`} target="_blank" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700">
            <FileText className="h-4 w-4" /> Offer PDF
          </Link>
        </div>
      </div>
      <FormError error={error} />
      {/* Puja 30-11: freight goes to the delivery destination; no destination must not make the offer silently ex-works. */}
      {data.freightFlag && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
          <b>Destination state missing – freight not included:</b> {data.freightFlag}
        </div>
      )}
      {data.priceExWorks && data.destination?.state && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Price basis is ex-works, but freight to {data.destination.state} is in the costing – check the price basis or the delivery state.
        </div>
      )}
      {/* Puja 06-12-2026: one-line banner + collapsed table of only the rates this docket's costings use. */}
      {data.rateAge && (
        <RateAgeBanner
          report={data.rateAge.report}
          gate={data.rateAge.gate}
          override={data.rateAge.override}
          backHref={`/costing/docket/${docket.id}`}
          isAdmin={isAdmin}
          onOverride={async (reason) => {
            setBusy(true);
            const r = await overrideRateAgeAction(docket.id, reason);
            setBusy(false);
            if (!r.success) return setError(r.error);
            await load();
          }}
        />
      )}
      <WeldBasisPanel docketId={docketId} canEdit={canPdf} onSaved={load} />
      {data.blocked.length > 0 && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
          <b>The offer cannot be finalised yet:</b>
          <ul className="mt-1 list-disc pl-5">
            {data.blocked.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      {isAdmin && reviewable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
          <span className="font-semibold text-slate-800">Manual prices – {picked.size} of {reviewable.length} picked</span>
          <button type="button" className="text-blue-800 hover:underline" onClick={() => setPicked(new Set(reviewable.map((r) => r.itemId)))}>
            pick all
          </button>
          <input
            aria-label="Remarks"
            className="h-7 min-w-[240px] flex-1 rounded border border-slate-300 px-2"
            placeholder="Remarks (needed to reject)"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
          />
          <button type="button" disabled={busy || !picked.size} onClick={() => void review([...picked], 'APPROVED', remarks)} className="inline-flex h-7 items-center gap-1 rounded bg-emerald-600 px-2 font-semibold text-white disabled:opacity-40">
            <Check className="h-3.5 w-3.5" /> Approve picked
          </button>
          <button type="button" disabled={busy || !picked.size} onClick={() => void review([...picked], 'REJECTED', remarks)} className="inline-flex h-7 items-center gap-1 rounded bg-rose-600 px-2 font-semibold text-white disabled:opacity-40">
            <X className="h-3.5 w-3.5" /> Reject picked
          </button>
        </div>
      )}
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1300px] border-collapse">
          <thead>
            <tr>
              {isAdmin && <th className={th} />}
              <th className={th}>Item (party)</th>
              <th className={th}>Our item</th>
              <th className={`${th} text-right`}>Qty</th>
              <th className={th}>BOM</th>
              <th className={th}>Drawing</th>
              <th className={`${th} text-right`}>Price on offer</th>
              <th className={`${th} text-right`}>In the enquiry&apos;s unit</th>
              <th className={`${th} text-right`}>VA %</th>
              <th className={`${th} text-right`}>Rs / set</th>
              <th className={`${th} text-right`}>N&amp;B + bought-out</th>
              <th className={`${th} text-right`}>Item total (Rs)</th>
              <th className={th}>Checks</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td className={`${td} py-6 text-center text-slate-700`} colSpan={14}>This docket has no items.</td>
              </tr>
            )}
            {rows.map((r) => {
              const m = r.manual;
              const canPick = isAdmin && m && m.review !== 'APPROVED';
              return (
                <tr key={r.itemId}>
                  {isAdmin && (
                    <td className={td}>
                      {canPick && (
                        <input
                          type="checkbox"
                          aria-label={`Pick item ${r.itemId}`}
                          checked={picked.has(r.itemId)}
                          onChange={(e) => {
                            const n = new Set(picked);
                            if (e.target.checked) n.add(r.itemId);
                            else n.delete(r.itemId);
                            setPicked(n);
                          }}
                        />
                      )}
                    </td>
                  )}
                  <td className={`${td} font-semibold`}>
                    {r.itemNameParty ?? '–'}
                    {r.freightChanged && <div className="mt-0.5 rounded bg-amber-50 px-1 text-[11px] font-normal text-amber-900">{r.freightChanged}</div>}
                  </td>
                  <td className={td}>
                    {r.ourItemName ?? '–'}
                    {/* Puja 30-11: finish is mandatory; galvanising only when it is HDG. */}
                    <div className="mt-0.5">
                      <Badge tone={!isFinish(r.finish) ? 'red' : r.finishBlockers.length ? 'amber' : 'slate'}>
                        {isFinish(r.finish) ? FINISH_LABEL[r.finish] : FINISH_NOT_SPECIFIED}
                        {r.finishSource === 'CONFIRMED' ? ' · confirmed' : ''}
                      </Badge>
                      {r.bomGalvanised !== null && <div className="text-[10px] text-slate-600">BOM costed {r.bomGalvanised ? 'galvanised' : 'not galvanised'}</div>}
                    </div>
                    {isAdmin && isFinish(r.finish) && r.finishSource !== 'CONFIRMED' && r.finishBlockers.some((b) => b.includes('finish') || b.startsWith(FINISH_NOT_SPECIFIED)) && (
                      <button
                        type="button"
                        disabled={busy}
                        className="text-[11px] font-semibold text-blue-800 hover:underline"
                        onClick={async () => {
                          const note = window.prompt(`Confirm finish "${FINISH_LABEL[r.finish as keyof typeof FINISH_LABEL]}" with the party – note (e.g. mail of dd-mm)`);
                          if (note === null) return;
                          setBusy(true);
                          const res = await fetch('/api/items', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.itemId, confirmFinish: true, finishNote: note }) });
                          setBusy(false);
                          if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? 'Could not confirm the finish.');
                          await load();
                        }}
                      >
                        Confirm finish
                      </button>
                    )}
                  </td>
                  <td className={`${td} text-right`}>
                    {r.qty ?? '–'} {r.uom ?? ''}
                    {/* Quote unit SQM (KESCo DTR fencing): costed per set, offered per sqm via sqm per set. */}
                    {quoteUnit(r.uom) === 'SQM' && (
                      <div className="text-[11px]">
                        <span className={r.sqmPerSet ? 'text-slate-600' : 'font-semibold text-rose-800'}>{r.sqmPerSet ? `${r.sqmPerSet} sqm/set${r.qty ? ` = ${setsForSqm(Number(r.qty), r.sqmPerSet) ?? '?'} sets` : ''}` : 'sqm per set not set'}</span>
                        {canPdf && (
                          <button
                            type="button"
                            disabled={busy}
                            className="ml-1 font-semibold text-blue-800 hover:underline"
                            onClick={async () => {
                              const v = window.prompt('Sqm per set / enclosure (e.g. 28.8 for KESCo DTR fencing)', r.sqmPerSet ? String(r.sqmPerSet) : '28.8');
                              if (v === null) return;
                              setBusy(true);
                              const res = await fetch('/api/items', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.itemId, sqmPerSet: v }) });
                              setBusy(false);
                              if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? 'Could not save sqm per set.');
                              await load();
                            }}
                          >
                            edit
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                  <td className={`${td} text-xs`}>
                    {/* Puja 30-11 (P2): the assembly / BOM this item is quoted on. */}
                    {!r.bomId ? (
                      r.offerBom.blocker ? <Badge tone="red">{r.offerBom.blocker}</Badge> : <Badge tone={r.offerBom.structure ? 'amber' : 'slate'}>{r.offerBom.structure ? 'No BOM' : 'Bought-out – no BOM needed'}</Badge>
                    ) : (
                      <>
                        {r.bomStatus === 'CONFIRMED' ? <Badge tone="green">Confirmed</Badge> : <Badge tone="amber">Draft</Badge>}
                        <div className="mt-0.5 text-slate-700">{r.offerBom.label}</div>
                        <div className="text-slate-600">
                          {r.offerBom.wtPerSetKg !== null ? `${inr(r.offerBom.wtPerSetKg, 2)} kg/set` : 'kg/set –'} · {r.offerBom.marks} mark(s)
                          {r.offerBom.structures > 1 ? ` · ${r.offerBom.structures} structures` : ''}
                        </div>
                        {r.offerBom.assemblyDrawingId && (
                          <a className="text-blue-800 underline" href={`/api/generated-drawings/${r.offerBom.assemblyDrawingId}`} target="_blank" rel="noreferrer">
                            Assembly drawing
                          </a>
                        )}
                      </>
                    )}
                  </td>
                  <td className={td}>
                    {r.drawingRef ?? '–'}
                    {r.matchLevel && <span className="ml-1"><Badge tone={r.matchLevel === 'ANY_ITEM' ? 'amber' : 'slate'}>{MATCH_LABELS[r.matchLevel as MatchLevel]}</Badge></span>}
                  </td>
                  <td className={`${td} text-right`}>
                    {r.price ? `Rs ${r.price}/${r.uomOfQtn ?? r.uom ?? ''}` : '–'}
                    {/* 30-11: freight per kg – from the costing (inside the price, read-only) or typed (manual, no costing). */}
                    {r.freight.source && (
                      <div className="text-[10px] text-slate-600" title={r.freight.note ?? ''}>
                        freight Rs {r.freight.perKg ?? '–'}/kg · {r.freight.source === 'COSTING' ? 'from costing (in price)' : 'manual'}
                      </div>
                    )}
                    {m && (
                      <div className="mt-0.5 flex flex-col items-end gap-0.5">
                        <Badge tone={m.review === 'APPROVED' ? 'amber' : 'red'}>
                          manual – not system costed ·{' '}
                          {m.review === 'APPROVED' ? `approved by ${m.reviewedBy ?? '?'}` : m.review === 'REJECTED' ? `rejected by ${m.reviewedBy ?? '?'}` : 'Admin approval pending'}
                        </Badge>
                        {m.at && <span className="text-[10px] text-slate-600">{new Date(m.at).toLocaleString('en-IN')}{m.remarks ? ` – ${m.remarks}` : ''}</span>}
                        {isAdmin && m.review !== 'APPROVED' && (
                          <span className="flex gap-2 text-[11px] font-semibold">
                            <button type="button" disabled={busy} className="text-emerald-700 hover:underline" onClick={() => void review([r.itemId], 'APPROVED', window.prompt('Remarks (optional)') ?? '')}>
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              className="text-rose-700 hover:underline"
                              onClick={() => {
                                const note = window.prompt('Reason for rejecting this manual price');
                                if (note !== null) void review([r.itemId], 'REJECTED', note);
                              }}
                            >
                              Reject
                            </button>
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className={`${td} text-right text-xs`}>
                    {r.unit.mismatch ? (
                      <Badge tone="amber">{r.unit.mismatch}</Badge>
                    ) : r.unit.rateInEnquiryUnit === null ? (
                      '–'
                    ) : (
                      <>
                        <div className="font-semibold">
                          Rs {inr(r.unit.rateInEnquiryUnit)}/{u(r.unit.enquiryUnit)} · Rs {inr(r.unit.offerValue ?? 0, 0)}
                        </div>
                        {!r.unit.same && r.unit.working && <div className="text-slate-600">{r.unit.working}</div>}
                        {r.unit.ratePerKg !== null && r.unit.enquiryUnit !== 'KG' && <div className="text-slate-600">Rs {inr(r.unit.ratePerKg)}/kg{r.unit.kgPerEnquiryUnit && r.unit.enquiryUnit !== 'MT' ? ` · ${inr(r.unit.kgPerEnquiryUnit, 3)} kg/${u(r.unit.enquiryUnit)}` : ''}</div>}
                      </>
                    )}
                  </td>
                  <td className={`${td} text-right`}>
                    {m ? (
                      r.manualVa?.vaPct !== null && r.manualVa?.vaPct !== undefined ? (
                        <span title={`Offer Rs ${r.unit.ratePerKg}/kg vs cost Rs ${r.cost.perKg}/kg (${r.cost.note ?? ''})`}>
                          <Badge tone={r.manualVa.belowMin ? 'red' : 'slate'}>{r.manualVa.vaPct}%{r.manualVa.belowMin ? ` < min ${data.minVaPct}%` : ''}</Badge>
                          <div className="text-[10px] text-slate-600">cost Rs {r.cost.perKg}/kg{r.cost.basis === 'ESTIMATE' ? ' (estimate)' : ''}</div>
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-800" title={r.cost.note ?? ''}>no cost basis</span>
                      )
                    ) : (
                      (r.vaPct ?? '–')
                    )}
                  </td>
                  {/* Per set only when the enquiry is in sets / nos (CEE-000540 is in m: shown in the enquiry-unit column). */}
                  <td className={`${td} text-right`}>{r.unit.enquiryUnit === 'SET' || r.unit.enquiryUnit === 'NOS' ? inr(r.sellPerSet) : '–'}</td>
                  <td className={`${td} text-right`}>{r.costingId ? inr((r.nbSellTotal ?? 0) + (r.boSellTotal ?? 0), 0) : '–'}</td>
                  {/* Minmoy 10-12-2026 (CEE-000548 Stay Set Complete): a manual-priced line without a BOM costing shows its offer value (qty x rate in the enquiry unit), marked "manual". */}
                  <td className={`${td} text-right font-semibold`}>
                    {r.sellTotal !== null ? inr(r.sellTotal, 0) : r.unit.offerValue !== null ? (
                      <span title="Manual price: qty x rate in the enquiry's unit (no BOM costing)">
                        {inr(r.unit.offerValue, 0)}
                        <div className="text-[10px] font-normal text-amber-800">manual</div>
                      </span>
                    ) : '–'}
                  </td>
                  <td className={td}>
                    {r.flags?.belowMinVa && <Badge tone="red">below min VA</Badge>}
                    {r.flags?.variancePct !== null && r.flags?.variancePct !== undefined && (
                      <span className="ml-1"><Badge tone={Math.abs(r.flags.variancePct) > 10 ? 'amber' : 'slate'}>{r.flags.variancePct > 0 ? '+' : ''}{r.flags.variancePct}% vs last</Badge></span>
                    )}
                  </td>
                  <td className={td}>
                    <Link href={`/costing/${r.itemId}`} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-800 hover:underline">
                      <Calculator className="h-3.5 w-3.5" /> {r.bomId ? 'Open' : 'Create BOM'}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td className={`${td} font-bold`} colSpan={isAdmin ? 7 : 6}>Offer value in the enquiry&apos;s units (every priced line)</td>
              <td className={`${td} text-right font-bold`}>{inr(data.offerTotal, 0)}</td>
              <td className={`${td} font-bold`} colSpan={3}>Items costed from BOM (incl. N&amp;B, bought-out)</td>
              <td className={`${td} text-right font-bold`}>{inr(data.total, 0)}</td>
              <td className={td} colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
      <BomCheckPanel docketId={docketId} isAdmin={isAdmin} canRun={canPdf} />
      <OfferAutoSendPanel docketId={docketId} isAdmin={isAdmin} canEdit={canPdf} />
      <QuotationHistory docketId={docketId} isAdmin={isAdmin} />
    </div>
  );
}
