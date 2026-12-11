'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan, currentCan } from '@/lib/useCanEdit';
import { refreshQuoteCheck } from '@/modules/costing/server/quotedVsApproved';
import { loadMapping } from '@/modules/drawingmap/server/load';
import { orderDrawingDocs, uploadDrawingFile } from '@/modules/drawingmap/server/files';
import { acceptLines, correctLine, orderApprovalLines, resetLine, validationQueue } from '@/modules/drawingmap/server/validation';
import { generateMissingPartDrawings } from '@/modules/drawingmap/server/autoDrawings';
import {
  generateApprovalDrawing,
  generateApprovalDrawings,
  listApprovalDrawings,
  recordClientApproval,
  recordClientComments,
  submitApprovalDrawing,
} from '@/modules/drawingmap/server/approvalDrawings';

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

// ---- Drawings for approval (our GA drawing submitted to the client; never the approved drawing itself)

const approvalScope = (orderId: unknown, itemId: unknown) =>
  orderId ? ({ orderId: toId(orderId, 'order'), itemId: null } as const) : ({ orderId: null, itemId: toId(itemId, 'item') } as const);

/** Items of the order (or docket item) with their drawing for approval, revision and status. */
export async function approvalDrawingsAction(input: { orderId?: unknown; itemId?: unknown }) {
  return read(async () => {
    await assertCan(input?.orderId ? 'orders.view' : 'dockets.view');
    return listApprovalDrawings(approvalScope(input?.orderId, input?.itemId));
  });
}
/** Generate / regenerate (next revision) the drawing for approval of one item, or of every item (itemKey omitted). */
export async function generateApprovalDrawingAction(input: { orderId?: unknown; itemId?: unknown; itemKey?: unknown; onlyMissing?: unknown }) {
  return write(
    async (user) => {
      const scope = approvalScope(input?.orderId, input?.itemId);
      if (typeof input?.itemKey === 'string' && input.itemKey) {
        const d = await generateApprovalDrawing(scope, input.itemKey, user);
        return { generated: 1, drawings: [d], skipped: [] as string[] };
      }
      return generateApprovalDrawings(scope, user, { onlyMissing: input?.onlyMissing === true });
    },
    { roles: rolesWith('drawings.approve'), fallback: 'Could not generate the drawing for approval' },
  );
}
/** DRAFT / COMMENTS -> SUBMITTED: { submittedTo, submittedAt }. */
export async function submitApprovalDrawingAction(id: unknown, input: unknown) {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return write((user) => submitApprovalDrawing(toId(id, 'drawing'), o, user), { roles: rolesWith('drawings.approve') });
}
/** Client comments { remarks }: status COMMENTS and the next revision generated with the remarks. */
export async function clientCommentsAction(id: unknown, input: unknown) {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return write((user) => recordClientComments(toId(id, 'drawing'), o, user), { roles: rolesWith('drawings.approve'), fallback: 'Could not record the comments' });
}
/** FormData: id, approvalRef, approvalDate, remarks?, drawingNo?, file (the client's signed copy -> APPROVED drawing file). */
export async function clientApprovalAction(form: FormData) {
  return write(
    async (user) => {
      if (!(form instanceof FormData)) throw new UserError('No file.');
      return recordClientApproval(form, user);
    },
    { roles: rolesWith('drawings.approve'), fallback: 'Could not record the approval' },
  );
}

/** One approval queue (R97): accept several lines of several orders at once. */
export async function acceptQueueLinesAction(byOrder: unknown) {
  return write(
    async (user) => {
      const m = (byOrder && typeof byOrder === 'object' ? byOrder : {}) as Record<string, unknown>;
      let n = 0;
      const errs: string[] = [];
      for (const [oid, ids] of Object.entries(m)) {
        try {
          n += (await acceptLines(toId(oid, 'order'), ids, user)).accepted;
        } catch (e) {
          errs.push((e as Error).message);
        }
      }
      if (!n && errs.length) throw new UserError(errs.join(' '));
      return `${n} line(s) accepted.${errs.length ? ` Not accepted: ${errs.join(' ')}` : ''}`;
    },
    { roles: rolesWith('indent.approve') },
  );
}

/**
 * Lines to approve of the order's draft primary indent (Puja 11-12-2026): approved on the order's RM Indent tab before
 * the issue – a draft is never listed on "Indent lines to approve".
 */
export async function orderApprovalLinesAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return orderApprovalLines(toId(orderId, 'order'));
  });
}

/**
 * Indent auto-approve (Puja 05-12-2026): run the rules now on every draft indent (also a scheduler job), or on one
 * order's draft only (its RM Indent tab, Puja 11-12-2026).
 */
export async function runIndentAutoApproveAction(orderId?: unknown) {
  return write(
    async () => {
      const one = orderId === undefined || orderId === null || orderId === '' ? null : toId(orderId, 'order');
      const r = await (await import('@/modules/drawingmap/server/autoApprove')).runIndentAutoApprove(one ? { orderIds: [one] } : {});
      return 'note' in r && r.note ? r.note : `${r.accepted} line(s) auto-approved on ${r.orders} draft indent(s); ${r.held} line(s) wait for Satya.`;
    },
    { roles: rolesWith('indent.approve') },
  );
}

// ---- M14 "Fix line" on Approve indent lines (Puja 06-12-2026)
/** Panel data: line vs drawing record, suggestions, weight explanation, indent cover, history (Production: view only). */
export async function fixLineContextAction(orderId: unknown, pieceId: unknown) {
  return write(async (user) => {
    const { fixLineContext } = await import('@/modules/drawingmap/server/fixLine');
    return fixLineContext(toId(orderId, 'order'), toId(pieceId, 'line'), user);
  }, { roles: rolesWith('bom.view') });
}
/** What the fix changes on the line and on the similar lines (before saving). */
export async function fixLinePreviewAction(orderId: unknown, pieceId: unknown, mode: unknown, input: unknown) {
  return read(async () => {
    await assertCan('bom.view');
    const { fixLinePreview } = await import('@/modules/drawingmap/server/fixLine');
    const m = mode === 'BOM_RIGHT' || mode === 'DRAWING_RIGHT' ? mode : 'FIX';
    return fixLinePreview(toId(orderId, 'order'), toId(pieceId, 'line'), m, (input && typeof input === 'object' ? input : {}) as Record<string, unknown>);
  });
}
/** Save a fix (BOM owner / Admin; the server checks the owner). */
export async function fixLineSaveAction(form: FormData) {
  return write(
    async (user) => {
      if (!(form instanceof FormData)) throw new UserError('Nothing to save.');
      const { fixLineSave } = await import('@/modules/drawingmap/server/fixLine');
      return fixLineSave(form, user);
    },
    { roles: rolesWith('bom.view'), fallback: 'Fix not saved' },
  );
}
