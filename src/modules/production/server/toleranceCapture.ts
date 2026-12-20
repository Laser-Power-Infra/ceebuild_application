// Drawing tolerances for every mark (Puja 21-12-2026 "update kro sbko", rule 291): each live order's marks get their
// length tolerance read from their OWN approved drawing sheet – one AI read per sheet, cached per file hash
// (drawing_ai_extracts "tolread1:<sha>"), rules in src/lib/planning/toleranceRead.ts. Rows are written to
// mark_drawing_tolerances with source AUTO_DRAWING (CONFIRMED / TO_CONFIRM / NONE + the text read); a row an Admin
// entered (MANUAL) is never overwritten. Runs daily before the 6 am cutting review (job tolerance-capture) and, for the
// marks on the day's cards, inside the review itself. Every write in edit_logs.
import 'server-only';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { geminiJson } from '@/lib/gemini';
import { numSetting } from '@/lib/orderExec/settings';
import { markToleranceFromAnswer, TOLERANCE_SCHEMA, tolerancePrompt, type ToleranceAnswer } from '@/lib/planning/toleranceRead';

const sql = Prisma.sql;
const BY = 'Auto – tolerance from approved drawing (rule 291)';
const CACHE_KEY = (hash: string) => `tolread1:${hash}`;
const up = (s: string) => String(s ?? '').trim().toUpperCase();

export interface TolItem {
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number | null;
  drawingNo: string;
  revision: string | null;
  /** The approved sheet (drawing_files id). */
  fileId: number | null;
}

export interface TolCaptureResult {
  marks: number;
  written: number;
  confirmed: number;
  toConfirm: number;
  none: number;
  noSheet: number;
  manualKept: number;
  reads: number;
  notes: string[];
}

async function tableReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('public.mark_drawing_tolerances') IS NOT NULL AS ok`).catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

/** Read (or take from cache) the tolerance answer of one approved sheet. */
async function sheetAnswer(fileId: number, drawingNo: string, marks: { markNo: string; lengthMm: number | null }[], allowRead: boolean): Promise<{ ans: ToleranceAnswer | null; read: boolean; note: string | null }> {
  const f = await prisma.drawingFile.findUnique({ where: { id: fileId }, select: { id: true, fileName: true, s3Key: true, mimeType: true } }).catch(() => null);
  if (!f?.s3Key) return { ans: null, read: false, note: `sheet #${fileId}: file not in storage` };
  const { getObject } = await import('@/lib/s3');
  const obj = await getObject(f.s3Key).catch(() => null);
  if (!obj) return { ans: null, read: false, note: `sheet ${f.fileName}: file not found in storage` };
  const bytes = Buffer.from(obj.body);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const cached = await prisma.drawingAiExtract.findUnique({ where: { sha256: CACHE_KEY(hash) }, select: { capture: true } });
  if (cached?.capture) return { ans: cached.capture as unknown as ToleranceAnswer, read: false, note: null };
  if (!allowRead) return { ans: null, read: false, note: `sheet ${f.fileName}: read limit of this run reached – next run` };
  const mime = String(f.mimeType || '') || (/\.jpe?g$/i.test(f.fileName) ? 'image/jpeg' : /\.png$/i.test(f.fileName) ? 'image/png' : 'application/pdf');
  const got = await geminiJson<ToleranceAnswer>({
    files: [{ mimeType: mime, data: bytes, name: f.fileName }],
    prompt: tolerancePrompt(drawingNo, marks),
    schema: TOLERANCE_SCHEMA,
    thinkingBudget: 0,
    maxOutputTokens: 4096,
    timeoutMs: 180_000,
    purpose: 'drawing_tolerance_read',
    refTable: 'drawing_files',
    refId: f.id,
  }).catch((e) => ({ error: (e as Error).message }));
  if ('error' in got) return { ans: null, read: true, note: `sheet ${f.fileName}: AI could not read it – ${got.error.slice(0, 160)}` };
  await prisma.drawingAiExtract.create({ data: { sha256: CACHE_KEY(hash), fileName: f.fileName.slice(0, 255), s3Key: f.s3Key, mimeType: mime, model: got.model, capture: got.data as unknown as Prisma.InputJsonValue, createdByName: BY } }).catch(() => null);
  return { ans: got.data, read: true, note: null };
}

/** Tolerance rows for the given marks (only marks without a MANUAL row). */
export async function captureTolerances(items: TolItem[], opts: { maxReads?: number } = {}): Promise<TolCaptureResult> {
  const res: TolCaptureResult = { marks: items.length, written: 0, confirmed: 0, toConfirm: 0, none: 0, noSheet: 0, manualKept: 0, reads: 0, notes: [] };
  if (!items.length || !(await tableReady())) return res;
  const maxReads = opts.maxReads ?? Math.max(0, Math.floor(numSetting(await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({})), 'TOL_CAPTURE_MAX_READS')));
  const orderIds = [...new Set(items.map((i) => i.orderId))];
  const existing = await prisma.$queryRaw<{ order_id: number; mark_no: string; source: string | null; drawing_no: string; drawing_rev: string | null }[]>(
    sql`SELECT order_id, mark_no, source, drawing_no, drawing_rev FROM mark_drawing_tolerances WHERE order_id IN (${Prisma.join(orderIds)})`,
  );
  const ex = new Map(existing.map((r) => [`${r.order_id}|${up(r.mark_no)}`, r]));
  const bySheet = new Map<number, TolItem[]>();
  for (const it of items) {
    const e = ex.get(`${it.orderId}|${up(it.markNo)}`);
    if (e && String(e.source ?? 'MANUAL') === 'MANUAL') {
      res.manualKept++;
      continue;
    }
    if (!it.fileId) {
      res.noSheet++;
      continue;
    }
    // Already read from this drawing + revision: nothing new to read.
    if (e && up(e.drawing_no) === up(it.drawingNo) && up(e.drawing_rev ?? '') === up(it.revision ?? '')) continue;
    bySheet.set(it.fileId, [...(bySheet.get(it.fileId) ?? []), it]);
  }
  for (const [fileId, list] of bySheet) {
    const marks = [...new Map(list.map((l) => [up(l.markNo), { markNo: l.markNo, lengthMm: l.lengthMm }])).values()];
    const a = await sheetAnswer(fileId, list[0].drawingNo, marks, res.reads < maxReads);
    if (a.read) res.reads++;
    if (a.note) res.notes.push(a.note);
    if (!a.ans) continue;
    for (const it of list) {
      const t = markToleranceFromAnswer(a.ans, it.markNo, it.drawingNo, it.revision);
      if (!t) continue;
      const rows = await prisma.$queryRaw<{ id: number }[]>(sql`
        INSERT INTO mark_drawing_tolerances (order_id, mark_no, tol_type, plus_value, minus_value, drawing_no, drawing_rev, read_from, applies_to_length, status, source, note, entered_by_name, confirmed_by_name, confirmed_at, updated_at)
        VALUES (${it.orderId}, ${it.markNo}, ${t.type}, ${t.plus}, ${t.minus}, ${t.drawingNo}, ${t.revision}, ${t.readFrom}, ${t.appliesToLength}, ${t.status}, 'AUTO_DRAWING', ${t.note.slice(0, 300)}, ${BY},
                ${t.status === 'CONFIRMED' ? BY : null}, ${t.status === 'CONFIRMED' ? new Date() : null}, now())
        ON CONFLICT (order_id, upper(btrim(mark_no))) DO UPDATE SET tol_type = EXCLUDED.tol_type, plus_value = EXCLUDED.plus_value, minus_value = EXCLUDED.minus_value,
          drawing_no = EXCLUDED.drawing_no, drawing_rev = EXCLUDED.drawing_rev, read_from = EXCLUDED.read_from, applies_to_length = EXCLUDED.applies_to_length,
          status = EXCLUDED.status, source = 'AUTO_DRAWING', note = EXCLUDED.note, entered_by_name = EXCLUDED.entered_by_name,
          confirmed_by_name = EXCLUDED.confirmed_by_name, confirmed_at = EXCLUDED.confirmed_at, updated_at = now()
        WHERE coalesce(mark_drawing_tolerances.source, 'MANUAL') <> 'MANUAL'
        RETURNING id`);
      const id = rows[0]?.id;
      if (!id) {
        res.manualKept++;
        continue;
      }
      res.written++;
      if (t.status === 'CONFIRMED') res.confirmed++;
      else if (t.status === 'TO_CONFIRM') res.toConfirm++;
      else res.none++;
      const text = `${t.status} ${t.type === 'PCT' ? `+${t.plus}/-${t.minus} %` : `+${t.plus}/-${t.minus} mm`} ${t.drawingNo}${t.revision ? ` rev ${t.revision}` : ''} (${t.readFrom}${t.appliesToLength ? '' : ', not on overall length'})`;
      await prisma.editLog.create({ data: { tableName: 'mark_drawing_tolerances', recordId: id, fieldName: 'tolerance (auto, rule 291)', oldValue: ex.has(`${it.orderId}|${up(it.markNo)}`) ? 'earlier auto read' : 'NONE (New Record)', newValue: `${it.poNumber} ${it.markNo}: ${text} – ${t.note}`.slice(0, 4000), userName: BY } });
    }
  }
  return res;
}

/** Every mark of the live orders (orders with an open / draft RM indent, not cancelled) with its approved sheet. */
export async function liveOrderTolItems(): Promise<TolItem[]> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null, rmIndents: { some: { status: { in: ['DRAFT', 'ISSUED'] } } } }, select: { id: true, poNumber: true }, orderBy: { id: 'asc' } });
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const out: TolItem[] = [];
  for (const o of orders) {
    const m = await loadMapping(o.id, { sync: false }).catch(() => null);
    if (!m) continue;
    for (const r of m.rows) {
      if (r.boughtOut || !r.approved) continue;
      out.push({ orderId: o.id, poNumber: o.poNumber, markNo: r.markNo, lengthMm: r.lengthMm ?? null, drawingNo: r.approved.drawingNo, revision: r.approved.revision ?? null, fileId: r.approved.file?.id ?? null });
    }
  }
  return out;
}

/** Daily job tolerance-capture (05:30 Mon–Sat): all live orders' marks. */
export async function runToleranceCaptureJob(): Promise<string> {
  const items = await liveOrderTolItems();
  const r = await captureTolerances(items);
  return `Drawing tolerances: ${r.marks} mark(s) checked, ${r.written} written (${r.confirmed} confirmed, ${r.toConfirm} to confirm, ${r.none} no tolerance on the drawing), ${r.noSheet} without an approved sheet, ${r.manualKept} entered by hand kept, ${r.reads} sheet(s) read${r.notes.length ? ` · ${r.notes.slice(0, 5).join(' · ')}` : ''}`;
}
