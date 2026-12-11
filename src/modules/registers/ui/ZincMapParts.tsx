'use client';

import { useState } from 'react';
import { fmtNum } from '@/components/ServerTable';
import { fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { ZINC_RATIO_SOURCE_LABEL } from '@/lib/registers/zincMap';
import { Card } from '@/modules/rm/ui/parts';
import { addManualZincAllocAction, deleteManualZincAllocAction, remapZincAction, setLotZincRatioAction } from '@/app/actions/galvLots';
import type { GalvOverview } from '../server/galvLots';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Zinc issued -> lots (Puja 09-12-2026): ratio cell per lot, zinc mapped per lot, Admin re-allocation + re-map.
type Run = (p: Promise<{ success: boolean; error?: string }>) => Promise<boolean>;
type Lot = GalvOverview['lots'][number];
const kg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : fmtNum(n, 1));

/** Ratio used on the lot + its source; Admin decides a lot ratio with a reason (blank = back to the GI contract). */
export function ZincRatioCell({ lot, isAdmin, run }: { lot: Lot; isAdmin: boolean; run: Run }) {
  const [edit, setEdit] = useState(false);
  const [pct, setPct] = useState('');
  const [reason, setReason] = useState('');
  const r = lot.ratio;
  const src = r.source ? ZINC_RATIO_SOURCE_LABEL[r.source] : 'No ratio';
  return (
    <span className="inline-flex flex-col items-end gap-0.5" title={`${r.label}${r.note ? ` – ${r.note}` : ''}`}>
      <span className={r.pct === null ? 'font-semibold text-amber-700' : ''}>{r.pct === null ? '–' : `${fmtNum(r.pct, 2)} %`}</span>
      <span className={`text-[10px] ${r.source === 'LOT_DECIDED' ? 'text-blue-700' : r.source === 'CONTRACT_ITEM' || r.source === 'CONTRACT_DEFAULT' ? 'text-slate-500' : 'text-amber-700'}`}>{src}</span>
      {r.note && <span className="text-[10px] text-amber-700">{r.note}</span>}
      {isAdmin && !edit && (
        <button type="button" className="text-[10px] text-blue-700 underline" onClick={() => { setPct(r.source === 'LOT_DECIDED' && r.pct !== null ? String(r.pct) : ''); setEdit(true); }}>
          {r.source === 'LOT_DECIDED' ? 'Change lot ratio' : 'Decide lot ratio'}
        </button>
      )}
      {isAdmin && edit && (
        <span className="flex flex-col items-end gap-1">
          <input aria-label={`Zinc ratio % of lot ${lot.challanNo}`} className="w-16 rounded border border-slate-300 px-1 py-0.5 text-right" placeholder="%" value={pct} onChange={(e) => setPct(e.target.value)} />
          <input aria-label="Reason" className="w-40 rounded border border-slate-300 px-1 py-0.5" placeholder="Reason (blank % = contract)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="flex gap-2">
            <button type="button" className="text-[10px] font-semibold text-blue-700 underline" onClick={async () => { if (await run(setLotZincRatioAction(lot.id, pct, reason))) setEdit(false); }}>Save</button>
            <button type="button" className="text-[10px] text-slate-600 underline" onClick={() => setEdit(false)}>Cancel</button>
          </span>
        </span>
      )}
    </span>
  );
}

/** Zinc mapped to one lot: issues + kg (+ remove for a manual row, Admin). */
export function LotZincList({ lot, isAdmin, run }: { lot: Lot; isAdmin: boolean; run: Run }) {
  const z = lot.zinc;
  return (
    <div className="mt-2">
      <b>Zinc on lot {lot.challanNo}</b>: required {kg(z.requiredKg)} kg ({lot.ratio.label}) · mapped {kg(z.mappedKg)} kg
      {z.shortKg > 0 && <span className="font-semibold text-amber-700"> · short {kg(z.shortKg)} kg</span>}
      {z.excessKg > 0 && <span className="font-semibold text-rose-700"> · excess {kg(z.excessKg)} kg</span>}
      {z.allocs.length === 0 ? (
        <p className="text-slate-500">No zinc issue mapped yet.</p>
      ) : (
        <ul className="ml-4 list-disc">
          {z.allocs.map((a, i) => (
            <li key={i}>
              Issue {a.issueLabel}: {kg(a.kg)} kg <span className="text-slate-500">({a.basis === 'AUTO' ? 'auto' : `manual – ${a.reason ?? ''}`})</span>
              {isAdmin && a.basis === 'MANUAL' && a.allocId !== null && (
                <button type="button" className="ml-2 text-rose-700 underline" onClick={() => { if (confirm('Remove this manual re-allocation? The auto mapping takes the kg again.')) void run(deleteManualZincAllocAction(a.allocId)); }}>Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Admin: stored mapping state, "Re-map now" and a manual re-allocation (issue -> lot, kg, reason). */
export function ZincMapAdmin({ data, isAdmin, run }: { data: GalvOverview; isAdmin: boolean; run: Run }) {
  const [f, setF] = useState({ issueId: '', lotId: '', kg: '', reason: '' });
  const zm = data.zincMap;
  const issue = data.zincIssues.find((z) => String(z.id) === f.issueId);
  const lots = data.lots.filter((l) => !issue || l.partyId === issue.partyId);
  const stale = zm.staleParties.map((p) => data.balances.find((b) => b.partyId === p)?.party ?? `#${p}`);
  if (!isAdmin && zm.stored && !stale.length && !zm.lotsWithoutParty) return null;
  return (
    <Card title="Zinc mapping to lots">
      <p className="text-xs text-slate-600">
        Every zinc issue is put on the galvaniser&apos;s lots automatically: the lot it was entered against first, then oldest OUT first, each lot up to its zinc required (black kg × zinc ratio); the rest
        stays as advance with the galvaniser for the next lots. Manual re-allocations (Admin, reason) are kept.
      </p>
      {!zm.stored && <p className="mt-1 text-xs font-semibold text-amber-700">Mapping shown as computed – not stored yet (migration 20261215100000_zinc_issue_allocations, then Maintenance job ZINC_MAP_0912).</p>}
      {stale.length > 0 && <p className="mt-1 text-xs text-amber-700">Stored mapping differs from the rule now for: {stale.join(', ')} – Re-map now.</p>}
      {zm.lotsWithoutParty > 0 && <p className="mt-1 text-xs text-amber-700">{zm.lotsWithoutParty} lot(s) without a galvaniser in the vendor master – zinc cannot be mapped to them.</p>}
      {isAdmin && zm.stored && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Button type="button" variant="outline" onClick={() => void run(remapZincAction())}>Re-map now</Button>
          <select aria-label="Zinc issue" className={fieldCls} value={f.issueId} onChange={(e) => setF({ ...f, issueId: e.target.value, lotId: '' })}>
            <option value="">Zinc issue…</option>
            {data.zincIssues.filter((z) => z.kg > 0).map((z) => (
              <option key={z.id} value={z.id}>{z.date} · {z.party} · {fmtNum(z.kg, 1)} kg{z.docNo ? ` · ${z.docNo}` : ''}</option>
            ))}
          </select>
          <select aria-label="Lot" className={fieldCls} value={f.lotId} onChange={(e) => setF({ ...f, lotId: e.target.value })}>
            <option value="">Lot…</option>
            {lots.map((l) => <option key={l.id} value={l.id}>{l.challanNo} · {l.date} · {worksOrderNo(l.orderId)} · short {kg(l.zinc.shortKg)} kg</option>)}
          </select>
          <input aria-label="Kg" className={`${fieldCls} w-24`} placeholder="Kg" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} />
          <input aria-label="Reason" className={`${fieldCls} max-w-xs`} placeholder="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <Button type="button" disabled={!f.issueId || !f.lotId} onClick={async () => { if (await run(addManualZincAllocAction(f))) setF({ issueId: '', lotId: '', kg: '', reason: '' }); }}>Re-allocate (manual)</Button>
        </div>
      )}
    </Card>
  );
}
