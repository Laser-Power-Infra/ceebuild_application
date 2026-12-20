import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getObject } from '@/lib/s3';
import { geminiJson, geminiMimeOf, getGeminiModel } from '@/lib/gemini';
import { pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { compareReadings, tieBreak, readingPrompt, READING_SCHEMA, type CheckResult, type PartFeatures, type SheetReading } from '@/lib/drawingValidation/doubleCheck';

// Part drawing double check (Puja 21-12-2026): reader A = Gemini, reader B = Claude, each on the client's approved
// sheet only (cached by the AI guard: the same sheet + question is never paid twice). Rules in
// src/lib/drawingValidation/doubleCheck.ts decide; PASS validates the mark as "Auto – double check", anything else
// leaves it pending for Puja with the differences. Every run is a part_drawing_checks row; validation changes go to
// edit_logs.

export const DOUBLE_CHECK_BY = 'Auto – double check (two AI readers vs the approved drawing)';

async function approvedFile(orderId: number, drawingNo: string) {
  return prisma.drawingFile.findFirst({
    where: { kind: 'APPROVED', status: 'CURRENT', drawingNo: { equals: drawingNo, mode: 'insensitive' }, OR: [{ orderId }, { orderId: null }] },
    orderBy: [{ orderId: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    select: { id: true, s3Key: true, fileName: true, mimeType: true },
  });
}

async function tolMm(): Promise<number> {
  const date = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return pickRate(await allRates(), 'BOM_CHECK', 'LEN_TOL_MM', date, false)?.value ?? 2;
}

const SYSTEM = 'You read client-approved steel structure drawings for a fabrication company. Answer with ONE JSON object only.';

async function readA(file: { mimeType: string; data: Buffer; name: string }, prompt: string): Promise<{ r: SheetReading | null; model: string | null }> {
  try {
    const out = await geminiJson<SheetReading>({ files: [file], prompt, schema: READING_SCHEMA, model: getGeminiModel(), purpose: 'part_double_check', maxOutputTokens: 4096, timeoutMs: 120_000 });
    // geminiJson falls back to Claude when Gemini is down: then it is not an independent reading.
    if (!/claude/i.test(out.model)) return { r: out.data, model: out.model };
  } catch (e) {
    console.error('[double check A]', (e as Error).message);
  }
  // Gemini down / over its spend cap: reader A becomes a second, separate Claude read with ANOTHER model
  // (env CLAUDE_CHECK_MODEL_A, default claude-sonnet-5-5) – still two independent readings.
  return readClaude(file, prompt, null, process.env.CLAUDE_CHECK_MODEL_A?.trim() || 'claude-sonnet-5-5', ' (Gemini unavailable)');
}

async function readB(file: { mimeType: string; data: Buffer; name: string }, prompt: string, refId: number): Promise<{ r: SheetReading | null; model: string | null }> {
  return readClaude(file, prompt, refId, null, '');
}

async function readClaude(file: { mimeType: string; data: Buffer; name: string }, prompt: string, refId: number | null, modelOverride: string | null, tag: string): Promise<{ r: SheetReading | null; model: string | null }> {
  try {
    const { claudeJson, claudeConfigured, claudeRunSettings } = await import('@/lib/ai/claudeRead');
    if (!claudeConfigured()) return { r: null, model: null };
    const { RunBudget } = await import('@/lib/ai/runBudget');
    const st = await claudeRunSettings();
    const out = await claudeJson<SheetReading>({
      files: [file],
      system: SYSTEM,
      prompt: `${prompt}\n\nAnswer with one JSON object that follows this schema:\n${JSON.stringify(READING_SCHEMA)}`,
      budget: new RunBudget(st.capUsd),
      model: modelOverride ?? st.model,
      purpose: 'part_double_check',
      refTable: 'drawing_files',
      refId,
      effort: 'medium',
    });
    return { r: out.data, model: `${out.model}${tag}` };
  } catch (e) {
    console.error('[double check B]', (e as Error).message);
    return { r: null, model: null };
  }
}

/** Double check one uploaded part drawing (one or more marks) against its approved drawing. */
export async function runPartDoubleCheck(opts: { orderId: number; drawingFileId: number; basisDrawingNo: string; marks: string[]; features: PartFeatures; userName: string; userId: number | null }): Promise<CheckResult & { checkId: number }> {
  const appr = await approvedFile(opts.orderId, opts.basisDrawingNo);
  let res: CheckResult;
  let a: { r: SheetReading | null; model: string | null } = { r: null, model: null };
  let b: { r: SheetReading | null; model: string | null } = { r: null, model: null };
  let c: { r: SheetReading | null; model: string | null } = { r: null, model: null };
  if (!appr) {
    res = { result: 'NO_READ', diffs: [], summary: `Pending – approved drawing ${opts.basisDrawingNo} not uploaded for this order` };
  } else {
    const obj = await getObject(appr.s3Key);
    const mimeType = appr.mimeType || geminiMimeOf(appr.fileName) || 'application/pdf';
    if (!obj) res = { result: 'NO_READ', diffs: [], summary: 'Pending – approved drawing file could not be opened' };
    else {
      const file = { mimeType, data: Buffer.from(obj.body), name: appr.fileName };
      const prompt = readingPrompt(opts.features);
      [a, b] = await Promise.all([readA(file, prompt), readB(file, prompt, appr.id)]);
      const tol = await tolMm();
      res = compareReadings(opts.features, a.r, b.r, tol);
      if (res.result !== 'PASS') {
        c = await readClaude(file, prompt, appr.id, process.env.CLAUDE_TIEBREAK_MODEL?.trim() || 'claude-fable-5-2', ' (tie-break)');
        res = tieBreak(opts.features, res, c.r, tol);
      }
    }
  }
  const row = await prisma.partDrawingCheck.create({
    data: {
      orderId: opts.orderId,
      drawingFileId: opts.drawingFileId,
      approvedFileId: appr?.id ?? null,
      markNo: opts.marks.join(', '),
      features: opts.features as unknown as Prisma.InputJsonValue,
      readingA: a.r ? (a.r as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
      modelA: a.model,
      readingB: b.r ? (b.r as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
      modelB: b.model,
      readingC: c.r ? (c.r as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
      modelC: c.model,
      result: res.result,
      diffs: res.diffs as unknown as Prisma.InputJsonValue,
      summary: res.summary,
      createdByName: opts.userName,
    },
  });
  const file = await prisma.drawingFile.findUnique({ where: { id: opts.drawingFileId }, select: { drawingNo: true, revision: true } });
  const now = new Date();
  for (const mark of opts.marks) {
    const ref = `DF:${opts.drawingFileId}`;
    const has = await prisma.drawingValidation.findFirst({ where: { orderId: opts.orderId, unitKind: 'PART', deletedAt: null, markNo: mark, drawingRef: ref }, select: { id: true, status: true } });
    const pass = res.result === 'PASS';
    const data = pass
      ? { status: 'VALIDATED', validatedById: null, validatedByName: DOUBLE_CHECK_BY, validatedAt: now, remarks: `${res.summary} (check #${row.id})`, updatedAt: now }
      : { status: 'PENDING', remarks: `${res.summary}${res.diffs.length ? ': ' + res.diffs.map((d) => `${d.what} ours ${d.ours} / reader ${d.reader} ${d.found}`).join('; ') : ''} (check #${row.id})`.slice(0, 1000), updatedAt: now };
    const v = has
      ? await prisma.drawingValidation.update({ where: { id: has.id }, data })
      : await prisma.drawingValidation.create({ data: { orderId: opts.orderId, unitKind: 'PART', markNo: mark, drawingRef: ref, drawingNo: file?.drawingNo ?? null, revision: file?.revision ?? null, approvedDrawingNo: opts.basisDrawingNo, createdByName: opts.userName, ...data } });
    await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: v.id, fieldName: 'status', oldValue: has?.status ?? 'NONE', newValue: `${data.status} – ${pass ? DOUBLE_CHECK_BY : res.summary}`.slice(0, 500), userId: opts.userId, userName: opts.userName } });
  }
  return { ...res, summary: `${res.summary} [A: ${a.model ?? 'no reading'} · B: ${b.model ?? 'no reading'}${c.model ? ` · C: ${c.model}` : ''}]`, checkId: row.id };
}
