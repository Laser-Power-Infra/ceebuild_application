'use server';

import { read, toId, write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';

// Part of an indent line from store stock (backlog 3.10, Puja 08-12-2026): factory (stock.edit) or purchase
// (indent.order) asks; Puja approves through the stock-assign request (never auto-approved).
const askRoles = [...new Set([...rolesWith('stock.edit'), ...rolesWith('indent.order')])];

export async function indentSplitOptionsAction(indentId: unknown) {
  return read(async () => {
    const { indentSplitOptions } = await import('@/modules/rm/server/indentSplit');
    return indentSplitOptions(toId(indentId, 'indent'));
  });
}

export async function requestIndentLineFromStockAction(input: unknown) {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return write(
    async (user) => {
      const { requestIndentLineFromStock } = await import('@/modules/rm/server/indentSplit');
      return requestIndentLineFromStock({ lineId: toId(i.lineId, 'indent line'), stockId: toId(i.stockId, 'stock row'), bars: Number(i.bars), reason: typeof i.reason === 'string' ? i.reason : null }, user);
    },
    { roles: askRoles },
  );
}
