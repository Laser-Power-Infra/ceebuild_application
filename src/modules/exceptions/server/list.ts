import 'server-only';
import { prisma } from '@/lib/prisma';
import { EXCEPTION_LABELS, type ExceptionKind } from '@/lib/exceptions/rules';
import { storeLotsNabl } from './nablStore';
import { listInterimValues } from './interim';

// Home › Exceptions to clear (management 11-12-2026): every open block of the five types, one list. A row is either a
// request waiting for Admin (late entry, supply release, restore – approved / rejected right here) or an open item
// whose form is on its own page (store-lot NABL report, held lines, interim value).

export interface ExceptionRow {
  kind: ExceptionKind;
  kindLabel: string;
  key: string;
  orderId: number | null;
  order: string | null;
  lot: string;
  reason: string;
  raisedBy: string | null;
  date: string | null;
  /** Request waiting for Admin: decided inline. */
  requestId: number | null;
  /** Form page of the item (also shown next to a request). */
  href: string;
}

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export async function exceptionsToClear(role: string): Promise<{ rows: ExceptionRow[]; warnings: string[] }> {
  const warnings: string[] = [];
  const safe = <T,>(p: Promise<T>, what: string, empty: T) => p.catch((e) => (console.error('[exceptions]', what, e), warnings.push(`${what}: not loaded`), empty));
  const [reqs, lots, held, interim] = await Promise.all([
    safe(prisma.approvalRequest.findMany({ where: { type: { in: ['LATE_ENTRY', 'SUPPLY_RELEASE', 'ENTRY_RESTORE'] }, status: 'PENDING' }, orderBy: { id: 'asc' } }), 'Requests', []),
    safe(storeLotsNabl(), 'Store lots (NABL)', []),
    safe(
      prisma.bomPiece.groupBy({ by: ['orderId'], where: { supplyHold: true, order: { cancelStatus: null } }, _count: { _all: true }, _sum: { totalWtKg: true } }),
      'Supply holds',
      [] as { orderId: number; _count: { _all: number }; _sum: { totalWtKg: unknown } }[],
    ),
    safe(listInterimValues(role), 'Interim values', []),
  ]);
  const orderIds = [...new Set([...reqs.map((r) => r.orderId), ...held.map((h) => h.orderId)].filter((x): x is number => !!x))];
  const orders = orderIds.length ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }) : [];
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  const stockMeta = lots.length ? await prisma.rmStoreStock.findMany({ where: { id: { in: lots.map((l) => l.stockId) } }, select: { id: true, createdAt: true, updatedByName: true } }) : [];
  const meta = new Map(stockMeta.map((s) => [s.id, s]));
  const pendingRelease = new Set(reqs.filter((r) => r.type === 'SUPPLY_RELEASE').map((r) => r.orderId));
  const rows: ExceptionRow[] = [];
  const kind = (k: ExceptionKind) => ({ kind: k, kindLabel: EXCEPTION_LABELS[k] });

  for (const r of reqs) {
    const p = (r.payload ?? {}) as Record<string, unknown>;
    const k: ExceptionKind = r.type === 'LATE_ENTRY' ? 'LATE_ENTRY' : r.type === 'SUPPLY_RELEASE' ? 'SUPPLY_HOLD' : 'ENTRY_RESTORE';
    rows.push({
      ...kind(k),
      key: `req-${r.id}`,
      orderId: r.orderId,
      order: r.orderId ? (po.get(r.orderId) ?? `#${r.orderId}`) : null,
      lot: r.summary ?? '',
      reason: r.reason,
      raisedBy: r.requestedByName,
      date: day(r.requestedAt),
      requestId: r.id,
      href: k === 'SUPPLY_HOLD' ? `/orders/${r.orderId}?tab=holds` : k === 'ENTRY_RESTORE' ? '/factory/stock/deleted' : p.proofKey ? `/api/attachments/${encodeURIComponent(String(p.proofKey))}` : '/production/late-entry',
    });
  }
  for (const l of lots.filter((x) => x.open)) {
    const m = meta.get(l.stockId);
    rows.push({ ...kind('NABL_STORE_LOT'), key: `lot-${l.stockId}`, orderId: null, order: null, lot: l.label, reason: 'No traceable mill TC – NABL test to be arranged', raisedBy: m?.updatedByName ?? null, date: day(m?.createdAt), requestId: null, href: `/quality/tc?view=store#lot-${l.stockId}` });
  }
  for (const h of held.filter((x) => !pendingRelease.has(x.orderId))) {
    const kg = Number(h._sum.totalWtKg ?? 0);
    rows.push({ ...kind('SUPPLY_HOLD'), key: `hold-${h.orderId}`, orderId: h.orderId, order: po.get(h.orderId) ?? `#${h.orderId}`, lot: `${h._count._all} held line(s)${kg ? ` · ${Math.round(kg).toLocaleString('en-IN')} kg` : ''}`, reason: 'DISCLAIMER – excluded from supply until the client confirms in writing', raisedBy: 'BOM / AD check', date: null, requestId: null, href: `/orders/${h.orderId}?tab=holds` });
  }
  for (const v of interim.filter((x) => x.exception)) {
    rows.push({ ...kind('INTERIM_VALUE'), key: `interim-${v.key}`, orderId: null, order: null, lot: `${v.label}: ${v.value}`, reason: v.validTill ? `Interim value expired on ${v.validTill} unconfirmed${v.reason ? ` – ${v.reason}` : ''}` : `Interim – no valid-till date${v.reason ? ` – ${v.reason}` : ''}`, raisedBy: v.updatedBy, date: v.validTill, requestId: null, href: `/admin/interim-values#${v.key}` });
  }
  return { rows, warnings };
}
