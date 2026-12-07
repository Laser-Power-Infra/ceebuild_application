'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { fieldCls } from '@/components/Modal';
import { lastPurchasesAction, applyLastPurchaseAction } from '@/app/actions/costing';
import type { PurchaseHit } from '../server/lastPurchase';
import { card, inr, td, th } from './shared';

/**
 * Bought-out rate from the last purchase (Puja 07-12-2026): search Tally purchases / POs by item name, "Use" saves
 * the rate as the bought-out rate (Rs/no) of the name given, with the voucher in its source.
 */
export function LastPurchasePanel({ isAdmin, onSaved }: { isAdmin: boolean; onSaved: () => void }) {
  const [term, setTerm] = useState('');
  const [subject, setSubject] = useState('');
  const [hits, setHits] = useState<PurchaseHit[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    setBusy(true);
    setMsg(null);
    const r = await lastPurchasesAction(term);
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    setHits(r.data);
    if (!subject.trim()) setSubject(term.trim().toUpperCase());
  };
  const use = async (h: PurchaseHit) => {
    setBusy(true);
    setMsg(null);
    const r = await applyLastPurchaseAction({ subject, src: h.src, id: h.id });
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    setMsg(`Saved: bought-out rate for ${subject.trim().toUpperCase()} = Rs ${inr(h.rate ?? 0)} per no. (${h.src === 'PO' ? 'Tally PO' : 'Tally purchase'} ${h.voucherNo ?? ''} dt ${h.date}).`);
    onSaved();
  };

  return (
    <section className={card} id="last-purchase">
      <h2 className="text-sm font-semibold">Bought-out rate from the last purchase</h2>
      <p className="mb-2 text-xs text-slate-600">Danger boards, stay sets, insulators, fittings … : search the Tally purchases and purchase orders by item name and use the latest per-no. rate as the bought-out rate.</p>
      <div className="flex flex-wrap items-end gap-2">
        <input className={`${fieldCls} w-56`} placeholder="Item name in Tally, e.g. danger" value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} />
        <Button size="sm" variant="outline" disabled={busy || !term.trim()} onClick={() => void search()}>
          Search
        </Button>
        {isAdmin && (
          <label className="flex items-center gap-1 text-xs text-slate-700">
            Save as bought-out item
            <input className={`${fieldCls} w-64`} placeholder="e.g. DANGER BOARD 33KV" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
        )}
      </div>
      {msg && <p className="mt-2 text-xs text-slate-800">{msg}</p>}
      {hits && (
        <div className="mt-2 overflow-x-auto">
          {hits.length === 0 ? (
            <p className="text-xs text-slate-600">No Tally purchase or PO line with these words.</p>
          ) : (
            <table className="min-w-full">
              <thead>
                <tr>
                  {['Date', 'From', 'Voucher', 'Supplier', 'Item (Tally)', 'Qty', 'Rate', ''].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {hits.map((h) => (
                  <tr key={`${h.src}-${h.id}`}>
                    <td className={td}>{h.date}</td>
                    <td className={td}>{h.src === 'PO' ? 'PO' : 'Purchase'}</td>
                    <td className={td}>{h.voucherNo ?? '–'}</td>
                    <td className={td}>{h.party ?? '–'}</td>
                    <td className={td}>{h.item}</td>
                    <td className={td}>
                      {h.qty ?? '–'} {h.uom ?? ''}
                    </td>
                    <td className={td}>{h.rate !== null ? `Rs ${inr(h.rate)}` : '–'}</td>
                    <td className={td}>
                      {isAdmin && h.perPiece && h.rate !== null ? (
                        <Button size="sm" variant="outline" disabled={busy || !subject.trim()} onClick={() => void use(h)}>
                          Use
                        </Button>
                      ) : !h.perPiece ? (
                        <span className="text-xs text-amber-700">not per no. / set</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
