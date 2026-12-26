'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { archiveFile } from '@/lib/s3';
import { toNum } from '@/lib/bom/parse';
import { DISCOUNT_MODES, type DiscountInput } from '@/lib/costing/calc';
import { addRate, deleteRate, listPurchaseItems, listRates, upsertPurchaseItem } from '@/modules/costing/server/master';
import {
  approveDrawing,
  canAddDrawings,
  createDrawing,
  deleteDrawing,
  drawingLines,
  listDrawings,
  listTechnicalUsers,
  setDrawingEditor,
  updateDrawingField,
} from '@/modules/costing/server/drawings';
import { getSessionUser } from '@/lib/auth/server';
import { assertCan } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import {
  addBomLine,
  addBomToLibrary,
  addGroupFromDrawing,
  deleteGroup,
  updateGroup,
  createBomFromDrawing,
  createBomFromLines,
  currentBom,
  deleteBomLine,
  docketInfo,
  refDocs,
  itemInfo,
  loadItem,
  reopenItemBom,
  suggestDrawings,
  updateBomLine,
  updateBomMeta,
} from '@/modules/costing/server/itemBom';
import { costingDetail, docketCosting, listCostings, previewCosting, saveCosting } from '@/modules/costing/server/compute';
import { extractFromSheet, extractWithAi } from '@/modules/costing/server/extract';
import { aiConfigureBom } from '@/modules/costing/server/aiConfigure';
import { freezeQuotation, quotationHistory } from '@/modules/costing/server/snapshot';
import { reviewManualPrices } from '@/modules/costing/server/manualReview';
import { overrideDocketRateAge } from '@/modules/costing/server/rateAge';
import { docketWeld, saveDocketWeld } from '@/modules/costing/server/weld';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const optNum = (v: unknown) => (v === null || v === undefined || v === '' ? null : toNum(v));

// ---- Costing Master (Admin only for changes) ----

export async function costingMasterAction() {
  return read(async () => (await assertCan('costing.view'), { purchaseItems: await listPurchaseItems(), rates: await listRates() }));
}
/** Steel rate logic (Puja 06-12-2026): firm / provisional, age and enquiry status per section and family. */
export async function rmMasterStatusAction() {
  return read(async () => (await assertCan('costing.view'), await (await import('@/modules/costing/server/rmEnquiry')).rmMasterStatus()));
}
export async function upsertPurchaseItemAction(input: unknown) {
  return write((user) => upsertPurchaseItem(obj(input), user), { roles: ADMIN_ROLES });
}
/** Bought-out rate from the last purchase (Puja 07-12-2026): Tally purchase / PO lines by item name. */
export async function lastPurchasesAction(term: unknown) {
  return read(async () => (await assertCan('costing.view'), await (await import('@/modules/costing/server/lastPurchase')).lastPurchases(String(term ?? ''))));
}
export async function applyLastPurchaseAction(input: unknown) {
  return write(async (user) => (await import('@/modules/costing/server/lastPurchase')).applyLastPurchase(obj(input) as { subject: string; src: string; id: string }, user), { roles: ADMIN_ROLES });
}
export async function addRateAction(input: unknown) {
  return write((user) => addRate(obj(input), user), { roles: ADMIN_ROLES });
}
export async function deleteRateAction(id: unknown) {
  return write((user) => deleteRate(toId(id, 'rate'), user), { roles: ADMIN_ROLES });
}

// ---- Approved Drawing Library ----

export async function listDrawingsAction() {
  return read(async () => {
    const user = await getSessionUser().catch(() => null);
    return { drawings: await listDrawings(), canAdd: user && can(user.role, 'drawings.edit') ? await canAddDrawings(user) : false };
  });
}
export async function approveDrawingAction(id: unknown) {
  return write((user) => approveDrawing(toId(id, 'drawing'), user), { roles: ADMIN_ROLES });
}
export async function technicalUsersAction() {
  return write(() => listTechnicalUsers(), { roles: ADMIN_ROLES });
}
export async function setDrawingEditorAction(userId: unknown, on: unknown) {
  return write((user) => setDrawingEditor(toId(userId, 'user'), on === true, user), { roles: ADMIN_ROLES });
}
export async function drawingLinesAction(id: unknown) {
  return read(() => drawingLines(toId(id, 'drawing')));
}
export async function createDrawingAction(header: unknown, lines: unknown) {
  return write((user) => createDrawing(obj(header), lines, user));
}
export async function updateDrawingFieldAction(id: unknown, field: unknown, value: unknown) {
  return write((user) => updateDrawingField(toId(id, 'drawing'), String(field), String(value ?? ''), user));
}
export async function deleteDrawingAction(id: unknown) {
  return write((user) => deleteDrawing(toId(id, 'drawing'), user), { roles: ADMIN_ROLES });
}

// ---- Drawing / BOM extraction (preview only; nothing is saved) ----

const SHEET = /\.(xlsx|xlsm|xls|csv)$/i;

export async function extractSheetAction(form: FormData) {
  return write(async () => {
    const file = form.get('file');
    if (!(file instanceof File) || !SHEET.test(file.name)) throw new UserError('Choose an Excel file (.xlsx, .xls or .csv).');
    if (file.size > 20 * 1024 * 1024) throw new UserError('The file is larger than 20 MB.');
    return extractFromSheet(Buffer.from(await file.arrayBuffer()));
  }, { fallback: 'Could not read the file' });
}

export async function extractAiAction(input: unknown) {
  const o = obj(input);
  return write(
    () =>
      extractWithAi({
        text: typeof o.text === 'string' ? o.text : '',
        images: Array.isArray(o.images) ? (o.images as string[]) : [],
        fileName: typeof o.fileName === 'string' ? o.fileName.slice(0, 200) : undefined,
      }),
    { fallback: 'AI extraction failed' },
  );
}

/** Keep a copy of the enquiry drawing (when S3 is configured). Returns the key or null. */
export async function archiveDrawingAction(form: FormData) {
  return write(async () => {
    const file = form.get('file');
    if (!(file instanceof File)) throw new UserError('No file.');
    if (file.size > 20 * 1024 * 1024) throw new UserError('The file is larger than 20 MB.');
    return archiveFile(`drawings/item-${toId(form.get('itemId'), 'item')}`, file.name, Buffer.from(await file.arrayBuffer()), file.type);
  }, { fallback: 'Could not store the drawing' });
}

// ---- Item BOM + costing ----

export async function itemCostingAction(itemId: unknown) {
  return read(async () => {
    await assertCan('costing.view');
    const id = toId(itemId, 'item');
    const { item, docket } = await loadItem(id);
    const bom = await currentBom(id);
    const d = docketInfo(docket);
    const structureType = bom?.structureType ?? item.ourItemName;
    return {
      item: itemInfo(item),
      docket: d,
      bom,
      suggestions: await suggestDrawings(structureType, d),
      costings: await listCostings(id),
      refDocs: refDocs(bom, docket?.attachments),
    };
  });
}

export async function suggestDrawingsAction(itemId: unknown, structureType: unknown) {
  return read(async () => {
    await assertCan('costing.view');
    const { docket } = await loadItem(toId(itemId, 'item'));
    return suggestDrawings(String(structureType ?? '').trim() || null, docketInfo(docket));
  });
}

/**
 * After a BOM is made from a drawing (approved library or enquiry drawing), Claude sets it up in the background
 * (Minmoy 11-12-2026): reads the drawing + enquiry line and corrects / adds lines (logged). Never blocks the create.
 */
function aiSetUpLater(bomId: number, user: Parameters<typeof aiConfigureBom>[1]) {
  void aiConfigureBom(bomId, user).catch((e) => console.warn(`[costing] AI BOM set-up #${bomId} not done: ${(e as Error).message?.slice(0, 300)}`));
}

export async function createBomFromLinesAction(itemId: unknown, input: unknown) {
  const o = obj(input);
  return write(async (user) => {
    const source = o.source === 'MANUAL' ? 'MANUAL' : 'ENQUIRY_DRAWING';
    const r = await createBomFromLines(
      toId(itemId, 'item'),
      {
        source,
        lines: o.lines,
        fileName: typeof o.fileName === 'string' ? o.fileName : null,
        s3Key: typeof o.s3Key === 'string' ? o.s3Key : null,
        drawingRef: typeof o.drawingRef === 'string' ? o.drawingRef : null,
        note: typeof o.note === 'string' ? o.note : null,
        groups: o.groups,
        structureType: typeof o.structureType === 'string' ? o.structureType : null,
      },
      user,
    );
    if (source === 'ENQUIRY_DRAWING' && typeof o.s3Key === 'string' && o.s3Key) aiSetUpLater(r.id, user);
    return r;
  });
}

export async function createBomFromDrawingAction(itemId: unknown, drawingId: unknown, structureType: unknown) {
  return write(async (user) => {
    const r = await createBomFromDrawing(toId(itemId, 'item'), toId(drawingId, 'drawing'), typeof structureType === 'string' ? structureType : null, user);
    aiSetUpLater(r.id, user);
    return r;
  });
}

/** "AI: check & set up BOM" button: Claude reads the drawing + enquiry line and sets the BOM up line by line. */
export async function aiConfigureBomAction(bomId: unknown) {
  return write((user) => aiConfigureBom(toId(bomId, 'BOM'), user), { fallback: 'AI BOM set-up failed' });
}

export async function updateBomLineAction(lineId: unknown, field: unknown, value: unknown) {
  return write((user) => updateBomLine(toId(lineId, 'line'), String(field), String(value ?? '').slice(0, 200), user));
}
export async function addBomLineAction(bomId: unknown, groupId?: unknown) {
  return write((user) => addBomLine(toId(bomId, 'BOM'), groupId === undefined || groupId === null ? null : toId(groupId, 'structure'), user));
}
export async function addGroupFromDrawingAction(bomId: unknown, drawingId: unknown, sets: unknown) {
  return write((user) => addGroupFromDrawing(toId(bomId, 'BOM'), toId(drawingId, 'drawing'), optNum(sets), user));
}
export async function updateGroupAction(groupId: unknown, field: unknown, value: unknown) {
  return write((user) => updateGroup(toId(groupId, 'structure'), String(field), String(value ?? '').slice(0, 200), user));
}
export async function deleteGroupAction(groupId: unknown) {
  return write((user) => deleteGroup(toId(groupId, 'structure'), user));
}
export async function deleteBomLineAction(lineId: unknown) {
  return write((user) => deleteBomLine(toId(lineId, 'line'), user));
}
export async function updateBomMetaAction(bomId: unknown, field: unknown, value: unknown) {
  return write((user) => updateBomMeta(toId(bomId, 'BOM'), String(field), String(value ?? ''), user));
}
export async function reopenItemBomAction(bomId: unknown) {
  return write((user) => reopenItemBom(toId(bomId, 'BOM'), user));
}
export async function addBomToLibraryAction(bomId: unknown, header: unknown) {
  return write((user) => addBomToLibrary(toId(bomId, 'BOM'), obj(header), user));
}

/** Rev 2 §7 discount from the form: { mode, value, reason } or null. */
function optDiscount(v: unknown): DiscountInput | null {
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  const mode = String(d.mode ?? '').toUpperCase();
  const value = optNum(d.value);
  if (!(DISCOUNT_MODES as readonly string[]).includes(mode) || value === null || !(value > 0)) return null;
  return { mode: mode as DiscountInput['mode'], value, reason: typeof d.reason === 'string' ? d.reason.slice(0, 300) : null };
}

export async function previewCostingAction(bomId: unknown, opts: unknown) {
  const o = obj(opts);
  return read(async () => (await assertCan('costing.view'), previewCosting(toId(bomId, 'BOM'), { vaPct: optNum(o.vaPct), quoteDate: typeof o.quoteDate === 'string' ? o.quoteDate : null, discount: optDiscount(o.discount) })));
}

export async function saveCostingAction(bomId: unknown, opts: unknown) {
  const o = obj(opts);
  return write((user) =>
    saveCosting(toId(bomId, 'BOM'), { vaPct: optNum(o.vaPct), quoteDate: typeof o.quoteDate === 'string' ? o.quoteDate : null, apply: o.apply === true, discount: optDiscount(o.discount), vaApprovalReason: typeof o.vaApprovalReason === 'string' ? o.vaApprovalReason : null }, user),
  );
}

export async function costingDetailAction(id: unknown) {
  return read(async () => (await assertCan('costing.view'), costingDetail(toId(id, 'costing'))));
}

export async function docketCostingAction(docketId: unknown) {
  return read(async () => (await assertCan('costing.view'), docketCosting(toId(docketId, 'docket'))));
}

// ---- Puja 06-12-2026: old-rate block override (Admin, reason) and the welding basis per docket ----
export async function overrideRateAgeAction(docketId: unknown, reason: unknown) {
  return write((user) => overrideDocketRateAge(toId(docketId, 'docket'), String(reason ?? ''), user), { roles: ADMIN_ROLES });
}
export async function docketWeldAction(docketId: unknown) {
  return read(async () => (await assertCan('costing.view'), docketWeld(toId(docketId, 'docket'))));
}
export async function saveDocketWeldAction(docketId: unknown, input: unknown) {
  return write(async (user) => {
    if (!can(user.role, 'costing.edit')) throw new UserError('Your account cannot change the costing.');
    return saveDocketWeld(toId(docketId, 'docket'), obj(input), user);
  });
}

// ---- Rev 2 §11: frozen quotation snapshots + costing history ----

export async function quotationHistoryAction(docketId: unknown) {
  return read(async () => (await assertCan('costing.view'), quotationHistory(toId(docketId, 'docket'))));
}
export async function freezeQuotationAction(docketId: unknown, input: unknown) {
  const o = obj(input);
  return write((user) => freezeQuotation(toId(docketId, 'docket'), { quotedOn: o.quotedOn, status: o.status, note: o.note, sentTo: o.sentTo, bomOverride: o.bomOverride }, user), { roles: ADMIN_ROLES });
}

// ---- Costing screen fix 1 (Puja 28-11): Admin Approve / Reject of manual prices, per line or in bulk ----
export async function reviewManualPricesAction(itemIds: unknown, decision: unknown, remarks: unknown) {
  const ids = Array.isArray(itemIds) ? itemIds.map((x) => Number(x)) : [];
  const d = decision === 'REJECTED' ? 'REJECTED' : decision === 'APPROVED' ? 'APPROVED' : null;
  return write(
    (user) => {
      if (!d) throw new UserError('Approve or reject?');
      return reviewManualPrices(ids, d, typeof remarks === 'string' ? remarks : null, user);
    },
    { roles: ADMIN_ROLES },
  );
}

/** "Create BOM from attachments": AI reads the docket attachments once and makes a draft BOM + draft price per line. */
export async function bomFromAttachmentsAction(docketId: unknown, opts: unknown) {
  const o = obj(opts);
  return write(async (user) => {
    await assertCan('costing.edit');
    const { bomFromAttachments } = await import('@/modules/costing/server/attachBom');
    return bomFromAttachments(toId(docketId, 'docket'), user, { redo: o.redo === true, itemId: o.itemId ? toId(o.itemId, 'item') : undefined });
  });
}

// Approved Drawing Library – file missing / needs check (Puja 08-12-2026, Lanarsy).
export async function drawingChecksAction() {
  return read(async () => {
    const { drawingChecks } = await import('@/modules/costing/server/drawings');
    return drawingChecks();
  });
}
export async function linkDrawingFromMailAction(drawingNo: unknown) {
  return write(
    async (user) => {
      await assertCan('drawings.edit');
      const { linkDrawingFromMail } = await import('@/modules/costing/server/drawings');
      return linkDrawingFromMail(String(drawingNo ?? ''), user);
    },
    { fallback: 'Could not search the mail documents' },
  );
}

/** Puja 25-12-2026: regular non-kg items – list with stale flags, and Admin add / change. */
export async function regularItemsAction() {
  return read(async () => (await assertCan('costing.view'), await (await import('@/modules/costing/server/regularItems')).regularItemStatus()));
}
export async function saveRegularItemAction(input: unknown) {
  return write(async (user) => {
    const o = obj(input);
    const { saveRegularItem } = await import('@/modules/costing/server/regularItems');
    return saveRegularItem({ itemKey: String(o.itemKey ?? ''), label: String(o.label ?? ''), spec: o.spec ? String(o.spec) : null, unit: String(o.unit ?? ''), rateKind: o.rateKind ? String(o.rateKind) : null, suppliers: String(o.suppliers ?? '').split(/[,;|]/), active: o.active !== false }, user);
  }, { roles: ADMIN_ROLES });
}
