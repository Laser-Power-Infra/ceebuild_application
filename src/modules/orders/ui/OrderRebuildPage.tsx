'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { rebuildRowsAction, rebuildStepAction } from '@/app/actions/orderRebuild';
import type { RebuildRow } from '../server/rebuild';

type Res = { step: string; ok: boolean; note: string }[];
const STEPS: { key: string; label: string; hint: string }[] = [
  { key: 'BOM', label: 'Re-BOM', hint: 'AI reads the approved drawings again → draft BOM' },
  { key: 'AD', label: 'AD drawing', hint: 'Assembly drawings from the approved sheets' },
  { key: 'PD', label: 'Part drawing', hint: 'One production drawing per mark (holes / bends / welds)' },
  { key: 'INDENT', label: 'Indent', hint: 'Draft indent – you verify and issue' },
  { key: 'JOB', label: 'Job card', hint: 'Cutting / punching / bending / welding from the drawing details (no AI)' },
];
const chip = (ok: boolean) => `rounded px-1.5 py-0.5 text-xs ${ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`;

/** Order Rebuild (Puja 13-12-2026): per live order a button per section + Run all; problems listed so wrong data can be fixed. */
export function OrderRebuildPage({ orderId }: { orderId?: number }) {
  const [rows, setRows] = useState<RebuildRow[] | null>(null);
  const [only, setOnly] = useState(true);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<number, Res>>({});

  const load = useCallback(async () => {
    const r = await rebuildRowsAction(only, orderId);
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, [only, orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (id: number, step: string) => {
    setBusy(`${id}:${step}`);
    setError('');
    const r = await rebuildStepAction(id, step);
    setBusy(null);
    if (!r.success) {
      setError(r.error);
      return;
    }
    setResults((x) => ({ ...x, [id]: r.data }));
    void load();
  };

  const shown = (rows ?? []).filter((r) => !q || `${r.po} ${r.client ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <h1 className="text-lg font-semibold">Order Rebuild – BOM, drawings, indent, job card</h1>
        <p className="text-sm text-slate-600">
          Order: Re-BOM → AD drawing → Part drawing → Indent → Job card. "Run all" does all five. Nothing is issued or confirmed here: the BOM stays draft till validated, the indent stays DRAFT till you issue it.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Only orders with wrong / missing data
        </label>
        <input className="h-8 rounded border border-slate-300 px-2" placeholder="Search PO / client" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-slate-500">{rows ? `${shown.length} order(s)` : 'loading…'}</span>
      </div>
      {error && <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
      {shown.map((r) => (
        <div key={r.orderId} className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <Link href={`/orders/${r.orderId}`} className="font-semibold text-blue-700 underline">{r.po}</Link>
            <span className="text-sm text-slate-500">{r.client}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-1 text-xs">
            <span className={chip(r.approvedFiles > 0)}>Approved dwg {r.approvedFiles}</span>
            <span className={chip(!!r.bomStatus && r.bomLines > 0 && !r.bomNoQty && !r.bomNoLen)}>BOM {r.bomStatus ?? '–'} · {r.bomLines} lines{r.bomNoQty ? ` · ${r.bomNoQty} no qty` : ''}{r.bomNoLen ? ` · ${r.bomNoLen} no length` : ''}</span>
            <span className={chip(r.adCurrent > 0)}>AD {r.adCurrent}</span>
            <span className={chip(r.pdCurrent > 0)}>Part dwg {r.pdCurrent}</span>
            <span className={chip(!!r.indentStatus)}>Indent {r.indentStatus ?? '–'}</span>
            <span className={chip(!r.cutOnly && !r.pdHeld)}>Job card {r.cardLines} lines{r.cutOnly ? ` · ${r.cutOnly} cutting only` : ''}{r.pdHeld ? ` · ${r.pdHeld} on hold` : ''}</span>
          </div>
          {r.problems.length > 0 && <div className="mt-1 text-xs text-red-700">{r.problems.join(' · ')}</div>}
          <div className="mt-2 flex flex-wrap gap-2">
            {STEPS.map((s) => (
              <Button key={s.key} size="sm" variant="outline" title={s.hint} disabled={!!busy} onClick={() => run(r.orderId, s.key)}>
                {busy === `${r.orderId}:${s.key}` ? '…' : s.label}
              </Button>
            ))}
            {r.bomStatus === 'CORRECT' && (
              <Button
                size="sm"
                variant="outline"
                title="New DRAFT BOM from the drawings over the ✓ Correct BOM (kept as history) – validate again"
                disabled={!!busy}
                onClick={() => window.confirm(`${r.po}: make a new DRAFT BOM from the drawings? The ✓ Correct BOM stays as history and the new one must be validated again.`) && run(r.orderId, 'BOM_FORCE')}
              >
                {busy === `${r.orderId}:BOM_FORCE` ? '…' : 'Re-BOM over ✓ Correct'}
              </Button>
            )}
            <Button size="sm" disabled={!!busy} onClick={() => run(r.orderId, 'ALL')}>
              {busy === `${r.orderId}:ALL` ? 'Running…' : 'Run all'}
            </Button>
          </div>
          {results[r.orderId] && (
            <ul className="mt-2 space-y-1 text-xs">
              {results[r.orderId].map((x, i) => (
                <li key={i} className={x.ok ? 'text-slate-700' : 'text-red-700'}>
                  <b>{x.ok ? '✓' : '✗'} {x.step}:</b> <span className="whitespace-pre-line">{x.note}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
