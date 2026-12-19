import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { DIRECT_DISPATCH_MSG, isObndPoFile } from '@/lib/orders/directDispatch';

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Direct-dispatch order? The flag, or (first time) an OBND PO copy of its own PO no. on the order – then the flag is set
 * and logged, so the rule holds for orders booked later too (Puja 19-12-2026).
 */
export async function isDirectDispatch(db: Db, orderId: number): Promise<boolean> {
  const o = await db.$queryRaw<{ dd: boolean | null; po: string }[]>(Prisma.sql`SELECT (to_jsonb(orders) ->> 'direct_dispatch')::boolean AS dd, po_number AS po FROM orders WHERE id = ${orderId}`);
  if (!o.length) return false;
  if (o[0].dd) return true;
  if (o[0].dd === null) return false; // migration not applied yet
  const docs = await db.orderDocument.findMany({ where: { orderId }, select: { fileName: true } });
  if (!docs.some((d) => isObndPoFile(d.fileName, o[0].po))) return false;
  await db.$executeRaw(Prisma.sql`UPDATE orders SET direct_dispatch = true, direct_dispatch_reason = 'OBND PO – direct dispatch, no indent (rule, Puja 19-12-2026)' WHERE id = ${orderId}`);
  await db.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: 'direct_dispatch', oldValue: 'false', newValue: `true – OBND PO copy of ${o[0].po}: no indent, direct dispatch only`, userName: 'system:direct-dispatch rule' } });
  return true;
}

/** Refuses an indent for a direct-dispatch order. */
export async function assertIndentAllowed(db: Db, orderId: number): Promise<void> {
  if (await isDirectDispatch(db, orderId)) throw new UserError(DIRECT_DISPATCH_MSG);
}
