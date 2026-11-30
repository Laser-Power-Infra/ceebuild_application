'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan, currentCan } from '@/lib/useCanEdit';
import { refreshQuoteCheck } from '@/modules/costing/server/quotedVsApproved';
import { loadMapping } from '@/modules/drawingmap/server/load';
import { orderDrawingDocs, uploadDrawingFile } from '@/modules/drawingmap/server/files';
import { acceptLines, correctLine, resetLine, validationQueue } from '@/modules/drawingmap/server/validation';
import { generateMissingPartDrawings } from '@/modules/drawingmap/server/autoDrawings';

/** Item mapping of the order (BOM line -> approved drawing -> production drawing -> indent / job card). */
export async function orderMappingAction(orderId: unknown, indentId?: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return loadMapping(toId(orderId, 'order'), { indentId: indentId ? toId(indentId, 'indent') : undefined });
  });
}

/** PO documents: PO copy, GTP, approved and production drawings (latest + superseded history). */
export async function orderDrawingDocsAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    const id = toId(orderId, 'order');
    const m = await loadMapping(id);
    const nos = [...new Set(m.rows.flatMap((r) => [r.approvedNo, r.production?.drawingNo]).filter((x): x is string => !!x))];
    const boms = [...new Set(m.rows.map((r) => r.itemBomId).filter((x): x is number => !!x))];
    const groups = await orderDrawingDocs(id, nos, boms);
    // The PO copy carries PO values and rates: only for roles with po.view (not Production).
    return (await currentCan('po.view')) ? groups : groups.filter((g) => g.kind !== 'PO');
  });
}

/** Upload an approved / production drawing or GTP (FormData, see uploadDrawingFile). */
export async function uploadDrawingFileAction(form: FormData) {
  return write(
    async (user) => {
      if (!(form instanceof FormData)) throw new UserError('No file.');
      return uploadDrawingFile(form, user);
    },
    { roles: rolesWith('drawings.edit'), fallback: 'Could not store the drawing' },
  );
}

/** Production accepts BOM lines of the part list. */
export async function acceptPartLinesAction(orderId: unknown, pieceIds: unknown) {
  return write((user) => acceptLines(toId(orderId, 'order'), pieceIds, user), { roles: rolesWith('parts.validate') });
}
/** Production corrects a BOM line (length / total qty) with a remark. */
export async function correctPartLineAction(orderId: unknown, pieceId: unknown, input: unknown) {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return write((user) => correctLine(toId(orderId, 'order'), toId(pieceId, 'line'), o, user), { roles: rolesWith('parts.validate') });
}
export async function resetPartLineAction(orderId: unknown, pieceId: unknown) {
  return write((user) => resetLine(toId(orderId, 'order'), toId(pieceId, 'line'), user), { roles: rolesWith('parts.validate') });
}
/** Orders whose part list waits for production's validation. */
export async function validationQueueAction() {
  return read(async () => {
    await assertCan('orders.view');
    return validationQueue();
  });
}

/** Generate (and store, link) the production part drawings missing for the order's BOM lines. */
export async function generateMissingDrawingsAction(orderId: unknown) {
  return write((user) => generateMissingPartDrawings(toId(orderId, 'order'), user), { roles: rolesWith('drawings.edit'), fallback: 'Could not generate the drawings' });
}

/**
 * Quoted vs approved drawing (Puja 30-11, P2): the item BOM the offer was priced on vs the order's BOM
 * from the approved drawing. Rs (quoted rates, price impact) are left out for roles without money.view.
 */
export async function quotedVsApprovedAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    const v = await refreshQuoteCheck(toId(orderId, 'order'));
    if (await currentCan('money.view')) return { ...v, money: true };
    const r = v.result;
    return {
      ...v,
      money: false,
      quoted: v.quoted.map((q) => ({ ...q, ratePerKg: null, rateBasis: null })),
      result: r && { ...r, weightImpactRs: 0, sectionRateImpactRs: 0, priceImpactRs: 0, rows: r.rows.map((x) => ({ ...x, weightImpactRs: null, sectionRateImpactRs: null })) },
    };
  });
}
