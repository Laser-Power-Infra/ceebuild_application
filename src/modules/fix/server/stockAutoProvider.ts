import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { FixModel } from '@/lib/fix/core';
import { STOCK_AUTO_LIST, undoStockAutoAssign } from '@/modules/satya/server/stockAssignAuto';
import { fixStates } from './records';
import type { FixProvider } from './types';

// Stock assign requests auto-approved by rule (Puja 09-12-2026): applied at once, kept in Puja's review; "not OK" /
// Admin undo puts the bars back to free stock (or the indent they came from) and marks the request rejected.

const reqId = (rowKey: string) => {
  const n = Number(/^req:(\d+)$/.exec(rowKey)?.[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
};

async function load(rowKey: string): Promise<FixModel | null> {
  const id = reqId(rowKey);
  if (!id) return null;
  const r = await prisma.approvalRequest.findUnique({ where: { id } });
  if (!r) return null;
  const order = r.orderId ? await prisma.order.findUnique({ where: { id: r.orderId }, select: { id: true, poNumber: true } }) : null;
  // Rule 237: stock met from stock on issue of the RM indent (STOCK_ALLOCATION approved by the rule) – same review.
  const mfs = r.type === 'STOCK_ALLOCATION';
  return {
    listKey: STOCK_AUTO_LIST,
    rowKey,
    title: mfs ? 'Stock allocated by rule on indent issue' : 'Stock assigned by rule',
    owner: 'Puja',
    whatsWrong: mfs
      ? `${r.summary ?? 'Stock allocation'} was approved by the rule when the indent was issued (stock still free, pieces open, wastage within the limit, not earmarked). If it is not right, mark it "not OK" – bars / pieces go back to stock, the uncut plan comes back and the draft cards are re-made; an issued indent that counted them is noted short for Purchase.`
      : `${r.summary ?? 'Stock assign'} was approved by the rule (no confusion, wastage within the limit). If it is not right, mark it "not OK" – the bars go back to free stock.`,
    facts: [
      { label: 'Order', value: order ? `PO ${order.poNumber}` : '–' },
      { label: 'Request', value: r.reason },
      { label: 'Rule', value: r.remark ?? '–' },
      { label: 'Status', value: `${r.status}${r.decidedByName ? ` – ${r.decidedByName}` : ''}` },
      { label: 'Result', value: r.result ?? '–' },
    ],
    suggestions: [],
    creates: [{ label: 'Open approval requests', href: '/production/approval-requests' }],
    state: (await fixStates(STOCK_AUTO_LIST)).get(rowKey),
    back: '/production/approval-requests',
  };
}

export const stockAutoProvider: FixProvider = {
  listKey: STOCK_AUTO_LIST,
  title: 'Stock assigned by rule (auto-approved)',
  caps: ['stock.edit'],
  load,
  apply: async () => {
    throw new UserError('This stock assignment was approved by the rule and is already applied – review it (not OK puts the bars back to free).');
  },
  onUndo: async (rowKey, user) => {
    const id = reqId(rowKey);
    if (id) await undoStockAutoAssign(id, user, 'review not OK / undo');
  },
};
