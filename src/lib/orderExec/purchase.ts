/**
 * Purchase extras (spec 7C line 128): combined indent tiles by section (received / ordered-pending /
 * to order), supplier list by category, item-type PO checklist, every PO proposed for Puja's approval,
 * delivery follow-up, vendor rating. Pure module.
 */

export const PURCHASE_CATEGORIES = ['RM', 'FASTENER', 'CONSUMABLE', 'TOOLING', 'SPARE', 'CAPITAL', 'EARTHING', 'SERVICE'] as const;
export type PurchaseCategory = (typeof PURCHASE_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<PurchaseCategory, string> = {
  RM: 'Raw material (steel)',
  FASTENER: 'Fasteners',
  CONSUMABLE: 'Consumables',
  TOOLING: 'Tooling',
  SPARE: 'Spares',
  CAPITAL: 'Capital items',
  EARTHING: 'Earthing / GI pipes',
  SERVICE: 'Services',
};
export const isCategory = (v: unknown): v is PurchaseCategory => typeof v === 'string' && (PURCHASE_CATEGORIES as readonly string[]).includes(v);

export const PROPOSAL_STATUSES = ['PROPOSED', 'APPROVED', 'REJECTED', 'RECEIVED', 'CANCELLED'] as const;

export interface IndentLineIn {
  sectionKey: string;
  sectionLabel: string | null;
  requiredKg: number;
  orderedKg: number;
  /** Indent status: ISSUED (open) or DRAFT (not issued yet) – both count in Required / To order (Puja 06-12-2026); LEGACY = record only. */
  kind?: 'ISSUED' | 'DRAFT' | 'LEGACY';
}

export interface SectionTile {
  sectionKey: string;
  label: string;
  requiredKg: number;
  receivedKg: number;
  orderedPendingKg: number;
  toOrderKg: number;
  orders: number;
  /** kg on Draft indents (not issued yet) – part of requiredKg and To order (Puja 06-12-2026). */
  draftKg: number;
  /** kg on LEGACY indents (old indents of closed contracts) – record only, never pending. */
  legacyKg: number;
  /** BOM kg of live orders with no indent yet (purchase position); absent when not computed. */
  notIndentedKg?: number;
}

/** Combined tiles per section over all open indents: received / ordered-pending / to order. */
export function indentTiles(lines: (IndentLineIn & { orderId: number })[], receivedBySection: Map<string, number>): SectionTile[] {
  const by = new Map<string, SectionTile & { orderSet: Set<number> }>();
  for (const l of lines) {
    const k = l.sectionKey.toUpperCase();
    const t = by.get(k) ?? { sectionKey: k, label: l.sectionLabel || l.sectionKey, requiredKg: 0, receivedKg: 0, orderedPendingKg: 0, toOrderKg: 0, orders: 0, draftKg: 0, legacyKg: 0, orderSet: new Set<number>() };
    const kind = l.kind ?? 'ISSUED';
    if (kind === 'LEGACY') t.legacyKg += l.requiredKg;
    else {
      // Draft indents count in Required / To order too (Puja 06-12-2026: "to order, including draft indents").
      if (kind === 'DRAFT') t.draftKg += l.requiredKg;
      t.requiredKg += l.requiredKg;
      t.orderedPendingKg += l.orderedKg;
      t.orderSet.add(l.orderId);
    }
    by.set(k, t);
  }
  const r = (n: number) => Math.round(n);
  return [...by.values()]
    .map(({ orderSet, ...t }) => {
      const received = Math.min(receivedBySection.get(t.sectionKey) ?? 0, t.requiredKg);
      const ordered = Math.max(t.orderedPendingKg, received);
      return { ...t, requiredKg: r(t.requiredKg), receivedKg: r(received), orderedPendingKg: r(Math.max(0, ordered - received)), toOrderKg: r(Math.max(0, t.requiredKg - ordered)), orders: orderSet.size, draftKg: r(t.draftKg), legacyKg: r(t.legacyKg) };
    })
    .sort((a, b) => b.toOrderKg - a.toOrderKg || b.requiredKg - a.requiredKg || b.draftKg - a.draftKg || b.legacyKg - a.legacyKg);
}

/** Checklist lines not ticked (all must be ticked before a PO is proposed). */
export function checklistMissing(items: string[], ticked: Record<string, unknown>): string[] {
  return items.filter((i) => ticked[i] !== true);
}

export interface VendorPerf {
  promisedDate: string | null;
  receivedDate: string | null;
  rejectedPct: number | null;
}

export interface VendorRating {
  deliveries: number;
  onTimePct: number | null;
  avgRejectionPct: number | null;
  score: number | null;
  grade: 'A' | 'B' | 'C' | null;
}

/** On-time % (received ≤ promised + lateDays) and rejection → score 0-100 → A ≥ 80, B ≥ 60, else C. */
export function vendorRating(rows: VendorPerf[], lateDays: number): VendorRating {
  const done = rows.filter((r) => r.receivedDate);
  if (!done.length) return { deliveries: 0, onTimePct: null, avgRejectionPct: null, score: null, grade: null };
  const timed = done.filter((r) => r.promisedDate);
  const onTime = timed.filter((r) => Date.parse(r.receivedDate!) <= Date.parse(r.promisedDate!) + lateDays * 86_400_000).length;
  const onTimePct = timed.length ? Math.round((onTime / timed.length) * 100) : null;
  const rej = done.filter((r) => r.rejectedPct !== null).map((r) => r.rejectedPct as number);
  const avgRejectionPct = rej.length ? Math.round((rej.reduce((a, b) => a + b, 0) / rej.length) * 10) / 10 : null;
  const quality = avgRejectionPct === null ? 100 : Math.max(0, 100 - avgRejectionPct * 10);
  const score = Math.round(0.6 * (onTimePct ?? 100) + 0.4 * quality);
  return { deliveries: done.length, onTimePct, avgRejectionPct, score, grade: score >= 80 ? 'A' : score >= 60 ? 'B' : 'C' };
}

/** Follow-up state of an approved, not yet received PO. */
export function deliveryFollowUp(p: { status: string; promisedDate: string | null; receivedDate: string | null }, today: string): 'RECEIVED' | 'OVERDUE' | 'DUE_SOON' | 'OPEN' | null {
  if (p.status !== 'APPROVED' && p.status !== 'RECEIVED') return null;
  if (p.receivedDate) return 'RECEIVED';
  if (!p.promisedDate) return 'OPEN';
  if (p.promisedDate < today) return 'OVERDUE';
  const days = (Date.parse(p.promisedDate) - Date.parse(today)) / 86_400_000;
  return days <= 2 ? 'DUE_SOON' : 'OPEN';
}

/** Category of a supplier from vendor types / items supplied text (supplier list by category). */
export function categoriesOfVendor(v: { vendorTypes: string[]; itemsSupplied: string | null }): PurchaseCategory[] {
  const s = `${v.vendorTypes.join(' ')} ${v.itemsSupplied ?? ''}`.toUpperCase();
  const out = new Set<PurchaseCategory>();
  if (/\bRM\b|STEEL|ANGLE|CHANNEL|FLAT|PLATE|ROUND|BEAM/.test(s)) out.add('RM');
  if (/BOLT|NUT|FASTEN|WASHER/.test(s)) out.add('FASTENER');
  if (/CONSUM|GAS|ELECTRODE|WIRE|PAINT|OXYGEN|LPG/.test(s)) out.add('CONSUMABLE');
  if (/TOOL|PUNCH|DIE|BLADE|DRILL BIT/.test(s)) out.add('TOOLING');
  if (/SPARE|BEARING|MOTOR|HYDRAULIC/.test(s)) out.add('SPARE');
  if (/CAPITAL|MACHINE/.test(s)) out.add('CAPITAL');
  if (/EARTH|GI PIPE|PIPE/.test(s)) out.add('EARTHING');
  if (/SERVICE|TRANSPORT|GALVANI|JOB ?WORK|CONTRACT|LAB/.test(s)) out.add('SERVICE');
  return [...out];
}
