'use server';

import { read, write, cleanQuery, toId, UserError } from '@/lib/actionResult';
import { currentUpload, listPieces, listPiecesFacet } from '@/modules/bom/server/query';
import { confirmBom, importBom, previewBom, reopenBom, updatePiece } from '@/modules/bom/server/mutations';
import { acceptBomFlags, applyStandardKgm, bomValidation, withdrawBomAcceptance } from '@/modules/bom/server/validation';
import { fileBytes } from '@/modules/bom/server/workbook';
import { rolesWith } from '@/lib/auth/permissions';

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
    return importBom(toId(form.get('orderId'), 'order'), file, { sheet: (form.get('sheet') as string) || null, headerRow, map }, user);
  }, { fallback: 'Import failed' });
}

// Puja 10-12-2026 ("BOM shows validation but nothing can be validated"): the person who validates the BOM (bom.validate –
// Satya / Office / Admin) also fixes its rows on the draft (sets, total qty, length, section, kg/m); uploading a new
// version stays with the BOM owners (bom.edit). Every change is in edit_logs.
export async function updatePieceAction(pieceId: unknown, field: unknown, value: unknown) {
  return write((user) => updatePiece(toId(pieceId, 'row'), String(field), String(value ?? '').slice(0, 200), user), { roles: rolesWith('bom.validate') });
}

export async function confirmBomAction(uploadId: unknown, note: unknown) {
  return write((user) => confirmBom(toId(uploadId, 'BOM'), String(note ?? ''), user), { roles: rolesWith('bom.validate') });
}

export async function reopenBomAction(uploadId: unknown) {
  return write((user) => reopenBom(toId(uploadId, 'BOM'), user));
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
