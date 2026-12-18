'use client';

import { Plus, Trash2 } from 'lucide-react';
import { fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import type { MarkBalance } from '@/lib/dispatch/markLines';
import { weightCheck, type MovementNet } from '@/lib/factory/kantaSlip';

// Mark-wise dispatch (Puja 18-12-2026, UPCL): choose the item, then the mark under it, then the pieces on this truck.
// A mark not loaded now stays as balance for the next truck.

export interface DispatchLineRow {
  item: string;
  markNo: string;
  pieces: string;
  /** Kanta load group (slip kind of the weighment after this mark was loaded) when the truck was weighed in parts. */
  group?: string;
}

type Stage = MovementNet['stages'][number];
const groupName = (g: Stage, i: number) => g.label || `Group ${i + 1}`;

const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });

export function DispatchMarkLines({ marks, rows, onChange, groups = [] }: { marks: MarkBalance[]; rows: DispatchLineRow[]; onChange: (r: DispatchLineRow[]) => void; groups?: Stage[] }) {
  const items = [...new Set(marks.map((m) => m.item))].sort();
  const byMark = new Map(marks.map((m) => [m.key.toUpperCase(), m]));
  const set = (i: number, patch: Partial<DispatchLineRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const taken = (i: number) => new Set(rows.filter((_, j) => j !== i).map((r) => r.markNo.toUpperCase()));
  const addAllOf = (item: string) => {
    const have = new Set(rows.map((r) => r.markNo.toUpperCase()));
    const add = marks.filter((m) => m.item === item && !m.hold && (m.balance > 0 || !m.bomConfirmed) && !have.has(m.key.toUpperCase())).map((m) => ({ item, markNo: m.key, pieces: String(m.ready !== null ? Math.min(m.ready, m.balance) || '' : '') }));
    onChange([...rows.filter((r) => r.markNo || r.pieces), ...add]);
  };
  let pcs = 0;
  let kg = 0;
  for (const r of rows) {
    const m = byMark.get(r.markNo.toUpperCase());
    const p = Number(r.pieces);
    if (m && Number.isInteger(p) && p > 0) {
      pcs += p;
      kg += (m.unitWtKg ?? 0) * p;
    }
  }
  if (!marks.length) return <p className="text-xs text-slate-500">No BOM marks on this order – mark-wise lines are not available; enter the total pieces / weight.</p>;
  return (
    <div>
      <p className={labelCls}>Marks loaded on this truck (item → mark → pieces)</p>
      <div className="flex flex-col gap-2">
        {rows.map((r, i) => {
          const m = byMark.get(r.markNo.toUpperCase());
          const opts = marks.filter((x) => (!r.item || x.item === r.item) && !taken(i).has(x.key.toUpperCase()));
          const over = m && Number(r.pieces) > m.balance;
          const notReady = m && m.ready !== null && Number(r.pieces) > m.ready;
          return (
            <div key={i} className="rounded border border-slate-200 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label={`Item, line ${i + 1}`} className={`${fieldCls} w-56`} value={r.item} onChange={(e) => set(i, { item: e.target.value, markNo: '' })}>
                  <option value="">All items</option>
                  {items.map((it) => <option key={it} value={it}>{it}</option>)}
                </select>
                <select aria-label={`Mark, line ${i + 1}`} className={`${fieldCls} w-64`} value={m?.key ?? ''} onChange={(e) => { const x = byMark.get(e.target.value.toUpperCase()); set(i, { markNo: e.target.value, item: x?.item ?? r.item }); }}>
                  <option value="">Choose mark…</option>
                  {opts.map((x) => (
                    <option key={x.key} value={x.key} disabled={x.hold || (x.bomConfirmed && x.balance <= 0)}>
                      {`${x.partNo ? `${x.partNo} · ` : ''}${x.key} – bal ${x.balance}${x.ready !== null ? ` · ready ${x.ready}` : ''}${x.hold ? ' · ON HOLD' : x.balance <= 0 ? (x.bomConfirmed ? ' · fully dispatched' : ' · BOM draft – check qty') : ''}`}
                    </option>
                  ))}
                </select>
                {groups.length > 1 && (
                  <select aria-label={`Kanta load group, line ${i + 1}`} className={`${fieldCls} w-44`} value={r.group ?? ''} onChange={(e) => set(i, { group: e.target.value })}>
                    <option value="">Load group…</option>
                    {groups.map((g, gi) => <option key={g.kind} value={g.kind}>{groupName(g, gi)}</option>)}
                  </select>
                )}
                <input aria-label={`Pieces, line ${i + 1}`} placeholder="Pcs" inputMode="numeric" className={`${fieldCls} w-24`} value={r.pieces} onChange={(e) => set(i, { pieces: e.target.value })} />
                <button type="button" aria-label={`Remove line ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => onChange(rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ item: '', markNo: '', pieces: '' }])}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {m && (
                <p className={`mt-1 text-xs ${over ? 'text-rose-600' : notReady ? 'text-amber-600' : 'text-slate-500'}`}>
                  {[m.section, m.lengthMm ? `${m.lengthMm} mm` : null, m.unitWtKg ? `${m.unitWtKg} kg/pc` : null].filter(Boolean).join(' · ')}
                  {` · BOM ${m.bomQty} · accepted ${m.accepted ?? '– (not in app)'} · dispatched ${m.dispatched} · balance ${m.balance}`}
                  {over ? (m.bomConfirmed ? ' – more than the balance, cannot save' : ' – more than the BOM balance (BOM draft – warning only)') : notReady ? ' – more than accepted (warning only)' : ''}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, { item: rows[rows.length - 1]?.item ?? '', markNo: '', pieces: '' }])}>
          <Plus /> Add mark
        </Button>
        {items.length > 0 && (
          <select aria-label="Add all marks of an item" className={`${fieldCls} w-64`} value="" onChange={(e) => e.target.value && addAllOf(e.target.value)}>
            <option value="">+ Add all ready marks of an item…</option>
            {items.map((it) => <option key={it} value={it}>{it}</option>)}
          </select>
        )}
        <span className="text-xs text-slate-600">Total on truck: {pcs} pcs · {fmt(kg)} kg (standard)</span>
      </div>
    </div>
  );
}

/**
 * Kanta net vs the standard kg of the marks picked (Puja 18-12-2026): whole truck, and per load group when the truck
 * was weighed in parts (each mark line tagged with its group). Black standard kg – a galvanised load weighs more.
 */
export function KantaVsMarks({ marks, rows, net, tolPct }: { marks: MarkBalance[]; rows: DispatchLineRow[]; net: MovementNet | null; tolPct: number | null }) {
  if (!net || net.state !== 'COMPLETE') return null;
  const byMark = new Map(marks.map((m) => [m.key.toUpperCase(), m]));
  const std = (rs: DispatchLineRow[]) => {
    let kg = 0;
    let unknown = false;
    for (const r of rs) {
      const m = byMark.get(r.markNo.toUpperCase());
      const p = Number(r.pieces);
      if (!m || !(p > 0)) continue;
      if (m.unitWtKg === null) unknown = true;
      else kg += m.unitWtKg * p;
    }
    return unknown || kg <= 0 ? null : Math.round(kg * 1000) / 1000;
  };
  const tol = tolPct ?? 0;
  const lines: { label: string; text: string; over: boolean }[] = [];
  const all = weightCheck(net.netKg, std(rows), tol, 'marks (standard black kg)');
  lines.push({ label: 'Whole truck', text: all.text, over: all.over });
  if (net.stages.length > 1) {
    net.stages.forEach((g, i) => {
      const rs = rows.filter((r) => r.group === g.kind);
      const c = rs.length ? weightCheck(g.netKg, std(rs), tol, 'its marks') : { text: `Net ${g.netKg.toLocaleString('en-IN')} kg – tag the marks of this group above`, over: false };
      lines.push({ label: groupName(g, i), text: c.text, over: c.over });
    });
  }
  return (
    <div className="mt-1 rounded border border-slate-200 bg-white p-2 text-xs">
      <b>Kanta check against the marks picked</b>
      {tolPct === null && <span className="ml-2 text-amber-700">(tolerance not set in Costing Master BOM_CHECK RECEIPT_WT_PCT)</span>}
      {lines.map((l) => (
        <p key={l.label} className={l.over ? 'font-semibold text-rose-700' : 'text-slate-700'}>{l.label}: {l.text}</p>
      ))}
    </div>
  );
}
