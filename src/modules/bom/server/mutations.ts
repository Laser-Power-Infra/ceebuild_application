import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { archiveFile } from '@/lib/s3';
import { autoMapHeaders, findHeaderRow, parsePieces, sectionKeyWithMaster, sectionMasterIndex, toNum, PIECE_FIELDS, type ColumnMap } from '@/lib/bom/parse';
import { checkPieces, isNotFabricated, type SectionStd } from '@/lib/bom/checks';
import { readWorkbook, sheetCells } from './workbook';
import { saleItemOfRaw, tagSalePieces } from '@/lib/bom/saleItems';
import { afterOrderBomSaved, loadSaleItemRules } from './saleItems';
import { EDITABLE_PIECE_FIELDS, type EditablePieceField } from '../columns';
import { activeAcceptances, loadAcceptances } from './acceptances';
import { confirmBomDecision } from '@/lib/bom/flagAccept';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';
import { afterBomRead } from '@/lib/bom/scopeDb';

const sql = Prisma.sql;
type Tx = Prisma.TransactionClient;

export interface BomPreview {
  sheets: string[];
  sheetName: string;
  headerRow: number; // 0-based
  headers: string[];
  map: ColumnMap;
  sample: string[][];
  dataRows: number;
}

/** Workbook -> what the mapping step needs: sheets, detected header row, auto-mapped columns, sample rows. */
export function previewBom(buffer: Buffer, sheet?: string | null, headerRowOverride?: number | null): BomPreview {
  const wb = readWorkbook(buffer);
  const { sheetName, cells } = sheetCells(wb, sheet);
  const headerRow =
    headerRowOverride !== null && headerRowOverride !== undefined && headerRowOverride >= 0 && headerRowOverride < cells.length
      ? headerRowOverride
      : findHeaderRow(cells);
  const headers = (cells[headerRow] ?? []).map((c) => String(c ?? '').trim());
  const sample = cells.slice(headerRow + 1, headerRow + 9).map((r) => headers.map((_, i) => String(r?.[i] ?? '')));
  return { sheets: wb.SheetNames, sheetName, headerRow, headers, map: autoMapHeaders(headers), sample, dataRows: Math.max(0, cells.length - headerRow - 1) };
}

export async function sectionMaster(tx: Tx | typeof prisma): Promise<Map<string, SectionStd>> {
  const rows = await tx.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, approved: true } });
  return new Map(rows.map((r) => [r.sectionKey, { kgPerM: r.kgPerM.toNumber(), approved: r.approved }]));
}

/** Section master index (key -> type): FT / FL decided by the master (Puja 06-12-2026, point 2). */
async function masterIndex(tx: Tx | typeof prisma) {
  return sectionMasterIndex(await tx.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true } }));
}

/** Only real header names, one per field. */
function cleanMap(map: unknown, headers: string[]): ColumnMap {
  const out: ColumnMap = {};
  const m = (map && typeof map === 'object' ? map : {}) as Record<string, unknown>;
  for (const f of PIECE_FIELDS) {
    const h = typeof m[f] === 'string' ? (m[f] as string) : '';
    if (h && headers.includes(h)) out[f] = h;
  }
  return out;
}

import { outOfScopeRows, SHEET_SCOPE_NOTE } from '@/lib/bom/sheetScope';

export async function importBom(
  orderId: number,
  file: { name: string; type: string; buffer: Buffer },
  opts: { sheet?: string | null; headerRow?: number | null; map: unknown },
  user: AuthUser,
) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
  if (!order) throw new UserError('Order not found.');

  const preview = previewBom(file.buffer, opts.sheet, opts.headerRow);
  const map = cleanMap(opts.map, preview.headers);
  if (!map.markNo && !map.section) throw new UserError('Map at least the Mark no or Section column.');
  if (!map.lengthMm) throw new UserError('Map the Length column.');
  if (!map.totalQty && !map.qtyPerSet) throw new UserError('Map a quantity column (Total qty or Qty per set).');

  const { cells } = sheetCells(readWorkbook(file.buffer), preview.sheetName);
  const idx = await masterIndex(prisma);
  // Per-piece sale items clubbed in the structure BOM (Puja 09-12-2026): badge in raw, structure weight 0, mail once.
  const sale = tagSalePieces(parsePieces(cells, preview.headerRow, map).map((p) => ({ ...p, sectionKey: sectionKeyWithMaster(p.section, idx) })), await loadSaleItemRules());
  const pieces = sale.pieces;
  if (pieces.length === 0) throw new UserError('No data rows found under the header row.');
  const negativeRows = pieces.filter((p) => p.negative.length > 0);
  if (negativeRows.length) {
    throw new UserError(
      'Negative numbers are not allowed. Fix the sheet and upload again: ' +
        negativeRows.slice(0, 10).map((p) => `row ${p.rowNo} (${p.negative.join(', ')})`).join('; ') +
        (negativeRows.length > 10 ? ` and ${negativeRows.length - 10} more` : ''),
    );
  }

  // Archive first (outside the transaction): a failed upload stops the import with nothing saved.
  const s3Key = await archiveFile(`bom/order-${orderId}`, file.name, file.buffer, file.type);

  const res = await prisma.$transaction(
    async (tx) => {
      // Same lock as confirmBom: a new version and a confirm of the previous one can't interleave.
      await lockOrderRow(tx, orderId);
      // Flags the validator accepted on an earlier version of this order's BOM stay accepted (same section / mark lengths / row numbers).
      const flags = checkPieces(pieces, await sectionMaster(tx), await loadAcceptances(tx, orderId));
      const upload = await tx.bomUpload.create({
        data: {
          orderId,
          fileName: file.name.slice(0, 255),
          s3Key,
          sheetName: preview.sheetName,
          columnMap: map as Prisma.InputJsonValue,
          rowCount: pieces.length,
          uploadedById: user.id,
          uploadedByName: user.name,
        },
      });
      // Puja 25-12-2026: a project mark list sheet – marks with quantity 0 / blank are not in this order (scope removed).
      const outScope = outOfScopeRows(pieces);
      await tx.bomPiece.createMany({
        data: pieces.map((p, i) => ({
          ...(outScope.has(i) ? { scopeRemoved: true } : {}),
          uploadId: upload.id,
          orderId,
          rowNo: p.rowNo,
          markNo: p.markNo,
          description: p.description,
          section: p.section,
          sectionKey: p.sectionKey,
          lengthMm: p.lengthMm,
          qtyPerSet: p.qtyPerSet,
          sets: p.sets,
          totalQty: p.totalQty,
          kgPerM: p.kgPerM,
          unitWtKg: p.unitWtKg,
          totalWtKg: p.totalWtKg,
          raw: (outScope.has(i) ? { ...(p.raw as Record<string, unknown>), scopeNote: SHEET_SCOPE_NOTE } : p.raw) as Prisma.InputJsonValue,
          ...(outScope.has(i) ? {} : flags[i]),
        })),
      });
      // Rule 228: row decisions of the previous version carried over + scope check against the PO's BOQ (amber flag).
      const scope = await afterBomRead(tx, upload.id, user);
      if (scope.carried) await recheckUpload(tx, upload.id);
      await tx.editLog.create({
        data: {
          tableName: 'bom_uploads',
          recordId: upload.id,
          fieldName: 'ALL_FIELDS',
          oldValue: 'NONE (New Record)',
          newValue: JSON.stringify({ orderId, poNumber: order.poNumber, fileName: file.name, sheet: preview.sheetName, rows: pieces.length, map, scope }),
          ...auditUser(user),
        },
      });
      return { uploadId: upload.id, rows: pieces.length, flagged: flags.filter((f) => f.issues).length };
    },
    { timeout: 60_000 },
  );
  void afterOrderBomSaved(res.uploadId, orderId, sale.lines, user.name);
  // Daily production entries typed by hand before the BOM was loaded ("Manual – to be mapped").
  const mapped = await (await import('@/modules/production/server/dailyEntry')).mapAfterBomUpload(orderId, user);
  return { ...res, manualMapped: mapped?.mapped ?? 0, manualLeft: mapped?.left ?? 0 };
}

/** One upload's rows as checkPieces reads them (numbers, raw kept for bought-out / sale items). */
export async function checkRows(tx: Tx | typeof prisma, uploadId: number) {
  const rows = await tx.bomPiece.findMany({
    // Rule 228: a row removed (not in PO scope) is not checked – its flags are not open issues and its length never
    // makes a mark-length clash with the rows that stay.
    where: { uploadId, scopeRemoved: false },
    select: { id: true, orderId: true, rowNo: true, markNo: true, section: true, description: true, sectionKey: true, lengthMm: true, qtyPerSet: true, sets: true, totalQty: true, kgPerM: true, unitWtKg: true, raw: true, flagMarkLength: true, flagBlankQty: true, flagKgm: true, flagFractionalSets: true, flagSection: true },
    orderBy: { id: 'asc' },
  });
  const n = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());
  return rows.map((r) => ({ ...r, qtyPerSet: n(r.qtyPerSet), sets: n(r.sets), totalQty: n(r.totalQty), kgPerM: n(r.kgPerM), unitWtKg: n(r.unitWtKg) }));
}

/**
 * Re-run the checks over a whole upload (mark/length clashes depend on other rows) and save changed flags. The order's
 * accepted flags (bom_flag_acceptances, Puja 10-12-2026) are applied, so an accepted section / length / fractional
 * row is not flagged; blank qty and kg/m are never accepted.
 */
export async function recheckUpload(tx: Tx, uploadId: number) {
  const rows = await checkRows(tx, uploadId);
  if (rows.length === 0) return;
  const flags = checkPieces(rows, await sectionMaster(tx), await loadAcceptances(tx, rows[0].orderId));
  // One UPDATE for the whole upload.
  const values = Prisma.join(
    rows.map((r, i) => {
      const f = flags[i];
      return sql`(${r.id}::int, ${f.flagMarkLength}::boolean, ${f.flagBlankQty}::boolean, ${f.flagKgm}::boolean, ${f.flagFractionalSets}::boolean, ${f.flagSection}::boolean, ${f.issues}::text)`;
    }),
    ', ',
  );
  await tx.$executeRaw(sql`UPDATE bom_pieces p SET flag_mark_length = v.ml, flag_blank_qty = v.bq, flag_kgm = v.kg,
      flag_fractional_sets = v.fs, flag_section = v.sc, issues = v.iss
    FROM (VALUES ${values}) AS v(id, ml, bq, kg, fs, sc, iss) WHERE p.id = v.id`);
}

/**
 * Lock one BOM upload row for the rest of the transaction. Every write that changes a BOM's pieces,
 * flags or status takes this lock first, so an edit and "Correct BOM" (or a re-check) can never
 * interleave. Returns false when the upload does not exist.
 */
/** Locks the order row. Lock order is always order -> upload, so the two locks can't deadlock. */
export async function lockOrderRow(tx: Tx, orderId: number): Promise<void> {
  const rows = await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
  if (rows.length === 0) throw new UserError('Order not found.');
}

export async function lockUpload(tx: Tx, uploadId: number): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM bom_uploads WHERE id = ${uploadId} FOR UPDATE`);
  return rows.length > 0;
}

/**
 * Re-check every BOM still in DRAFT, e.g. after the section master changed. Call it AFTER the
 * section change has committed: each BOM is re-checked in its own short transaction (under the
 * BOM's lock), so a long list of drafts never blocks BOM edits for long. A failure on one BOM is
 * logged and the rest still run; confirmBom re-checks again under its lock, so a stale flag can
 * never get a BOM past the gate.
 */
export async function recheckOpenUploads() {
  const open = await prisma.bomUpload.findMany({ where: { status: 'DRAFT' }, select: { id: true }, orderBy: { id: 'asc' } });
  for (const u of open) {
    try {
      await prisma.$transaction(
        async (tx) => {
          if (!(await lockUpload(tx, u.id))) return;
          const cur = await tx.bomUpload.findUnique({ where: { id: u.id }, select: { status: true } });
          if (cur?.status !== 'DRAFT') return;
          await recheckUpload(tx, u.id);
        },
        { timeout: 30_000 },
      );
    } catch (err) {
      console.error(`[bom] re-check of upload ${u.id} failed`, err);
    }
  }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Edit one cell of a piece, recompute its totals, re-run the checks, audit the change. */
export async function updatePiece(pieceId: number, field: string, value: string, user: AuthUser) {
  if (!(EDITABLE_PIECE_FIELDS as readonly string[]).includes(field)) throw new UserError('This column cannot be edited.');
  const f = field as EditablePieceField;

  return prisma.$transaction(async (tx) => {
    // Lock the BOM first, then read the row and its status under the lock (see lockUpload).
    const ref = await tx.bomPiece.findUnique({ where: { id: pieceId }, select: { uploadId: true } });
    if (!ref || !(await lockUpload(tx, ref.uploadId))) throw new UserError('Row not found.');
    const piece = await tx.bomPiece.findUnique({ where: { id: pieceId }, include: { upload: { select: { status: true } } } });
    if (!piece) throw new UserError('Row not found.');
    if (piece.upload.status !== 'DRAFT') throw new UserError('This BOM is marked correct. Reopen it to edit.');
    // User 04-12-2026: the BOM of an item is fixed once its part drawing is validated – a change needs a revision.
    // Puja 10-12-2026: filling a quantity that was never given (row without total qty, the field blank) is not a change
    // of the validated line – the blank-qty flag can only be cleared that way, so it stays open on such a row.
    const fillsBlankQty = (f === 'sets' || f === 'totalQty' || f === 'qtyPerSet') && piece.totalQty === null && piece[f] === null;
    if (piece.markNo && piece.orderId && !fillsBlankQty) {
      const v = await tx.drawingValidation.findFirst({ where: { orderId: piece.orderId, unitKind: 'PART', markNo: { equals: piece.markNo.trim(), mode: 'insensitive' }, status: 'VALIDATED', deletedAt: null }, select: { validatedByName: true } });
      if (v) throw new UserError(`Mark ${piece.markNo}: part drawing validated by ${v.validatedByName ?? 'the factory'} – the BOM line is fixed. Raise a drawing change (new revision, Puja approves) to change it.`);
    }

    const text = value.trim();
    const data: Prisma.BomPieceUpdateInput = {};
    if (f === 'markNo') data.markNo = text || null;
    else if (f === 'section') {
      data.section = text || null;
      data.sectionKey = sectionKeyWithMaster(text, await masterIndex(tx));
    } else {
      const n = text === '' ? null : toNum(text);
      if (text !== '' && n === null) throw new UserError('Enter a number.');
      if (n !== null && n < 0) throw new UserError('Negative values are not allowed.');
      if (f === 'lengthMm') data.lengthMm = n === null ? null : Math.round(n);
      else data[f] = n;
    }

    // Recompute totals from the edited row.
    const cur = {
      lengthMm: f === 'lengthMm' ? (data.lengthMm as number | null) : piece.lengthMm,
      qtyPerSet: f === 'qtyPerSet' ? (data.qtyPerSet as number | null) : piece.qtyPerSet?.toNumber() ?? null,
      sets: f === 'sets' ? (data.sets as number | null) : piece.sets?.toNumber() ?? null,
      totalQty: f === 'totalQty' ? (data.totalQty as number | null) : piece.totalQty?.toNumber() ?? null,
      kgPerM: f === 'kgPerM' ? (data.kgPerM as number | null) : piece.kgPerM?.toNumber() ?? null,
      unitWtKg: f === 'unitWtKg' ? (data.unitWtKg as number | null) : piece.unitWtKg?.toNumber() ?? null,
    };
    if ((f === 'qtyPerSet' || f === 'sets') && cur.qtyPerSet !== null && cur.sets !== null) {
      cur.totalQty = round3(cur.qtyPerSet * cur.sets);
      data.totalQty = cur.totalQty;
    }
    data.totalWtKg =
      cur.totalQty === null
        ? null
        : cur.unitWtKg !== null
          ? round3(cur.unitWtKg * cur.totalQty)
          : cur.kgPerM !== null && cur.lengthMm !== null
            ? round3((cur.kgPerM * cur.lengthMm * cur.totalQty) / 1000)
            : null;

    // A sale item is never in the structure weight (Puja 09-12-2026).
    if (saleItemOfRaw(piece.raw) && data.totalWtKg !== null) data.totalWtKg = 0;

    const oldVal = f === 'lengthMm' ? piece.lengthMm : (piece[f] as unknown);
    await tx.bomPiece.update({ where: { id: pieceId }, data });
    await recheckUpload(tx, piece.uploadId);
    await tx.editLog.create({
      data: {
        tableName: 'bom_pieces',
        recordId: pieceId,
        fieldName: f,
        oldValue: oldVal === null || oldVal === undefined ? '' : String(oldVal),
        newValue: text,
        ...auditUser(user),
      },
    });
    return { id: pieceId };
  }, { timeout: 30_000 });
}

/**
 * "✓ Correct BOM" (confirmBomDecision, src/lib/bom/flagAccept.ts – Puja 10-12-2026): every flag fixed or accepted with a
 * reason = any bom.validate login (Satya / Office / Admin) confirms; other flags = Admin override with a note; a row
 * without a quantity blocks everyone (never assumed). The action checks bom.validate; the indent job calls it too.
 * After the commit (background, afterBomValidated): a draft indent planned on the draft BOM is made again from the ✓
 * Correct BOM and cancelled (Puja 11-12-2026) – `remakeDraftIndent: false` when the caller makes the indent itself.
 */
export async function confirmBom(uploadId: number, note: string, user: AuthUser, opts: { remakeDraftIndent?: boolean } = {}) {
  const done = await prisma.$transaction(async (tx) => {
    const ref = await tx.bomUpload.findUnique({ where: { id: uploadId }, select: { orderId: true } });
    if (!ref) throw new UserError('BOM not found.');
    // Order lock first (same as importBom), so a newer upload can't slip in while this one is confirmed.
    await lockOrderRow(tx, ref.orderId);
    if (!(await lockUpload(tx, uploadId))) throw new UserError('BOM not found.');
    const upload = await tx.bomUpload.findUnique({ where: { id: uploadId } });
    if (!upload) throw new UserError('BOM not found.');
    if (upload.status === 'CORRECT') throw new UserError('This BOM is already marked correct.');
    const latest = await tx.bomUpload.findFirst({ where: { orderId: upload.orderId }, orderBy: { id: 'desc' }, select: { id: true } });
    if (latest?.id !== uploadId) throw new UserError('Only the latest BOM of the order can be confirmed.');

    // Fresh flags under the lock (the section master may have changed since the last re-check).
    await recheckUpload(tx, uploadId);
    const [{ flagged, blank }] = await tx.$queryRaw<{ flagged: number; blank: number }[]>(sql`SELECT
        count(*) FILTER (WHERE flag_mark_length OR flag_blank_qty OR flag_kgm OR flag_fractional_sets OR flag_section)::int AS flagged,
        count(*) FILTER (WHERE flag_blank_qty)::int AS blank
      FROM bom_pieces WHERE upload_id = ${uploadId} AND NOT scope_removed`); // rule 228: a removed row is not checked
    // Cut length: steel rows only – a bought-out (PG clamp, bolt kit) has none (16-12-2026, NC26Y-00016).
    const noLen = await tx.$queryRaw<{ raw: unknown }[]>(sql`SELECT raw FROM bom_pieces WHERE upload_id = ${uploadId} AND NOT scope_removed
        AND section_key IS NOT NULL AND length_mm IS NULL AND NOT client_supply AND coalesce(total_qty, 1) <> 0`);
    const nolen = noLen.filter((r) => !isNotFabricated(r.raw)).length;
    const overrideNote = note.trim().slice(0, 1000);
    // Order BOM checks C2 / C4 / C6 / C7 / C8 / C11 (Puja 13-12-2026): a failed check counts like an open row (Admin
    // override with a note); the hard ones (section missing, quantity blank) are already refused by the flags above.
    const checksFailed = (await (await import('./orderChecks')).orderBomChecks(uploadId).catch(() => [])).filter((c) => c.status === 'FAIL').length;
    const decision = confirmBomDecision({ open: { rows: flagged + checksFailed, blankQty: blank, blankLength: nolen }, admin: isAdminRole(user.role), note: overrideNote });
    if (!decision.ok) throw new UserError(decision.error);
    // Flags accepted with a reason are named in the log (the acceptances themselves are logged when made).
    const accepted = await activeAcceptances(tx, upload.orderId);
    await tx.bomUpload.update({
      where: { id: uploadId },
      data: { status: 'CORRECT', confirmedById: user.id, confirmedByName: user.name, confirmedAt: new Date(), overrideNote: decision.override ? overrideNote : null },
    });
    await tx.editLog.create({
      data: {
        tableName: 'bom_uploads',
        recordId: uploadId,
        fieldName: 'status',
        oldValue: 'DRAFT',
        newValue: [
          decision.override ? `CORRECT (override, ${flagged} flagged, ${checksFailed} order check(s) failed: ${overrideNote})` : 'CORRECT',
          accepted.length ? `${accepted.length} issue(s) accepted with a reason: ${accepted.map((a) => `${a.detail ?? a.itemKey} – ${a.reason}`).join('; ')}` : '',
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 4000),
        ...auditUser(user),
      },
    });
    return { id: uploadId, orderId: upload.orderId };
  }, { timeout: 30_000 });
  // Puja 06-12-2026: RM lots left "Pending – BOM draft" are mapped, allocated and reserved now (never blocks the confirm).
  const { afterBomCorrect } = await import('@/modules/rm/server/receipts');
  const rmNote = await afterBomCorrect(done.orderId, user);
  if (rmNote) console.warn(`[bom] confirm #${uploadId}: ${rmNote}`);
  autoPartDrawingsOnEvent({ kind: 'BOM_CONFIRMED', orderId: done.orderId, status: 'CORRECT' }); // backlog 1.9: after the commit, in the background
  // Puja 09-12-2026: Satya's BOM task closed, and stock re-matched for the order when an earlier stock-assign request
  // was rejected for the draft BOM – in the background, never blocking the confirm (failures in edit_logs).
  // Puja 11-12-2026: first the draft indent planned on the draft BOM is made again from the ✓ Correct BOM (rule 242).
  void import('@/modules/satya/server/bomValidatedRematch')
    .then(({ afterBomValidated }) => afterBomValidated(done.orderId, done.id, user, { remakeDraftIndent: opts.remakeDraftIndent !== false }))
    .then((n) => { if (n) console.warn(`[bom] confirm #${uploadId}: ${n}`); })
    .catch((e) => console.warn(`[bom] confirm #${uploadId}: stock re-match failed: ${(e as Error).message}`));
  return { id: done.id };
}

/** Reopen a confirmed BOM. One an Admin confirmed with an override note can only be reopened by an Admin. */
export async function reopenBom(uploadId: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockUpload(tx, uploadId))) throw new UserError('BOM not found.');
    const upload = await tx.bomUpload.findUnique({ where: { id: uploadId } });
    if (!upload) throw new UserError('BOM not found.');
    if (upload.status !== 'CORRECT') throw new UserError('This BOM is not marked correct.');
    if (upload.overrideNote && !isAdminRole(user.role)) {
      throw new UserError('An Admin approved this BOM with an override. Only an Admin can reopen it.');
    }
    await tx.bomUpload.update({ where: { id: uploadId }, data: { status: 'DRAFT', confirmedById: null, confirmedByName: null, confirmedAt: null, overrideNote: null } });
    await recheckUpload(tx, uploadId);
    await tx.editLog.create({
      data: {
        tableName: 'bom_uploads',
        recordId: uploadId,
        fieldName: 'status',
        oldValue: upload.overrideNote ? `CORRECT (override: ${upload.overrideNote})` : 'CORRECT',
        newValue: 'DRAFT (reopened)',
        ...auditUser(user),
      },
    });
    return { id: uploadId };
  }, { timeout: 30_000 });
}
