// Rule 216 (Puja 10-12-2026: "I want the part drawing like the Lanarsy part drawing, same for all company part
// drawings."): per-mark sheets for the marks of ONE order that have only a combined / multi-mark production drawing
// (LCC PO 42008150: 109 marks on one "CB/CEE-000523/PD r0"). Used by the Maintenance job PER_MARK_DRAWINGS_1012, the
// automatic part drawings (daily / triggers), PART_DRAWINGS_1012 and "Generate missing part drawings".
//  - One sheet per mark (file CB/<docket>/PD/P-<mark>, page map [mark] + the page model): the existing Lanarsy-format
//    renderer (partAssembly.ts / partLayout.ts) with the order's PO / party / project / state and the approved drawing
//    reference (approvedRefs) in the title block.
//  - Data: validated data on the combined drawing > captured features of the mark (approved-sheet features T2, item BOM
//    features) > the BOM line; holes never assumed (red "Holes not captured – see approved drawing").
//  - Carry-over: a sheet drawn only from the data validated on the combined drawing gets a VALIDATED row "Validated via
//    <combined no.> r<rev> (same data) – by <validator> <date>", its BOM-line check (part_validations) follows the new
//    drawing ref; the marks go into Satya's single open "Validate part drawings of <PO>" task ("confirm per-mark
//    sheets"). Else a PENDING row (waits for validation as normal). The combined drawing and its validations stay as
//    they are (history).
//  - HOLES_CAPTURE_1012: validated on the combined drawing without holes while the approved sheet (captured) shows
//    holes / bends = the sheet gets them and waits for validation (no carry-over); per-mark sheets already made are
//    re-made as a new revision by holesRemake.ts.
// Pure rules: src/lib/drawingmap/perMarkSheets.ts (tests/perMarkSheets.test.ts). No AI call.
import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { prisma } from '@/lib/prisma';
import { drawingKey, norm } from '@/lib/drawingmap/mapping';
import { PART_DRG_TASK_SOURCE, isBoughtOutLine } from '@/lib/drawingmap/partDrawingsJob';
import {
  DATA_FROM_TEXT,
  carryOverRemark,
  confirmSheetsText,
  nextPerMarkRevision,
  perMarkDecision,
  perMarkDrawingNo,
  perMarkModel,
  perMarkTaskTitle,
  validateSheetsText,
  waitRemark,
  type DataFrom,
  type PerMarkAction,
} from '@/lib/drawingmap/perMarkSheets';
import type { DrawingData } from '@/lib/drawingValidation/data';
import type { CurrentDrawing } from '@/modules/drawingValidation/server/service';

export interface PerMarkUser {
  id: number | null;
  name: string;
}

export interface PerMarkMarkRow {
  mark: string;
  section: string | null;
  lengthMm: number | null;
  /** "CB/CEE-000523/PD r0" – the combined drawing (reference). */
  combined: string | null;
  /** Newest factory validation of the mark: "VALIDATED – Satya 2026-12-08 on DF:169" / "none". */
  validation: string;
  action: PerMarkAction | 'HAS';
  carryOver: boolean;
  dataFrom: DataFrom | null;
  holes: string;
  bends: string;
  reason: string;
  /** The per-mark sheet made / to make / on file. */
  sheet: string | null;
  fileId: number | null;
}

export interface PerMarkOrderResult {
  orderId: number;
  po: string;
  docket: string | null;
  combinedFiles: { id: number; drawingNo: string; revision: string; marks: number }[];
  /** Marks whose current drawing is only a combined one (before the run). */
  combinedOnly: number;
  toMake: number;
  made: number;
  carried: string[];
  waiting: string[];
  cannot: number;
  waits: number;
  has: number;
  bomLinesCarried: number;
  rows: PerMarkMarkRow[];
  task: { action: string; title: string; id: number | null; marks: string[] } | null;
  errors: string[];
  note: string | null;
}

const COMPANY = 'Ceebuild Company Pvt. Ltd.';
const ORDER_SELECT = { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, galvSpec: true } as const;
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const holesText = (h: DrawingData['holes'] | undefined) => {
  if (h === null || h === undefined) return 'not captured – see approved drawing (red on the sheet)';
  if (!h.length) return 'none';
  const by = new Map<number, number>();
  for (const x of h) by.set(x.diaMm, (by.get(x.diaMm) ?? 0) + 1);
  return [...by].map(([d, n]) => `${n} × Ø${d}`).join(', ');
};
const bendsText = (b: DrawingData['bends'] | undefined) => (b === null || b === undefined ? 'not captured' : b.length ? b.map((x) => `${x.angleDeg}° @ ${x.positionMm}`).join(', ') : 'none');

/**
 * Per-mark sheets of one order (see the header). apply = false: the plan only. `current` = the order's
 * currentPartDrawings when the caller has them. `task` = false: the caller handles Satya's task (auto path /
 * PART_DRAWINGS_1012 count the waiting marks themselves; they call notePerMarkTask for the carried ones).
 */
export async function perMarkSheetsForOrder(orderId: number, user: PerMarkUser, opts: { apply: boolean; marks?: string[]; task?: boolean; current?: Map<string, CurrentDrawing> } = { apply: false }): Promise<PerMarkOrderResult> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: ORDER_SELECT });
  const res: PerMarkOrderResult = { orderId, po: order?.poNumber ?? `#${orderId}`, docket: order?.docketNo ?? null, combinedFiles: [], combinedOnly: 0, toMake: 0, made: 0, carried: [], waiting: [], cannot: 0, waits: 0, has: 0, bomLinesCarried: 0, rows: [], task: null, errors: [], note: null };
  if (!order) {
    res.note = 'order not found';
    return res;
  }
  const { currentPartDrawings, markCaptured } = await import('@/modules/drawingValidation/server/service');
  const current = opts.current ?? (await currentPartDrawings([orderId]));
  const mine = [...current.entries()].filter(([k]) => k.startsWith(`${orderId}|`));
  if (!mine.some(([, c]) => c.combined || c.reference)) {
    res.note = 'no combined drawing';
    return res;
  }
  const only = opts.marks?.length ? new Set(opts.marks.map(norm)) : null;
  const { loadMapping } = await import('./load');
  const m = await loadMapping(orderId, { sync: false });
  if (!m.bomUploadId) {
    res.note = 'no BOM';
    return res;
  }
  const [pieces, vals, reqs, captured] = await Promise.all([
    prisma.bomPiece.findMany({ where: { uploadId: m.bomUploadId }, select: { id: true, markNo: true, raw: true } }),
    prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { markNo: true, drawingRef: true, status: true, validatedByName: true, validatedAt: true, data: true } }),
    (async () => {
      const { OPEN_ROUTE_B } = await import('@/lib/drawingValidation/gate');
      return prisma.drawingChangeRequest.findMany({ where: { orderId, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } }, select: { markNo: true } });
    })(),
    markCaptured(orderId),
  ]);
  const pieceById = new Map(pieces.map((p) => [p.id, p]));
  const { partDrawingGate } = await import('@/modules/assembly/server/service');
  const gate = await partDrawingGate(orderId).catch(() => null);

  // Combined files of the order (report).
  const combIds = [...new Set(mine.map(([, c]) => (c.combined ? c.id : c.reference?.id)).filter((x): x is number => !!x))];
  if (combIds.length) {
    const fs = await prisma.drawingFile.findMany({ where: { id: { in: combIds } }, select: { id: true, drawingNo: true, revision: true, marks: true } });
    res.combinedFiles = fs.map((f) => ({ id: f.id, drawingNo: f.drawingNo, revision: f.revision, marks: new Set(String(f.marks ?? '').split(',').map(norm).filter(Boolean)).size }));
  }

  // One mark = one sheet (first BOM line of the mark, as the generators take it).
  const byMark = new Map<string, typeof m.rows>();
  for (const r of m.rows) {
    const k = norm(r.markNo);
    if (k) byMark.set(k, [...(byMark.get(k) ?? []), r]);
  }
  interface Plan {
    mk: string;
    dmark: string;
    row: (typeof m.rows)[number];
    cur: CurrentDrawing;
    d: ReturnType<typeof perMarkDecision>;
    out: PerMarkMarkRow;
  }
  const plans: Plan[] = [];
  for (const [mk, rows] of byMark) {
    if (only && !only.has(mk)) continue;
    const r = rows[0];
    const piece = pieceById.get(r.pieceId);
    const category = String(((piece?.raw ?? {}) as Record<string, unknown>).Category ?? '');
    if (isBoughtOutLine({ markNo: piece?.markNo ?? r.markNo, section: r.section, totalWtKg: r.totalWtKg, category, fabOverride: piece?.raw })) continue;
    const dmark = norm(r.approved?.mark ?? mk);
    const cur = current.get(`${orderId}|${mk}`) ?? current.get(`${orderId}|${dmark}`);
    if (!cur) continue; // no drawing at all: the normal generator makes it
    const vs = vals.filter((v) => [mk, dmark].includes(norm(v.markNo)));
    const lastV = vs[0];
    const vText = lastV ? `${lastV.status}${lastV.validatedByName ? ` – ${lastV.validatedByName}` : ''}${lastV.validatedAt ? ` ${ist(lastV.validatedAt).slice(0, 10)}` : ''} on ${lastV.drawingRef}` : 'none';
    const base: PerMarkMarkRow = { mark: mk, section: r.section, lengthMm: r.lengthMm, combined: null, validation: vText, action: 'HAS', carryOver: false, dataFrom: null, holes: '', bends: '', reason: '', sheet: null, fileId: null };
    if (!cur.combined) {
      if (cur.reference) {
        res.has++;
        res.rows.push({ ...base, combined: `${cur.reference.drawingNo} r${cur.reference.revision}`, reason: 'per-mark sheet on file', sheet: `${cur.drawingNo} r${cur.revision}${cur.page != null ? ` page ${cur.page + 1}` : ''}`, fileId: cur.kind === 'DF' ? cur.id : null });
      }
      continue;
    }
    res.combinedOnly++;
    const cap = captured.get(mk) ?? captured.get(dmark);
    const d = perMarkDecision({
      mark: mk,
      bom: { section: r.section, lengthMm: r.lengthMm },
      combined: { ref: cur.ref, drawingNo: cur.drawingNo, revision: cur.revision },
      validations: vs.map((v) => ({ drawingRef: v.drawingRef, status: v.status, by: v.validatedByName, at: v.validatedAt ? v.validatedAt.toISOString() : null, data: (v.data as DrawingData | null) ?? null })),
      captured: cap ? { holes: cap.captured.holes, bends: cap.captured.bends } : null,
      // HOLES_CAPTURE_1012: approved-sheet holes (source DRAWING) – validated data without holes is not carried over.
      sheet: cap?.sheet ? { holes: cap.sheet.holes, bends: cap.sheet.bends } : null,
      openRequests: reqs.filter((q) => [mk, dmark].includes(norm(q.markNo))).length,
      gate: gate && !gate.allowed(r.pieceId) ? 'waits – the assembly drawing of this line is not approved by the client (or the line is on supply hold); part drawings follow its approval' : null,
    });
    const out: PerMarkMarkRow = { ...base, combined: `${cur.drawingNo} r${cur.revision}`, action: d.action, carryOver: d.carryOver, dataFrom: d.dataFrom, holes: d.data ? holesText(d.data.holes) : '', bends: d.data ? bendsText(d.data.bends) : '', reason: d.reason };
    if (d.action === 'CANNOT') res.cannot++;
    if (d.action === 'WAIT') res.waits++;
    if (d.action === 'MAKE') res.toMake++;
    res.rows.push(out);
    plans.push({ mk, dmark, row: r, cur, d, out });
  }

  const make = plans.filter((p) => p.d.action === 'MAKE');
  if (!make.length) return res;
  const ownRevs = await prisma.drawingFile.findMany({ where: { orderId, kind: 'PRODUCTION' }, select: { drawingNo: true, revision: true } });
  for (const p of make) {
    p.out.sheet = `${perMarkDrawingNo(order.docketNo, order.id, p.mk)} r${nextPerMarkRevision(ownRevs.filter((x) => drawingKey(x.drawingNo) === drawingKey(perMarkDrawingNo(order.docketNo, order.id, p.mk))).map((x) => x.revision))}`;
    if (p.d.carryOver) res.carried.push(p.mk);
    else res.waiting.push(p.mk);
  }
  if (!opts.apply) {
    res.task = opts.task === false ? null : await notePerMarkTask(order, res.carried, res.waiting, res.combinedFiles.map((f) => `${f.drawingNo} r${f.revision}`), user, false);
    return res;
  }

  // ---------------------------------------------------------------- apply
  const { s3Configured, archiveFile } = await import('@/lib/s3');
  if (!s3Configured) {
    res.errors.push('File storage (S3) is not configured on the server – no per-mark sheet filed.');
    res.carried = [];
    res.waiting = [];
    return res;
  }
  const { clientLabel, projectRef } = await import('@/lib/orders/clientRef');
  const { approvedRefs } = await import('./approvedRefs');
  const { approvalRefText, isApprovedForProduction } = await import('@/lib/drawingmap/approvedRef');
  const { renderGeneratedDrawingPdf } = await import('@/lib/fabdrawing/partAssembly');
  const { stageInfoFor, withStageInfo } = await import('@/modules/production/server/markRoutes');
  const parentOf = (r: (typeof m.rows)[number]) => r.approved?.drawingNo ?? r.approvedNo ?? null;
  const refs = await approvedRefs(make.map((p) => parentOf(p.row)), orderId);
  const stageInfo = await stageInfoFor(orderId);
  const now = new Date();
  const today = ist(now).slice(0, 10);
  const before = new Map(m.rows.map((r) => [r.pieceId, { refs: r.drawingRefs, state: r.validationState }]));
  const carried: string[] = [];
  const waiting: string[] = [];
  const log = (tx: import('@prisma/client').Prisma.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    tx.editLog.create({
      data: {
        tableName,
        recordId,
        fieldName,
        oldValue: oldValue == null ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue).slice(0, 4000),
        newValue: (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)).slice(0, 5000),
        userId: user.id,
        userName: user.name,
      },
    });
  for (const p of make) {
    try {
      const r = p.row;
      const parentNo = parentOf(r);
      const ref = parentNo ? refs.get(drawingKey(parentNo)) : undefined;
      const drawingNo = perMarkDrawingNo(order.docketNo, order.id, p.mk);
      const revision = nextPerMarkRevision(ownRevs.filter((x) => drawingKey(x.drawingNo) === drawingKey(drawingNo)).map((x) => x.revision));
      const qty = r.totalQty ?? 0;
      const cap = captured.get(p.mk) ?? captured.get(p.dmark);
      const model = perMarkModel({
        line: {
          mark: r.approved?.mark ?? r.markNo,
          member: r.description ?? r.markNo,
          item: r.itemLabel,
          section: r.section ?? '',
          lengthMm: r.lengthMm,
          qtyPerSet: r.qtyPerSet ?? 0,
          sets: r.sets ?? (r.qtyPerSet ? Math.round((qty / r.qtyPerSet) * 1000) / 1000 : 1),
          totalQty: qty,
          unitWtKg: r.totalWtKg && qty ? Math.round((r.totalWtKg / qty) * 1000) / 1000 : null,
          rowNo: r.rowNo,
        },
        data: p.d.data!,
        dataFrom: p.d.dataFrom!,
        features: cap?.features ?? [],
        parentNo,
        combined: { drawingNo: p.cur.drawingNo, revision: p.cur.revision },
        ref: { drawingNo, rev: revision, status: 'DRAFT' },
        ctx: {
          company: COMPANY,
          poNumber: order.poNumber,
          client: clientLabel(order) || order.client,
          projectRef: projectRef(order),
          state: order.state ?? null,
          parent: ref
            ? { drawingNo: ref.drawingNo, revision: ref.revision, approvalRef: approvalRefText(ref), available: isApprovedForProduction(ref), sheet: ref.state === 'AVAILABLE' }
            : { drawingNo: parentNo, revision: null, approvalRef: null, available: false, sheet: false },
          finish: order.galvSpec || 'Hot-dip galvanised',
          date: today,
          preparedBy: user.name,
        },
      });
      withStageInfo(model, stageInfo, p.mk, p.dmark);
      const bytes = Buffer.from(await renderGeneratedDrawingPdf(model));
      const fileName = `${drawingNo.replace(/\//g, '_')}_Rev${revision}.pdf`;
      const key = await archiveFile(`drawing-files/order-${orderId}`, fileName, bytes, 'application/pdf');
      if (!key) throw new Error('file storage is not configured on the server');
      const marks = [...new Set([p.mk, p.dmark].filter(Boolean))];
      const fileId = await prisma.$transaction(
        async (tx) => {
          const f = await tx.drawingFile.create({
            data: {
              kind: 'PRODUCTION', orderId, approvedDrawingId: null, drawingNo, basisDrawingNo: parentNo, revision, sheet: null, marks: marks.join(','), fileName, s3Key: key,
              mimeType: 'application/pdf', sizeBytes: bytes.length, status: 'CURRENT', source: 'GENERATED', uploadedById: user.id, uploadedByName: user.name,
              meta: JSON.parse(JSON.stringify({
                pageMarks: [p.mk],
                pageModels: [model],
                perMarkFrom: { rule: 216, combinedRef: p.cur.ref, combinedNo: p.cur.drawingNo, combinedRev: p.cur.revision, dataFrom: p.d.dataFrom, carryOver: p.d.carryOver, validatedBy: p.d.by, validatedAt: p.d.at },
              })),
            },
          });
          await log(tx, 'drawing_files', f.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: 'PRODUCTION', orderId, drawingNo, revision, marks, perMarkFrom: `${p.cur.drawingNo} r${p.cur.revision} (${p.cur.ref})`, dataFrom: p.d.dataFrom, carryOver: p.d.carryOver, rule: 216 });
          const remarks = p.d.carryOver
            ? carryOverRemark({ combinedNo: p.cur.drawingNo, combinedRev: p.cur.revision, by: p.d.by, at: p.d.at })
            : waitRemark({ combinedNo: p.cur.drawingNo, combinedRev: p.cur.revision, reason: p.d.reason });
          const nv = await tx.drawingValidation.create({
            data: {
              orderId, unitKind: 'PART', markNo: p.mk, drawingRef: `DF:${f.id}`, drawingNo, revision, approvedDrawingNo: parentNo, approvedFileId: ref?.fileId ?? null,
              status: p.d.carryOver ? 'VALIDATED' : 'PENDING', data: JSON.parse(JSON.stringify(p.d.data)), remarks,
              validatedById: null, validatedByName: p.d.carryOver ? `${p.d.by ?? 'Satya'} (via combined drawing)` : null, validatedAt: p.d.carryOver ? (p.d.at ? new Date(p.d.at) : now) : null, createdByName: user.name,
            },
          });
          await log(tx, 'drawing_validations', nv.id, 'ALL_FIELDS', 'NONE (New Record)', { mark: p.mk, drawingRef: `DF:${f.id}`, status: p.d.carryOver ? 'VALIDATED (via combined drawing, same data)' : 'PENDING', remarks });
          return f.id;
        },
        { timeout: 60_000, maxWait: 15_000 },
      );
      p.out.sheet = `${drawingNo} r${revision}`;
      p.out.fileId = fileId;
      res.made++;
      (p.d.carryOver ? carried : waiting).push(p.mk);
    } catch (e) {
      res.errors.push(`${p.mk}: ${(e as Error).message}`);
      p.out.reason = `not made – ${(e as Error).message}`;
      p.out.action = 'CANNOT';
    }
  }
  res.carried = carried;
  res.waiting = waiting;

  // BOM-line checks of the carried marks follow the new drawing ref (the line and the data are unchanged).
  if (carried.length) {
    const m2 = await loadMapping(orderId, { sync: false });
    const set = new Set(carried);
    for (const r2 of m2.rows) {
      if (!set.has(norm(r2.markNo)) || r2.validationState !== 'RECHECK' || !r2.validation) continue;
      const b = before.get(r2.pieceId);
      if (!b || (b.state !== 'ACCEPTED' && b.state !== 'CORRECTED') || r2.validation.drawingRefs !== b.refs) continue;
      const pv = await prisma.partValidation.findUnique({ where: { bomPieceId: r2.pieceId }, select: { id: true, drawingRefs: true } });
      if (!pv) continue;
      await prisma.$transaction(async (tx) => {
        await tx.partValidation.update({ where: { id: pv.id }, data: { drawingRefs: r2.drawingRefs } });
        await log(tx, 'part_validations', pv.id, 'drawing_refs', pv.drawingRefs, `${r2.drawingRefs} (per-mark sheet, same data – rule 216)`);
      });
      res.bomLinesCarried++;
    }
  }
  if (opts.task !== false) res.task = await notePerMarkTask(order, carried, waiting, res.combinedFiles.map((f) => `${f.drawingNo} r${f.revision}`), user, true);
  return res;
}

/**
 * Satya's single open "Validate part drawings of <PO>" task (admin_tasks source PART_DRAWING_VALIDATE): the carried
 * marks as "confirm per-mark sheets", the waiting ones as "validate per-mark sheets" – added to the open task, else one
 * new task; never a second open one.
 */
export async function notePerMarkTask(order: { id: number; poNumber: string; docketNo: string | null }, carried: string[], waiting: string[], combined: string[], user: PerMarkUser, apply: boolean): Promise<PerMarkOrderResult['task']> {
  if (!carried.length && !waiting.length) return null;
  const text = [carried.length ? confirmSheetsText({ marks: carried, combined }) : '', waiting.length ? validateSheetsText({ marks: waiting, combined }) : ''].filter(Boolean).join('\n');
  const marks = [...carried, ...waiting];
  const open = await prisma.adminTask.findFirst({ where: { status: 'OPEN', source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: order.id }, orderBy: { id: 'asc' } });
  const log = (recordId: number, fieldName: string, oldValue: string | null, newValue: string) =>
    prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId, fieldName, oldValue, newValue: newValue.slice(0, 4000), userId: user.id, userName: user.name } });
  if (open) {
    if (apply) {
      // The new lines are never cut off: a long old text is shortened instead.
      const details = `${open.details ? `${open.details.slice(0, Math.max(0, 3990 - text.length))}\n` : ''}${text}`.slice(0, 4000);
      await prisma.adminTask.update({ where: { id: open.id }, data: { details } });
      await log(open.id, 'details', open.details, details);
    }
    return { action: apply ? 'added to the open task' : 'would add to the open task', title: open.title, id: open.id, marks };
  }
  const title = perMarkTaskTitle(order.poNumber, carried.length, waiting.length);
  const { bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
  const owner = await bomOwnerUser();
  if (!apply) return { action: `would create for ${owner?.name ?? 'Satya (login not found)'}`, title, id: null, marks };
  const today = ist(new Date()).slice(0, 10);
  const t = await prisma.adminTask.create({
    data: { title, details: `${text}${order.docketNo ? ` (docket ${order.docketNo})` : ''}`.slice(0, 4000), assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${today}T00:00:00Z`), source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: order.id, createdByName: user.name },
  });
  await log(t.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: order.poNumber, carried: carried.length, waiting: waiting.length, rule: 216 }));
  return { action: `created for ${owner?.name ?? 'Satya (no login)'}`, title, id: t.id, marks };
}

/** Short text of an order's per-mark result (status lines / notes). */
export function perMarkNote(r: PerMarkOrderResult, apply: boolean): string {
  if (!r.combinedOnly) return '';
  const parts = [`${apply ? r.made : r.toMake} per-mark sheet(s) ${apply ? 'made' : 'to make'} from the combined drawing`, `${r.carried.length} validated via it (same data)`, `${r.waiting.length} to validate`];
  if (r.cannot) parts.push(`${r.cannot} cannot`);
  if (r.waits) parts.push(`${r.waits} wait for the assembly drawing`);
  return parts.join(', ');
}

export { DATA_FROM_TEXT };
