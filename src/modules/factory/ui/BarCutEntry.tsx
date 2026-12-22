'use client';

import { useMemo, useState } from 'react';
import { saveCardEntryForm } from '@/app/actions/stores';
import { piecesFromBars } from '@/lib/factory/stageFlow';
import { worksOrderNo } from '@/lib/orders/worksOrder';

/**
 * Cutting entry by bars (Puja 22-12-2026: "page shuru ho section ke selection se, kis length me katna tha wo dikhega,
 * kitne bars cut hue wo entry, then jis length me kata wo auto dikhega, user OK karega aur entry save"):
 *   1 section → 2 the bar cards of that section with their cutting pattern → 3 bars cut → 4 the pieces per cut length /
 *   order · mark worked out by the card plan (same split as "Split by the card") → 5 OK → saved through the card entry
 *   (saveCardEntryForm, splitBy = bars). Nothing is booked before OK.
 */
export interface BarCutCard {
  cardId: number;
  cardNo: string;
  section: string;
  barLengthMm: number;
  bars: number;
  operation: string;
  machineId: number | null;
  machineCode: string | null;
  /** "Bars 1–4 (6000): 2296 × 2 + …" – the card's cutting pattern. */
  pattern: string[];
  lines: { id: number; orderId: number; markNo: string; cutLengthMm: number; planned: number; balance: number }[];
}

const box: React.CSSProperties = { width: '100%' };

export function BarCutEntry({ cards, machines, back, field, btn }: { cards: BarCutCard[]; machines: { id: number; code: string }[]; back: string; field: string; btn: string }) {
  const open = cards.filter((c) => c.lines.some((l) => l.balance > 0));
  const sections = [...new Set(open.map((c) => c.section))].sort();
  const [section, setSection] = useState('');
  const [cardId, setCardId] = useState<number | null>(null);
  const [bars, setBars] = useState('');
  const [ok, setOk] = useState(false);
  const inSection = open.filter((c) => c.section === section);
  const card = inSection.find((c) => c.cardId === cardId) ?? null;
  const nBars = Number(bars);

  const plannedPcs = card ? card.lines.reduce((t, l) => t + Math.max(0, l.planned), 0) : 0;
  const perBar = card && card.bars > 0 ? plannedPcs / card.bars : 0;
  const balancePcs = card ? card.lines.reduce((t, l) => t + Math.max(0, l.balance), 0) : 0;
  const barsLeft = perBar > 0 ? Math.ceil(balancePcs / perBar) : 0;

  const split = useMemo(() => {
    if (!card || !(nBars > 0) || !Number.isInteger(nBars)) return null;
    return piecesFromBars(nBars, { plannedBars: card.bars, lines: card.lines.map((l) => ({ key: String(l.id), planned: l.planned, balance: Math.max(0, l.balance) })) });
  }, [card, nBars]);
  const rows = card && split ? card.lines.map((l) => ({ ...l, pcs: split.pcs.get(String(l.id)) ?? 0 })).filter((r) => r.pcs > 0) : [];
  const tooMany = !!split && split.left > 0;

  if (!open.length) return <p className="small muted">No bar card with pieces left to cut right now.</p>;

  return (
    <form action={saveCardEntryForm} className="grid gap-3">
      <input type="hidden" name="_back" value={back} />
      <input type="hidden" name="splitBy" value="bars" />
      {card && <input type="hidden" name="lineIds" value={card.lines.filter((l) => l.balance > 0).map((l) => l.id).join(',')} />}
      {card && <input type="hidden" name="operation" value={card.operation} />}
      {card?.machineId && <input type="hidden" name="machineId" value={card.machineId} />}

      <label className="text-sm">1 · Section cut
        <select value={section} onChange={(e) => { setSection(e.target.value); setCardId(null); setBars(''); setOk(false); }} className={field} style={box} required>
          <option value="" disabled>Pick the section</option>
          {sections.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>

      {section && (
        <div className="text-sm">2 · Bar · lengths to cut (card plan)
          <div className="grid gap-1" style={{ marginTop: 4 }}>
            {inSection.map((c) => {
              const pb = c.bars > 0 ? c.lines.reduce((t, l) => t + Math.max(0, l.planned), 0) / c.bars : 0;
              const left = pb > 0 ? Math.ceil(c.lines.reduce((t, l) => t + Math.max(0, l.balance), 0) / pb) : 0;
              return (
                <label key={c.cardId} className="rounded-lg border border-slate-200 p-2" style={{ display: 'block', background: c.cardId === cardId ? '#eef7f5' : undefined }}>
                  <input type="radio" name="cardPick" checked={c.cardId === cardId} onChange={() => { setCardId(c.cardId); setBars(''); setOk(false); }} />{' '}
                  <b>{c.barLengthMm} mm bar</b> · {c.cardNo} · bars left {left} of {c.bars}{c.machineCode ? ` · ${c.machineCode}` : ' · no machine'}
                  <div className="small muted" style={{ marginLeft: 20 }}>{c.pattern.length ? c.pattern.map((p, i) => <div key={i}>{p}</div>) : [...new Set(c.lines.map((l) => l.cutLengthMm))].join(' + ') + ' mm'}</div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {card && (
        <>
          {!card.machineId && (
            <label className="text-sm">Machine (the card has none)
              <select name="machineId" required defaultValue="" className={field} style={box}>
                <option value="" disabled>Pick the machine</option>
                {machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
              </select>
            </label>
          )}
          <label className="text-sm">3 · Bars cut ({card.barLengthMm} mm)
            <input name="barsUsed" type="number" min={1} max={Math.max(1, barsLeft)} step={1} required value={bars} onChange={(e) => { setBars(e.target.value); setOk(false); }} className={field} style={box} />
          </label>
        </>
      )}

      {card && split && (
        <div className="text-sm">4 · Pieces cut – worked out from the card ({split.perBar} pcs per bar)
          <table className="w-full text-sm" style={{ marginTop: 4 }}>
            <thead><tr><th className="text-left">Cut length</th><th className="text-left">Order · mark</th><th className="text-right">Pcs</th></tr></thead>
            <tbody>
              {rows.sort((a, b) => b.cutLengthMm - a.cutLengthMm).map((r) => (
                <tr key={r.id}><td>{r.cutLengthMm} mm</td><td>{worksOrderNo(r.orderId)} · {r.markNo}</td><td className="text-right"><b>{r.pcs}</b></td></tr>
              ))}
              <tr><td colSpan={2}><b>Total</b></td><td className="text-right"><b>{rows.reduce((t, r) => t + r.pcs, 0)}</b></td></tr>
            </tbody>
          </table>
          {tooMany && <p className="small" style={{ color: 'var(--bad)', margin: '4px 0 0' }}>{nBars} bars give {split.total} pcs – {split.left} more than still open on {card.cardNo}. Enter fewer bars.</p>}
        </div>
      )}

      {card && split && !tooMany && rows.length > 0 && (
        <>
          <label className="text-sm"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> 5 · <b>OK</b> – these lengths and pieces were cut</label>
          <button className={btn} disabled={!ok}>Save entry</button>
        </>
      )}
    </form>
  );
}
