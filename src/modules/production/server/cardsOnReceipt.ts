import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';

// Cutting plan as soon as the material is in (Puja 16-12-2026, "cutting plan immediately ban jaega auto, material aate hi"):
// every saved RM inward and every Use / Debit note decision makes the draft production cards of that receipt date and supplier –
// the same plan as "Plan from received material" (OK bars first, measured lengths, order priority, only validated BOMs and
// drawings). The cards stay Draft until Satya validates and the plan is released. Never fails the receipt: returns a note.

export async function cardsOnReceipt(vendorId: number | null, date: string, user: AuthUser): Promise<string | null> {
  try {
    const { generateReceiptPlan } = await import('./receiptPlan');
    const p = await generateReceiptPlan({ vendorId, from: date, to: date }, user, { generateDrawings: false });
    if (!p.cards) return `Cutting plan: no card yet – ${p.warnings[0] ?? 'nothing open to cut from these bars'}`;
    return `Cutting plan made automatically: ${p.cards} draft card(s) on ${p.planNo} (${p.planDate.split('-').reverse().join('-')}).${p.warnings.length ? ` ${p.warnings.join(' ')}` : ''}`;
  } catch (e) {
    console.error('[rm] cutting plan on receipt', e);
    return `Cutting plan not made automatically: ${(e as Error).message}`;
  }
}

/** The same for one receipt (decision taken on one of its bars, receipt added on the order page). */
export async function cardsOfReceipt(receiptId: number, user: AuthUser): Promise<string | null> {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, select: { vendorId: true, receiptDate: true } });
  return r ? cardsOnReceipt(r.vendorId, r.receiptDate.toISOString().slice(0, 10), user) : null;
}
