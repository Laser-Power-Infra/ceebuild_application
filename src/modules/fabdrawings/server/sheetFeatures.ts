import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { getObject } from '@/lib/s3';
import { geminiJson, geminiMimeOf, geminiVia, GEMINI_MAX_INLINE_BYTES, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { sha256 } from '@/lib/accounts/aiCache';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { isBoughtOutLine } from '@/lib/drawingmap/partDrawingsJob';
import { TO_CONFIRM_KIND } from '@/lib/drawingmap/toConfirm';
import { SHEET_FEATURE_KEY, SHEET_FEATURE_SCHEMA, sheetAnswerToFeatures, sheetFeaturePrompt, type SheetAnswer } from '@/lib/fabdrawing/sheetFeatures';
import type { FabFeature } from '@/lib/fabdrawing/geometry';
import { HOLES_CAPTURE_JOB, SHEET_FILE_FEAT_KEY, captureTodo, fileCacheOf, marksToAsk, mergeFileCache, mergeSheetFeatureMeta, recordedMarks, sheetFeatureMetaOf } from '@/lib/drawingmap/holesCapture';

// T2 (Puja handover 08-12-2026): capture part-drawing features from the client-approved sheets of an order.
// One AI read per sheet file, cached in drawing_ai_extracts by file hash (never read twice). Features are saved per
// approved drawing + mark (source DRAWING, unsure = to_confirm); a mark that already has DRAWING features is left as
// it is (nothing overwritten or deleted). Values the sheet does not show are never filled in.
// HOLES_CAPTURE_1012 (Puja 10-12-2026): the order's approved files WITHOUT a library row are read too – a file the
// marks were validated against ("confirmed by validation", LCC PO 42008150 "CIP Approved MSDSS Supporting Structures
// Drawings.pdf") or an order-level approved file linked to the marks (a file still "to confirm" = every feature to
// confirm). One AI read per file hash (cache "sheetfeatfile1:<hash>": a mark asked once is never asked again), capped
// per run by exec_settings APPROVED_DWG_AI_MAX (budget); the features are kept per mark on the client file
// (drawing_files.meta.sheetFeatures – no library row / item BOM to hang feature rows on), never over a recorded mark.

/** Who captures: a login or a maintenance run (its name is written on every row / log, used by Undo). */
export interface CaptureUser {
  id: number | null;
  name: string;
}

export interface CaptureMarkRow {
  markNo: string;
  file: string;
  /** FOUND (holes / features read), NONE (the sheet shows none), TO_CONFIRM (read, unsure), ALREADY (recorded before), NOT_READ. */
  status: 'FOUND' | 'NONE' | 'TO_CONFIRM' | 'ALREADY' | 'NOT_READ';
  holes: number;
  note: string | null;
}

export interface CaptureFileRow {
  fileId: number;
  file: string;
  drawingNo: string;
  marks: number;
  sure: boolean;
  cached: boolean;
  aiRead: boolean;
  /** Marks the run would ask the AI for (dry run / budget used up). */
  aiNeeded: number;
  found: string[];
  none: string[];
  toConfirm: string[];
  note: string | null;
}

export interface SheetFeatureResult {
  drawings: { drawingNo: string; file: string | null; cached: boolean; saved: number; marks: number; missing: { markNo: string; why: string }[]; note: string | null }[];
  aiReads: number;
  /** HOLES_CAPTURE_1012: the order's approved files without a library row. */
  files: CaptureFileRow[];
  marks: CaptureMarkRow[];
  /** Features read (cached) but not stored – dry run – per mark (upper case). */
  pending: Map<string, FabFeature[]>;
}

const upper = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const holeCount = (fs: FabFeature[]) => fs.filter((f) => f.kind === 'HOLE').reduce((a, f) => a + Math.max(f.positionsMm?.length ?? 0, f.count ?? 0), 0);

/**
 * opts.apply = false: nothing written and no AI call (cached readings only – the dry run of HOLES_CAPTURE_1012).
 * opts.budget: AI readings left in the run (shared over orders; default exec_settings APPROVED_DWG_AI_MAX).
 */
export async function captureSheetFeatures(orderId: number, user: CaptureUser, opts: { drawingNo?: string; apply?: boolean; budget?: { left: number } } = {}): Promise<SheetFeatureResult> {
  const apply = opts.apply !== false;
  const budget = opts.budget ?? { left: await (await import('@/modules/drawingmap/server/titleLink')).aiMaxPerRun() };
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
  const res: SheetFeatureResult = { drawings: [], aiReads: 0, files: [], marks: [], pending: new Map() };
  const readFile = async (fileId: number) => {
    const f = await prisma.drawingFile.findUnique({ where: { id: fileId }, select: { id: true, fileName: true, s3Key: true, mimeType: true } });
    const obj = f ? await getObject(f.s3Key).catch(() => null) : null;
    if (!f || !obj) return null;
    const bytes = Buffer.from(obj.body);
    const mime = f.mimeType && f.mimeType !== 'application/octet-stream' ? f.mimeType : (geminiMimeOf(f.fileName) ?? obj.contentType);
    return { f, bytes, mime };
  };
  const readLimit = () => (geminiVia() === 'key' ? GEMINI_MAX_INLINE_BYTES : N8N_MAX_INLINE_BYTES);
  for (const [key, d] of byDrawing) {
    const master = masters.filter((m) => drawingKey(m.drawingNo) === key).sort((a, b) => (a.status === 'APPROVED' ? -1 : 1) - (b.status === 'APPROVED' ? -1 : 1) || b.id - a.id)[0];
    const row = { drawingNo: d.drawingNo, file: null as string | null, cached: false, saved: 0, marks: 0, missing: [] as { markNo: string; why: string }[], note: null as string | null };
    res.drawings.push(row);
    if (!master) {
      // HOLES_CAPTURE_1012: read below from the order's approved file the marks are linked to (if any).
      row.note = 'no library row for this drawing – read from the order\'s approved file (see "order file")';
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
    const got = await readFile(d.fileId);
    row.file = got?.f.fileName ?? null;
    if (!got) {
      row.note = 'sheet file not found in storage';
      continue;
    }
    const { f, bytes, mime } = got;
    // Cache key: file hash + the mark list (a new library row set reads again; the same sheet never twice).
    const hash = sha256(`${sha256(bytes)}|${marks.map((m) => m.markNo).join(',')}`);
    const cached = await prisma.drawingAiExtract.findUnique({ where: { sha256: SHEET_FEATURE_KEY(hash) }, select: { capture: true } });
    let ans: SheetAnswer | null = (cached?.capture as unknown as SheetAnswer) ?? null;
    row.cached = !!ans;
    if (!ans) {
      if (!apply) {
        row.note = 'AI read needed (on apply)';
        continue;
      }
      if (budget.left <= 0) {
        row.note = 'not read – AI readings per run used up (exec_settings APPROVED_DWG_AI_MAX)';
        continue;
      }
      if (!/pdf|image\//i.test(mime)) {
        row.note = 'sheet is not a PDF / image';
        continue;
      }
      if (bytes.length > readLimit()) {
        row.note = `sheet ${(bytes.length / 1048576).toFixed(1)} MB – too large to read`;
        continue;
      }
      budget.left--;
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
      const st: CaptureMarkRow['status'] = !p.features.length ? 'NONE' : p.features.some((x) => x.toConfirm) ? 'TO_CONFIRM' : 'FOUND';
      res.marks.push({ markNo: p.markNo, file: f.fileName, status: st, holes: holeCount(p.features), note: p.missing ?? (p.errors.length ? p.errors.join('; ').slice(0, 150) : null) });
      if (!apply) {
        if (p.features.length) res.pending.set(upper(p.markNo), p.features);
        continue;
      }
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
  if (!opts.drawingNo) await captureOrderFiles(orderId, user, board.rows, new Set(masters.map((m) => drawingKey(m.drawingNo))), res, { apply, budget, readFile, readLimit });
  return res;
}

type BoardRow = Awaited<ReturnType<typeof import('@/modules/drawingmap/server/approvedRefs')['markBoard']>>['rows'][number];

/** HOLES_CAPTURE_1012: the order's approved files without a library row (see the header). */
async function captureOrderFiles(
  orderId: number,
  user: CaptureUser,
  rows: BoardRow[],
  libKeys: Set<string>,
  res: SheetFeatureResult,
  x: {
    apply: boolean;
    budget: { left: number };
    readFile: (id: number) => Promise<{ f: { id: number; fileName: string; s3Key: string }; bytes: Buffer; mime: string } | null>;
    readLimit: () => number;
  },
): Promise<void> {
  const files = await prisma.drawingFile.findMany({ where: { orderId, status: 'CURRENT', kind: { in: ['APPROVED', TO_CONFIRM_KIND] } }, orderBy: { id: 'asc' }, select: { id: true, drawingNo: true, fileName: true, meta: true } });
  if (!files.length) return;
  const byId = new Map(files.map((f) => [f.id, f]));
  const { toConfirmState } = await import('@/modules/drawingmap/server/approvedLink');
  const tcs = await toConfirmState(orderId).catch(() => null);
  // Marks per file: the file the mark was validated against / its approved file (sure), else files "to confirm" for it.
  type M = { markNo: string; description: string | null; section: string | null; lengthMm: number | null };
  const per = new Map<number, { sure: Map<string, M>; unsure: Map<string, M> }>();
  const add = (fileId: number, r: BoardRow, sure: boolean) => {
    const e = per.get(fileId) ?? { sure: new Map(), unsure: new Map() };
    const mk = upper(r.markNo);
    if (sure) e.sure.set(mk, { markNo: mk, description: r.description, section: r.section, lengthMm: r.lengthMm });
    else if (!e.sure.has(mk)) e.unsure.set(mk, { markNo: mk, description: r.description, section: r.section, lengthMm: r.lengthMm });
    per.set(fileId, e);
  };
  for (const r of rows) {
    // Fabricated marks only (bought-out prefixes / no section are not on a fabrication sheet).
    if (!r.section || isBoughtOutLine({ markNo: r.markNo, section: r.section, totalWtKg: 1 })) continue;
    if (r.drawingNo && libKeys.has(drawingKey(r.drawingNo))) continue; // the library row is read above
    const mk = upper(r.markNo);
    const confirmed = tcs?.confirms.get(mk)?.fileId ?? null;
    const approvedFile = r.approved?.state === 'AVAILABLE' && r.approved.fileId && byId.has(r.approved.fileId) ? r.approved.fileId : null;
    const sure = confirmed && byId.has(confirmed) ? confirmed : approvedFile;
    if (sure) add(sure, r, true);
    else for (const t of r.approved?.toConfirm ?? []) if (byId.has(t.fileId)) add(t.fileId, r, false);
  }
  const recorded = recordedMarks(files);
  const at = new Date().toISOString();
  for (const [fileId, e] of per) {
    const file = byId.get(fileId)!;
    const label = file.drawingNo?.trim() || file.fileName;
    const all = [...e.sure.values(), ...e.unsure.values()];
    const row: CaptureFileRow = { fileId, file: file.fileName, drawingNo: label, marks: all.length, sure: e.sure.size > 0, cached: false, aiRead: false, aiNeeded: 0, found: [], none: [], toConfirm: [], note: null };
    res.files.push(row);
    const legacy = { drawingNo: `${label} (order file)`, file: file.fileName as string | null, cached: false, saved: 0, marks: all.length, missing: [] as { markNo: string; why: string }[], note: null as string | null };
    res.drawings.push(legacy);
    // Nothing overwritten: a mark recorded on any approved file of the order is not read again.
    const todoKeys = captureTodo(all.map((m) => m.markNo), recorded);
    for (const m of all) if (!todoKeys.includes(m.markNo)) res.marks.push({ markNo: m.markNo, file: file.fileName, status: 'ALREADY', holes: 0, note: 'captured before – kept as it is' });
    if (!todoKeys.length) {
      row.note = legacy.note = 'features already captured from this file';
      continue;
    }
    const got = await x.readFile(fileId);
    if (!got) {
      row.note = legacy.note = 'file not found in storage';
      for (const mk of todoKeys) res.marks.push({ markNo: mk, file: file.fileName, status: 'NOT_READ', holes: 0, note: row.note });
      continue;
    }
    const key = SHEET_FILE_FEAT_KEY(sha256(got.bytes));
    const rec = await prisma.drawingAiExtract.findUnique({ where: { sha256: key }, select: { id: true, capture: true } });
    let cache = fileCacheOf(rec?.capture);
    const ask = marksToAsk(cache, todoKeys);
    row.cached = legacy.cached = todoKeys.length > ask.length;
    if (ask.length) {
      const why = !x.apply
        ? 'AI read needed (on apply – one read of this file)'
        : x.budget.left <= 0
          ? 'not read – AI readings per run used up (exec_settings APPROVED_DWG_AI_MAX)'
          : !/pdf|image\//i.test(got.mime)
            ? 'file is not a PDF / image'
            : got.bytes.length > x.readLimit()
              ? `file ${(got.bytes.length / 1048576).toFixed(1)} MB – too large to read`
              : null;
      if (why) {
        row.note = legacy.note = why;
        row.aiNeeded = ask.length;
      } else {
        x.budget.left--;
        const askRows = all.filter((m) => ask.includes(m.markNo));
        const read = await geminiJson<SheetAnswer>({
          files: [{ mimeType: /pdf/i.test(got.mime) ? 'application/pdf' : got.mime, data: got.bytes, name: got.f.fileName }],
          prompt: sheetFeaturePrompt(label, askRows),
          schema: SHEET_FEATURE_SCHEMA,
          thinkingBudget: 0,
          maxOutputTokens: 65536,
          timeoutMs: 300_000,
          purpose: 'sheet_features',
          refTable: 'drawing_files',
          refId: fileId,
        }).catch((e: unknown) => {
          row.note = legacy.note = `AI read failed – ${(e as Error)?.message ?? e} (nothing recorded; read again next run)`.slice(0, 300);
          row.aiNeeded = ask.length;
          return null;
        });
        if (read) {
          res.aiReads++;
          row.aiRead = true;
          if (!(read.data?.marks ?? []).length) {
            // An empty answer is never cached as "still none" for every mark – read again next run.
            row.note = legacy.note = 'AI read returned no marks – nothing recorded (read again next run)';
            row.aiNeeded = ask.length;
          } else {
            cache = mergeFileCache(cache, read.data, ask);
            const capture = cache as unknown as Prisma.InputJsonValue;
            if (rec) await prisma.drawingAiExtract.update({ where: { id: rec.id }, data: { capture, model: read.model } }).catch(() => null);
            else await prisma.drawingAiExtract.create({ data: { sha256: key, fileName: got.f.fileName.slice(0, 255), s3Key: got.f.s3Key, mimeType: got.mime, model: read.model, capture, createdByName: user.name } }).catch(() => null);
          }
        }
      }
    }
    // Plan of the marks the cache covers (asked before or now); the rest stay to read.
    const coveredKeys = new Set(cache.asked);
    const plan = sheetAnswerToFeatures({ marks: cache.marks }, all.filter((m) => todoKeys.includes(m.markNo) && coveredKeys.has(m.markNo)));
    for (const mk of todoKeys.filter((k) => !coveredKeys.has(k))) res.marks.push({ markNo: mk, file: file.fileName, status: 'NOT_READ', holes: 0, note: row.note });
    if (!plan.length) continue;
    const merged = { sure: plan.filter((p) => e.sure.has(upper(p.markNo))), unsure: plan.filter((p) => !e.sure.has(upper(p.markNo))) };
    let meta = sheetFeatureMetaOf(file.meta);
    for (const [part, unsure] of [[merged.sure, false], [merged.unsure, true]] as const) {
      if (!part.length) continue;
      const mm = mergeSheetFeatureMeta(meta, part, { at, by: user.name, unsure });
      meta = mm.meta;
      row.found.push(...mm.found);
      row.none.push(...mm.none);
      row.toConfirm.push(...mm.toConfirm);
      for (const mk of mm.added) {
        const ent = meta.marks[mk];
        res.marks.push({ markNo: mk, file: file.fileName, status: !ent.features.length ? 'NONE' : ent.features.some((f) => f.toConfirm) ? 'TO_CONFIRM' : 'FOUND', holes: holeCount(ent.features), note: ent.missing });
        if (!x.apply && ent.features.length) res.pending.set(mk, ent.features);
        if (ent.missing) legacy.missing.push({ markNo: mk, why: ent.missing });
        legacy.saved += ent.features.length;
      }
    }
    if (!x.apply) continue;
    const before = sheetFeatureMetaOf(file.meta);
    if (Object.keys(meta.marks).length === Object.keys(before.marks).length) continue;
    const newMeta = { ...((file.meta ?? {}) as Record<string, unknown>), sheetFeatures: { ...meta, job: HOLES_CAPTURE_JOB, updatedAt: at, updatedBy: user.name } };
    await prisma.$transaction(async (tx) => {
      await tx.drawingFile.update({ where: { id: fileId }, data: { meta: JSON.parse(JSON.stringify(newMeta)) as Prisma.InputJsonValue } });
      await tx.editLog.create({
        data: {
          tableName: 'drawing_files',
          recordId: fileId,
          fieldName: 'meta.sheetFeatures',
          oldValue: Object.keys(before.marks).length ? `${Object.keys(before.marks).length} mark(s) recorded` : null,
          newValue: JSON.stringify({ job: HOLES_CAPTURE_JOB, file: file.fileName, added: Object.keys(meta.marks).filter((k) => !before.marks[k]), found: row.found, none: row.none, toConfirm: row.toConfirm, source: 'approved sheet (captured), AI read cached per file hash' }).slice(0, 5000),
          userId: user.id,
          userName: user.name,
        },
      });
    });
    file.meta = JSON.parse(JSON.stringify(newMeta)) as Prisma.JsonValue;
    for (const mk of Object.keys(meta.marks)) recorded.add(mk);
  }
}
