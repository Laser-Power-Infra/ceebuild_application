'use server';

import { read, write, cleanQuery, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES, getSessionUser } from '@/lib/auth/server';
import { can, rolesWith } from '@/lib/auth/permissions';
import { currentCan } from '@/lib/useCanEdit';
import { cancelIndent, deleteIndent, issueIndent, listIndents, listIndentsFacet, listOrderIndents, setIndentLinesOrdered } from '@/modules/rm/server/indents';
import { exportIndentExcel, exportIndentSupplierCopy } from '@/modules/rm/server/indentExport';
import {
  addReceipt,
  createSupplementaryIndent,
  deleteReceipt,
  latestCuttingPlan,
  listLots,
  listLotsFacet,
  listOrderReceipts,
  receiptMapping,
  receiptOptions,
  runReplan,
  updateLot,
} from '@/modules/rm/server/receipts';
import { issuedIndentDrift } from '@/modules/rm/server/bomDrift';
import { generateProductionPlan } from '@/modules/production/server/jobs';
import { checkIndentGate } from '@/modules/drawingmap/server/validation';
import { checkReceiptAndNotify } from '@/modules/vendor/server/notices';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

// ---- indents
export async function listOrderIndentsAction(orderId: unknown) {
  return read(async () => listOrderIndents(toId(orderId, 'order'), await currentCan('money.view')));
}
/** Issued primary indent made from an older BOM: mark-wise difference with the latest BOM (no money). */
export async function issuedIndentDriftAction(orderId: unknown) {
  return read(async () => issuedIndentDrift(toId(orderId, 'order')));
}
/** "Ordered to" on indent lines (bulk): Admin / purchase. A role without money.view cannot set the rate. */
export async function setIndentLinesOrderedAction(lineIds: unknown, input: unknown) {
  return write(
    async (user) =>
      setIndentLinesOrdered(
        Array.isArray(lineIds) ? lineIds.map((x) => Number(x)) : [],
        obj(input),
        user,
        { keepRate: !can(user.role, 'money.view') },
      ),
    { roles: rolesWith('indent.order') },
  );
}
/**
 * Generate RM indent – stock first (Puja 11-12-2026): free stock matched to the order is assigned first (Admin: approved
 * at once; others: request to Puja, no indent until she decides), then the indent nets it. Refused while a stock
 * allocation of the order is pending. Puja 11-12-2026 "Draft indent from draft BOM": while the BOM is not ✓ Correct the
 * draft is planned on the draft BOM (marked, not issuable, made again once the BOM is ✓ Correct).
 */
export async function generateIndentAction(orderId: unknown, strategy: unknown, remarks: unknown) {
  return write(async (user) => {
    const id = toId(orderId, 'order');
    const { generateIndentStockFirst } = await import('@/modules/rm/server/stockFirst');
    const r = await generateIndentStockFirst(id, strategy, remarks, user, { draftBom: true });
    // Indent auto-approve (Puja 05-12-2026): lines passing the rules are accepted at once; the rest wait for Satya.
    if (r.indent) await (await import('@/modules/drawingmap/server/autoApprove')).runIndentAutoApprove({ orderIds: [id] }).catch(() => null);
    // Rule 244: an MC of the order waiting for its indent ("generate again" / no draft) is re-tried (background).
    (await import('@/modules/orders/server/mcRelease')).retryMcReleaseLater({ orderIds: [id], why: 'indent generated' });
    return r;
  }, { fallback: 'Could not generate the indent' });
}
/** Step 1 of the Generate RM indent window: free stock that goes to this order first (global match, this order's share). */
export async function stockFirstPreviewAction(orderId: unknown, strategy: unknown) {
  return read(async () => {
    const { stockFirstPreview } = await import('@/modules/rm/server/stockFirst');
    return stockFirstPreview(toId(orderId, 'order'), strategy, await getSessionUser(), { draftBom: true });
  }, 'Could not check the stock');
}
/** Issue: drawing gate + production validation first (MD review 28-11); `override` = Admin remark for the drawing gate. */
export async function issueIndentAction(id: unknown, override?: unknown) {
  return write(async (user) => {
    const gate = await checkIndentGate(toId(id, 'indent'), override, user);
    const r = await issueIndent(toId(id, 'indent'), user);
    await gate.log();
    return r;
  });
}
export async function cancelIndentAction(id: unknown, reason: unknown) {
  return write((user) => cancelIndent(toId(id, 'indent'), reason, user));
}
export async function deleteIndentAction(id: unknown) {
  return write((user) => deleteIndent(toId(id, 'indent'), user), { roles: ADMIN_ROLES });
}
/** Indent as an .xlsx (base64): INDENT, SECTION SUMMARY, CHANGES-HOLD, OFFCUT USED, NOTES. */
export async function exportIndentExcelAction(id: unknown) {
  return read(() => exportIndentExcel(toId(id, 'indent')), 'Could not make the Excel file');
}
/** Supplier copy (.xlsx, base64): no client / party / PO / project names (Puja 30-11). */
export async function exportIndentSupplierCopyAction(id: unknown) {
  return read(() => exportIndentSupplierCopy(toId(id, 'indent')), 'Could not make the supplier copy');
}
export async function listIndentsAction(query: unknown) {
  return read(() => listIndents(cleanQuery(query)));
}
/** RM indent lines: item | qty | length | ordered to | status (Pending / Overdue / Hold). `notOrdered` = RM purchase plan. */
export async function indentLineRowsAction(notOrdered?: unknown) {
  return read(async () => {
    if (!(await currentCan('indent.view'))) throw new UserError('Not allowed');
    const { indentLineRows } = await import('@/modules/rm/server/indentLineStatus');
    return indentLineRows({ notOrdered: notOrdered === true });
  });
}
/**
 * RM indent register (Puja 11-12-2026): every line of the current indents – required / from stock / to buy, status, stock
 * lots used, hold reason. No order = all live orders (/planning/indent, indent.view); an order = its RM indent tab.
 */
export async function indentRegisterAction(orderId?: unknown) {
  return read(async () => {
    const id = orderId === undefined || orderId === null || orderId === '' ? null : toId(orderId, 'order');
    if (id === null && !(await currentCan('indent.view'))) throw new UserError('Not allowed');
    const { indentRegister } = await import('@/modules/rm/server/indentRegister');
    return indentRegister(id === null ? {} : { orderId: id });
  });
}
/** Bought-out items on the order's BOM (shown on the RM Indent tab until the indent is issued; then on the register). */
export async function boughtOutOnBomAction(orderId: unknown) {
  return read(async () => (await import('@/modules/purchase/server/section')).boughtOutOnBom(toId(orderId, 'order')));
}
export async function listIndentsFacetAction(key: unknown, query: unknown) {
  return read(() => listIndentsFacet(String(key), cleanQuery(query)));
}

// ---- receipts + re-plan
export async function listOrderReceiptsAction(orderId: unknown) {
  return read(async () => {
    const rows = await listOrderReceipts(toId(orderId, 'order'));
    // Debit-note amounts are Rs (RM rate): not for Production.
    if (await currentCan('money.view')) return rows;
    return rows.map((r) => ({ ...r, lots: r.lots.map((l) => ({ ...l, debitAmount: null })) }));
  });
}
export async function receiptMappingAction(orderId: unknown) {
  return read(async () => {
    const m = await receiptMapping(toId(orderId, 'order'));
    if (await currentCan('money.view')) return m;
    return { ...m, debitNotes: m.debitNotes.map((d) => ({ ...d, amount: null })) };
  });
}
export async function receiptOptionsAction(orderId: unknown) {
  return read(() => receiptOptions(toId(orderId, 'order')));
}
/** Material in the plant is reserved to BOM items right after the mapping (Puja 28-11). */
async function reserve(orderId: number, user: Parameters<typeof generateProductionPlan>[1]) {
  try {
    await generateProductionPlan(orderId, user, 'INCREMENTAL');
    return null;
  } catch (e) {
    return `Reservation to BOM items not updated: ${(e as Error).message}`;
  }
}
export async function addReceiptAction(orderId: unknown, input: unknown) {
  return write(async (user) => {
    const id = toId(orderId, 'order');
    const i = obj(input);
    const r = await addReceipt(id, i, user);
    // Rule 218 (Puja 10-12-2026): kanta slips attached in the form go with the receipt (same ref kind as Factory â€º RM inward).
    const { linkMovement } = await import('@/modules/factory/server/kantaSlips');
    await linkMovement(i.moveKey, 'RM_RECEIPT', [r.id], user).catch(() => 0);
    const w = await reserve(id, user);
    // Puja 01-12-2026: the 7 receipt checks against the PO line run at once; any failure notifies the vendor.
    let v: string | null = null;
    try {
      const c = await checkReceiptAndNotify(r.id, user.name);
      if (c.items) v = `Discrepancy notice raised (${c.items} check(s) failed)${c.sent ? `: e-mail ${c.sent.email.toLowerCase()}, WhatsApp ${c.sent.whatsapp.toLowerCase().replace(/_/g, ' ')}${c.sent.blocked ? ` â€“ ${c.sent.blocked}` : ''}` : ''}. See "Vendor discrepancy notices".`;
    } catch (e) {
      v = `Receipt saved, but the vendor checks did not run: ${(e as Error).message}`;
    }
    // Puja 16-12-2026: cutting plan (draft cards) as soon as the material is in.
    const { cardsOfReceipt } = await import('@/modules/production/server/cardsOnReceipt');
    const c = await cardsOfReceipt(r.id, user);
    return { ...r, warning: [r.warning, w, v, c].filter(Boolean).join(' ') || null };
  }, { roles: rolesWith('receipt.edit') });
}
/** Lot accept / reject / debit note: office decision (Production enters lots and can only request it). */
export async function updateLotAction(lotId: unknown, input: unknown) {
  return write(async (user) => {
    const r = await updateLot(toId(lotId, 'lot'), obj(input), user);
    await reserve(r.orderId, user);
    return r;
  }, { roles: rolesWith('lot.decide') });
}
export async function deleteReceiptAction(id: unknown) {
  return write((user) => deleteReceipt(toId(id, 'receipt'), user), { roles: ADMIN_ROLES });
}
export async function latestCuttingPlanAction(orderId: unknown) {
  return read(() => latestCuttingPlan(toId(orderId, 'order')));
}
export async function runReplanAction(orderId: unknown) {
  return write((user) => runReplan(toId(orderId, 'order'), user), { roles: rolesWith('receipt.edit'), fallback: 'Re-plan failed' });
}
export async function createSupplementaryIndentAction(planId: unknown) {
  return write((user) => createSupplementaryIndent(toId(planId, 'plan'), user));
}
// ---- lot allocation to orders + lot decisions (Puja 06-12-2026)
/** Re-allocate modal data: the lot, its shares and the orders it can go to. */
export async function lotAllocationOptionsAction(lotId: unknown) {
  const { lotAllocationOptions } = await import('@/modules/rm/server/lotAllocations');
  return read(() => lotAllocationOptions(toId(lotId, 'lot')));
}
/** Bars per order + Free (total = lot bars) with a reason: Admin / Factory. MANUAL rows, kept by the auto allocation. */
export async function reallocateLotAction(lotId: unknown, shares: unknown, reason: unknown) {
  const { reallocateLot } = await import('@/modules/rm/server/lotAllocations');
  const list = (Array.isArray(shares) ? shares : []).map((s) => obj(s)).map((s) => ({ orderId: s.orderId === null || s.orderId === undefined || s.orderId === '' ? null : Number(s.orderId), bars: Number(s.bars) }));
  return write((user) => reallocateLot(toId(lotId, 'lot'), list, reason, user), { roles: ['Admin', 'Production'] });
}
/** Back to the automatic allocation (manual rows off), reason logged. */
export async function resetLotAllocationAction(lotId: unknown, reason: unknown) {
  const { resetLotAllocation } = await import('@/modules/rm/server/lotAllocations');
  return write((user) => resetLotAllocation(toId(lotId, 'lot'), reason, user), { roles: ['Admin', 'Production'] });
}
/**
 * Flag to Puja decided (point 6): USE (accept; short = accept re-planned with a debit note) / DEBIT_NOTE / REJECT, with a
 * remark. Stored as an override, then the lots are re-mapped, re-allocated and reserved. Admin only.
 */
export async function decideLotAction(lotId: unknown, decision: unknown, remark: unknown) {
  const { decideLot } = await import('@/modules/rm/server/lotDecisions');
  return write((user) => decideLot(toId(lotId, 'lot'), decision, remark, user), { roles: ADMIN_ROLES });
}
/** Lots waiting for a decision: Pending mapping, on hold for the vendor's reply, over / short with no decision. */
export async function pendingLotFlagsAction() {
  const { pendingLotFlags } = await import('@/modules/rm/server/lotDecisions');
  return read(() => pendingLotFlags());
}

export async function listLotsAction(query: unknown) {
  return read(() => listLots(cleanQuery(query)));
}
export async function listLotsFacetAction(key: unknown, query: unknown) {
  return read(() => listLotsFacet(String(key), cleanQuery(query)));
}

// ---- ERP indent link (Puja 01-12-2026): CIND no. on the issued indent, PO / GRN progress per ERP line.
export async function erpIndentProgressAction(indentId: unknown) {
  const { erpIndentProgress } = await import('@/modules/rm/server/erpLink');
  return read(() => erpIndentProgress(toId(indentId, 'indent')));
}
export async function setErpIndentNoAction(indentId: unknown, value: unknown) {
  const { setErpIndentNo } = await import('@/modules/rm/server/erpLink');
  return write((user) => setErpIndentNo(toId(indentId, 'indent'), value, user), { roles: rolesWith('indent.order') });
}
