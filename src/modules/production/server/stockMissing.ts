import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getPlanSettings } from '@/modules/settings/server';
import { routeQuote, type RoutingQuote } from '@/lib/planning/supplierRouting';
import { barsForOrder, nestPieces, offerLengths, planTabOf, proposedVendor, sectionType, smDefaultSort, smStatus, type SmRow } from '@/lib/planning/stockMissing';

// Daily Plan "Stock missing" (user 04-12-2026): one row per section + order lot – indent, PO ("Ordered to" from the
// indent line's PO), receipts, expected date, proposed vendor by the supplier routing rule (Admin may change it;
// saved in proposed_vendor_overrides, migration 20261204180000 – guarded raw SQL until applied). Read-only otherwise.

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const up = (s: string) => s.toUpperCase();

export interface SmLot { sectionKey: string; section: string; orderId: number; poNumber: string; client: string | null; deliveryDue: string | null; openPieces: number; openKg: number | null; reason: 'HAS_BARS' | 'NO_STOCK' | 'ALL_ON_PLANS'; bars: { lengthMm: number; available: number; source: string; reservedBy?: { orderId: number; nos: number }[] }[]; pieces: { lengthMm: number; open: number }[] }

async function overrides(): Promise<Map<string, string>> {
  try {
    const rows = await prisma.$queryRaw<{ order_id: number; section_key: string; vendor: string }[]>(Prisma.sql`SELECT order_id, section_key, vendor FROM proposed_vendor_overrides`);
    return new Map(rows.map((r) => [`${r.order_id}|${up(r.section_key)}`, r.vendor]));
  } catch {
    return new Map();
  }
}

export async function stockMissingRows(lots: SmLot[]): Promise<{ rows: SmRow[]; vendorChoices: string[] }> {
  if (!lots.length) return { rows: [], vendorChoices: [] };
  const orderIds = [...new Set(lots.map((l) => l.orderId))];
  const keys = [...new Set(lots.map((l) => l.sectionKey))];
  const ps = await getPlanSettings();
  const cfg = { routeSupplier: ps.rmRouteSupplier, localPurchaser: ps.rmLocalPurchaser, blockedSuppliers: ps.rmBlockedSuppliers };
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const [indentLines, receiptLots, history, quotesRaw, ov] = await Promise.all([
    prisma.rmIndentLine.findMany({
      where: { sectionKey: { in: keys, mode: 'insensitive' }, indent: { orderId: { in: orderIds }, status: { notIn: ['CANCELLED', 'LEGACY'] } } },
      select: { id: true, sectionKey: true, barLengthMm: true, orderedToName: true, orderRef: true, orderDate: true, deliveryDate: true, wtKg: true, indent: { select: { id: true, orderId: true, indentNo: true, status: true, issuedAt: true, createdAt: true, supplierPromisedDate: true } } },
      orderBy: { id: 'desc' },
    }),
    prisma.rmReceiptLot.findMany({ where: { sectionKey: { in: keys, mode: 'insensitive' }, receipt: { orderId: { in: orderIds } }, decision: { not: 'REJECTED' } }, select: { sectionKey: true, wtKg: true, measuredLengthMm: true, receipt: { select: { orderId: true } } } }),
    // Purchase history: the last vendor a PO went to for each section (any order).
    prisma.rmIndentLine.findMany({ where: { sectionKey: { in: keys, mode: 'insensitive' }, orderRef: { not: null }, orderedToName: { not: null } }, select: { sectionKey: true, orderedToName: true, orderDate: true, id: true }, orderBy: [{ orderDate: 'desc' }, { id: 'desc' }] }),
    cfg.routeSupplier.trim() ? prisma.costRate.findMany({ where: { kind: 'RM_RATE', rateType: 'QUOTE', supplier: { not: null } } }) : Promise.resolve([]),
    overrides(),
  ]);
  const quotes: RoutingQuote[] = quotesRaw.map((q) => ({ id: q.id, kind: q.kind, rateType: q.rateType, supplier: q.supplier, subject: q.subject, value: Number(q.value), effectiveFrom: q.effectiveFrom.toISOString().slice(0, 10) }));
  const lastVendor = new Map<string, string>();
  for (const h of history) if (!lastVendor.has(up(h.sectionKey))) lastVendor.set(up(h.sectionKey), h.orderedToName!);
  // Section total over all open orders decides the 2 MT split.
  const sectionKg = new Map<string, number>();
  for (const l of lots) sectionKg.set(up(l.sectionKey), (sectionKg.get(up(l.sectionKey)) ?? 0) + (l.openKg ?? 0));

  const rows: SmRow[] = lots.map((l) => {
    const k = up(l.sectionKey);
    const ils = indentLines.filter((x) => x.indent.orderId === l.orderId && up(x.sectionKey) === k);
    const po = ils.find((x) => x.orderRef) ?? null;
    const il = po ?? ils[0] ?? null;
    const receivedKg = receiptLots.filter((r) => r.receipt.orderId === l.orderId && up(r.sectionKey) === k).reduce((t, r) => t + Number(r.wtKg ?? 0), 0);
    const status = smStatus({ indented: !!il, ordered: !!po, receivedKg });
    const ovr = ov.get(`${l.orderId}|${k}`) ?? null;
    const rule = proposedVendor({ quoted: !!routeQuote(l.sectionKey, quotes, cfg, today), sectionKg: sectionKg.get(k) ?? 0, lastVendor: lastVendor.get(k) ?? null }, { routeSupplier: cfg.routeSupplier, localPurchaser: ps.rmLocalPurchaser, smallLotPurchaser: ps.rmSmallLotPurchaser, splitMinKg: ps.rmSplitMinKg });
    return {
      key: `${l.orderId}|${k}`,
      sectionKey: l.sectionKey,
      section: l.section,
      type: sectionType(l.sectionKey, l.section),
      orderId: l.orderId,
      poNumber: l.poNumber,
      client: l.client,
      deliveryDue: l.deliveryDue,
      openPieces: l.openPieces,
      openKg: l.openKg,
      reason: l.reason,
      tab: planTabOf({ barsAvailable: l.bars.reduce((t, b) => t + b.available, 0), status }),
      bars: l.bars,
      // Puja 10-12-2026 (CEE-000542 / ADV-33SETS): bars received against the order's own indent count as its bars in
      // their measured length (Aanchal supplied 6100 mm on a 5500 / 5700 / 5900 mm indent) – never left "awaiting".
      indentedLengths: offerLengths(
        ils.map((x) => x.barLengthMm),
        receiptLots.filter((r) => r.receipt.orderId === l.orderId && up(r.sectionKey) === k).map((r) => r.measuredLengthMm),
      ),
      pieces: l.pieces,
      status,
      indentId: il?.indent.id ?? null,
      indentNo: il?.indent.indentNo ?? null,
      indentDate: il ? ymd(il.indent.issuedAt ?? il.indent.createdAt) : null,
      orderedTo: po ? { vendor: po.orderedToName, poNo: po.orderRef, poDate: ymd(po.orderDate) } : null,
      proposed: po ? null : ovr ? { vendor: ovr, basis: 'set by Admin', override: true } : { ...rule, override: false },
      expectedDate: ymd(il?.deliveryDate ?? il?.indent.supplierPromisedDate ?? null),
      receivedKg: Math.round(receivedKg),
    };
  });
  rows.sort(smDefaultSort);
  // Plan now = what the bars can actually give (user 05-12-2026): bars of a section are shared across its orders in
  // due-date order; each order's open lengths are nested into the bars offered (its indented lengths, else all free
  // bars). Covered part stays in Plan now; the balance goes to Ordered – awaiting (indent / PO) or Missing.
  const byDue = [...rows].sort((a, b) => (a.deliveryDue ?? '9999').localeCompare(b.deliveryDue ?? '9999') || (b.openKg ?? 0) - (a.openKg ?? 0));
  const left = new Map<string, { lengthMm: number; available: number; source: string }[]>();
  const out: SmRow[] = [];
  for (const r of byDue) {
    const k = up(r.sectionKey);
    if (!left.has(k)) left.set(k, r.bars.map((b) => ({ ...b })));
    const pool = left.get(k)!;
    const offered = barsForOrder(pool, r.indentedLengths, r.orderId);
    const n = offered.length ? nestPieces(r.pieces ?? [], offered, ps.kerfMm, ps.minOffcutMm) : null;
    const elsewhere = r.status === 'NOT_INDENTED' ? ('MISSING' as const) : ('AWAITING' as const);
    if (!n || n.pcs <= 0) {
      out.push({ ...r, tab: elsewhere, nest: null, part: null });
      continue;
    }
    for (const u of n.bars) {
      const b = pool.find((x) => x.lengthMm === u.lengthMm);
      if (b) b.available = Math.max(0, b.available - u.used);
    }
    const openMm = (r.pieces ?? []).reduce((t, p) => t + p.lengthMm * p.open, 0);
    const coveredMm = n.pieces.reduce((t, p) => t + p.lengthMm * p.pcs, 0);
    const frac = openMm ? coveredMm / openMm : 1;
    const kg = (f: number) => (r.openKg === null ? null : Math.round(r.openKg * f));
    if (n.pcs >= r.openPieces) {
      out.push({ ...r, tab: 'PLAN', nest: n, part: null });
    } else {
      out.push({ ...r, key: `${r.key}|plan`, tab: 'PLAN', nest: n, part: 'COVERED', openPieces: n.pcs, openKg: kg(frac) });
      out.push({ ...r, key: `${r.key}|bal`, tab: elsewhere, nest: null, part: 'BALANCE', openPieces: r.openPieces - n.pcs, openKg: kg(1 - frac) });
    }
  }
  rows.splice(0, rows.length, ...out.sort(smDefaultSort));
  const vendorChoices = [...new Set([cfg.routeSupplier, ps.rmLocalPurchaser, ps.rmSmallLotPurchaser, ...history.map((h) => h.orderedToName!)].map((v) => (v ?? '').trim()).filter(Boolean))].sort();
  return { rows, vendorChoices };
}

/** Admin changes the proposed vendor of a section + order (saved; empty = back to the rule). Logged in edit_logs. */
export async function setProposedVendor(orderId: number, sectionKey: string, vendorIn: unknown, user: AuthUser): Promise<string> {
  const vendor = String(vendorIn ?? '').trim().slice(0, 120);
  if (!orderId || !sectionKey) throw new UserError('Order and section are needed.');
  try {
    if (vendor) {
      await prisma.$executeRaw(Prisma.sql`INSERT INTO proposed_vendor_overrides (order_id, section_key, vendor, set_by) VALUES (${orderId}, ${sectionKey}, ${vendor}, ${user.name})
        ON CONFLICT (order_id, upper(section_key)) DO UPDATE SET vendor = EXCLUDED.vendor, set_by = EXCLUDED.set_by, set_at = now()`);
    } else {
      await prisma.$executeRaw(Prisma.sql`DELETE FROM proposed_vendor_overrides WHERE order_id = ${orderId} AND upper(section_key) = upper(${sectionKey})`);
    }
  } catch {
    throw new UserError('Changing the proposed vendor is not set up on the server yet (migration 20261204180000_proposed_vendor_overrides).');
  }
  await prisma.editLog.create({ data: { tableName: 'proposed_vendor_overrides', recordId: orderId, fieldName: sectionKey, oldValue: null, newValue: vendor || '(back to the routing rule)', ...auditUser(user) } });
  return vendor ? `Proposed vendor for ${sectionKey}: ${vendor}.` : `${sectionKey}: back to the routing rule.`;
}
