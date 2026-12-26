import 'server-only';
import { Prisma, type BomPiece } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { numSetting } from '@/lib/orderExec/settings';
import { execSettings } from '@/modules/orderExec/server/common';
import { sectionKeyWithMaster, sectionMasterIndex } from '@/lib/bom/parse';
import { isNotFabricated } from '@/lib/bom/checks';
import { lineApprovedNo } from '@/lib/drawingmap/approvedLink';
import { cmpRev, drawingKey } from '@/lib/drawingmap/mapping';
import { compareBomToDrawing, diffText, revisedRows, revisionDelta, type DeltaPiece, type RevBomRow, type RevDiff, type RevDrawingLine } from '@/lib/orders/mailSync';
import { SYNC_USER, syncTableReady } from './sync';

// BOM revision trigger (rule 232, Puja 11-12-2026): a newer approved drawing of an order whose BOM is ✓ Correct never
// overwrites the BOM. It is compared mark by mark (section, length, qty / set) with the confirmed BOM from the drawing's
// captured line list (drawing capture of the same file, else the library's lines of that drawing no. + rev); no line
// list = "compare pending – capture needed" (re-checked by the job once a capture exists – the AI is never run here).
// Differences = "Drawing revision – BOM differs" on the order + approval request BOM_REVISION to Puja. Approve = BOM
// Rev n+1 (a new bom_upload with the confirmed rows and the approved changes; the old one kept), Draft indent re-planned
// from it, an issued indent never changed – what it does not cover goes on a supplementary (draft) indent. Reject =
// remark, nothing changes.

const sql = Prisma.sql;

export interface RevisionMeta {
  threadId?: string | null;
  mailDate?: Date | null;
  sender?: string | null;
  orderDocumentId?: number | null;
  approvedDrawingId?: number | null;
  fileHash?: string | null;
}

const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());
const n = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The drawing's line list: capture of the same file (document / hash) > Approved Drawing Library lines of no. + rev. */
export async function drawingLines(orderId: number, df: { id: number; drawingNo: string; revision: string; orderDocumentId: number | null; approvedDrawingId: number | null }, meta: RevisionMeta): Promise<{ source: string; lines: RevDrawingLine[] } | null> {
  const master = sectionMasterIndex(await prisma.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true } }));
  const key = (s: string | null) => (s ? sectionKeyWithMaster(s, master) : null);
  const ors: Prisma.DrawingCaptureWhereInput[] = [];
  if (df.orderDocumentId) ors.push({ documentId: df.orderDocumentId });
  if (meta.fileHash) ors.push({ fileSha256: meta.fileHash });
  if (ors.length) {
    const caps = await prisma.drawingCapture.findMany({ where: { orderId, OR: ors, status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { id: true, bom: true, capture: true } });
    for (const c of caps) {
      const bom = c.bom as { lines?: { mark?: string; section?: string; lengthMm?: number | null; qtyPerSet?: number | null }[] } | null;
      const fromBom = (bom?.lines ?? []).filter((l) => l.mark).map((l) => ({ mark: String(l.mark), section: l.section ?? null, sectionKey: key(l.section ?? null), lengthMm: n(l.lengthMm), qtyPerSet: n(l.qtyPerSet) }));
      if (fromBom.length) return { source: `drawing capture #${c.id} (BOM lines)`, lines: fromBom };
      const cap = c.capture as { members?: { mark?: string | null; section?: string | null; lengthMm?: number | null; qtyPerSet?: number | null }[] } | null;
      const fromMembers = (cap?.members ?? []).filter((m) => m.mark).map((m) => ({ mark: String(m.mark), section: m.section ?? null, sectionKey: key(m.section ?? null), lengthMm: n(m.lengthMm), qtyPerSet: n(m.qtyPerSet) }));
      if (fromMembers.length) return { source: `drawing capture #${c.id} (members read)`, lines: fromMembers };
    }
  }
  const libs = await prisma.approvedDrawing.findMany({ where: df.approvedDrawingId ? { id: df.approvedDrawingId } : {}, select: { id: true, drawingNo: true, revision: true } });
  const lib = df.approvedDrawingId ? libs[0] : libs.find((d) => drawingKey(d.drawingNo) === drawingKey(df.drawingNo) && cmpRev(d.revision, df.revision) === 0);
  if (lib) {
    const rows = await prisma.approvedDrawingLine.findMany({ where: { drawingId: lib.id, category: 'STRUCTURE' }, orderBy: { rowNo: 'asc' } });
    const lines = rows.filter((r) => r.markNo).map((r) => ({ mark: r.markNo as string, section: r.section, sectionKey: r.sectionKey ?? key(r.section), lengthMm: r.lengthMm, qtyPerSet: num(r.qtyPerSet) }));
    if (lines.length) return { source: `Approved Drawing Library #${lib.id} (${lib.drawingNo} rev ${lib.revision})`, lines };
  }
  return null;
}

export async function bomRows(uploadId: number): Promise<RevBomRow[]> {
  const rows = await prisma.bomPiece.findMany({ where: { uploadId, scopeRemoved: false }, orderBy: [{ rowNo: 'asc' }, { id: 'asc' }] });
  return rows.map((r) => ({ id: r.id, rowNo: r.rowNo, markNo: r.markNo, section: r.section, sectionKey: r.sectionKey, lengthMm: r.lengthMm, qtyPerSet: num(r.qtyPerSet), sets: num(r.sets), totalQty: num(r.totalQty), drawingNo: lineApprovedNo(r.markNo, r.raw, r.lengthMm) }));
}

type CheckRow = { id: number; order_id: number; drawing_file_id: number; drawing_no: string | null; revision: string | null; bom_upload_id: number; status: string; diffs: RevDiff[] | null; approval_request_id: number | null; compare_source: string | null };

/**
 * A newer approved drawing filed on the order (from mail): compare with the ✓ Correct BOM. Skipped (null) when the BOM is
 * not confirmed (the drawing feeds the normal BOM flow) or the drawing's mail is not newer than the BOM confirmation.
 */
export async function checkBomRevision(orderId: number, drawingFileId: number, meta: RevisionMeta, by: AuthUser = SYNC_USER): Promise<{ status: string; note: string | null } | null> {
  if (!(await syncTableReady('bom_revision_checks'))) return null;
  const upload = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true, confirmedAt: true } });
  if (!upload || upload.status !== 'CORRECT') return null;
  const df = await prisma.drawingFile.findUnique({ where: { id: drawingFileId }, select: { id: true, drawingNo: true, revision: true, orderDocumentId: true, approvedDrawingId: true, createdAt: true, kind: true } });
  if (!df || df.kind !== 'APPROVED') return null;
  const arrived = meta.mailDate ?? df.createdAt;
  if (upload.confirmedAt && arrived <= upload.confirmedAt) return null;
  const prev = await prisma.$queryRaw<CheckRow[]>(sql`SELECT * FROM bom_revision_checks WHERE order_id = ${orderId} AND drawing_file_id = ${df.id} AND bom_upload_id = ${upload.id}`);
  if (prev[0] && prev[0].status !== 'COMPARE_PENDING') return { status: prev[0].status, note: 'already compared' };
  const found = await drawingLines(orderId, df, meta);
  let status = 'COMPARE_PENDING';
  let diffs: RevDiff[] = [];
  let compared: number | null = null;
  if (found) {
    const r = compareBomToDrawing(await bomRows(upload.id), found.lines, { lengthTolMm: numSetting(await execSettings(), 'BOM_REV_LENGTH_TOL_MM'), drawingNo: df.drawingNo });
    diffs = r.diffs;
    compared = r.compared;
    status = diffs.length ? 'DIFFERS' : 'SAME';
  }
  const source = found?.source ?? 'compare pending – capture needed (no captured line list for this drawing yet)';
  let id: number;
  if (prev[0]) {
    id = prev[0].id;
    await prisma.$executeRaw(sql`UPDATE bom_revision_checks SET status = ${status}, compare_source = ${source}, diffs = ${JSON.stringify(diffs)}::jsonb, compared = ${compared}, updated_at = now() WHERE id = ${id}`);
  } else {
    const ins = await prisma.$queryRaw<{ id: number }[]>(sql`
      INSERT INTO bom_revision_checks (order_id, drawing_file_id, order_document_id, approved_drawing_id, drawing_no, revision, bom_upload_id, status, compare_source, diffs, compared, thread_id, mail_date, sender, created_by_name)
      VALUES (${orderId}, ${df.id}, ${meta.orderDocumentId ?? df.orderDocumentId}, ${meta.approvedDrawingId ?? df.approvedDrawingId}, ${df.drawingNo}, ${df.revision}, ${upload.id}, ${status}, ${source}, ${JSON.stringify(diffs)}::jsonb, ${compared},
        ${meta.threadId ?? null}, ${meta.mailDate ?? null}, ${meta.sender ? meta.sender.slice(0, 300) : null}, ${by.name})
      ON CONFLICT (order_id, drawing_file_id, bom_upload_id) DO UPDATE SET status = EXCLUDED.status, compare_source = EXCLUDED.compare_source, diffs = EXCLUDED.diffs, compared = EXCLUDED.compared, updated_at = now()
      RETURNING id`);
    id = ins[0].id;
  }
  await prisma.editLog.create({ data: { tableName: 'bom_revision_checks', recordId: id, fieldName: 'status', oldValue: prev[0]?.status ?? null, newValue: `${status}: drawing ${df.drawingNo} rev ${df.revision} vs BOM #${upload.id} – ${source}${diffs.length ? ` · ${diffs.length} difference(s): ${diffs.slice(0, 6).map(diffText).join('; ')}` : ''}`.slice(0, 5000), ...auditUser(by) } });
  // Older open checks of the same drawing no. on this order are superseded by this one.
  const older = await prisma.$queryRaw<CheckRow[]>(sql`SELECT * FROM bom_revision_checks WHERE order_id = ${orderId} AND id <> ${id} AND status IN ('COMPARE_PENDING', 'DIFFERS')`);
  for (const o of older.filter((x) => drawingKey(x.drawing_no) === drawingKey(df.drawingNo))) {
    await prisma.$executeRaw(sql`UPDATE bom_revision_checks SET status = 'SUPERSEDED', result = ${`newer drawing rev ${df.revision} (check #${id})`}, updated_at = now() WHERE id = ${o.id}`);
    if (o.approval_request_id)
      await prisma.approvalRequest.updateMany({ where: { id: o.approval_request_id, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedByName: by.name, decidedAt: new Date(), result: `Superseded by drawing rev ${df.revision} (check #${id})` } });
  }
  if (status === 'DIFFERS') {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
    const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
    const req = await createApprovalRequest(
      {
        type: 'BOM_REVISION',
        orderId,
        reason: `Drawing ${df.drawingNo} rev ${df.revision} received ${meta.mailDate ? `by mail ${meta.mailDate.toISOString().slice(0, 10)}` : ''}${meta.sender ? ` from ${meta.sender}` : ''} differs from the ✓ Correct BOM of PO ${order?.poNumber ?? orderId}: ${diffs.length} difference(s).`.replace(/\s+/g, ' ').slice(0, 1000),
        payload: { checkId: id, poNumber: order?.poNumber ?? null, drawingNo: df.drawingNo, revision: df.revision, bomUploadId: upload.id, count: diffs.length, diffs: diffs.slice(0, 40).map(diffText), source },
      },
      by,
    ).catch((e) => {
      console.warn(`[bom revision] request for check #${id}: ${(e as Error).message}`);
      return null;
    });
    if (req?.id) await prisma.$executeRaw(sql`UPDATE bom_revision_checks SET approval_request_id = ${req.id} WHERE id = ${id}`);
  }
  return { status, note: found ? `${diffs.length} difference(s) on ${compared ?? 0} mark(s) compared (${found.source})` : 'compare pending – capture needed' };
}

/**
 * Puja 25-12-2026: open DIFFERS checks compared again with the current rules (same steel written two ways is no
 * difference, sameSection); no difference left = SAME and its approval request withdrawn; fewer = check + request
 * updated. An older revision of the same drawing set (name without _R<n> / rev / date) is superseded by a newer one.
 */
export async function recheckOpenDifferences(by: AuthUser = SYNC_USER): Promise<string[]> {
  if (!(await syncTableReady('bom_revision_checks'))) return ['not migrated'];
  const rows = await prisma.$queryRaw<CheckRow[]>(sql`SELECT * FROM bom_revision_checks WHERE status = 'DIFFERS' ORDER BY id`);
  const out: string[] = [];
  const setKey = (d: string | null) => String(d ?? '').toUpperCase().replace(/[_\s-]*(R|REV)\s*\d+\b/g, '').replace(/\d{1,2}[-.]\d{1,2}[-.]\d{2,4}/g, '').replace(/[^A-Z0-9]/g, '');
  const revNo = (r: string | null, d: string | null) => Number(String(r ?? '').match(/\d+/)?.[0] ?? String(d ?? '').match(/_R(\d+)/i)?.[1] ?? 0);
  for (const c of rows) {
    const newer = rows.find((o) => o.id !== c.id && o.order_id === c.order_id && o.status === 'DIFFERS' && setKey(o.drawing_no) === setKey(c.drawing_no) && revNo(o.revision, o.drawing_no) > revNo(c.revision, c.drawing_no));
    if (newer) {
      await prisma.$executeRaw(sql`UPDATE bom_revision_checks SET status = 'SUPERSEDED', result = ${`newer revision of the same drawing set (check #${newer.id})`}, updated_at = now() WHERE id = ${c.id}`);
      if (c.approval_request_id) await prisma.approvalRequest.updateMany({ where: { id: c.approval_request_id, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedByName: by.name, decidedAt: new Date(), result: `Superseded by check #${newer.id} (newer revision)` } });
      c.status = 'SUPERSEDED';
      out.push(`#${c.id} superseded by #${newer.id}`);
      continue;
    }
    const df = await prisma.drawingFile.findUnique({ where: { id: c.drawing_file_id }, select: { id: true, drawingNo: true, revision: true, orderDocumentId: true, approvedDrawingId: true } });
    if (!df) continue;
    const found = await drawingLines(c.order_id, df, { threadId: null, mailDate: null, sender: null, orderDocumentId: df.orderDocumentId, approvedDrawingId: df.approvedDrawingId } as RevisionMeta).catch(() => null);
    if (!found) continue;
    const r = compareBomToDrawing(await bomRows(c.bom_upload_id), found.lines, { lengthTolMm: numSetting(await execSettings(), 'BOM_REV_LENGTH_TOL_MM'), drawingNo: df.drawingNo });
    const before = Array.isArray(c.diffs) ? c.diffs.length : 0;
    if (r.diffs.length >= before) continue;
    const status = r.diffs.length ? 'DIFFERS' : 'SAME';
    await prisma.$executeRaw(sql`UPDATE bom_revision_checks SET status = ${status}, diffs = ${JSON.stringify(r.diffs)}::jsonb, compared = ${r.compared}, updated_at = now() WHERE id = ${c.id}`);
    await prisma.editLog.create({ data: { tableName: 'bom_revision_checks', recordId: c.id, fieldName: 'status', oldValue: `DIFFERS (${before})`, newValue: `${status} (${r.diffs.length}) – re-compared: same steel written two ways is not a difference (Puja 25-12-2026)`, ...auditUser(by) } });
    if (c.approval_request_id) {
      if (!r.diffs.length) await prisma.approvalRequest.updateMany({ where: { id: c.approval_request_id, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedByName: by.name, decidedAt: new Date(), result: 'No real difference left after re-compare (same steel written two ways)' } });
      else {
        const req = await prisma.approvalRequest.findUnique({ where: { id: c.approval_request_id }, select: { payload: true, status: true } });
        if (req?.status === 'PENDING') {
          const payload = { ...((req.payload as Record<string, unknown>) ?? {}), count: r.diffs.length, diffs: r.diffs.slice(0, 40).map(diffText) };
          const { requestSummary } = await import('@/lib/approvalRequests');
          await prisma.approvalRequest.update({ where: { id: c.approval_request_id }, data: { payload, summary: requestSummary('BOM_REVISION', payload) } });
        }
      }
    }
    out.push(`#${c.id}: ${before} -> ${r.diffs.length}`);
  }
  return out;
}

/** Job part: COMPARE_PENDING checks compared again (a capture may exist now). */
export async function recheckPendingRevisions(): Promise<{ checked: number; result: string[] } | string> {
  if (!(await syncTableReady('bom_revision_checks'))) return 'migration 20261219100000_order_mail_sync not applied';
  const rows = await prisma.$queryRaw<{ order_id: number; drawing_file_id: number; thread_id: string | null; mail_date: Date | null; sender: string | null; order_document_id: number | null; approved_drawing_id: number | null }[]>(
    sql`SELECT order_id, drawing_file_id, thread_id, mail_date, sender, order_document_id, approved_drawing_id FROM bom_revision_checks WHERE status = 'COMPARE_PENDING' ORDER BY id LIMIT 50`,
  );
  const result: string[] = [];
  for (const r of rows) {
    const x = await checkBomRevision(r.order_id, r.drawing_file_id, { threadId: r.thread_id, mailDate: r.mail_date, sender: r.sender, orderDocumentId: r.order_document_id, approvedDrawingId: r.approved_drawing_id }).catch((e) => ({ status: 'FAILED', note: (e as Error).message }));
    if (x && x.status !== 'COMPARE_PENDING') result.push(`#${r.order_id}: ${x.status}`);
  }
  result.push(...(await recheckOpenDifferences().catch((e: Error) => [`re-compare: ${e.message}`])));
  return { checked: rows.length, result };
}

export interface RevisionAlert {
  checkId: number;
  status: 'COMPARE_PENDING' | 'DIFFERS';
  text: string;
  requestId: number | null;
}

/** Open checks per order: "Drawing revision – BOM differs" / "compare pending – capture needed" (order checklist). */
export async function orderRevisionAlerts(orderIds: number[]): Promise<Map<number, RevisionAlert[]>> {
  const out = new Map<number, RevisionAlert[]>();
  if (!orderIds.length || !(await syncTableReady('bom_revision_checks'))) return out;
  const rows = await prisma.$queryRaw<{ id: number; order_id: number; status: 'COMPARE_PENDING' | 'DIFFERS'; drawing_no: string | null; revision: string | null; diffs: RevDiff[] | null; approval_request_id: number | null; mail_date: Date | null }[]>(
    sql`SELECT id, order_id, status, drawing_no, revision, diffs, approval_request_id, mail_date FROM bom_revision_checks WHERE order_id IN (${Prisma.join(orderIds)}) AND status IN ('COMPARE_PENDING', 'DIFFERS') ORDER BY id`,
  ).catch(() => []);
  for (const r of rows) {
    const d = Array.isArray(r.diffs) ? r.diffs : [];
    const head = `drawing ${r.drawing_no ?? '?'} rev ${r.revision ?? '?'}${r.mail_date ? ` (mail ${r.mail_date.toISOString().slice(0, 10)})` : ''}`;
    const text =
      r.status === 'DIFFERS'
        ? `Drawing revision – BOM differs: ${head}, ${d.length} difference(s) – ${d.slice(0, 3).map(diffText).join('; ')}${d.length > 3 ? ' …' : ''}. Approve BOM revision${r.approval_request_id ? ` (request #${r.approval_request_id})` : ''}.`
        : `Drawing revision received – compare pending, capture needed: ${head}. Capture the drawing on the Drawings tab; the BOM is compared then.`;
    out.set(r.order_id, [...(out.get(r.order_id) ?? []), { checkId: r.id, status: r.status, text, requestId: r.approval_request_id }]);
  }
  return out;
}

// ------------------------------------------------------------------ approve / reject (approval request BOM_REVISION)

async function checkOf(id: number): Promise<CheckRow> {
  if (!(await syncTableReady('bom_revision_checks'))) throw new UserError('BOM revision checks need migration 20261219100000_order_mail_sync.');
  const r = await prisma.$queryRaw<CheckRow[]>(sql`SELECT * FROM bom_revision_checks WHERE id = ${id}`);
  if (!r[0]) throw new UserError('BOM revision check not found.');
  return r[0];
}

/** Pieces of one BOM upload as the RM plan reads them (ours, not held, fabricated, whole qty). */
async function planPieces(uploadId: number): Promise<DeltaPiece[]> {
  const rows = await prisma.bomPiece.findMany({ where: { uploadId, scopeRemoved: false, clientSupply: false, supplyHold: false }, select: { rowNo: true, markNo: true, sectionKey: true, lengthMm: true, totalQty: true, raw: true } });
  return rows
    .filter((r) => !isNotFabricated(r.raw) && r.sectionKey && r.lengthMm && r.lengthMm > 0 && r.totalQty !== null && Number.isInteger(num(r.totalQty)) && (num(r.totalQty) ?? 0) > 0)
    .map((r) => ({ markNo: (r.markNo?.trim() || `ROW ${r.rowNo}`).toUpperCase(), sectionKey: r.sectionKey as string, lengthMm: r.lengthMm as number, qty: num(r.totalQty) as number }));
}

/**
 * Indents after BOM Rev n+1: no issued primary indent = the Draft primary indent re-planned from the new BOM (new draft
 * first, old drafts deleted only when it is made); an issued primary indent is never changed – the pieces it does not
 * cover (new marks, more qty, changed section / length) go on a SUPPLEMENTARY draft indent (same save path as the
 * re-plan shortfall indent; issued by Purchase as usual).
 */
async function reviseIndents(orderId: number, oldUploadId: number, newUploadId: number, label: string, admin: AuthUser): Promise<string> {
  const issued = await prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'ISSUED' }, select: { id: true, indentNo: true, strategy: true, bomUploadId: true } });
  const drafts = await prisma.rmIndent.findMany({ where: { orderId, kind: 'PRIMARY', status: 'DRAFT' }, select: { id: true, indentNo: true, strategy: true }, orderBy: { id: 'desc' } });
  const ind = await import('@/modules/rm/server/indents');
  if (!issued) {
    if (!drafts.length) return 'No indent yet – it is made from the new BOM as usual.';
    try {
      const made = await ind.generateIndent(orderId, drafts[0].strategy, `Re-planned for ${label}`, admin);
      for (const d of drafts) await ind.deleteIndent(d.id, admin);
      const no = (await prisma.rmIndent.findUnique({ where: { id: made.id }, select: { indentNo: true } }))?.indentNo ?? `#${made.id}`;
      return `Draft indent ${drafts.map((d) => d.indentNo).join(', ')} re-planned as ${no}.`;
    } catch (e) {
      return `Draft indent ${drafts.map((d) => d.indentNo).join(', ')} not re-planned (${(e as Error).message.slice(0, 200)}) – generate it again from the BOM; the old draft cannot be issued against the new BOM.`;
    }
  }
  const delta = revisionDelta(await planPieces(issued.bomUploadId ?? oldUploadId), await planPieces(newUploadId));
  if (!delta.length) return `Issued indent ${issued.indentNo} unchanged – it covers ${label} (less qty stays as stock).`;
  const { lockOrder, loadPlanningInput } = await import('@/modules/rm/server/common');
  const { planWithComparison, asStrategy } = await import('@/lib/planning/cutting');
  const { applySupplierRule, capSectionsToMaxBar } = await import('@/lib/planning/indentView');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const ps = await getPlanSettings();
  const rule = { stepMm: ps.supplierStepMm, maxBarMm: ps.supplierMaxBarMm };
  try {
    const sup = await prisma.$transaction(
      async (tx) => {
        await lockOrder(tx, orderId);
        const input = await loadPlanningInput(tx, orderId);
        const sections = Object.fromEntries(Object.entries(input.sections).filter(([k]) => delta.some((p) => p.sectionKey === k)));
        const result = planWithComparison(delta, capSectionsToMaxBar(sections, input.settings.maxCustomMm, rule), input.settings, asStrategy(issued.strategy), []);
        const ruled = applySupplierRule(result.plan, rule, sections);
        return ind.saveIndent(
          tx,
          orderId,
          { ...ruled, warnings: [`${label}: pieces not covered by issued indent ${issued.indentNo}`, ...ruled.warnings] },
          { kind: 'SUPPLEMENTARY', settings: { ...input.settings, confirmed: input.settingsConfirmed }, comparison: null, bomUploadId: newUploadId, remarks: `${label}: ${delta.length} line(s) not covered by issued indent ${issued.indentNo} – ${delta.slice(0, 6).map((p) => `${p.markNo} ${p.lengthMm} mm ×${p.qty}`).join(', ')}${delta.length > 6 ? ' …' : ''}`.slice(0, 1000) },
          admin,
        );
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    const no = (await prisma.rmIndent.findUnique({ where: { id: sup.id }, select: { indentNo: true } }))?.indentNo ?? `#${sup.id}`;
    return `Issued indent ${issued.indentNo} unchanged; supplementary draft indent ${no} for ${delta.length} line(s) not covered.`;
  } catch (e) {
    return `Issued indent ${issued.indentNo} unchanged; supplementary indent not made (${(e as Error).message.slice(0, 200)}) – ${delta.length} line(s) to indent: ${delta.slice(0, 6).map((p) => `${p.markNo} ${p.lengthMm} mm ×${p.qty}`).join(', ')}.`;
  }
}

/** Approve BOM revision (approval request BOM_REVISION): BOM Rev n+1 + indents. Returns the result text. */
export async function applyBomRevision(p: Record<string, unknown>, remark: string, admin: AuthUser, requestId: number): Promise<string> {
  const c = await checkOf(Number(p.checkId));
  if (c.status !== 'DIFFERS') throw new UserError(`This drawing revision is ${c.status.toLowerCase().replace('_', ' ')} – nothing to approve.`);
  const diffs = Array.isArray(c.diffs) ? c.diffs : [];
  if (!diffs.length) throw new UserError('No differences stored for this drawing revision.');
  const latest = await prisma.bomUpload.findFirst({ where: { orderId: c.order_id }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (!latest || latest.id !== c.bom_upload_id || latest.status !== 'CORRECT') throw new UserError('The BOM changed after the drawing was compared – the comparison is no longer valid (it is re-checked against the new BOM by the next run).');
  const old = await prisma.bomPiece.findMany({ where: { uploadId: c.bom_upload_id }, orderBy: [{ rowNo: 'asc' }, { id: 'asc' }] });
  const rows = revisedRows(await bomRows(c.bom_upload_id), diffs);
  const byId = new Map(old.map((r) => [r.id, r]));
  const removedRows = old.filter((r) => r.scopeRemoved); // rule 228 rows stay on the new version as they were
  const keys = [...new Set(rows.map((r) => r.sectionKey).filter((k): k is string => !!k))];
  const masters = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, kgPerM: true } })).map((m) => [m.sectionKey, m.kgPerM.toNumber()]));
  const rev = (await prisma.bomUpload.count({ where: { orderId: c.order_id } })) + 1;
  const label = `BOM Rev ${rev} (drawing ${c.drawing_no ?? '?'} rev ${c.revision ?? '?'}, request #${requestId})`;
  const up = await prisma.$transaction(
    async (tx) => {
      const { lockOrderRow, recheckUpload } = await import('@/modules/bom/server/mutations');
      await lockOrderRow(tx, c.order_id);
      const again = await tx.bomUpload.findFirst({ where: { orderId: c.order_id }, orderBy: { id: 'desc' }, select: { id: true } });
      if (again?.id !== c.bom_upload_id) throw new UserError('The BOM changed meanwhile – approve again after the re-check.');
      const prev = await tx.bomUpload.findUniqueOrThrow({ where: { id: c.bom_upload_id } });
      const u = await tx.bomUpload.create({
        data: {
          orderId: c.order_id,
          fileName: label.slice(0, 255),
          s3Key: null,
          sheetName: prev.sheetName,
          columnMap: prev.columnMap as Prisma.InputJsonValue,
          rowCount: rows.length + removedRows.length,
          status: 'CORRECT',
          uploadedById: admin.id || null,
          uploadedByName: admin.name,
          confirmedById: admin.id || null,
          confirmedByName: admin.name,
          confirmedAt: new Date(),
          overrideNote: `BOM revision approved (request #${requestId}): ${remark}`.slice(0, 1000),
          source: 'REVISION',
        },
      });
      let rowNo = 0;
      const data: Prisma.BomPieceCreateManyInput[] = [];
      for (const r of rows) {
        const src = r.fromRowId ? byId.get(r.fromRowId) : null;
        const kgPerM = r.changed && r.sectionKey && masters.has(r.sectionKey) ? masters.get(r.sectionKey)! : src ? num(src.kgPerM) : r.sectionKey ? (masters.get(r.sectionKey) ?? null) : null;
        const unitWt = kgPerM !== null && r.lengthMm ? Math.round(((kgPerM * r.lengthMm) / 1000) * 1000) / 1000 : src && !r.changed ? num(src.unitWtKg) : null;
        const totalWt = unitWt !== null && r.totalQty !== null ? Math.round(unitWt * r.totalQty * 1000) / 1000 : src && !r.changed ? num(src.totalWtKg) : null;
        const raw = { ...((src?.raw as Record<string, unknown> | null) ?? {}), ...(r.changed ? { bomRevision: { request: requestId, drawing: c.drawing_no, rev: c.revision, from: src ? { section: src.section, lengthMm: src.lengthMm, qtyPerSet: num(src.qtyPerSet) } : null } } : {}), ...(src ? {} : { approvedDrawingNo: c.drawing_no }) };
        data.push({
          uploadId: u.id,
          orderId: c.order_id,
          rowNo: ++rowNo,
          markNo: r.markNo,
          description: src?.description ?? `Added from drawing ${c.drawing_no ?? ''} rev ${c.revision ?? ''}`.trim(),
          section: r.section,
          sectionKey: r.sectionKey,
          lengthMm: r.lengthMm,
          qtyPerSet: r.qtyPerSet,
          sets: r.sets,
          totalQty: r.totalQty,
          kgPerM,
          unitWtKg: unitWt,
          totalWtKg: totalWt,
          raw: raw as Prisma.InputJsonValue,
          assemblyPrefix: src?.assemblyPrefix ?? null,
          partNo: src?.partNo ?? null,
          supplyHold: src?.supplyHold ?? false,
          supplyHoldReason: src?.supplyHoldReason ?? null,
          supplyConfirmRef: src?.supplyConfirmRef ?? null,
          supplyConfirmedBy: src?.supplyConfirmedBy ?? null,
          supplyConfirmedAt: src?.supplyConfirmedAt ?? null,
          clientSupply: src?.clientSupply ?? false,
          scopeNote: src?.scopeNote ?? null,
          scopeByName: src?.scopeByName ?? null,
          scopeAt: src?.scopeAt ?? null,
        });
      }
      for (const src of removedRows)
        data.push({ ...pick(src), uploadId: u.id, rowNo: ++rowNo, raw: (src.raw ?? {}) as Prisma.InputJsonValue });
      await tx.bomPiece.createMany({ data });
      await recheckUpload(tx, u.id);
      await tx.editLog.create({
        data: {
          tableName: 'bom_uploads',
          recordId: u.id,
          fieldName: 'ALL_FIELDS',
          oldValue: 'NONE (New Record)',
          newValue: JSON.stringify({ orderId: c.order_id, revisionOf: c.bom_upload_id, label, request: requestId, check: c.id, rows: data.length, changes: diffs.map(diffText), remark }).slice(0, 5000),
          ...auditUser(admin),
        },
      });
      return u;
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  const indentNote = await reviseIndents(c.order_id, c.bom_upload_id, up.id, label, admin).catch((e) => `Indent not revised: ${(e as Error).message.slice(0, 200)}`);
  const { afterBomCorrect } = await import('@/modules/rm/server/receipts');
  const rmNote = await afterBomCorrect(c.order_id, admin).catch(() => null);
  const { autoPartDrawingsOnEvent } = await import('@/modules/drawingmap/server/autoPartDrawingsHook');
  autoPartDrawingsOnEvent({ kind: 'BOM_CONFIRMED', orderId: c.order_id, status: 'CORRECT' });
  const result = `${label} made (${diffs.length} change(s); BOM #${c.bom_upload_id} kept). ${indentNote}${rmNote ? ` ${rmNote}` : ''}`.slice(0, 1000);
  await prisma.$executeRaw(sql`UPDATE bom_revision_checks SET status = 'APPROVED', new_bom_upload_id = ${up.id}, result = ${result}, decided_by_name = ${admin.name}, decided_at = now(), remark = ${remark}, updated_at = now() WHERE id = ${c.id}`);
  await prisma.editLog.create({ data: { tableName: 'bom_revision_checks', recordId: c.id, fieldName: 'status', oldValue: 'DIFFERS', newValue: `APPROVED: ${result}`.slice(0, 5000), ...auditUser(admin) } });
  return result;
}

/** Copy of a BOM row for the new version (all fields but id / upload / row no.). */
function pick(r: BomPiece): Omit<Prisma.BomPieceCreateManyInput, 'uploadId' | 'rowNo' | 'raw'> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, uploadId, rowNo, raw, ...rest } = r;
  return rest;
}

/** Reject BOM revision: remark, nothing changes (the check is closed with the remark). */
export async function rejectBomRevision(p: Record<string, unknown>, remark: string, admin: AuthUser): Promise<void> {
  const id = Number(p.checkId);
  if (!(Number.isInteger(id) && id > 0) || !(await syncTableReady('bom_revision_checks'))) return;
  await prisma.$executeRaw(sql`UPDATE bom_revision_checks SET status = 'REJECTED', decided_by_name = ${admin.name}, decided_at = now(), remark = ${remark}, result = 'Rejected – BOM unchanged', updated_at = now() WHERE id = ${id} AND status = 'DIFFERS'`);
  await prisma.editLog.create({ data: { tableName: 'bom_revision_checks', recordId: id, fieldName: 'status', oldValue: 'DIFFERS', newValue: `REJECTED: ${remark}`.slice(0, 5000), ...auditUser(admin) } });
}
