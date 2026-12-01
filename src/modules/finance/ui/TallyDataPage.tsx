'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { tallyRowsAction, tallyStatusAction } from '@/app/actions/finance';
import { Card } from '@/modules/rm/ui/parts';
import type { tallyStatus } from '../server/tallyImport';
import type { getTallyRows } from '../server/voucher';
import { FinanceHeader, Table } from './parts';

type Status = Awaited<ReturnType<typeof tallyStatus>>;
type Rows = Awaited<ReturnType<typeof getTallyRows>>;

const SHOW_SKIP = new Set(['raw', 'load_run_id', 'loaded_at']);
const cell = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Finance → Tally data: what is loaded (per report) and a read-only view of the rows / one voucher (drill-down target). */
export function TallyDataPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const table = sp.get('table') ?? '';
  const id = sp.get('id');
  const [status, setStatus] = useState<Status | null>(null);
  const [rows, setRows] = useState<Rows | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    void tallyStatusAction().then((r) => (r.success ? setStatus(r.data) : setError(r.error)));
  }, []);
  const load = useCallback(async () => {
    if (!table) return setRows(null);
    const r = await tallyRowsAction(table, id, q);
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, [table, id, q]);
  useEffect(() => {
    void load();
  }, [load]);
  const cols = rows?.rows[0] ? Object.keys(rows.rows[0]).filter((k) => !SHOW_SKIP.has(k)) : [];
  return (
    <div className="flex flex-col gap-4">
      <FinanceHeader title="Tally data" sub="As exported from Tally, read-only, from 01-04-2025 (voucher GUID kept, never deleted). Loaded by scripts/tally_import.ts or the n8n daily sync (/api/n8n/tally-import). P&L, balance sheet, costing, quotations, payroll and bank details are never imported." active="/finance/tally" />
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <Card title="Reports">
        <Table head={['Report', 'Table', 'Rows', 'From', 'To', 'Last load', '']}>
          {(status ?? []).map((s) => (
            <tr key={s.code} className="border-t border-slate-100">
              <td className="px-2 py-1"><b>{s.code}</b> {s.label}</td>
              <td className="px-2 font-mono">{s.table}</td>
              <td className="px-2 text-right">{s.rows ? s.rows.toLocaleString('en-IN') : <span className="text-amber-700">not loaded</span>}</td>
              <td className="px-2">{s.from ?? ''}</td>
              <td className="px-2">{s.to ?? ''}</td>
              <td className="px-2">{s.lastRun ? `${s.lastRun.at.slice(0, 16).replace('T', ' ')} (${s.lastRun.source}: +${s.lastRun.inserted} / ~${s.lastRun.updated}${s.lastRun.rejected ? `, ${s.lastRun.rejected} rejected` : ''})` : ''}</td>
              <td className="px-2">{s.rows > 0 && <button type="button" className="text-blue-700 underline" onClick={() => router.push(`/finance/tally?table=${s.table}`)}>View rows</button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      {table && rows && (
        <Card
          title={`${rows.code} ${rows.label}${id ? ` – voucher of row ${id}` : ''}`}
          actions={!id ? <input aria-label="Search Tally rows" className="rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Search voucher / party / ref" value={q} onChange={(e) => setQ(e.target.value)} /> : undefined}
        >
          {rows.rows.length === 0 ? (
            <p className="text-sm text-slate-600">No rows.</p>
          ) : (
            <Table head={cols}>
              {rows.rows.map((r, i) => (
                <tr key={i} className={`border-t border-slate-100 ${id && String(r.id) === id ? 'bg-yellow-50' : ''}`}>
                  {cols.map((c) => <td key={c} className="whitespace-nowrap px-2 py-0.5">{cell(r[c])}</td>)}
                </tr>
              ))}
            </Table>
          )}
          {id && rows.rows[0]?.raw ? <pre className="mt-2 max-h-64 overflow-auto rounded bg-slate-50 p-2 text-[10px]">{JSON.stringify(rows.rows.find((r) => String(r.id) === id)?.raw ?? rows.rows[0].raw, null, 2)}</pre> : null}
        </Card>
      )}
    </div>
  );
}
