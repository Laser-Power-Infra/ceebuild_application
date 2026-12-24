import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { splitMark } from '@/lib/planning/jobSteps';
import {
  buildMapping,
  drawingKey,
  indentValidation,
  norm,
  type DrawingFileRef,
  type FabSetRef,
  type FeatureCount,
  type IndentRef,
  type MapPiece,
  type MappingResult,
  type ValidationRef,
} from '@/lib/drawingmap/mapping';
import { syncOrderDocuments } from './files';
import { approvedViaMap } from './approvedRefs';
import { memoRead } from './readMemo';
import { approvedNosFor, toConfirmFiles } from './approvedLink';
import { clientNo, type ToConfirmFile } from '@/lib/drawingmap/approvedLink';
import { activeCodesFor } from '@/modules/partcodes/server/partCodes';
import { refId } from '@/lib/planning/partCodes';
import { sheetFileFacts } from '@/lib/drawingmap/sheetKind';
import { isBoughtOutPiece } from '@/lib/drawingmap/notMapped';

type Db = Prisma.TransactionClient | typeof prisma;
const dec = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

export interface OrderMapping extends MappingResult {
  orderId: number;
  bomUploadId: number | null;
  bomStatus: string | null;
  indent: { id: number; indentNo: string; status: string; createdAt: string; validation: ReturnType<typeof indentValidation> } | null;
  /** Client files attached "to confirm" (unclear drawing no. / revision), per mark or order-level (Puja 10-12-2026). */
  toConfirm?: ToConfirmFile[];
}

const SYNC_BUDGET_MS = 10_000;

const FEATURE_FIELD:Record<string, keyof FeatureCount> = { HOLE: 'holes', SLOT: 'slots', NOTCH: 'notches', BEND: 'bends', WELD: 'welds' };

/**
 * Item mapping of an order's BOM (the latest upload, or `uploadId`): every BOM line with its
 * approved drawing, production drawing, indent line and job cards, flags and validation.
 * `indentId` picks the indent shown (default: the latest draft / issued primary indent).
 */
export async function loadMapping(orderId: number, opts: { uploadId?: number; indentId?: number; db?: Db; sync?: boolean } = {}): Promise<OrderMapping> {
  const db = opts.db ?? prisma;
  // Picking up PO-document drawings is a side step: it never holds the mapping longer than SYNC_BUDGET_MS (the
  // sync goes on in the background) and never fails it (Puja 09-12-2026, the tab stayed at "Loading…").
  if (opts.sync !== false) {
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([syncOrderDocuments(orderId).catch(() => null), new Promise((r) => (t = setTimeout(r, SYNC_BUDGET_MS)))]);
    if (t) clearTimeout(t);
  }
  const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true, docketId: true } });
  if (!order) throw new Error('Order not found');

  const indentRow = opts.indentId
    ? await db.rmIndent.findUnique({ where: { id: opts.indentId } })
    : await db.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: { in: ['DRAFT', 'ISSUED'] } }, orderBy: { id: 'desc' } });
  const upload = opts.uploadId
    ? await db.bomUpload.findUnique({ where: { id: opts.uploadId }, select: { id: true, status: true } })
    : indentRow?.bomUploadId && opts.indentId
      ? await db.bomUpload.findUnique({ where: { id: indentRow.bomUploadId }, select: { id: true, status: true } })
      : await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });

  const empty: OrderMapping = { orderId, bomUploadId: null, bomStatus: null, indent: null, rows: [], items: [], totals: { lines: 0, blocking: 0, missing: 0, mismatched: 0, validated: 0, pending: 0 } };
  if (!upload) return empty;

  // Rule 228: rows removed (not in PO scope) or client / other party supply need no drawing, indent or mapping.
  const pieces = await db.bomPiece.findMany({ where: { uploadId: upload.id, scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' } });

  // Item BOMs of the docket (quotation) and the lines the pieces were copied from.
  const raws = pieces.map((p) => (p.raw ?? {}) as Record<string, unknown>);
  const lineIds = raws.map((r) => Number(r.itemBomLineId)).filter((n) => Number.isInteger(n) && n > 0);
  const docketBoms = order.docketId
    ? await db.itemBom.findMany({ where: { docketId: order.docketId }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, drawingId: true, drawingRef: true, structureType: true, status: true } })
    : [];
  const bomLines = lineIds.length ? await db.itemBomLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, bomId: true, markNo: true, group: { select: { name: true, drawingNo: true } } } }) : [];
  const lineById = new Map(bomLines.map((l) => [l.id, l]));
  const bomIds = [...new Set([...docketBoms.map((b) => b.id), ...bomLines.map((l) => l.bomId)])];
  const boms = bomIds.length ? await db.itemBom.findMany({ where: { id: { in: bomIds } }, select: { id: true, itemId: true, drawingId: true, drawingRef: true, structureType: true, drawing: { select: { drawingNo: true } } } }) : [];
  const bomById = new Map(boms.map((b) => [b.id, b]));
  const items = await db.itemTable.findMany({ where: { id: { in: [...new Set(boms.map((b) => b.itemId))] } }, select: { id: true, itemNameParty: true, ourItemName: true } });
  const itemById = new Map(items.map((i) => [i.id, i]));

  // Client BOM lines (no item BOM): drawing no. from the mark prefix / Drawing column.
  const readLibrary = () =>
    db.approvedDrawing.findMany({
      select: { id: true, drawingNo: true, revision: true, status: true, itemType: true, utility: true, lines: { select: { markNo: true, sectionKey: true, section: true, lengthMm: true, qtyPerSet: true } } },
    });
  // Speed 24-12-2026: the library (with its lines) read once per list build (readMemo), not once per order.
  const library = db === prisma ? await memoRead('dm:libraryWithLines', readLibrary) : await readLibrary();
  // Approved via (item) per library drawing (Puja 08-12-2026; raw SQL, migration 20261213100000_approved_via_item).
  const viaMap = await approvedViaMap(db).catch(() => new Map<number, string>());
  const libByKey = new Map<string, (typeof library)[number]>();
  for (const d of library) if (!libByKey.has(drawingKey(d.drawingNo)) || d.status === 'APPROVED') libByKey.set(drawingKey(d.drawingNo), d);
  // Item BOM of the docket made from an approved drawing (production drawings of client-BOM lines).
  const bomOfDrawing = new Map<string, number>();
  for (const b of docketBoms) {
    const no = b.drawingId ? library.find((d) => d.id === b.drawingId)?.drawingNo : b.drawingRef;
    if (no && !bomOfDrawing.has(drawingKey(no))) bomOfDrawing.set(drawingKey(no), b.id);
  }

  // Client-approved drawing per line (Puja 10-12-2026): approved no. on the line > assembly sheet > the order's only
  // approved drawing set; our production / part drawing no. is never taken as the approved one.
  const links = await approvedNosFor(orderId, pieces, db);
  const mapPieces: MapPiece[] = pieces.map((p, i) => {
    const raw = raws[i];
    const line = lineById.get(Number(raw.itemBomLineId));
    const bom = line ? bomById.get(line.bomId) : Number(raw.itemBomId) ? bomById.get(Number(raw.itemBomId)) : undefined;
    let drawingNo: string | null;
    let drawingMark: string;
    let itemKey: string;
    let itemLabel: string;
    // Drawing no. set by "Fix line" (M14, Puja 06-12-2026) wins over the one read from the BOM.
    const fixedNo = clientNo(raw.fixDrawingNo);
    const link = links.get(p.id);
    if (bom) {
      drawingNo =
        fixedNo ??
        clientNo(raw.approvedDrawingNo) ??
        clientNo(line?.group?.drawingNo) ??
        clientNo(raw.drawingNo) ??
        clientNo(bom.drawing?.drawingNo) ??
        clientNo(bom.drawingRef) ??
        (link && link.source !== 'LINE' ? link.drawingNo : null);
      drawingMark = norm(line?.markNo) || norm(p.markNo);
      const it = itemById.get(bom.itemId);
      const structure = line?.group?.name ?? (typeof raw.structure === 'string' ? raw.structure : null);
      itemKey = `bom:${bom.id}|${structure ?? ''}`;
      itemLabel = [it?.ourItemName || it?.itemNameParty || bom.structureType || `Item BOM #${bom.id}`, structure].filter(Boolean).join(' · ');
    } else {
      const s = splitMark(p.markNo ?? '', p.lengthMm, link?.drawingNo ?? null);
      drawingNo = link?.drawingNo ?? null;
      drawingMark = s.mark;
      const d = drawingNo ? libByKey.get(drawingKey(drawingNo)) : undefined;
      itemKey = `dwg:${drawingKey(drawingNo) || 'NONE'}`;
      itemLabel = drawingNo ? `${d?.itemType ?? 'Drawing'} (${drawingNo})` : 'No drawing reference';
    }
    const itemBomId = bom?.id ?? (drawingNo ? (bomOfDrawing.get(drawingKey(drawingNo)) ?? null) : null);
    return {
      id: p.id,
      rowNo: p.rowNo,
      markNo: p.markNo,
      description: p.description,
      section: p.section,
      sectionKey: p.sectionKey,
      lengthMm: p.lengthMm,
      qtyPerSet: dec(p.qtyPerSet),
      sets: dec(p.sets),
      totalQty: dec(p.totalQty),
      totalWtKg: dec(p.totalWtKg),
      itemKey,
      itemLabel,
      drawingNo,
      drawingMark,
      itemBomId,
      // Backlog 1.6: bought-outs need no drawing (never "not mapped").
      boughtOut: isBoughtOutPiece({ markNo: p.markNo, section: p.section, totalWtKg: dec(p.totalWtKg), raw }),
    };
  });

  const usedBomIds = [...new Set(mapPieces.map((p) => p.itemBomId).filter((x): x is number => !!x))];
  const drawingNos = [...new Set(mapPieces.map((p) => p.drawingNo).filter((x): x is string => !!x))];
  const [files, sets, feats, jobs, vals, subs] = await Promise.all([
    db.drawingFile.findMany({ where: { kind: { in: ['APPROVED', 'PRODUCTION'] }, OR: [{ orderId }, { orderId: null }] } }),
    usedBomIds.length ? db.fabDrawingSet.findMany({ where: { itemBomId: { in: usedBomIds } } }) : Promise.resolve([]),
    db.drawingFeature.findMany({
      where: { OR: [{ itemBomId: { in: usedBomIds } }, { drawingId: { in: library.filter((d) => drawingNos.some((n) => drawingKey(n) === drawingKey(d.drawingNo))).map((d) => d.id) } }] },
      select: { itemBomId: true, drawingId: true, markNo: true, kind: true, count: true },
    }),
    db.productionJobLine.findMany({ where: { job: { orderId } }, select: { markNo: true, piecesPlanned: true, job: { select: { jobNo: true, barLengthMm: true, sourceType: true } } } }),
    db.partValidation.findMany({ where: { bomUploadId: upload.id } }),
    db.sectionSubstitution.findMany({ where: { OR: [{ orderId: null }, { orderId }] }, select: { fromKey: true, toKey: true } }),
  ]);

  const features = new Map<string, FeatureCount>();
  for (const f of feats) {
    const field = FEATURE_FIELD[f.kind];
    if (!field) continue;
    for (const k of [f.itemBomId ? `bom:${f.itemBomId}|${norm(f.markNo)}` : null, f.drawingId ? `${f.drawingId}|${norm(f.markNo)}` : null]) {
      if (!k) continue;
      const c = features.get(k) ?? { holes: 0, slots: 0, notches: 0, bends: 0, welds: 0 };
      c[field] += Math.max(1, f.count ?? 1);
      features.set(k, c);
    }
  }

  const fileRefs: DrawingFileRef[] = files.map((f) => ({
    id: f.id,
    kind: f.kind as DrawingFileRef['kind'],
    orderId: f.orderId,
    drawingNo: f.drawingNo,
    basisDrawingNo: f.basisDrawingNo,
    revision: f.revision,
    sheet: f.sheet,
    marks: f.marks ? f.marks.split(',').map(norm).filter(Boolean) : [],
    status: f.status,
    fileName: f.fileName,
    createdAt: f.createdAt.toISOString(),
    // Rule 216: page map / one-part file / source tell a per-mark sheet from a combined (multi-mark) drawing.
    ...(f.kind === 'PRODUCTION' ? (({ pageMarks, onePart }) => ({ pageMarks, onePart }))(sheetFileFacts({ marks: f.marks, meta: f.meta, source: f.source, drawingNo: f.drawingNo })) : {}),
    source: f.source,
  }));
  const fabRefs: FabSetRef[] = sets.map((s) => {
    const snap = (s.snapshot ?? {}) as { marks?: string[]; cutting?: FabSetRef['cutting'] };
    return { id: s.id, itemBomId: s.itemBomId, drawingNo: s.drawingNo, rev: s.rev, status: s.status, hasPdf: !!s.s3Key, marks: (snap.marks ?? []).map(norm), cutting: snap.cutting ?? null, createdAt: s.createdAt.toISOString() };
  });
  const indent: IndentRef | null = indentRow
    ? {
        id: indentRow.id,
        indentNo: indentRow.indentNo,
        status: indentRow.status,
        createdAt: indentRow.createdAt.toISOString(),
        patterns: (((indentRow.plan ?? {}) as { patterns?: IndentRef['patterns'] }).patterns ?? []).map((p) => ({ ...p, cuts: p.cuts ?? [] })),
      }
    : null;
  const validations = new Map<number, ValidationRef>(
    vals.map((v) => [
      v.bomPieceId,
      { status: v.status === 'CORRECTION' ? 'CORRECTION' : 'ACCEPTED', lengthMm: v.lengthMm, totalQty: dec(v.totalQty), sectionKey: v.sectionKey, drawingRefs: v.drawingRefs, remark: v.remark, byName: v.validatedByName, at: v.validatedAt.toISOString() },
    ]),
  );

  const result = buildMapping({
    orderId,
    pieces: mapPieces,
    library: library.map((d) => ({ id: d.id, drawingNo: d.drawingNo, revision: d.revision, status: d.status, approvedVia: viaMap.get(d.id) ?? null, utility: d.utility, lines: d.lines.map((l) => ({ ...l, qtyPerSet: dec(l.qtyPerSet) })) })),
    files: fileRefs,
    fabSets: fabRefs,
    features,
    indent: indent && indent.status !== 'CANCELLED' && indentRow?.bomUploadId === upload.id ? indent : null,
    jobs: jobs.map((j) => ({ jobNo: j.job.jobNo, markNo: j.markNo, barLengthMm: j.job.barLengthMm, sourceType: j.job.sourceType, piecesPlanned: j.piecesPlanned })),
    validations,
    substitutions: subs,
  });
  // Common part codes of the marks (item 24).
  const codes = await activeCodesFor([orderId]).catch(() => new Map<string, { code: string; status: string; id: number }>());
  for (const r of result.rows) {
    const c = codes.get(refId(orderId, r.markNo, r.lengthMm));
    r.partCode = c ? `${c.code}${c.status === 'CONFIRMED' ? '' : ' (suggested)'}` : null;
  }
  const toConfirm = await toConfirmFiles(orderId, db).catch(() => [] as ToConfirmFile[]);
  return {
    orderId,
    bomUploadId: upload.id,
    bomStatus: upload.status,
    indent: indent ? { id: indent.id, indentNo: indent.indentNo, status: indent.status, createdAt: indent.createdAt, validation: indentValidation(indent, indentRow?.bomUploadId === upload.id ? result.rows : []) } : null,
    ...result,
    toConfirm,
  };
}
