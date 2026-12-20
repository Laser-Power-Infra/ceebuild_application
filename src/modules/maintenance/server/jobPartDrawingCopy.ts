// PART_DRG_COPY_1012 (Puja 10-12-2026: "Copy from OZ26826-003, ensure it's the updated one."): the part drawings of
// one order (from=<PO>) copied to another order of the same design (to=<PO>), default OZ26826-003 → "PO AWAITED –
// ADV-33SETS" (Badarpur DTR fencing, 100 + 33 sets, approved drawing RDSS/ASSAM/22). Orders matched by poNoKey.
//  Source  = ONLY the source mark's CURRENT part drawing (currentPartDrawings: latest, not superseded) whose newest
//            factory validation is VALIDATED on it, with no change request / client query open and validated data
//            (length / section) equal to the source's latest BOM line. Else "source not final" – never copied.
//  Match   = per mark of the target's latest BOM: same mark on the source's latest BOM, same section key, same cut
//            length (exact), same drawing no. when both lines carry one. A target mark with its own current validated
//            drawing is never overwritten; target marks without a source are listed "no source – generate / capture
//            holes" and left alone.
//  Copy    = (1) a part drawing for the target mark re-drawn for the TARGET order (its PO / client / project in the
//            title block, its own drawing no. CB/<docket>/PD/P-<mark>) with the source's validated geometry (section,
//            length, holes, bends) and slots / notches / welds – a sheet naming the source PO is never filed
//            (titleBlockCheck); (2) a VALIDATED drawing_validations row on it with that data (holes / dia – the cards
//            read it, cutHoles source 1) "Validated via <source PO> <drawing no.> rev <r> (copy) – by <validator>
//            <date>"; (3) feature rows of the source's item BOM copied to the target's item BOM (approved-drawing
//            features are shared by drawing no., nothing to copy); (4) the target BOM line gets the source's approved
//            drawing no. when it has none (client BOM lines, raw Drawing); (5) a target draft drawing (or a sheet
//            linked from another PO) of the mark is superseded and kept; (6) the marks go into Satya's single open
//            "Validate part drawings of <PO>" task as "confirm copies" (created when none is open).
//  Undo    = the run's drawing files / validations / feature rows go, drawing files / generated drawings / validations
//            it superseded come back from the run's copy, BOM lines back, its task deleted or its text restored.
// Pure rules: src/lib/drawingmap/partDrawingCopy.ts (tests/partDrawingCopy.test.ts). No AI call.
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { poNoKey, poNoKeySql } from '@/lib/orders/poNumber';
import { drawingKey, norm } from '@/lib/drawingmap/mapping';
import { approvedLabel, isBoughtOutLine, PART_DRG_TASK_SOURCE } from '@/lib/drawingmap/partDrawingsJob';
import {
  confirmCopiesText,
  copyDrawingNo,
  copyPartModel,
  copyRemark,
  fileFullyReplaced,
  markSide,
  matchMark,
  modelGeometry,
  nextCopyRevision,
  parseCopyInput,
  PART_DRG_COPY_JOB,
  sourceVerdict,
  storedPartModel,
  titleBlockCheck,
  type CopyAction,
  type MarkSide,
  type SourceVerdict,
  type TargetDrawingFact,
} from '@/lib/drawingmap/partDrawingCopy';
import type { DrawingData } from '@/lib/drawingValidation/data';
import type { PartDrawingModel } from '@/lib/fabdrawing/partAssembly';
import type { PartFeature } from '@/lib/drawingmap/partLayout';

export const PART_DRG_COPY_LABEL =
  'Part drawings copied from one order to another of the same design (Puja 10-12-2026 "Copy from OZ26826-003, ensure it\'s the updated one"; default OZ26826-003 → PO AWAITED – ADV-33SETS). Only the source mark\'s CURRENT drawing whose latest validation is VALIDATED on it (nothing open, validated length / section = its latest BOM) – else "source not final". Copied only for the same mark with the same section key, the same cut length (exact) and the same drawing no. when both have one; a target mark with its own validated drawing is never overwritten; marks without a source are listed. The copy is re-drawn with the target PO in the title block (never a sheet naming the source PO), validated "via <source PO> <drg> rev <r> (copy) – by <validator> <date>" with its holes, item-BOM feature rows copied, approved drawing no. linked; a target draft is superseded (kept); marks added to Satya\'s "Validate part drawings of <PO>" task as "confirm copies". Undo restores all.';
export const PART_DRG_COPY_INPUT_HELP = 'from=<PO no.>; to=<PO no.> (any spelling, matched without spaces / symbols). Empty = from=OZ26826-003; to=PO AWAITED – ADV-33SETS.';

type Row = Record<string, unknown>;
const COMPANY = 'Ceebuild Company Pvt. Ltd.';
const ORDER_SELECT = { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, galvSpec: true, cancelStatus: true } as const;
/** India time as "YYYY-MM-DD HH:mm" (dates compared / shown by their first 10 characters). */
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

const holesText = (h: DrawingData['holes']) => {
  if (h === null || h === undefined) return 'not captured (sheet shows the standard rule)';
  if (!h.length) return 'none';
  const by = new Map<number, number>();
  for (const x of h) by.set(x.diaMm, (by.get(x.diaMm) ?? 0) + 1);
  return [...by].map(([d, n]) => `${n} × Ø${d}`).join(', ');
};

export async function runPartDrawingCopy(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const opts = parseCopyInput(ctx.input);
  const now = new Date();
  const today = ist(now).slice(0, 10);

  // ---------------------------------------------------------------- orders
  const findOrder = async (po: string, side: string) => {
    const ids = await q<{ id: number; live: boolean }>(`SELECT id, cancel_status IS NULL AS live FROM orders WHERE ${poNoKeySql('po_number')} = $1 ORDER BY (cancel_status IS NULL) DESC, id DESC`, poNoKey(po));
    if (!ids.length) throw new Error(`${side} order "${po}" not found (PO no. compared without spaces / symbols).`);
    const live = ids.filter((x) => x.live);
    if (live.length > 1) throw new Error(`${side} PO "${po}" matches ${live.length} live orders (#${live.map((x) => x.id).join(', #')}) – type the exact PO no.`);
    const o = await prisma.order.findUnique({ where: { id: Number(ids[0].id) }, select: ORDER_SELECT });
    if (!o) throw new Error(`${side} order "${po}" not found.`);
    return o;
  };
  const src = await findOrder(opts.from, 'From');
  const tgt = await findOrder(opts.to, 'To');
  if (src.id === tgt.id) throw new Error('from and to are the same order.');

  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { currentPartDrawings, partFeaturesFrom } = await import('@/modules/drawingValidation/server/service');
  const { approvedRefs } = await import('@/modules/drawingmap/server/approvedRefs');
  const { partDrawingGate } = await import('@/modules/assembly/server/service');
  const { bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
  const { OPEN_ROUTE_B } = await import('@/lib/drawingValidation/gate');
  const [ms, mt] = await Promise.all([loadMapping(src.id, { sync: false }), loadMapping(tgt.id, { sync: false })]);
  if (!mt.bomUploadId) throw new Error(`${tgt.poNumber} has no BOM – nothing to copy to.`);
  if (!ms.bomUploadId) throw new Error(`${src.poNumber} has no BOM – nothing to copy from.`);
  const uploads = await prisma.bomUpload.findMany({ where: { id: { in: [ms.bomUploadId, mt.bomUploadId] } }, select: { id: true, status: true, fileName: true, createdAt: true } });
  const upS = uploads.find((u) => u.id === ms.bomUploadId)!;
  const upT = uploads.find((u) => u.id === mt.bomUploadId)!;
  const targetBomDate = ist(upT.createdAt);

  // BOM lines per mark (first line = the drawn one, as the generator takes it).
  const byMark = (rows: typeof ms.rows) => {
    const m = new Map<string, typeof ms.rows>();
    for (const r of rows) {
      const k = norm(r.markNo);
      if (k) m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const sMarks = byMark(ms.rows);
  const tMarks = byMark(mt.rows);
  const lineNo = (r: (typeof ms.rows)[number]) => r.approved?.drawingNo ?? r.approvedNo ?? null;
  const side = (mk: string, rows: typeof ms.rows): MarkSide => markSide(mk, rows.map((r) => ({ section: r.section, sectionKey: r.sectionKey, lengthMm: r.lengthMm, drawingNo: lineNo(r) })));
  const tPieces = await prisma.bomPiece.findMany({ where: { uploadId: mt.bomUploadId }, select: { id: true, markNo: true, section: true, totalWtKg: true, raw: true } });
  const tPieceById = new Map(tPieces.map((p) => [p.id, p]));

  // ---------------------------------------------------------------- drawings, validations, requests, features
  const current = await currentPartDrawings([src.id, tgt.id]);
  const dfIds = [...new Set([...current.values()].filter((c) => c.kind === 'DF').map((c) => c.id))];
  const dfs = new Map(
    (dfIds.length ? await prisma.drawingFile.findMany({ where: { id: { in: dfIds } }, select: { id: true, orderId: true, marks: true, meta: true, source: true, drawingNo: true, revision: true } }) : []).map((f) => [f.id, f]),
  );
  const vals = await prisma.drawingValidation.findMany({
    where: { orderId: { in: [src.id, tgt.id] }, unitKind: 'PART', deletedAt: null },
    orderBy: { id: 'desc' },
    select: { id: true, orderId: true, markNo: true, drawingRef: true, status: true, validatedByName: true, validatedAt: true, data: true },
  });
  const valsOf = (orderId: number, marks: string[]) => vals.filter((v) => v.orderId === orderId && marks.includes(norm(v.markNo)));
  const reqs = await prisma.drawingChangeRequest.findMany({ where: { orderId: { in: [src.id, tgt.id] }, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } }, select: { orderId: true, markNo: true } });
  const openOf = (orderId: number, marks: string[]) => reqs.filter((r) => r.orderId === orderId && marks.includes(norm(r.markNo))).length;
  const drawingIds = [...new Set([...ms.rows, ...mt.rows].map((r) => r.approved?.drawingId).filter((x): x is number => !!x))];
  const bomIds = [...new Set([...ms.rows, ...mt.rows].map((r) => r.itemBomId).filter((x): x is number => !!x))];
  const feats =
    drawingIds.length || bomIds.length
      ? await prisma.drawingFeature.findMany({
          where: { OR: [...(drawingIds.length ? [{ drawingId: { in: drawingIds } }] : []), ...(bomIds.length ? [{ itemBomId: { in: bomIds } }] : [])] },
          orderBy: { id: 'asc' },
        })
      : [];
  const refs = await approvedRefs([...ms.rows, ...mt.rows].map(lineNo), tgt.id);
  const gate = await partDrawingGate(tgt.id).catch(() => null);
  const ownRevs = await prisma.drawingFile.findMany({ where: { orderId: tgt.id, kind: 'PRODUCTION' }, select: { drawingNo: true, revision: true } });

  const modelOf = (c: NonNullable<ReturnType<typeof current.get>>): PartDrawingModel | null =>
    c.kind === 'GD' ? (c.model ? (structuredClone(c.model) as PartDrawingModel) : null) : storedPartModel(dfs.get(c.id)?.meta ?? null, c.page);

  // ---------------------------------------------------------------- plan per target mark
  interface Plan {
    mk: string;
    dmark: string;
    action: CopyAction;
    reason: string;
    t: MarkSide;
    s: MarkSide | null;
    tRow: (typeof mt.rows)[number];
    sRow: (typeof ms.rows)[number] | null;
    verdict: SourceVerdict | null;
    sCur: ReturnType<typeof current.get>;
    sModel: PartDrawingModel | null;
    sLabel: { drawingNo: string; revision: string } | null;
    tCur: ReturnType<typeof current.get>;
    tFact: TargetDrawingFact | null;
    parentNo: string | null;
    features: PartFeature[];
    sFeatRows: typeof feats;
    drawingNo: string;
    revision: string;
  }
  const plans: Plan[] = [];
  let boughtOut = 0;
  for (const [mk, tRows] of tMarks) {
    const tRow = tRows[0];
    const piece = tPieceById.get(tRow.pieceId);
    const category = String(((piece?.raw ?? {}) as Record<string, unknown>).Category ?? '');
    if (isBoughtOutLine({ markNo: piece?.markNo ?? tRow.markNo, section: tRow.section, totalWtKg: tRow.totalWtKg, category, fabOverride: piece?.raw })) {
      boughtOut++;
      continue;
    }
    const dmark = norm(tRow.approved?.mark ?? mk);
    const t = side(mk, tRows);
    const sRows = sMarks.get(mk) ?? null;
    const sRow = sRows?.[0] ?? null;
    const s = sRows ? side(mk, sRows) : null;
    const sdmark = sRow ? norm(sRow.approved?.mark ?? mk) : mk;
    // Target's current drawing: validated on it? its own, or a sheet of another PO (linked / title block)?
    const tCur = current.get(`${tgt.id}|${mk}`) ?? current.get(`${tgt.id}|${dmark}`);
    let tFact: TargetDrawingFact | null = null;
    if (tCur) {
      const tv = valsOf(tgt.id, [mk, dmark])[0];
      const meta = tCur.kind === 'DF' ? ((dfs.get(tCur.id)?.meta ?? null) as { linkedFrom?: { orderId?: number } } | null) : null;
      const tm = modelOf(tCur);
      const linked = meta?.linkedFrom?.orderId;
      // Another PO's sheet = linked from another order (same stored file), or its stored title block names the source PO.
      const foreignPo = linked && linked !== tgt.id ? (linked === src.id ? src.poNumber : `order #${linked}`) : tm?.ctx?.poNumber && poNoKey(tm.ctx.poNumber) === poNoKey(src.poNumber) ? src.poNumber : null;
      // Rule 216: a combined / multi-mark drawing is a reference only – never "own validated", the copy may replace it.
      tFact = { ref: tCur.ref, drawingNo: tCur.drawingNo, revision: tCur.revision, validated: !!tv && tv.drawingRef === tCur.ref && tv.status === 'VALIDATED', foreignPo, ...(tCur.combined ? { combined: true } : {}) };
    }
    // Source verdict.
    let verdict: SourceVerdict | null = null;
    let sCur: Plan['sCur'] = undefined;
    let sModel: PartDrawingModel | null = null;
    let sLabel: Plan['sLabel'] = null;
    if (s && sRow) {
      sCur = current.get(`${src.id}|${mk}`) ?? current.get(`${src.id}|${sdmark}`);
      sModel = sCur ? modelOf(sCur) : null;
      sLabel = sCur ? { drawingNo: sModel?.ref?.drawingNo ?? (sCur.page != null ? `${sCur.drawingNo} page ${sCur.page + 1}` : sCur.drawingNo), revision: String(sModel?.ref?.rev ?? sCur.revision) } : null;
      verdict = sourceVerdict({
        current: sCur ? { ref: sCur.ref, drawingNo: sLabel!.drawingNo, revision: sLabel!.revision, createdAt: ist(sCur.createdAt) } : null,
        validations: valsOf(src.id, [mk, sdmark]).map((v) => ({ drawingRef: v.drawingRef, status: v.status, by: v.validatedByName, at: v.validatedAt ? ist(v.validatedAt) : null, data: (v.data as DrawingData | null) ?? null })),
        modelData: modelGeometry(sModel),
        openRequests: openOf(src.id, [mk, sdmark]),
        bom: { sectionKey: s.sectionKey, lengthMm: s.lengthMm },
        targetBomDate,
      });
    }
    const gateText = gate && !gate.allowed(tRow.pieceId) ? 'waits – the assembly drawing of this line is not approved by the client (or the line is on supply hold); part drawings follow its approval' : null;
    const m = matchMark({ target: t, source: s, verdict, targetCurrent: tFact, targetOpenRequests: openOf(tgt.id, [mk, dmark]), gate: gateText });
    const sFeatRows = sRow ? feats.filter((f) => norm(f.markNo) === sdmark && ((sRow.approved?.drawingId && f.drawingId === sRow.approved.drawingId) || (sRow.itemBomId && f.itemBomId === sRow.itemBomId))) : [];
    const features = Array.isArray(sModel?.features) ? (sModel!.features as PartFeature[]) : partFeaturesFrom(sFeatRows);
    const drawingNo = copyDrawingNo(tgt.docketNo, tgt.id, mk);
    const revision = nextCopyRevision(ownRevs.filter((r) => drawingKey(r.drawingNo) === drawingKey(drawingNo)).map((r) => r.revision));
    plans.push({ mk, dmark, action: m.action, reason: m.reason, t, s, tRow, sRow, verdict, sCur, sModel, sLabel, tCur, tFact, parentNo: s?.drawingNo ?? t.drawingNo, features, sFeatRows, drawingNo, revision });
  }
  const sourceOnly = [...sMarks.keys()].filter((k) => !tMarks.has(k));

  // ---------------------------------------------------------------- apply
  const copiedRows: Row[] = [];
  const notCopied: Row[] = [];
  const notFinal: Row[] = [];
  const noSource: Row[] = [];
  const taskRows: Row[] = [];
  const errors: Row[] = [];
  const copiedMarks = new Set<string>();
  const copyIdByMark = new Map<string, number>();
  const toCopy = plans.filter((p) => p.action === 'COPY');
  const { s3Configured, archiveFile } = await import('@/lib/s3');
  if (apply && toCopy.length && !s3Configured) throw new Error('File storage (S3) is not configured on the server – the copies cannot be filed.');
  const { clientLabel, projectRef } = await import('@/lib/orders/clientRef');
  const { approvalRefText, isApprovedForProduction } = await import('@/lib/drawingmap/approvedRef');
  const { renderGeneratedDrawingPdf } = await import('@/lib/fabdrawing/partAssembly');
  const { stageInfoFor, withStageInfo } = await import('@/modules/production/server/markRoutes');
  const stageInfo = await stageInfoFor(tgt.id);
  const log = (tx: import('@prisma/client').Prisma.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    tx.editLog.create({
      data: {
        tableName,
        recordId,
        fieldName,
        oldValue: oldValue == null ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue).slice(0, 4000),
        newValue: (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)).slice(0, 5000),
        userId: user!.id,
        userName: user!.name,
      },
    });

  for (const p of plans) {
    const base = { Mark: p.mk, Section: p.t.section ?? '', 'Length mm': p.t.lengthMm ?? '' };
    if (p.action === 'NO_SOURCE') {
      noSource.push({ ...base, 'Drawing no. on the BOM line': p.t.drawingNo ?? '–', 'Target drawing now': p.tFact ? `${p.tFact.drawingNo} rev ${p.tFact.revision}${p.tFact.validated ? ' (validated)' : ' (draft)'}` : 'none', Note: p.reason });
      continue;
    }
    if (p.action === 'SOURCE_NOT_FINAL') {
      notFinal.push({ ...base, 'Source drawing': p.sLabel ? `${p.sLabel.drawingNo} rev ${p.sLabel.revision}` : 'none', Reason: p.reason });
      continue;
    }
    if (p.action !== 'COPY') {
      notCopied.push({ ...base, 'Source length mm': p.s?.lengthMm ?? '–', 'Source section': p.s?.sectionKey ?? '–', Reason: p.reason });
      continue;
    }
    const v = p.verdict!;
    const ref = p.parentNo ? refs.get(drawingKey(p.parentNo)) : undefined;
    const ap = approvedLabel(p.parentNo, ref ?? null);
    const tBomNo = p.t.drawingNo;
    const linkBom = !tBomNo && !!p.parentNo;
    // Feature rows: approved-drawing rows are shared by drawing no.; item-BOM rows go to the target's item BOM.
    const tItemBom = p.tRow.itemBomId;
    const tHasOwn = tItemBom ? feats.some((f) => f.itemBomId === tItemBom && norm(f.markNo) === p.dmark) : false;
    const featCopy = p.sFeatRows.filter((f) => f.itemBomId && !f.drawingId && tItemBom && f.itemBomId !== tItemBom && !tHasOwn);
    const featNote = !p.sFeatRows.length
      ? 'none on the source (geometry in the drawing data)'
      : [
          p.sFeatRows.some((f) => f.drawingId && f.drawingId === p.tRow.approved?.drawingId) ? 'approved-drawing rows shared' : '',
          featCopy.length ? `${featCopy.length} item-BOM row(s) ${apply ? 'copied' : 'to copy'}` : '',
          tHasOwn ? 'target item BOM has its own rows (kept)' : '',
          p.sFeatRows.some((f) => f.itemBomId && !f.drawingId) && !tItemBom ? 'target line has no item BOM – holes carried in the validated drawing data' : '',
        ].filter(Boolean).join('; ') || 'carried in the drawing data';
    const row: Row = {
      ...base,
      'Source drawing no.': p.sLabel?.drawingNo ?? '',
      'Source rev': p.sLabel?.revision ?? '',
      'Validated by (source)': v.by ?? '',
      'Validated on': v.at ? v.at.slice(0, 10) : '',
      'Geometry from': v.dataFrom === 'VALIDATION' ? 'validated drawing data' : 'the validated sheet (stored model)',
      Holes: holesText(v.data!.holes),
      'Slots / notches / welds': p.features.length,
      'Target drawing no.': p.drawingNo,
      'Target rev': p.revision,
      'Approved drawing': ap.text,
      'BOM line drawing no.': linkBom ? `${apply ? 'set' : 'to set'} ${p.parentNo}` : (tBomNo ?? '–'),
      'Feature rows': featNote,
      Supersedes: p.tFact ? `${p.tFact.drawingNo} rev ${p.tFact.revision}${p.tFact.foreignPo ? ` (sheet of ${p.tFact.foreignPo})` : ' (draft)'}` : '–',
      Result: apply ? '' : 'to copy',
    };
    if (!apply) {
      // Title-block check on the model the apply would file (same builder).
      const chk = titleBlockCheck(buildModel(p, v, ref), tgt.poNumber, src.poNumber);
      if (!chk.ok) {
        notCopied.push({ ...base, 'Source length mm': p.s?.lengthMm ?? '–', 'Source section': p.s?.sectionKey ?? '–', Reason: `would not be filed – ${chk.problem}` });
        continue;
      }
      copiedRows.push(row);
      copiedMarks.add(p.mk);
      continue;
    }
    try {
      const model = buildModel(p, v, ref);
      const chk = titleBlockCheck(model, tgt.poNumber, src.poNumber);
      if (!chk.ok) throw new Error(`not filed – ${chk.problem}`);
      const bytes = Buffer.from(await renderGeneratedDrawingPdf(model));
      const fileName = `${p.drawingNo.replace(/\//g, '_')}_Rev${p.revision}.pdf`;
      const key = await archiveFile(`drawing-files/order-${tgt.id}`, fileName, bytes, 'application/pdf');
      if (!key) throw new Error('file storage is not configured on the server');
      const marks = [...new Set([p.mk, p.dmark].filter(Boolean))];
      const fileId = await prisma.$transaction(
        async (tx) => {
          const f = await tx.drawingFile.create({
            data: {
              kind: 'PRODUCTION', orderId: tgt.id, approvedDrawingId: null, drawingNo: p.drawingNo, basisDrawingNo: p.parentNo, revision: p.revision, sheet: null, marks: marks.join(','), fileName, s3Key: key,
              mimeType: 'application/pdf', sizeBytes: bytes.length, status: 'CURRENT', source: 'GENERATED', uploadedById: user!.id, uploadedByName: user!.name,
              meta: JSON.parse(JSON.stringify({
                pageMarks: [p.mk],
                pageModels: [model],
                copiedFrom: { job: PART_DRG_COPY_JOB, orderId: src.id, po: src.poNumber, ref: p.sCur!.ref, drawingNo: p.sLabel!.drawingNo, revision: p.sLabel!.revision, validatedBy: v.by, validatedAt: v.at, geometryFrom: v.dataFrom },
                supersedes: p.tCur?.ref ?? null,
              })),
            },
          });
          await log(tx, 'drawing_files', f.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: 'PRODUCTION', orderId: tgt.id, drawingNo: p.drawingNo, revision: p.revision, marks, copyOf: `${src.poNumber} ${p.sLabel!.drawingNo} rev ${p.sLabel!.revision} (${p.sCur!.ref})`, job: PART_DRG_COPY_JOB });
          // Target draft / linked sheet of the mark: a drawing-capture drawing is superseded here; a file when every
          // mark on it got a copy (after the loop) – a batch sheet stays current for its other marks.
          if (p.tCur?.kind === 'GD') {
            await tx.generatedDrawing.update({ where: { id: p.tCur.id }, data: { status: 'SUPERSEDED', supersededAt: now } });
            await log(tx, 'generated_drawings', p.tCur.id, 'status', 'CURRENT', `SUPERSEDED by ${p.drawingNo} rev ${p.revision} (file #${f.id}, copy from ${src.poNumber})`);
          }
          const olds = await tx.drawingValidation.findMany({ where: { orderId: tgt.id, unitKind: 'PART', deletedAt: null, status: { not: 'SUPERSEDED' } }, select: { id: true, markNo: true, status: true } });
          for (const o of olds.filter((x) => marks.includes(norm(x.markNo)))) {
            await tx.drawingValidation.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', updatedAt: now } });
            await log(tx, 'drawing_validations', o.id, 'status', o.status, `SUPERSEDED by the copy ${p.drawingNo} rev ${p.revision} (file #${f.id})`);
          }
          const remarks = copyRemark({ sourcePo: src.poNumber, drawingNo: p.sLabel!.drawingNo, revision: p.sLabel!.revision, by: v.by, at: v.at });
          const nv = await tx.drawingValidation.create({
            data: {
              orderId: tgt.id, unitKind: 'PART', markNo: p.mk, drawingRef: `DF:${f.id}`, drawingNo: p.drawingNo, revision: p.revision, approvedDrawingNo: p.parentNo, approvedFileId: ref?.fileId ?? null,
              status: 'VALIDATED', data: JSON.parse(JSON.stringify(v.data)), remarks, validatedById: null, validatedByName: `${v.by ?? 'Satya'} (copy)`, validatedAt: now, createdByName: user!.name,
            },
          });
          await log(tx, 'drawing_validations', nv.id, 'ALL_FIELDS', 'NONE (New Record)', { mark: p.mk, drawingRef: `DF:${f.id}`, status: 'VALIDATED (copy)', remarks });
          for (const fr of featCopy) {
            const { id: _id, createdAt: _c, updatedAt: _u, itemBomId: _b, createdByName: _n, ...rest } = fr;
            const nf = await tx.drawingFeature.create({ data: { ...rest, itemBomId: tItemBom!, markNo: p.dmark, createdByName: user!.name } });
            await log(tx, 'drawing_features', nf.id, 'ALL_FIELDS', 'NONE (New Record)', { copyOf: fr.id, itemBomId: tItemBom, mark: p.dmark, kind: fr.kind, job: PART_DRG_COPY_JOB });
          }
          if (linkBom) {
            for (const pc of await tx.bomPiece.findMany({ where: { uploadId: mt.bomUploadId!, markNo: { not: null } }, select: { id: true, markNo: true, raw: true } })) {
              if (norm(pc.markNo) !== p.mk) continue;
              const raw = (pc.raw ?? {}) as Record<string, unknown>;
              if (raw.itemBomLineId || raw.itemBomId) continue; // item-BOM line: drawing no. from the item BOM (Fix line)
              await tx.bomPiece.update({ where: { id: pc.id }, data: { raw: JSON.parse(JSON.stringify({ ...raw, Drawing: p.parentNo, drawingSetBy: `${PART_DRG_COPY_JOB} (Puja 10-12-2026)` })) } });
              await log(tx, 'bom_pieces', pc.id, 'raw.Drawing', (raw.Drawing as string | undefined) ?? null, p.parentNo);
            }
          }
          return f.id;
        },
        { timeout: 60_000, maxWait: 15_000 },
      );
      row.Result = `copied – file #${fileId}`;
      copiedRows.push(row);
      for (const m of marks) copiedMarks.add(m);
      copyIdByMark.set(p.mk, fileId);
    } catch (e) {
      errors.push({ Mark: p.mk, Step: 'Copy', Error: (e as Error).message });
      notCopied.push({ ...base, 'Source length mm': p.s?.lengthMm ?? '–', 'Source section': p.s?.sectionKey ?? '–', Reason: `copy failed – ${(e as Error).message}` });
    }
  }

  // Target drawing files replaced for every mark on them: SUPERSEDED (kept).
  const supersededFiles: Row[] = [];
  const tFileIds = [...new Set(plans.filter((p) => copyIdByMark.has(p.mk) && p.tCur?.kind === 'DF').map((p) => p.tCur!.id))];
  for (const id of tFileIds) {
    const f = dfs.get(id);
    if (!f) continue;
    const fm = String(f.marks ?? '').split(',').map(norm).filter(Boolean);
    const by = plans.find((p) => p.tCur?.kind === 'DF' && p.tCur.id === id && copyIdByMark.has(p.mk));
    if (apply && fileFullyReplaced(fm, copiedMarks)) {
      await prisma.$transaction(async (tx) => {
        await tx.drawingFile.update({ where: { id }, data: { status: 'SUPERSEDED', supersededById: copyIdByMark.get(by!.mk)! } });
        await log(tx, 'drawing_files', id, 'status', `CURRENT (Rev ${f.revision})`, `SUPERSEDED by the copies of ${PART_DRG_COPY_JOB} (file #${copyIdByMark.get(by!.mk)})`);
      });
      supersededFiles.push({ File: `#${id} ${f.drawingNo} rev ${f.revision}`, Marks: fm.join(', '), Result: 'superseded (kept)' });
    } else if (apply) supersededFiles.push({ File: `#${id} ${f.drawingNo} rev ${f.revision}`, Marks: fm.join(', '), Result: `superseded for ${fm.filter((m) => copiedMarks.has(m)).join(', ')} only – stays current for ${fm.filter((m) => !copiedMarks.has(m)).join(', ')}` });
  }

  // ---------------------------------------------------------------- Satya's task (one open task per order)
  const copied = copiedRows.map((r) => String(r.Mark));
  const owner = await bomOwnerUser();
  if (copied.length) {
    const open = await prisma.adminTask.findFirst({ where: { status: 'OPEN', source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: tgt.id }, orderBy: { id: 'asc' } });
    const text = confirmCopiesText({ sourcePo: src.poNumber, marks: copied });
    if (open) {
      if (apply)
        await prisma.$transaction(async (tx) => {
          // The new line is never cut off: a long old text is shortened instead.
          const details = `${open.details ? `${open.details.slice(0, Math.max(0, 3990 - text.length))}\n` : ''}${text}`.slice(0, 4000);
          await tx.adminTask.update({ where: { id: open.id }, data: { details } });
          await log(tx, 'admin_tasks', open.id, 'details', open.details, details);
        });
      taskRows.push({ Task: `#${open.id} ${open.title}`, 'Assigned to': open.assignedToName ?? '–', Action: apply ? 'confirm copies added' : 'would add "confirm copies"', Marks: copied.join(', ') });
    } else {
      const title = `Validate part drawings of ${tgt.poNumber}: confirm ${copied.length} cop${copied.length === 1 ? 'y' : 'ies'}`.slice(0, 200);
      if (apply) {
        const t = await prisma.$transaction(async (tx) => {
          const t = await tx.adminTask.create({
            data: { title, details: `${text} Copies made from ${src.poNumber}${tgt.docketNo ? ` for docket ${tgt.docketNo}` : ''}.`.slice(0, 4000), assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${today}T00:00:00Z`), source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: tgt.id, createdByName: user!.name },
          });
          await log(tx, 'admin_tasks', t.id, 'ALL_FIELDS', 'NONE (New Record)', { title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: tgt.poNumber, marks: copied.length, job: PART_DRG_COPY_JOB });
          return t;
        });
        taskRows.push({ Task: `#${t.id} ${title}`, 'Assigned to': owner?.name ?? 'Satya (no login)', Action: 'created', Marks: copied.join(', ') });
      } else taskRows.push({ Task: title, 'Assigned to': owner?.name ?? 'Satya (login not found)', Action: 'would create (no open "Validate part drawings" task on the order)', Marks: copied.join(', ') });
    }
  }

  const count = (a: CopyAction) => plans.filter((p) => p.action === a).length;
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – copies filed, validated as copies, task updated (edit_logs)' : 'Dry run – nothing written' },
      { Item: 'From (source)', Value: `${src.poNumber} (#${src.id}, docket ${src.docketNo ?? '–'}${src.cancelStatus ? `, ${src.cancelStatus}` : ''}) – BOM #${upS.id} ${upS.status} ${upS.fileName} (${ist(upS.createdAt).slice(0, 10)})` },
      { Item: 'To (target)', Value: `${tgt.poNumber} (#${tgt.id}, docket ${tgt.docketNo ?? '–'}${tgt.cancelStatus ? `, ${tgt.cancelStatus}` : ''}) – BOM #${upT.id} ${upT.status} ${upT.fileName} (${targetBomDate.slice(0, 10)})` },
      { Item: '"The updated one"', Value: 'source mark\'s CURRENT part drawing only (latest, not superseded), its newest validation VALIDATED on it, no change request / client query open, validated length / section = the source\'s latest BOM line; geometry = Satya\'s validated drawing data (else the validated sheet)' },
      { Item: 'Target marks (bought-out left out)', Value: plans.length + (boughtOut ? ` (+${boughtOut} bought-out)` : '') },
      { Item: apply ? 'Copied' : 'To copy', Value: copiedRows.length },
      { Item: 'Not copied (reason)', Value: notCopied.length },
      { Item: '  of which own validated drawing (never overwritten)', Value: count('OWN_VALIDATED') },
      { Item: 'Source not final', Value: notFinal.length },
      { Item: 'No source in the from-order (generate / capture holes)', Value: noSource.length },
      { Item: 'Source marks not on the target BOM', Value: sourceOnly.join(', ') || 'none' },
      { Item: 'Satya login (task owner)', Value: owner ? `${owner.name} (user #${owner.id})` : 'not found – task without a login' },
      { Item: 'AI calls', Value: 'none' },
      { Item: 'Errors', Value: errors.length },
    ],
    Copied: copiedRows,
    'Not copied': notCopied,
    'Source not final': notFinal,
    'No source in from-order': noSource,
    Tasks: taskRows,
  };
  if (supersededFiles.length) report['Target files superseded'] = supersededFiles;
  if (errors.length) report.Errors = errors;
  return report;

  function buildModel(p: Plan, v: SourceVerdict, ref: ReturnType<typeof refs.get>): PartDrawingModel {
    const qty = p.tRow.totalQty ?? 0;
    const model = copyPartModel({
      line: {
        mark: p.tRow.approved?.mark ?? p.tRow.markNo,
        member: p.tRow.description ?? p.sModel?.member ?? p.tRow.markNo,
        item: p.tRow.itemLabel,
        section: p.tRow.section ?? '',
        lengthMm: p.tRow.lengthMm,
        qtyPerSet: p.tRow.qtyPerSet ?? 0,
        sets: p.tRow.sets ?? (p.tRow.qtyPerSet ? Math.round((qty / p.tRow.qtyPerSet) * 1000) / 1000 : 1),
        totalQty: qty,
        unitWtKg: p.tRow.totalWtKg && qty ? Math.round((p.tRow.totalWtKg / qty) * 1000) / 1000 : null,
        rowNo: p.tRow.rowNo,
      },
      data: v.data!,
      features: p.features,
      parentNo: p.parentNo,
      needsForming: p.sModel?.needsForming ?? null,
      sourceToConfirm: p.sModel?.toConfirm ?? null,
      ref: { drawingNo: p.drawingNo, rev: p.revision, status: 'DRAFT' },
      ctx: {
        company: COMPANY,
        poNumber: tgt.poNumber,
        client: clientLabel(tgt) || tgt.client,
        projectRef: projectRef(tgt),
        state: tgt.state ?? null,
        parent: ref
          ? { drawingNo: ref.drawingNo, revision: ref.revision, approvalRef: approvalRefText(ref), available: isApprovedForProduction(ref), sheet: ref.state === 'AVAILABLE' }
          : { drawingNo: p.parentNo, revision: null, approvalRef: null, available: false, sheet: false },
        finish: tgt.galvSpec || 'Hot-dip galvanised',
        date: today,
        preparedBy: user?.name ?? 'system',
      },
    });
    return withStageInfo(model, stageInfo, p.mk, p.dmark);
  }
}
