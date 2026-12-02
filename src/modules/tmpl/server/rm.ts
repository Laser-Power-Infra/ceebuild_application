import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { heatsForLots } from '@/lib/tmpl/rules';

/**
 * FAC-02 partials: heat no. read by AI from the TC is filled back into the inward lots (lots without a heat
 * no. only – a typed heat no. is never overwritten), and the open-market NABL TC option per receipt.
 */

/** Fill the receipt's lots from one TC's heats. Returns the lots filled. */
export async function fillHeatsFromTc(tcId: number, user: AuthUser | { name: string }): Promise<{ filled: number; lots: string[] }> {
  const tc = await prisma.rmTcDoc.findUnique({ where: { id: tcId }, include: { heats: { select: { id: true, heatNo: true, sectionLabel: true, lotId: true } } } });
  if (!tc) throw new UserError('TC not found.');
  const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId: tc.receiptId }, select: { id: true, heatNo: true, sectionLabel: true, sectionKey: true } });
  const fills = heatsForLots(lots, tc.heats);
  if (!fills.length) return { filled: 0, lots: [] };
  const who = 'id' in user ? auditUser(user as AuthUser) : { userName: user.name };
  await prisma.$transaction(async (tx) => {
    for (const f of fills) {
      await tx.rmReceiptLot.update({ where: { id: f.lotId }, data: { heatNo: f.heatNo } });
      const h = tc.heats.find((x) => x.heatNo === f.heatNo && !x.lotId);
      if (h) await tx.rmTcHeat.update({ where: { id: h.id }, data: { lotId: f.lotId } });
      await tx.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: f.lotId, fieldName: 'heat_no', oldValue: null, newValue: `${f.heatNo} (from TC #${tcId}, ${f.how === 'SECTION' ? 'matched by section' : 'only heat on the TC'})`, ...who } });
    }
  });
  const lm = new Map(lots.map((l) => [l.id, l.sectionLabel ?? l.sectionKey]));
  return { filled: fills.length, lots: fills.map((f) => `${lm.get(f.lotId)}: ${f.heatNo}`) };
}

/** Fill from every active TC of a receipt. */
export async function fillReceiptHeats(receiptId: number, user: AuthUser) {
  const tcs = await prisma.rmTcDoc.findMany({ where: { receiptId, active: true }, select: { id: true }, orderBy: { version: 'desc' } });
  if (!tcs.length) throw new UserError('No TC on this receipt yet – upload the TC first.');
  const out: string[] = [];
  for (const t of tcs) out.push(...(await fillHeatsFromTc(t.id, user)).lots);
  return out;
}

export async function receiptNablMap(receiptIds: number[]) {
  if (!receiptIds.length) return new Map<number, { openMarket: boolean; nablStatus: string; nablRef: string | null }>();
  const rows = await prisma.rmReceiptNabl.findMany({ where: { receiptId: { in: receiptIds } } });
  return new Map(rows.map((r) => [r.receiptId, { openMarket: r.openMarket, nablStatus: r.nablStatus, nablRef: r.nablRef }]));
}

const NABL = ['TO_BE_ARRANGED', 'ATTACHED', 'NOT_NEEDED'];

/** Open-market purchase -> NABL TC to be arranged and attached to the order (template FAC-02 rule). */
export async function setReceiptNabl(receiptId: number, input: Record<string, unknown>, user: AuthUser) {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, select: { id: true } });
  if (!r) throw new UserError('Receipt not found.');
  const openMarket = input.openMarket === 'on' || input.openMarket === true;
  const status = NABL.includes(String(input.nablStatus)) ? String(input.nablStatus) : openMarket ? 'TO_BE_ARRANGED' : 'NOT_NEEDED';
  const nablRef = String(input.nablRef ?? '').trim().slice(0, 120) || null;
  if (status === 'ATTACHED' && !nablRef) throw new UserError('Give the NABL report no. / file reference when it is attached.');
  await prisma.$transaction(async (tx) => {
    const prev = await tx.rmReceiptNabl.findUnique({ where: { receiptId } });
    const data = { openMarket, nablStatus: status, nablRef, updatedByName: user.name, updatedAt: new Date() };
    await tx.rmReceiptNabl.upsert({ where: { receiptId }, create: { receiptId, ...data }, update: data });
    await tx.editLog.create({ data: { tableName: 'rm_receipt_nabl', recordId: receiptId, fieldName: prev ? 'nabl' : 'ALL_FIELDS', oldValue: prev ? JSON.stringify({ openMarket: prev.openMarket, nablStatus: prev.nablStatus, nablRef: prev.nablRef }) : 'NONE (New Record)', newValue: JSON.stringify({ openMarket, nablStatus: status, nablRef }), ...auditUser(user) } });
  });
}
