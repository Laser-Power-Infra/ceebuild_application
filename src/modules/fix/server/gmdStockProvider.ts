import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import type { FixModel } from '@/lib/fix/core';
import { gmdDecide, gmdItemKey, gmdItemText } from '@/lib/gmd/stockMatch';
import { purchaseLines } from '@/modules/purchase/server/section';
import { gmdItemMap, gmdStockRows } from '@/modules/rm/server/gmdStock';
import { fixStates, saveFix } from './records';
import type { FixInput, FixProvider } from './types';

// Bought-out indent line that several GMD stock items may fit (rule 296, Puja 21-12-2026): the app never picks one.
// Row key = "b<bought-out line id>". The confirmed GMD ERP code is saved per item text in gmd_item_map, so every line
// with the same item (this order and later ones) matches by itself. "Not applicable" = not a GMD item (saved too).

const LIST = 'gmdstock';
const TABLE_MISSING = 'GMD match table missing – migration 20261231120000_gmd_item_map is applied by itself when the app starts.';

async function lineOf(rowKey: string) {
  const id = Number(rowKey.replace(/^b/, ''));
  return (await purchaseLines({ includeClosed: true })).find((l) => l.src === 'BO' && l.id === id) ?? null;
}

async function load(rowKey: string): Promise<FixModel | null> {
  const l = await lineOf(rowKey);
  if (!l) return null;
  const stock = await gmdStockRows();
  const mapped = (await gmdItemMap()).get(gmdItemKey(l.item));
  const d = typeof stock === 'string' ? null : gmdDecide(l.item, stock.rows, mapped);
  const candidates = d?.status === 'UNSURE' ? d.candidates.filter((c) => c.erpCode) : [];
  return {
    listKey: LIST,
    rowKey,
    title: `GMD stock – which item is "${l.item}"?`,
    owner: 'Purchase',
    whatsWrong: typeof stock === 'string' ? `${stock}.` : candidates.length ? `${candidates.length} GMD stock items fit the description and size. The app never picks one – confirm the right item once and every line with this item matches by itself.` : 'Nothing to confirm for this line now.',
    facts: [
      { label: 'Indent item', value: l.item },
      { label: 'Qty', value: `${l.qty.toLocaleString('en-IN')} ${l.qtyUnit}` },
      { label: 'Indent', value: l.indentNo ?? '–' },
    ],
    suggestions: candidates.map((c) => ({ choice: c.erpCode!, title: `${c.erpCode} · ${c.text}`, detail: `GMD stock: ${gmdItemText(c)}`, ruleOk: true, ruleNote: null, score: 0 })),
    creates: [],
    notApplicable: candidates.length ? { label: 'None of these – not a GMD item', ruleOk: true, ruleNote: null, placeholder: 'Why (optional)' } : undefined,
    state: (await fixStates(LIST)).get(rowKey),
    back: `/orders/${l.orderId}?tab=indent`,
  };
}

async function saveMap(itemKey: string, label: string, erpCode: string, lineId: number, user: AuthUser) {
  const who = auditUser(user);
  try {
    await prisma.$executeRaw`INSERT INTO gmd_item_map (item_key, item_label, erp_code, created_by_name) VALUES (${itemKey}, ${label}, ${erpCode}, ${who.userName})
                             ON CONFLICT (item_key) DO UPDATE SET erp_code = EXCLUDED.erp_code, item_label = EXCLUDED.item_label, created_by_name = EXCLUDED.created_by_name, created_at = now()`;
  } catch (e) {
    if (/gmd_item_map/.test((e as Error)?.message ?? '')) throw new UserError(TABLE_MISSING);
    throw e;
  }
  await prisma.editLog.create({ data: { tableName: 'gmd_item_map', recordId: lineId, fieldName: `GMD ERP code of "${label.slice(0, 150)}"`, oldValue: null, newValue: erpCode || 'not a GMD item', userId: who.userId ?? null, userName: who.userName } });
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const m = await load(rowKey);
  const l = await lineOf(rowKey);
  if (!m || !l) throw new UserError('That indent line is no longer there.');
  if (input.kind === 'suggestion') {
    const s = m.suggestions.find((x) => x.choice === input.choice);
    if (!s) throw new UserError('That GMD item no longer fits the line – open the line again.');
    await saveMap(gmdItemKey(l.item), l.item, s.choice, l.id, user);
    await saveFix({ listKey: LIST, rowKey, action: 'MAP', ruleOk: true, ruleNote: 'GMD item confirmed from the items that fit', targetRef: s.choice, targetLabel: s.title, owner: 'Purchase' }, user);
    return `Saved: "${l.item}" = GMD ${s.choice}. Every line with this item now shows that stock.`;
  }
  if (input.kind === 'na' && m.notApplicable) {
    await saveMap(gmdItemKey(l.item), l.item, '', l.id, user);
    await saveFix({ listKey: LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: true, ruleNote: 'not a GMD item', reason: input.reason, owner: 'Purchase' }, user);
    return `Saved: "${l.item}" is not a GMD item.`;
  }
  throw new UserError('Pick one of the GMD items, or "None of these".');
}

/** Undo = the saved match is removed; the line goes back to "to confirm". */
async function onUndo(rowKey: string, user: AuthUser) {
  const l = await lineOf(rowKey);
  if (!l) return;
  const who = auditUser(user);
  await prisma.$executeRaw`DELETE FROM gmd_item_map WHERE item_key = ${gmdItemKey(l.item)}`;
  await prisma.editLog.create({ data: { tableName: 'gmd_item_map', recordId: l.id, fieldName: `GMD ERP code of "${l.item.slice(0, 150)}"`, oldValue: 'saved match', newValue: 'removed (fix undone)', userId: who.userId ?? null, userName: who.userName } });
}

export const gmdStockProvider: FixProvider = {
  listKey: LIST,
  title: 'GMD stock – item to confirm',
  caps: ['purchase.edit', 'indent.approve'],
  load,
  apply,
  onUndo,
};
