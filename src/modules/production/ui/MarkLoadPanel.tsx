'use client';

import { useMemo, useState } from 'react';
import { fmtNum } from '@/components/ServerTable';
import type { MarkLoad } from '@/lib/planning/machines';
import { worksOrderNo } from '@/lib/orders/worksOrder';

type Sort = 'units' | 'hours' | 'mark' | 'pending';
type Status = 'ALL' | 'PENDING' | 'DONE';

// Rule 241 (Puja 11-12-2026): marks are grouped by works order no. WO-<id> – no client PO, project ref. or State.
const poLabel = (m: MarkLoad) => (m.po ? worksOrderNo(m.po.orderId) : '–');
const poSub = (_m: MarkLoad) => '';

/** Links of a mark: its job card (order production plan) and its production drawing (in-app viewer). */
export function MarkLinks({ m }: { m: MarkLoad }) {
  if (!m.po) return null;
  const q = `orderId=${m.po.orderId}&mark=${encodeURIComponent(m.markNo)}`;
  return (
    <span className="whitespace-nowrap">
      <a className="text-blue-700 hover:underline" href={`/orders/${m.po.orderId}?tab=production&mark=${encodeURIComponent(m.markNo)}`}>job card</a>
      {' · '}
      <a className="text-blue-700 hover:underline" href={`/api/generated-drawings/part?${q}`} target="_blank" rel="noreferrer">part drg</a>
    </span>
  );
}

/**
 * Marks of one operation on the machine load (Puja 28-11-2026): collapsed = count per works order; "Show all"
 * expands every mark grouped by works order no. with qty and hours, search, sort and filters (WO, mark,
 * done / pending). Replaces the old "…and N more marks" text.
 */
export function MarkLoadPanel({ marks, unit }: { marks: MarkLoad[]; unit: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [po, setPo] = useState('ALL');
  const [status, setStatus] = useState<Status>('ALL');
  const [sort, setSort] = useState<Sort>('units');

  const byPo = useMemo(() => {
    const g = new Map<string, { key: string; sub: string; marks: MarkLoad[]; pieces: number; hours: number }>();
    for (const m of marks) {
      const k = poLabel(m);
      const x = g.get(k) ?? { key: k, sub: poSub(m), marks: [], pieces: 0, hours: 0 };
      x.marks.push(m);
      x.pieces += m.pieces;
      x.hours += m.hours ?? 0;
      g.set(k, x);
    }
    return [...g.values()].sort((a, b) => b.marks.length - a.marks.length);
  }, [marks]);

  const groups = useMemo(() => {
    const term = q.trim().toUpperCase();
    const cmp = (a: MarkLoad, b: MarkLoad) =>
      sort === 'mark' ? a.markNo.localeCompare(b.markNo, undefined, { numeric: true }) : sort === 'hours' ? (b.hours ?? 0) - (a.hours ?? 0) : sort === 'pending' ? b.pieces - a.pieces : b.units - a.units;
    return byPo
      .filter((g) => po === 'ALL' || g.key === po)
      .map((g) => ({
        ...g,
        rows: g.marks
          .filter((m) => (status === 'ALL' || m.status === status) && (!term || m.markNo.toUpperCase().includes(term) || g.key.toUpperCase().includes(term) || g.sub.toUpperCase().includes(term)))
          .sort(cmp),
      }))
      .filter((g) => g.rows.length > 0);
  }, [byPo, q, po, status, sort]);

  const shown = groups.reduce((a, g) => a + g.rows.length, 0);
  const sel = 'rounded border border-slate-300 bg-white px-1.5 py-1 text-xs';

  return (
    <div className="text-xs">
      <div className="mb-1 flex flex-wrap items-center gap-1.5">
        <span className="font-semibold text-slate-600">{marks.length} marks:</span>
        {byPo.map((g) => (
          <button
            key={g.key}
            type="button"
            onClick={() => {
              setPo(g.key);
              setOpen(true);
            }}
            className="rounded-full border border-slate-200 bg-white px-2 py-0.5 hover:border-blue-300 hover:text-blue-700"
            title={g.sub || undefined}
          >
            {g.key}
            {g.sub ? ` (${g.sub})` : ''} – {g.marks.length} marks
          </button>
        ))}
        <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Hide marks' : `Show all ${marks.length} marks`}
        </button>
      </div>
      {open && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-2">
            <input aria-label="Search mark or WO no." placeholder="Search mark / WO no." className={`${sel} w-48`} value={q} onChange={(e) => setQ(e.target.value)} />
            <select aria-label="Works order" className={sel} value={po} onChange={(e) => setPo(e.target.value)}>
              <option value="ALL">All works orders</option>
              {byPo.map((g) => (
                <option key={g.key} value={g.key}>{g.key}</option>
              ))}
            </select>
            <select aria-label="Status" className={sel} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
              <option value="ALL">Done + pending</option>
              <option value="PENDING">Pending</option>
              <option value="DONE">Done</option>
            </select>
            <select aria-label="Sort" className={sel} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="units">Sort: load ({unit})</option>
              <option value="hours">Sort: hours</option>
              <option value="pending">Sort: pending pcs</option>
              <option value="mark">Sort: mark</option>
            </select>
            <span className="text-slate-500">{shown} shown</span>
          </div>
          <div className="max-h-96 overflow-auto">
            <table className="min-w-full">
              <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-2 py-1 font-semibold">Mark</th>
                  <th className="px-2 py-1 text-right font-semibold">Pending pcs</th>
                  <th className="px-2 py-1 text-right font-semibold">Done / total</th>
                  <th className="px-2 py-1 text-right font-semibold">{unit}</th>
                  <th className="px-2 py-1 text-right font-semibold">Hours</th>
                  <th className="px-2 py-1 font-semibold">Status</th>
                  <th className="px-2 py-1 font-semibold">Open</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <GroupRows key={g.key} label={g.key} sub={g.sub} rows={g.rows} />
                ))}
                {groups.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-2 py-3 text-center text-slate-500">No marks match.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function GroupRows({ label, sub, rows }: { label: string; sub: string; rows: MarkLoad[] }) {
  const hours = rows.reduce((a, m) => a + (m.hours ?? 0), 0);
  return (
    <>
      <tr className="border-t border-slate-200 bg-slate-50/70">
        <td colSpan={7} className="px-2 py-1 font-semibold text-slate-700">
          {label} {sub && <span className="font-normal text-slate-500">({sub})</span>} – {rows.length} marks · {fmtNum(rows.reduce((a, m) => a + m.pieces, 0), 0)} pcs pending · {fmtNum(hours, 1)} h
        </td>
      </tr>
      {rows.map((m) => (
        <tr key={`${label}|${m.markNo}`} className="border-t border-slate-100">
          <td className="px-2 py-1 font-semibold">{m.markNo}</td>
          <td className="px-2 py-1 text-right tabular-nums">{fmtNum(m.pieces, 0)}</td>
          <td className="px-2 py-1 text-right tabular-nums">{fmtNum(m.done, 0)} / {fmtNum(m.total, 0)}</td>
          <td className="px-2 py-1 text-right tabular-nums">{fmtNum(m.units, 0)}</td>
          <td className="px-2 py-1 text-right tabular-nums">{m.hours === null ? '–' : fmtNum(m.hours, 2)}</td>
          <td className="px-2 py-1">{m.status === 'DONE' ? <span className="text-emerald-700">Done</span> : <span className="text-amber-700">Pending</span>}</td>
          <td className="px-2 py-1"><MarkLinks m={m} /></td>
        </tr>
      ))}
    </>
  );
}
