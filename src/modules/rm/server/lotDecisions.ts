import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { audit, lockOrder } from './common';
import { reallocateOrder, remapOrder } from './receipts';

// Point 6 (Puja 06-12-2026): a lot waiting for a decision – Pending mapping, on hold for the vendor's reply (VENDOR_HOLD),
// or over / short tolerance with nobody having decided – is a flag to Puja. Her decision is one of three:
// USE (accept the whole lot; short = accept re-planned with a debit note), DEBIT_NOTE (accepted on a debit note),
// REJECT (whole lot). It is stored as an override (remark kept by every later re-mapping), then the lots are re-allocated.

export type LotDecisionInput = 'USE' | 'DEBIT_NOTE' | 'REJECT';
const sql = Prisma.sql;

export async function decideLot(lotId: number, decisionIn: unknown, remarkIn: unknown, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can decide a lot.');
  const decision = String(decisionIn ?? '').toUpperCase() as LotDecisionInput;
  if (!['USE', 'DEBIT_NOTE', 'REJECT'].includes(decision)) throw new UserError('Choose Use, Debit note or Reject.');
  const remark = String(remarkIn ?? '').trim().slice(0, 1000);
  if (!remark) throw new UserError('Give a remark for the decision.');
  const out = await prisma.$transaction(
    async (tx) => {
      const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId }, include: { receipt: { select: { id: true, orderId: true } } } });
      if (!lot) throw new UserError('Lot not found.');
      await lockOrder(tx, lot.receipt.orderId);
      const next = decision === 'USE' ? (lot.lengthStatus === 'SHORT' ? 'ACCEPTED_REPLANNED' : 'ACCEPTED') : decision === 'DEBIT_NOTE' ? 'DEBIT_NOTE' : 'REJECTED';
      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { decision: next, overrideRemark: remark, overrideByName: user.name } });
      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision (flag decided)', `${lot.decision}${lot.overrideRemark ? `: ${lot.overrideRemark}` : ''}`, `${decision} -> ${next}: ${remark}`);
      // An open "Proposed reject – Puja decides" review of the lot is closed by the same decision.
      const rv = await tx.rmLotReview.findUnique({ where: { lotId } });
      if (rv && !rv.pujaDecision) {
        await tx.rmLotReview.update({ where: { id: rv.id }, data: { pujaDecision: next === 'REJECTED' ? 'REJECT' : 'ACCEPT', remark, decidedByName: user.name, decidedAt: new Date() } });
        await audit(tx, user, 'rm_lot_reviews', rv.id, 'puja_decision', null, { decision, remark });
      }
      await tx.rmReceipt.update({ where: { id: lot.receipt.id }, data: { updatedAt: new Date() } });
      await remapOrder(tx, lot.receipt.orderId);
      return { lotId, receiptId: lot.receipt.id, orderId: lot.receipt.orderId, decision: next };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  const notes: string[] = [];
  const a = await reallocateOrder(out.orderId, user);
  if (a) notes.push(a);
  try {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(out.orderId, user, 'INCREMENTAL');
  } catch (e) {
    notes.push(`Reservation not updated: ${(e as Error).message}`);
  }
  // Use / Debit note = the bars may be cut: their draft cutting cards are made at once (Puja 16-12-2026).
  if (out.decision !== 'REJECTED') {
    const { cardsOfReceipt } = await import('@/modules/production/server/cardsOnReceipt');
    const c = await cardsOfReceipt(out.receiptId, user);
    if (c) notes.push(c);
  }
  return { ...out, note: notes.length ? notes.join(' ') : null };
}

export interface PendingLotFlag {
  lotId: number;
  receiptId: number;
  receiptNo: string;
  receiptDate: string;
  orderId: number;
  poNumber: string;
  vendor: string | null;
  section: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  bars: number;
  kg: number | null;
  lengthStatus: string;
  decision: string;
  /** Why it waits: pending reason / vendor-hold remark / over or short tolerance. */
  reason: string;
}

/**
 * Lots waiting for a decision (flags to Puja): PENDING, VENDOR_HOLD, or over / short tolerance with no decision
 * (no override remark, not an old debit-note entry, not rejected). Newest receipt first.
 */
export async function pendingLotFlags(limit = 300): Promise<PendingLotFlag[]> {
  const rows = await prisma.$queryRaw<
    { lot_id: number; receipt_id: number; receipt_no: string; receipt_date: Date; order_id: number; po_number: string; supplier: string | null; section: string; ordered: number; measured: number; nos: number; kg: number | null; length_status: string; decision: string; decision_reason: string | null; override_remark: string | null; remarks: string | null }[]
  >(sql`
    SELECT l.id AS lot_id, r.id AS receipt_id, r.receipt_no, r.receipt_date, r.order_id, o.po_number, r.supplier,
      coalesce(l.section_label, l.section_key) AS section, l.ordered_length_mm AS ordered, l.measured_length_mm AS measured, l.nos,
      l.wt_kg::float AS kg, l.length_status, l.decision, l.decision_reason, l.override_remark, l.remarks
    FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id JOIN orders o ON o.id = r.order_id
    WHERE l.decision IN ('PENDING', 'VENDOR_HOLD')
       OR (l.length_status IN ('SHORT', 'OVER_TOL') AND l.override_remark IS NULL AND l.decision NOT IN ('DEBIT_NOTE', 'REJECTED'))
    ORDER BY r.receipt_date DESC, r.id DESC, l.id
    LIMIT ${Math.max(1, Math.min(2000, Math.floor(limit)))}`);
  return rows.map((r) => {
    const tol = r.length_status === 'SHORT' ? `Short ${r.ordered - r.measured} mm` : r.length_status === 'OVER_TOL' ? `Over length +${r.measured - r.ordered} mm` : null;
    const why =
      r.decision === 'VENDOR_HOLD'
        ? `On hold – vendor's reply${r.override_remark || r.remarks ? `: ${r.override_remark ?? r.remarks}` : ''}`
        : r.decision === 'PENDING'
          ? (r.decision_reason ?? 'Pending mapping')
          : `${tol ?? r.length_status} – no decision (auto: ${r.decision})`;
    return {
      lotId: r.lot_id,
      receiptId: r.receipt_id,
      receiptNo: r.receipt_no,
      receiptDate: r.receipt_date.toISOString().slice(0, 10),
      orderId: r.order_id,
      poNumber: r.po_number,
      vendor: r.supplier,
      section: r.section,
      orderedLengthMm: r.ordered,
      measuredLengthMm: r.measured,
      bars: r.nos,
      kg: r.kg,
      lengthStatus: r.length_status,
      decision: r.decision,
      reason: tol && r.decision !== 'PENDING' && r.decision !== 'VENDOR_HOLD' ? why : tol ? `${why} · ${tol}` : why,
    };
  });
}
