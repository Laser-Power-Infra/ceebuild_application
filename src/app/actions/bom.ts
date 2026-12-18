'use server';

import { read, write, cleanQuery, toId, UserError } from '@/lib/actionResult';
import { currentUpload, listPieces, listPiecesFacet } from '@/modules/bom/server/query';
import { confirmBom, importBom, previewBom, reopenBom, updatePiece } from '@/modules/bom/server/mutations';
import { acceptBomFlags, applyStandardKgm, bomValidation, withdrawBomAcceptance } from '@/modules/bom/server/validation';
import { fileBytes } from '@/modules/bom/server/workbook';
import { bomHistory, rowScopeAct, rowScopeRightOf } from '@/modules/bom/server/rowScope';
import { rolesWith } from '@/lib/auth/permissions';
import { readOnArrival } from '@/modules/drawingCapture/server/autoReadHook';

export async function currentUploadAction(orderId: unknown) {
  return read(() => currentUpload(toId(orderId, 'order')));
}

export async function listPiecesAction(query: unknown) {
  const q = cleanQuery(query);
  return read(() => listPieces(toId(q.extra?.uploadId, 'BOM'), q));
}

export async function listPiecesFacetAction(key: unknown, query: unknown) {
  const q = cleanQuery(query);
  return read(() => listPiecesFacet(toId(q.extra?.uploadId, 'BOM'), String(key), q));
}

const optInt = (v: FormDataEntryValue | null) => (v === null || v === '' ? null : Number(v));

/** Reading a file changes nothing, but it is still limited to editors (it is the first step of an import). */
export async function previewBomAction(form: FormData) {
  return write(async () => {
    const file = await fileBytes(form.get('file'));
    const headerRow = optInt(form.get('headerRow'));
    if (headerRow !== null && !Number.isInteger(headerRow)) throw new UserError('Invalid header row.');
    return previewBom(file.buffer, (form.get('sheet') as string) || null, headerRow);
  });
}

export async function importBomAction(form: FormData) {
  return write(async (user) => {
    const file = await fileBytes(form.get('file'));
    let map: unknown;
    try {
      map = JSON.parse(String(form.get('map') ?? '{}'));
    } catch {
      throw new UserError('Invalid column mapping.');
    }
    const headerRow = optInt(form.get('headerRow'));
    const r = await importBom(toId(form.get('orderId'), 'order'), file, { sheet: (form.get('sheet') as string) || null, headerRow, map }, user);
    // Rule 242 (Puja 11-12-2026): the BOM uploaded = its draft indent follows by itself (after the response).
    readOnArrival({ kind: 'BOM_UPLOAD', uploadId: r.uploadId, why: `BOM ${file.name} uploaded on the BOM tab by ${user.name}` });
    return r;
  }, { fallback: 'Import failed' });
}

// Puja 10-12-2026 ("BOM shows validation but nothing can be validated"): the person who validates the BOM (bom.validate –
// Satya / Office / Admin) also fixes its rows on the draft (sets, total qty, length, section, kg/m); uploading a new
// version stays with the BOM owners (bom.edit). Every change is in edit_logs.
export async function updatePieceAction(pieceId: unknown, field: unknown, value: unknown) {
  return write((user) => updatePiece(toId(pieceId, 'row'), String(field), String(value ?? '').slice(0, 200), user), { roles: rolesWith('bom.validate') });
}

export async function confirmBomAction(uploadId: unknown, note: unknown) {
  return write(async (user) => {
    const r = await confirmBom(toId(uploadId, 'BOM'), String(note ?? ''), user);
    // Rule 244: an MC of the order waiting for a ✓ Correct BOM – indent / production order re-tried (background).
    (await import('@/modules/orders/server/mcRelease')).retryMcReleaseLater({ bomUploadId: r.id, why: 'BOM ✓ Correct' });
    return r;
  }, { roles: rolesWith('bom.validate') });
}

// Puja 18-12-2026: re-edit at user level – any BOM user (bom.validate or bom.edit) can reopen a ✓ Correct BOM (one validated
// by AI too) and edit it; an Admin override stays Admin-only (reopenBom).
export async function reopenBomAction(uploadId: unknown) {
  return write((user) => reopenBom(toId(uploadId, 'BOM'), user), { roles: [...new Set([...rolesWith('bom.validate'), ...rolesWith('bom.edit')])] });
}

/** BOM validated through AI (Puja 18-12-2026): rules + compare with the approved drawing; all clear = ✓ Correct. */
export async function aiValidateBomAction(uploadId: unknown) {
  return write(async (user) => {
    const { aiValidateBom } = await import('@/modules/bom/server/aiValidate');
    return aiValidateBom(toId(uploadId, 'BOM'), { ...user, name: `AI – auto validated (asked by ${user.name})` });
  }, { roles: rolesWith('bom.validate') });
}

export async function lastAiValidationAction(uploadId: unknown) {
  return read(async () => (await import('@/modules/bom/server/aiValidate')).lastAiValidation(toId(uploadId, 'BOM')));
}

/** "To validate this BOM" checklist (open issues per kind, accepted ones). */
export async function bomValidationAction(uploadId: unknown) {
  return read(() => bomValidation(toId(uploadId, 'BOM')));
}

/** Accept open flags (section for this order / mark lengths on purpose / fractional row) with one reason. */
export async function acceptBomFlagsAction(uploadId: unknown, items: unknown, reason: unknown) {
  return write(
    (user) => {
      const list = Array.isArray(items)
        ? items.slice(0, 501).map((i) => ({ kind: String((i as { kind?: unknown })?.kind ?? ''), key: String((i as { key?: unknown })?.key ?? '') }))
        : [];
      return acceptBomFlags(toId(uploadId, 'BOM'), list, String(reason ?? ''), user);
    },
    { roles: rolesWith('bom.validate') },
  );
}

export async function withdrawBomAcceptanceAction(acceptanceId: unknown) {
  return write((user) => withdrawBomAcceptance(toId(acceptanceId, 'acceptance'), user), { roles: rolesWith('bom.validate') });
}

/** kg/m off ±5%: put the section master's standard kg/m on one row (pieceId) or every kg/m row of the BOM. */
export async function applyStandardKgmAction(uploadId: unknown, pieceId: unknown) {
  return write(
    (user) => applyStandardKgm(toId(uploadId, 'BOM'), pieceId === null || pieceId === undefined || pieceId === '' ? null : toId(pieceId, 'row'), user),
    { roles: rolesWith('bom.validate') },
  );
}

// Rule 228 (Puja 11-12-2026): BOM row actions – Remove – not in PO scope / Restore, Bought-out <-> Fabricated, Client /
// other party supply – by Admin or the BOM owner, also on a ✓ Correct BOM (it stays ✓ Correct). The server checks the
// right (rowScopeRight) and refuses a row on an issued indent / open card / cutting job (named in the message).
export async function bomRowScopeAction(pieceId: unknown, action: unknown, reason: unknown) {
  return write((user) => rowScopeAct(toId(pieceId, 'row'), String(action ?? ''), String(reason ?? '').slice(0, 1000), user), { roles: rolesWith('bom.edit') });
}

/** May this login use the row actions on this BOM (Admin / BOM owner)? */
export async function bomRowScopeRightAction(uploadId: unknown) {
  return write((user) => rowScopeRightOf(toId(uploadId, 'BOM'), user), { roles: rolesWith('bom.edit') });
}

/** The order's BOM history: row actions (rule 228) and Fix line changes, newest first. */
export async function bomHistoryAction(orderId: unknown) {
  return read(() => bomHistory(toId(orderId, 'order')));
}
