import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { getObject } from '@/lib/s3';
import { geminiJson, geminiMimeOf, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { sha256 } from '@/lib/accounts/aiCache';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { SHEET_FEATURE_KEY, SHEET_FEATURE_SCHEMA, sheetAnswerToFeatures, sheetFeaturePrompt, type SheetAnswer } from '@/lib/fabdrawing/sheetFeatures';

// T2 (Puja handover 08-12-2026): capture part-drawing features from the client-approved sheets of an order.
// One AI read per sheet file, cached in drawing_ai_extracts by file hash (never read twice). Features are saved per
// approved drawing + mark (source DRAWING, unsure = to_confirm); a mark that already has DRAWING features is left as
// it is (nothing overwritten or deleted). Values the sheet does not show are never filled in.

export interface SheetFeatureResult {
  drawings: { drawingNo: string; file: string | null; cached: boolean; saved: number; marks: number; missing: { markNo: string; why: string }[]; note: string | null }[];
  aiReads: number;
}

export async function captureSheetFeatures(orderId: number, user: AuthUser, opts: { drawingNo?: string } = {}): Promise<SheetFeatureResult> {
  const { markBoard } = await import('@/modules/drawingmap/server/approvedRefs');
  const board = await markBoard(orderId);
  if (!board.rows.length) throw new UserError('This order has no BOM marks.');
  // Drawings of the order with a sheet on file.
  const byDrawing = new Map<string, { drawingNo: string; fileId: number | null }>();
  for (const r of board.rows) {
    if (!r.drawingNo) continue;
    if (opts.drawingNo && drawingKey(opts.drawingNo) !== drawingKey(r.drawingNo)) continue;
    byDrawing.set(drawingKey(r.drawingNo), { drawingNo: r.drawingNo, fileId: r.approved?.fileId ?? null });
  }
  const masters = await prisma.approvedDrawing.findMany({ where: { status: { in: ['APPROVED', 'SUPERSEDED'] } }, select: { id: true, drawingNo: true, status: true, lines: { select: { markNo: true, description: true, section: true, lengthMm: true }, orderBy: { rowNo: 'asc' } } } });
  const res: SheetFeatureResult = { drawings: [], aiReads: 0 };
  for (const [key, d] of byDrawing) {
    const master = masters.filter((m) => drawingKey(m.drawingNo) === key).sort((a, b) => (a.status === 'APPROVED' ? -1 : 1) - (b.status === 'APPROVED' ? -1 : 1) || b.id - a.id)[0];
    const row = { drawingNo: d.drawingNo, file: null as string | null, cached: false, saved: 0, marks: 0, missing: [] as { markNo: string; why: string }[], note: null as string | null };
    res.drawings.push(row);
    if (!master) {
      row.note = 'no library row for this drawing';
      continue;
    }
    const marks = master.lines.filter((l) => l.markNo?.trim()).map((l) => ({ markNo: l.markNo!.trim().toUpperCase(), description: l.description, section: l.section, lengthMm: l.lengthMm }));
    row.marks = marks.length;
    if (!d.fileId) {
      row.note = 'Feature data missing – sheet needed (approved sheet not on file)';
      row.missing = marks.map((m) => ({ markNo: m.markNo, why: 'sheet needed' }));
      continue;
    }
    const have = new Set((await prisma.drawingFeature.findMany({ where: { drawingId: master.id, source: 'DRAWING' }, select: { markNo: true } })).map((f) => f.markNo.toUpperCase()));
    const todo = marks.filter((m) => !have.has(m.markNo));
    if (!todo.length) {
      row.note = 'features already captured from the sheet';
      continue;
    }
    const f = await prisma.drawingFile.findUnique({ where: { id: d.fileId }, select: { id: true, fileName: true, s3Key: true, mimeType: true } });
    row.file = f?.fileName ?? null;
    const obj = f ? await getObject(f.s3Key).catch(() => null) : null;
    if (!f || !obj) {
      row.note = 'sheet file not found in storage';
      continue;
    }
    const bytes = Buffer.from(obj.body);
    const mime = f.mimeType && f.mimeType !== 'application/octet-stream' ? f.mimeType : (geminiMimeOf(f.fileName) ?? obj.contentType);
    // Cache key: file hash + the mark list (a new library row set reads again; the same sheet never twice).
    const hash = sha256(`${sha256(bytes)}|${marks.map((m) => m.markNo).join(',')}`);
    const cached = await prisma.drawingAiExtract.findUnique({ where: { sha256: SHEET_FEATURE_KEY(hash) }, select: { capture: true } });
    let ans: SheetAnswer | null = (cached?.capture as unknown as SheetAnswer) ?? null;
    row.cached = !!ans;
    if (!ans) {
      if (!/pdf|image\//i.test(mime)) {
        row.note = 'sheet is not a PDF / image';
        continue;
      }
      if (bytes.length > N8N_MAX_INLINE_BYTES) {
        row.note = `sheet ${(bytes.length / 1048576).toFixed(1)} MB – too large to read`;
        continue;
      }
      const { data, model } = await geminiJson<SheetAnswer>({
        files: [{ mimeType: /pdf/i.test(mime) ? 'application/pdf' : mime, data: bytes, name: f.fileName }],
        prompt: sheetFeaturePrompt(master.drawingNo, marks),
        schema: SHEET_FEATURE_SCHEMA,
        thinkingBudget: 0,
        maxOutputTokens: 16384,
        timeoutMs: 240_000,
        purpose: 'sheet_features',
        refTable: 'drawing_files',
        refId: f.id,
      });
      res.aiReads++;
      ans = data;
      if ((ans?.marks ?? []).length)
        await prisma.drawingAiExtract
          .create({ data: { sha256: SHEET_FEATURE_KEY(hash), fileName: f.fileName.slice(0, 255), s3Key: f.s3Key, mimeType: mime, model, capture: ans as unknown as Prisma.InputJsonValue, createdByName: user.name } })
          .catch(() => null);
    }
    const plan = sheetAnswerToFeatures(ans, todo);
    for (const p of plan) {
      if (p.missing) row.missing.push({ markNo: p.markNo, why: p.missing });
      for (const ft of p.features) {
        const made = await prisma.drawingFeature.create({
          data: {
            drawingId: master.id,
            markNo: ft.markNo,
            kind: ft.kind,
            positions: ft.positionsMm.length ? ft.positionsMm.join(', ') : null,
            diaMm: ft.diaMm,
            offsetMm: ft.offsetMm,
            face: ft.face,
            count: ft.count,
            bendAngle: ft.bendAngle,
            bendRadius: ft.bendRadius,
            weldType: ft.weldType,
            weldSize: ft.weldSize,
            weldLength: ft.weldLength,
            weldPitch: ft.weldPitch,
            source: 'DRAWING',
            toConfirm: ft.toConfirm,
            note: ft.note,
            createdByName: `${user.name} (approved sheet, AI)`,
          },
          select: { id: true },
        });
        await prisma.editLog.create({ data: { tableName: 'drawing_features', recordId: made.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ drawing: master.drawingNo, ...ft }).slice(0, 4000), userId: user.id, userName: user.name } });
        row.saved++;
      }
      if (p.errors.length) row.missing.push({ markNo: p.markNo, why: `not saved: ${p.errors.join('; ').slice(0, 150)}` });
    }
  }
  return res;
}
