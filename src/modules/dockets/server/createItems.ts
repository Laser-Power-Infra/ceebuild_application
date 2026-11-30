// Creates several items on one docket ("Add Item" on the Dockets screen, POST /api/items with
// `items`). Same rules as a single item: finish read from the party's wording unless given (never
// defaulted to galvanised), no price (drafts come from autoPriceDocket), every row logged in edit_logs.

import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { normalizeDocketNo } from '@/lib/dockets';
import { detectFinish, isFinish } from '@/lib/finish';
import { autoPriceDocket } from '@/modules/enquiry/server/autoCost';
import { toItemPayloads, type NewItemRow } from '../addItems';

export class AddItemsError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const MAX_ITEMS_PER_ADD = 500;

export async function createDocketItems(docketNoInput: unknown, rows: unknown, user: AuthUser) {
  const docketNo = normalizeDocketNo(typeof docketNoInput === 'string' ? docketNoInput : '');
  if (!docketNo) throw new AddItemsError('Choose the docket.');
  if (!Array.isArray(rows)) throw new AddItemsError('No items supplied.');
  if (rows.length > MAX_ITEMS_PER_ADD) throw new AddItemsError(`At most ${MAX_ITEMS_PER_ADD} items at a time.`);
  for (const r of rows) {
    const f = (r as Partial<NewItemRow>)?.finish;
    if (f && !isFinish(f)) throw new AddItemsError('Finish is MS_BLACK, PRIMER_PAINTED, HDG or OTHER.');
  }
  const { items, error } = toItemPayloads(rows as Partial<NewItemRow>[]);
  if (error) throw new AddItemsError(error);

  const docket = await prisma.dockerPartyName.findUnique({ where: { docketNoQtnNo: docketNo }, select: { id: true } });
  if (!docket) throw new AddItemsError(`Docket ${docketNo} not found.`, 404);

  const confirmer = can(user.role, 'finish.confirm');
  const created = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const it of items) {
      const detected = detectFinish(it.itemNameParty);
      const finishData = it.finish
        ? { finish: it.finish, finishSource: confirmer ? 'CONFIRMED' : it.finish === detected ? 'ENQUIRY' : 'MANUAL' }
        : { finish: detected, finishSource: detected ? 'ENQUIRY' : null };
      const item = await tx.itemTable.create({
        data: {
          ...finishData,
          docketNoQtnNo: docketNo,
          itemNameParty: it.itemNameParty,
          qty: it.qty,
          uom: it.uom,
          ourItemName: it.ourItemName,
          size: it.size,
          hsn: it.hsn,
        },
      });
      await tx.editLog.create({
        data: {
          tableName: 'iteam-table',
          recordId: item.id,
          fieldName: 'CREATE_ITEM',
          oldValue: null,
          newValue: `Created Item: "${item.itemNameParty}" under Docket: ${docketNo} via Add Item (finish ${item.finish ?? 'not specified'}${item.finishSource ? `, ${item.finishSource}` : ''})`,
          ...auditUser(user),
        },
      });
      out.push(item);
    }
    return out;
  });

  // Grey draft prices at once (BOM costing / last quoted), as for a single new item; never applied here.
  await autoPriceDocket(docketNo).catch((e) => console.error('[auto price] add items', docketNo, e));
  return { docketNo, items: created };
}
