import 'server-only';
import { Prisma } from '@prisma/client';
import { UserError } from '@/lib/actionResult';
import { BILL_DRAWS, gateMessage, lcDispatchProblems, type GateProblem } from '@/lib/accounts/lcbg';

// ACC-02 dispatch gate (Puja 02-12-2026): an LC order is not dispatched while its LC is expired, past the last
// shipment date or short of balance – amendment / extension first. Kept small (no module imports) so the
// dispatch register and vehicle assignment can call it inside their transactions.

type GateDb = Pick<Prisma.TransactionClient, 'accLc' | 'accLcBill'>;
const ist = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function lcGateProblems(db: GateDb, orderId: number, amount: number | null = null, today = ist()): Promise<GateProblem[]> {
  try {
    const lcs = await db.accLc.findMany({ where: { orderId, deletedAt: null, status: 'ACTIVE' } });
    if (!lcs.length) return [];
    const per: GateProblem[][] = [];
    for (const lc of lcs) {
      const bills = await db.accLcBill.findMany({ where: { lcId: lc.id, deletedAt: null }, select: { amount: true, state: true } });
      const drawn = bills.filter((b) => BILL_DRAWS(b.state)).reduce((s, b) => s + b.amount.toNumber(), 0);
      per.push(lcDispatchProblems({ lcNo: lc.lcNo, amount: lc.amount?.toNumber() ?? null, tolerancePct: lc.tolerancePct?.toNumber() ?? null, expiryDate: ymd(lc.expiryDate), lastShipmentDate: ymd(lc.lastShipmentDate) }, today, drawn, amount));
    }
    // Several LCs on one order: the order ships when any one LC is good.
    return per.some((p) => p.length === 0) ? [] : per[0];
  } catch (e) {
    // Tables not migrated yet = gate off, never a crash in dispatch.
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2021' || e.code === 'P2022')) return [];
    throw e;
  }
}

export async function assertLcDispatchOk(db: GateDb, orderId: number, amount: number | null = null) {
  const ps = await lcGateProblems(db, orderId, amount);
  if (ps.length) throw new UserError(gateMessage(ps));
}
