import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isPerPieceUnit, lineRate, purchaseWords } from '@/lib/costing/lastPurchase';
import { addRate } from './master';

// Bought-out rate from the last purchase (Puja 07-12-2026): Tally purchase vouchers (tl_purchase) and Tally purchase
// orders (tl_po_lines) searched by item name, newest first; "Use" saves the rate as a BOUGHT_OUT row of the Costing
// Master (Rs/no, dated today) with the voucher in its source – the normal addRate audit applies.

export interface PurchaseHit {
  src: 'PURCHASE' | 'PO';
  id: string;
  date: string;
  voucherNo: string | null;
  party: string | null;
  item: string;
  qty: number | null;
  uom: string | null;
  rate: number | null;
  perPiece: boolean;
}

const n = (v: { toNumber(): number } | null) => (v === null ? null : v.toNumber());
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export async function lastPurchases(term: string): Promise<PurchaseHit[]> {
  const words = purchaseWords(term);
  if (!words.length) throw new UserError('Type the item name, e.g. danger.');
  const where = { AND: words.map((w) => ({ itemName: { contains: w, mode: 'insensitive' as const } })) };
  const select = { id: true, voucherDate: true, voucherNo: true, partyName: true, itemName: true, qty: true, uom: true, rate: true, amount: true } as const;
  const [p, po] = await Promise.all([
    prisma.tlPurchase.findMany({ where, select, orderBy: [{ voucherDate: 'desc' }, { id: 'desc' }], take: 20 }),
    prisma.tlPoLines.findMany({ where, select, orderBy: [{ voucherDate: 'desc' }, { id: 'desc' }], take: 20 }),
  ]);
  const hit = (src: PurchaseHit['src']) => (r: (typeof p)[number]): PurchaseHit => ({
    src,
    id: String(r.id),
    date: ymd(r.voucherDate),
    voucherNo: r.voucherNo,
    party: r.partyName,
    item: r.itemName ?? '',
    qty: n(r.qty),
    uom: r.uom,
    rate: lineRate(n(r.rate), n(r.amount), n(r.qty)),
    perPiece: isPerPieceUnit(r.uom),
  });
  return [...p.map(hit('PURCHASE')), ...po.map(hit('PO'))].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25);
}

export async function applyLastPurchase(input: { subject: string; src: string; id: string }, user: AuthUser) {
  const subject = String(input.subject ?? '').trim();
  if (!subject) throw new UserError('Give the bought-out item name the rate is for.');
  if (!/^\d+$/.test(String(input.id))) throw new UserError('Line not found.');
  const id = BigInt(input.id);
  const r =
    input.src === 'PO'
      ? await prisma.tlPoLines.findUnique({ where: { id } })
      : input.src === 'PURCHASE'
        ? await prisma.tlPurchase.findUnique({ where: { id } })
        : null;
  if (!r) throw new UserError('Purchase line not found.');
  if (!isPerPieceUnit(r.uom)) throw new UserError(`The purchase is in "${r.uom ?? '–'}", not per no. / set: enter the bought-out rate yourself.`);
  const rate = lineRate(n(r.rate), n(r.amount), n(r.qty));
  if (rate === null) throw new UserError('This purchase line has no rate.');
  const what = input.src === 'PO' ? 'Tally PO' : 'Tally purchase';
  return addRate(
    {
      kind: 'BOUGHT_OUT',
      subject,
      value: rate,
      unit: 'Rs/no',
      rateType: input.src === 'PO' ? 'PO' : 'ACTUAL',
      supplier: r.partyName ?? '',
      source: `Last purchase – ${what} ${r.voucherNo ?? ''} dt ${ymd(r.voucherDate)}: ${r.itemName ?? ''}, ${n(r.qty) ?? '?'} ${r.uom ?? ''} @ Rs ${rate}`.replace(/\s+/g, ' ').slice(0, 300),
    },
    user,
  );
}
