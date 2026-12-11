// Draft BOM of an order built from its planning register lines (source REGISTER_2811): one piece per mark (+ section +
// length), the planning lots added up, the BOM checks run, and every register line linked to its piece (flag
// DRAFT_BOM). Shared by the register importer (scripts/m14_import_register_2811.ts) and the Maintenance job
// BOM_BACKFILL_0612 (src/modules/maintenance/server/jobBomBackfill.ts). Takes a Prisma transaction client; no
// `server-only` so the command-line script can use it.
import type { Prisma } from '@prisma/client';
import { sectionKey } from '@/lib/bom/parse';
import { checkPieces, type SectionStd } from '@/lib/bom/checks';
import { afterBomRead } from '@/lib/bom/scopeDb';
import { REGISTER_SOURCE, draftPieces } from './transform';

/** Register flags that say how a line is linked to the app BOM (only one of them at a time). */
export const REGISTER_LINK_FLAGS = ['NO_APP_ORDER', 'MERGED_APP_BOM', 'MARK_NOT_IN_APP_BOM', 'DRAFT_BOM'];

type Num = number | { toNumber(): number } | null;
const n = (v: Num) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());

/** The register line fields the draft BOM needs (a Prisma registerLine with its lot's planning no.). */
export interface RegisterLineForBom {
  id: number;
  rowKey: string;
  flags: string[];
  markNo: string | null;
  memberDescription: string | null;
  itemDescription: string | null;
  rmType: string | null;
  section: string | null;
  lengthMm: Num;
  qtyPerSet: Num;
  setsRequired: Num;
  reqNos: Num;
  reqKg: Num;
  rmKgPerM: Num;
  unitWtKg: Num;
  lot: { planningNo: string };
}

export interface RegisterDraftBomOpts {
  orderId: number;
  lines: RegisterLineForBom[];
  master: Map<string, SectionStd>;
  fileName: string;
  sheetName?: string | null;
  columnMap: Record<string, unknown>;
  uploadedById?: number | null;
  uploadedByName: string;
  /** A draft register upload replaced by this one (deleted in the same transaction). */
  replaceUploadId?: number | null;
  /** Also set register_lines.order_id (lines found by PO key that had no order yet). */
  setOrderId?: boolean;
  log: { userId?: number | null; userName: string; extra?: Record<string, unknown> };
}

/** Writes the draft upload + pieces and links the register lines. Returns the upload id and piece count. */
export async function writeRegisterDraftBom(tx: Prisma.TransactionClient, o: RegisterDraftBomOpts): Promise<{ uploadId: number; pieces: number; kg: number }> {
  const pieces = draftPieces(
    o.lines.map((l) => ({
      rowKey: l.rowKey, markNo: l.markNo, memberDescription: l.memberDescription, itemDescription: l.itemDescription, rmType: l.rmType,
      section: l.section, lengthMm: n(l.lengthMm), qtyPerSet: n(l.qtyPerSet), setsRequired: n(l.setsRequired), reqNos: n(l.reqNos),
      reqKg: n(l.reqKg), rmKgPerM: n(l.rmKgPerM), unitWtKg: n(l.unitWtKg), flags: l.flags, planningNo: l.lot.planningNo,
    })),
  );
  const keys = pieces.map((p) => sectionKey(p.section));
  const flags = checkPieces(pieces.map((p, i) => ({ ...p, sectionKey: keys[i] })), o.master);
  if (o.replaceUploadId) await tx.bomUpload.delete({ where: { id: o.replaceUploadId } });
  const up = await tx.bomUpload.create({
    data: {
      orderId: o.orderId,
      fileName: o.fileName,
      sheetName: o.sheetName ?? null,
      columnMap: o.columnMap as Prisma.InputJsonValue,
      rowCount: pieces.length,
      status: 'DRAFT',
      source: REGISTER_SOURCE,
      uploadedById: o.uploadedById ?? null,
      uploadedByName: o.uploadedByName,
    },
  });
  await tx.bomPiece.createMany({
    data: pieces.map((p, i) => {
      const issues = [flags[i].issues, p.splitUnclear ? 'Qty split between POs unclear (Samrat to confirm): that lot is not in the total' : null].filter(Boolean).join('; ');
      return {
        uploadId: up.id, orderId: o.orderId, rowNo: p.rowNo, markNo: p.markNo, description: p.description, section: p.section, sectionKey: keys[i],
        lengthMm: p.lengthMm, qtyPerSet: p.qtyPerSet, sets: p.sets, totalQty: p.totalQty, kgPerM: p.kgPerM, unitWtKg: p.unitWtKg,
        totalWtKg: p.totalWtKg, raw: { source: REGISTER_SOURCE, planningNos: p.planningNos, rows: p.rowKeys.length } as Prisma.InputJsonValue,
        ...flags[i], flagBlankQty: flags[i].flagBlankQty || p.totalQty === null, issues: issues || null,
      };
    }),
  });
  const made = await tx.bomPiece.findMany({ where: { uploadId: up.id }, select: { id: true, rowNo: true } });
  const idByRow = new Map(made.map((m) => [m.rowNo, m.id]));
  const lineByKey = new Map(o.lines.map((l) => [l.rowKey, l]));
  for (const p of pieces)
    for (const k of p.rowKeys) {
      const l = lineByKey.get(k)!;
      await tx.registerLine.update({
        where: { id: l.id },
        data: { flags: [...l.flags.filter((f) => !REGISTER_LINK_FLAGS.includes(f)), 'DRAFT_BOM'], bomPieceId: idByRow.get(p.rowNo) ?? null, ...(o.setOrderId ? { orderId: o.orderId } : {}) },
      });
    }
  // Rule 228: decisions of the previous BOM carried over + scope check against the PO's BOQ (amber, never a block).
  const scope = await afterBomRead(tx, up.id, { id: o.uploadedById ?? null, name: o.uploadedByName });
  await tx.editLog.create({
    data: {
      tableName: 'bom_uploads',
      recordId: up.id,
      fieldName: 'ALL_FIELDS',
      oldValue: o.replaceUploadId ? `REGISTER draft #${o.replaceUploadId} replaced` : 'NONE (New Record)',
      newValue: JSON.stringify({ orderId: o.orderId, source: REGISTER_SOURCE, pieces: pieces.length, lines: o.lines.length, scope, ...(o.log.extra ?? {}) }),
      userId: o.log.userId ?? null,
      userName: o.log.userName,
    },
  });
  const kg = pieces.reduce((a, p) => a + (p.totalWtKg ?? 0), 0);
  return { uploadId: up.id, pieces: pieces.length, kg: Math.round(kg * 1000) / 1000 };
}
