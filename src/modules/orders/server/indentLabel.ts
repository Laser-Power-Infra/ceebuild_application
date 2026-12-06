import 'server-only';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { normaliseClientName } from '@/lib/orders/clientRef';

// Plain words for internal reservation codes (Puja 06-12-2026: "replace raw codes like IND-12-STOCK everywhere with the
// PO no. + party"). IND-<orderId>-<n | STOCK> -> "PO <po no.> · <party>". Unknown codes stay as they are.

export const orderIdOfIndent = (ind: string | null | undefined): number | null => {
  const n = Number(/^IND-(\d+)-/.exec(String(ind ?? ''))?.[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** Label lookup for many codes at once (per request). */
export const indentLabeller = cache(async () => {
  const orders = await prisma.order.findMany({ select: { id: true, poNumber: true, client: true } });
  const by = new Map(orders.map((o) => [o.id, `PO ${o.poNumber}${o.client ? ` · ${normaliseClientName(o.client) ?? o.client}` : ''}`]));
  return (ind: string | null | undefined): string | null => {
    if (!ind) return null;
    const id = orderIdOfIndent(ind);
    return (id && by.get(id)) || ind;
  };
});

export async function indentLabel(ind: string | null | undefined): Promise<string | null> {
  return (await indentLabeller())(ind);
}
