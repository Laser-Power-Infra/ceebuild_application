import { prisma } from '@/lib/prisma';
import { isFactoryLogin } from '@/lib/auth/permissions';
import { orderName, type OrderNames } from './orderNames';

/**
 * Order names for the shell of an office login; null for a Factory / QC login or no login (rule 241: the names never
 * reach that browser) and when the read fails – the screens then show WO-<id>.
 */
export async function orderNamesFor(role: string | null | undefined): Promise<OrderNames | null> {
  if (!role || isFactoryLogin(role)) return null;
  const rows = await prisma.order
    .findMany({ select: { id: true, poNumber: true, project: true, endClient: true, scheme: true, client: true } })
    .catch(() => null);
  if (!rows) return null;
  const out: OrderNames = {};
  for (const o of rows) {
    const n = orderName(o);
    if (n) out[o.id] = n;
  }
  return out;
}
