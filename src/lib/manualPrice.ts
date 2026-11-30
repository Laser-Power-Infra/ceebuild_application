import 'server-only';
import { prisma } from '@/lib/prisma';

export interface ManualPrice {
  /** Admin who approved (or rejected) the typed price; null while it waits for review. */
  approvedBy: string | null;
  /** APPROVED | REJECTED | null (pending). */
  review: 'APPROVED' | 'REJECTED' | null;
  /** Admin who approved or rejected it. */
  reviewedBy: string | null;
  remarks: string | null;
  /** ISO time of the review. */
  at: string | null;
}

type ManualItem = {
  id: number;
  price: string | null;
  priceSource?: string | null;
  priceApprovedBy?: string | null;
  priceReview?: string | null;
  priceReviewRemarks?: string | null;
  priceApprovedAt?: Date | null;
};

/** Review state of a manual line: older rows have only priceApprovedBy (= approved). */
export function reviewOf(i: Pick<ManualItem, 'priceApprovedBy' | 'priceReview'>): ManualPrice['review'] {
  if (i.priceReview === 'APPROVED' || i.priceReview === 'REJECTED') return i.priceReview;
  return i.priceApprovedBy ? 'APPROVED' : null;
}

/**
 * C6 (Puja 28-11): a price typed on the item (not from an applied BOM costing) is "manual – not
 * system costed" and needs an Admin's approval. Older rows without a source count as manual when no
 * applied costing exists. Costing screen fix 1: Approve / Reject with remarks, who and when.
 */
export async function manualPrices(items: ManualItem[]) {
  const priced = items.filter((i) => String(i.price ?? '').trim() !== '');
  if (!priced.length) return {} as Record<number, ManualPrice>;
  const applied = new Set(
    (await prisma.itemCosting.findMany({ where: { itemId: { in: priced.map((i) => i.id) }, applied: true }, select: { itemId: true } })).map((c) => c.itemId),
  );
  const out: Record<number, ManualPrice> = {};
  for (const i of priced) {
    const manual = i.priceSource === 'MANUAL' || (i.priceSource !== 'COSTING' && !applied.has(i.id));
    if (!manual) continue;
    const review = reviewOf(i);
    out[i.id] = {
      approvedBy: review === 'APPROVED' ? (i.priceApprovedBy ?? null) : null,
      review,
      reviewedBy: review ? (i.priceApprovedBy ?? null) : null,
      remarks: i.priceReviewRemarks ?? null,
      at: i.priceApprovedAt ? i.priceApprovedAt.toISOString() : null,
    };
  }
  return out;
}
