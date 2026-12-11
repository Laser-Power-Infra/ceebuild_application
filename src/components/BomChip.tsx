'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react';
import { bomChipView, bomHref, type BomStatus } from '@/lib/bom/chip';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { bomStatusAction } from '@/app/actions/bomStatus';
import type { DataColumn } from '@/components/data-table/types';

/**
 * BOM chip (Puja 10-12-2026: BOM visibility and link on every page). Shows the order's latest BOM – No BOM (red) ·
 * BOM draft – N issues (amber) · BOM ✓ validated by <name> <date> / ✓ override (Admin) (green) – with the revision /
 * file on hover, and opens /orders/<id>?tab=bom (always the latest BOM).
 *
 * Server pages pass `status` (read with `bomStatusFor`); a client list passes only `orderId`: all chips rendered in
 * the same moment are read in ONE call (batched here), cached for a minute. No money in it.
 */

const TTL_MS = 60_000;
type Entry = { s: BomStatus | 'ERR'; t: number };
const cache = new Map<number, Entry>();
const pending = new Set<number>();
const inflight = new Set<number>();
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

const notify = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

async function flush() {
  timer = null;
  const ids = [...pending];
  pending.clear();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    chunk.forEach((id) => inflight.add(id));
    const r = await bomStatusAction(chunk).catch(() => null);
    const now = Date.now();
    if (r?.success) {
      for (const s of r.data) cache.set(s.orderId, { s, t: now });
    } else {
      // Failed: "–" (never "No BOM"); tried again after 15 s.
      for (const id of chunk) if (!cache.has(id) || cache.get(id)!.s === 'ERR') cache.set(id, { s: 'ERR', t: now - TTL_MS + 15_000 });
    }
    chunk.forEach((id) => inflight.delete(id));
  }
  notify();
}

function want(id: number) {
  const e = cache.get(id);
  if ((e && Date.now() - e.t < TTL_MS) || inflight.has(id)) return;
  pending.add(id);
  timer ??= setTimeout(() => void flush(), 25);
}

/** Read an order's status again (after a BOM change on the page). */
export function refreshBomStatus(orderId: number) {
  cache.delete(orderId);
  want(orderId);
}

/** Seed the cache with statuses a server page already read (no second call for them). */
export function primeBomStatuses(list: Iterable<BomStatus>) {
  const now = Date.now();
  for (const s of list) cache.set(s.orderId, { s, t: now });
  notify();
}

const TONE = {
  red: 'border-rose-300 bg-rose-50 text-rose-800',
  amber: 'border-amber-300 bg-amber-50 text-amber-900',
  green: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  grey: 'border-slate-300 bg-slate-50 text-slate-500',
} as const;

export function BomChip({
  orderId,
  status,
  po,
  nested = false,
  className = '',
}: {
  orderId: number | null | undefined;
  /** Status read on the server; leave out to load it (batched with every other chip on the page). */
  status?: BomStatus | null;
  /** PO no. in front of the status, for screens with several orders on one line. */
  po?: string | null;
  /** Inside another link (order card): rendered as a span that opens the BOM, never an <a> in an <a>. */
  nested?: boolean;
  className?: string;
}) {
  const id = orderId && orderId > 0 ? orderId : 0;
  const cached = useSyncExternalStore(
    subscribe,
    () => (id ? cache.get(id)?.s : undefined),
    () => undefined,
  );
  useEffect(() => {
    if (id && !status) want(id);
  }, [id, status]);
  const router = useRouter();
  if (!id) return null;
  const s = status ?? (cached && cached !== 'ERR' ? cached : null);
  const v = s ? bomChipView(s) : null;
  const href = bomHref(id);
  const label = v ? v.label : cached === 'ERR' ? 'BOM –' : 'BOM …';
  const title = v ? v.title : cached === 'ERR' ? 'BOM status not loaded – click to open the BOM tab' : 'Reading the BOM status…';
  const cls = `inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-4 no-underline hover:underline ${
    TONE[v ? v.tone : 'grey']
  } ${v?.mark ? 'ring-1 ring-amber-500 ring-offset-1' : ''} ${className}`;
  const text = (
    <>
      {po ? <span className="font-bold">{po} ·</span> : null}
      <span className="truncate">{label}</span>
      {v?.mark ? <span aria-label="Admin override" className="rounded bg-amber-500 px-1 text-[9px] text-white">A</span> : null}
    </>
  );
  if (nested) {
    const go = (e: MouseEvent | KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      router.push(href);
    };
    return (
      <span role="link" tabIndex={0} title={title} className={`${cls} cursor-pointer`} data-bom-chip={id} onClick={go} onKeyDown={(e) => (e.key === 'Enter' ? go(e) : undefined)}>
        {text}
      </span>
    );
  }
  return (
    <Link href={href} prefetch={false} title={title} className={cls} data-bom-chip={id} onClick={(e) => e.stopPropagation()}>
      {text}
    </Link>
  );
}

/** Table column with the BOM chip (display only: not sorted / filtered on the server). */
export function bomColumn<Row>(orderIdOf: (r: Row) => number | null | undefined, opts: { key?: string; label?: string; width?: number } = {}): DataColumn<Row> {
  return {
    key: opts.key ?? 'bomChip',
    label: opts.label ?? 'BOM',
    kind: 'text',
    width: opts.width ?? 210,
    render: (r: Row) => <BomChip orderId={orderIdOf(r)} />,
  };
}

/** Insert the BOM column right after the column `afterKey` (else first). */
export function withBomColumn<Row>(columns: DataColumn<Row>[], orderIdOf: (r: Row) => number | null | undefined, afterKey?: string, opts?: { key?: string; label?: string; width?: number }): DataColumn<Row>[] {
  const at = afterKey ? columns.findIndex((c) => c.key === afterKey) : -1;
  const col = bomColumn(orderIdOf, opts);
  return at < 0 ? [col, ...columns] : [...columns.slice(0, at + 1), col, ...columns.slice(at + 1)];
}

/** One chip per order (a card / line with several orders), named by the works order no. (rule 241 – factory screens; `poNumber` is ignored). */
export function BomChips({ orders, statuses, className = '' }: { orders: { orderId: number | null | undefined; poNumber?: string | null }[]; statuses?: Map<number, BomStatus> | Record<number, BomStatus>; className?: string }) {
  const seen = new Set<number>();
  const list = orders.filter((o) => o.orderId && !seen.has(o.orderId) && seen.add(o.orderId));
  if (!list.length) return null;
  const get = (id: number) => (statuses instanceof Map ? statuses.get(id) : statuses?.[id]);
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      {list.map((o) => (
        <BomChip key={o.orderId!} orderId={o.orderId} status={get(o.orderId!)} po={list.length > 1 ? worksOrderNo(o.orderId) : null} />
      ))}
    </span>
  );
}
