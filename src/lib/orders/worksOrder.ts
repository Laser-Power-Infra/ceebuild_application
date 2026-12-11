/**
 * Works order no. (Puja 11-12-2026, rule 241): "The factory view will not show anything related to the party except at
 * the inspection stage." The factory names an order by its works order no. WO-<orders.id> (e.g. WO-29; the cutting jobs
 * are already J-29-n). The client PO no., party / client name (incl. "Laser Power & Infra Limited (State – project)"),
 * project / site / DTR location and docket no. stay on the office, inspection-stage and dispatch screens only.
 *
 * No column: the number is derived from orders.id. Pure (tests/worksOrder.test.ts), client-safe.
 */

export const WO_PREFIX = 'WO-';

/** Works order no. of an order id: 29 -> "WO-29"; no / bad id -> "–". */
export function worksOrderNo(orderId: number | string | null | undefined): string {
  const n = typeof orderId === 'string' ? Number(orderId.trim()) : Number(orderId);
  return Number.isInteger(n) && n > 0 ? `${WO_PREFIX}${n}` : '–';
}

/**
 * Order id of a typed works order no. (search): "WO-29", "wo 29", "WO29", "W.O. 29", "WO/0029", "WO #29" -> 29.
 * Anything else (a client PO, a docket, "WO-" alone, "WOOD-29") -> null.
 */
export function parseWorksOrderNo(q: string | null | undefined): number | null {
  const m = /^\s*W\s*\.?\s*O\s*\.?\s*(?:NO\.?)?\s*[-/#:.]?\s*0*(\d{1,9})\s*$/i.exec(String(q ?? ''));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** An order as the factory may see it: the id (and for a rework order its parent) – party fields are never read. */
export interface FactoryOrderInput {
  id?: number | null;
  orderId?: number | null;
  /** REWORK orders (src/modules/rework) carry their parent order. */
  orderType?: string | null;
  parentOrderId?: number | null;
}

/**
 * Factory label of an order: the works order no. only ("WO-29"; a rework order "WO-31 · rework of WO-29"). Party / client,
 * PO no., project / site and docket are never part of it, whatever else the object carries.
 */
export function factoryOrderLabel(o: FactoryOrderInput | null | undefined): string {
  if (!o) return '–';
  const wo = worksOrderNo(o.id ?? o.orderId ?? null);
  const parent = o.orderType === 'REWORK' && o.parentOrderId ? worksOrderNo(o.parentOrderId) : null;
  return parent && parent !== '–' && parent !== wo ? `${wo} · rework of ${parent}` : wo;
}

/**
 * Order fields that name the party – client, project / site / end client / scheme, utility, docket, State, delivery
 * address, remarks, the PO nos. of linked orders, the client PO copy and the Tally ref of a supply-history order.
 */
export const ORDER_PARTY_FIELDS = ['client', 'project', 'endClient', 'scheme', 'utility', 'docketNo', 'state', 'deliveryAddress', 'remarks', 'parentPo', 'replacedByPo', 'poCopy', 'supplyHistory'] as const;

/**
 * The order record as a factory / QC login gets it on the order page (rule 241): the PO no. is the works order no.,
 * every party field (ORDER_PARTY_FIELDS) is null and rework links carry works order nos. Everything else (status,
 * dates, MT, holds, cancel status …) is unchanged.
 */
export function factoryOrderView<T extends { id: number; poNumber: string; reworks?: { orderId: number; poNumber: string }[]; parentOrderId?: number | null; replacedByPo?: string | null }>(o: T): T {
  const out: Record<string, unknown> = { ...o, poNumber: worksOrderNo(o.id) };
  for (const k of ORDER_PARTY_FIELDS) if (k in out) out[k] = null;
  if (Array.isArray(o.reworks)) out.reworks = o.reworks.map((r) => ({ ...r, poNumber: worksOrderNo(r.orderId) }));
  // A rework order names its parent by works order no.; a moved balance only says that it moved.
  if ('parentPo' in o) out.parentPo = o.parentOrderId ? worksOrderNo(o.parentOrderId) : null;
  if (o.replacedByPo) out.replacedByPo = 'another order';
  return out as T;
}

/**
 * Factory-side page of an order (instead of /orders/<id>): Production plan & machines › BOM & drawings (Section release)
 * filtered to the order – its part list, bar lengths, part drawings and production order.
 */
export function factoryOrderHref(orderId: number | null | undefined): string {
  return orderId ? `/factory/production-plan?tab=bom&order=${orderId}` : '/factory/production-plan?tab=bom';
}

/** Order references that must not reach a factory screen (stored text such as a cut tag "OZ26D08-001 · A1"). */
export interface OrderRefs {
  poNumber?: string | null;
  client?: string | null;
  project?: string | null;
  docketNo?: string | null;
  site?: string | null;
}

/**
 * An entry-log row (src/lib/ui/entryLog.ts EntryLogRow) for a factory screen: `order` = the works order no. and the PO no.
 * inside "mapped to" replaced by it. Rows without an order id are returned as they are.
 */
export function factoryLogRow<R extends { orderId: number | null; order: string | null; mappedTo?: string | null }>(r: R): R {
  if (!r.orderId) return r;
  return { ...r, order: worksOrderNo(r.orderId), ...(r.mappedTo ? { mappedTo: maskOrderRefs(r.mappedTo, { poNumber: r.order }, r.orderId) } : {}) };
}

/**
 * Stored / server-built text with the order's PO no., client, project, site or docket replaced by its works order no.
 * (e.g. a cut tag "OZ26D08-001 · A1" -> "WO-29 · A1"). Longest reference first; matching ignores case. Refs shorter than
 * 3 characters are left alone (never rewrites a mark such as "A1").
 */
export function maskOrderRefs(text: string | null | undefined, refs: OrderRefs, orderId: number | null | undefined): string {
  let s = String(text ?? '');
  if (!s) return s;
  const wo = worksOrderNo(orderId);
  const list = [refs.client, refs.project, refs.site, refs.poNumber, refs.docketNo]
    .map((x) => String(x ?? '').trim())
    .filter((x) => x.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const r of list) {
    const re = new RegExp(r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    s = s.replace(re, wo);
  }
  if (wo === '–') return s;
  // "WO-29 · WO-29" (PO + client both replaced) -> one; never inside a longer no. ("WO-290").
  const w = wo.replace(/-/g, '\\-');
  return s.replace(new RegExp(`${w}(?!\\d)(?:\\s*[·,/|–-]?\\s*\\(?${w}\\)?(?!\\d))+`, 'g'), wo);
}
