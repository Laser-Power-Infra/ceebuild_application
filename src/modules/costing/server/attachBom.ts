import 'server-only';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { getObject } from '@/lib/s3';
import { claudeJson, claudeRunSettings, type ClaudeFile } from '@/lib/ai/claudeRead';
import { RunBudget } from '@/lib/ai/runBudget';
import { sha256, withAiCache, type AiCacheStore } from '@/lib/accounts/aiCache';
import { attachmentKeys, attachmentName, attachBomLines, fabPartOf, ATTACH_BOM_SCHEMA, type AttachBomAnswer, type AttachBomItem } from '@/lib/costing/attachBom';
import { holdBomChecks, releaseBomChecks } from '@/modules/bomCheck/server/trigger';
import { createBomFromLines } from './itemBom';
import { saveCosting } from './compute';

/**
 * "Create BOM from attachments" (Minmoy 07-12-2026, CEE-000545): every docket attachment (enquiry mail PDF,
 * drawings, BOQ sheet) is read ONCE by AI together with the docket's lines; each line without a BOM gets a draft
 * BOM (structure / nuts & bolts / bought-out) with the files as reference, then a draft costing (price shown in
 * grey) and ONE BOM check for the batch. Prices are applied only through the normal check / approval.
 * Cost: one Claude call per set of files (per-run cap ai_run_max_usd), cached by content hash in drawing_ai_cache.
 */
const MAX_FILES = 8;
const MAX_BYTES = 14 * 1024 * 1024;
const PURPOSE = 'ATTACH_BOM';

const store: AiCacheStore<AttachBomAnswer> = {
  async get(purpose, hash) {
    const r = await prisma.drawingAiCache.findUnique({ where: { inputHash: `${purpose}:${hash}` } });
    return r ? { result: r.output as unknown as AttachBomAnswer, model: r.model } : null;
  },
  async put(purpose, hash, result, model) {
    const inputHash = `${purpose}:${hash}`;
    await prisma.drawingAiCache.upsert({ where: { inputHash }, create: { purpose, inputHash, output: result as object, model }, update: { output: result as object, model } });
  },
};

export interface AttachBomLineResult {
  itemId: number;
  name: string | null;
  bomId: number | null;
  kind: string | null;
  note: string;
}
export interface AttachBomResult {
  files: string[];
  cached: boolean;
  model: string | null;
  made: number;
  lines: AttachBomLineResult[];
  check: { runId: number | null; status: string } | null;
}

export async function bomFromAttachments(docketId: number, user: AuthUser, opts: { redo?: boolean; itemId?: number } = {}): Promise<AttachBomResult> {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId } });
  if (!docket?.docketNoQtnNo) throw new UserError('Docket not found.');
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: docket.docketNoQtnNo, mode: 'insensitive' } }, orderBy: { id: 'asc' } });
  if (!items.length) throw new UserError('This docket has no lines.');
  const withBom = new Set((await prisma.itemBom.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, select: { itemId: true } })).map((b) => b.itemId));
  const targets = items.filter((i) => (opts.itemId ? i.id === opts.itemId : true) && (opts.redo || !withBom.has(i.id)));
  if (!targets.length) throw new UserError(opts.itemId ? 'This line already has a BOM (use "redo" to make a new version).' : 'Every line already has a BOM. Use "redo" to make new versions.');

  // Files: PDFs / images go to the AI as they are; sheets as CSV text (fewer tokens).
  const keys = attachmentKeys(docket.attachments).slice(0, MAX_FILES);
  if (!keys.length) throw new UserError('The docket has no attachments. Attach the enquiry drawing / BOQ to the docket first.');
  const files: ClaudeFile[] = [];
  const sheets: string[] = [];
  const used: string[] = [];
  let bytes = 0;
  for (const k of keys) {
    const name = attachmentName(k);
    const o = await getObject(k).catch(() => null);
    if (!o) continue;
    const buf = Buffer.from(o.body);
    if (/\.(xlsx|xls|csv)$/i.test(name)) {
      const wb = XLSX.read(buf, { type: 'buffer' });
      const csv = wb.SheetNames.slice(0, 3).map((s) => `# ${name} / ${s}\n${XLSX.utils.sheet_to_csv(wb.Sheets[s]).slice(0, 20_000)}`).join('\n');
      sheets.push(csv);
      used.push(name);
      continue;
    }
    const mime = /\.pdf$/i.test(name) ? 'application/pdf' : /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : null;
    if (!mime || bytes + buf.length > MAX_BYTES) continue;
    bytes += buf.length;
    files.push({ mimeType: mime, data: buf, name });
    used.push(name);
  }
  if (!files.length && !sheets.length) throw new UserError('No readable attachment (PDF / image / Excel) on the docket.');

  const list = targets.map((i) => `#${i.id} | ${(i.itemNameParty ?? '').replace(/\s+/g, ' ').slice(0, 160)} | ${i.qty ?? ''} ${i.uom ?? ''}`).join('\n');
  const prompt = `Enquiry lines (id | description | quantity unit):\n${list}\n${sheets.length ? `\nSheets:\n${sheets.join('\n')}\n` : ''}
Using the attached enquiry documents and drawings (bill of materials tables, part details), give the BOM of EACH line above.
- kind: FAB (we fabricate it from steel sections – clamps, cleats, brackets, plates, channels, angles, eye bolts are ALWAYS FAB, never BOUGHT_OUT), NUTS_BOLTS, BOUGHT_OUT (danger plate, insulator, stay set, earthing, hardware fittings, barbed wire ...), or NONE (no information).
- FAB: the pieces for ONE unit of the line (one No. / one Set) – a line that is itself one piece (e.g. "channel ISMC 200x75, 900 mm") is one piece, qty 1. Do not put pieces of other lines in it.
- NUTS_BOLTS: one row per bolt size (section e.g. "M16x65"), totalKg for the WHOLE line quantity.
- BOUGHT_OUT: one row naming the item, qty per unit of the line.
- section exactly as on the drawing (ISMC 200x75x6.2, ISA 110x110x16, PL 200x12, RB 16). lengthMm in mm. kgPerM / unitWtKg only when printed.
- A plate part (yoke plate, gusset, base plate, cleat plate) shown only as a sketch: section = "PL <width>x<thickness>" of the rectangular blank it is cut from (overall size of the shape incl. the edge around the holes, e.g. holes 330 c/c dia 21.5 -> width ~ 385), lengthMm = the other blank side. Never give a plate as thickness only ("PL 16").
- drawingRef = drawing no. used; note = a short open point (e.g. drawing shows 3 per pole, enquiry 4). Never guess numbers: null when not shown.`;
  const hash = sha256([prompt, ...files.map((f) => sha256(f.data))].join('|'));
  // Claude only (Minmoy 11-12-2026: no Gemini / n8n for the BOM), inside the per-run cap.
  const st = await claudeRunSettings();
  const ai = await withAiCache(
    store,
    PURPOSE,
    hash,
    () =>
      claudeJson<AttachBomAnswer>({
        files,
        system: 'You read enquiry documents and drawings for a steel fabrication company (Ceebuild). Answer with ONE JSON object only, no other text. Never invent a value that is not in the documents.',
        prompt: `${prompt}\n\nAnswer with one JSON object following this schema (OpenAPI style; "nullable" fields may be null):\n${JSON.stringify(ATTACH_BOM_SCHEMA)}`,
        budget: new RunBudget(st.capUsd),
        model: st.model,
        purpose: 'costing_bom_extract',
        refTable: 'docker-party-name',
        refId: docketId,
        userName: user.name,
      }),
    (d) => (d?.items?.length ?? 0) > 0,
  );

  const lines: AttachBomLineResult[] = [];
  const made: number[] = [];
  holdBomChecks(docketId);
  let released = false;
  try {
    for (const it of targets) {
      let ans: AttachBomItem | null = ai.data.items?.find((x) => Number(x.itemId) === it.id) ?? null;
      // A steel part the documents do not detail (e.g. "stay clamps", CEE-000545) is made from the approved drawing
      // library (our standard piece) instead of an unpriced bought-out line.
      if (!ans || ans.kind !== 'FAB' || !(ans.rows ?? []).length) ans = (await libraryPart(it.id, it.itemNameParty)) ?? ans;
      const plan = attachBomLines(ans, it.qty, it.itemNameParty);
      const row: AttachBomLineResult = { itemId: it.id, name: it.itemNameParty, bomId: null, kind: ans?.kind ?? null, note: plan.note };
      if (plan.group) {
        try {
          const r = await createBomFromLines(
            it.id,
            { source: 'ENQUIRY_DRAWING', lines: [], groups: [plan.group], fileName: used.join(', ').slice(0, 255), s3Key: null, drawingRef: ans?.drawingRef ?? null, note: `From the docket attachments by AI (${used.length} file(s)) – check every line. ${plan.note}`.trim(), structureType: null },
            user,
          );
          row.bomId = r.id;
          made.push(r.id);
        } catch (e) {
          row.note = `BOM not made: ${(e as Error).message.slice(0, 200)}`;
        }
      }
      lines.push(row);
    }
    // Draft costings (twice: the shared-truck freight counts the other lines' saved costings).
    for (let pass = 0; pass < 2; pass++)
      for (const l of lines.filter((x) => x.bomId))
        await saveCosting(l.bomId!, { apply: false, note: 'BOM from attachments (draft)' }, user).catch((e) => {
          if (pass) l.note += ` Costing not saved: ${(e as Error).message.slice(0, 150)}`;
        });
  } finally {
    releaseBomChecks(docketId);
    released = true;
  }
  void released;
  let check: AttachBomResult['check'] = null;
  if (made.length) {
    const { runBomCheck } = await import('@/modules/bomCheck/server/run');
    const run = await runBomCheck(docketId, { trigger: 'BOM_CREATED', triggerDetail: `BOM from attachments: ${made.length} BOM(s) – ${used.join(', ')}`.slice(0, 500), byName: user.name, skipOffer: true });
    check = { runId: run.runId, status: run.status };
  }
  return { files: used, cached: ai.cached, model: ai.model ?? st.model, made: made.length, lines, check };
}

/** Standard piece of a steel part from the approved drawing library (description match), as an AI-style answer. */
async function libraryPart(itemId: number, lineName: string | null): Promise<AttachBomItem | null> {
  const part = fabPartOf(lineName);
  if (!part) return null;
  const l = await prisma.approvedDrawingLine.findFirst({
    where: { description: { contains: part.phrase, mode: 'insensitive' }, section: { not: null }, lengthMm: { not: null }, drawing: { status: 'APPROVED' } },
    include: { drawing: { select: { id: true, drawingNo: true } } },
    orderBy: { id: 'asc' },
  });
  if (!l) return null;
  const per = Number(l.qtyPerSet ?? 1) || 1;
  return {
    itemId,
    kind: 'FAB',
    drawingRef: `Library drawing #${l.drawing.id} ${l.drawing.drawingNo} mark ${l.markNo ?? ''}`.trim(),
    note: `Not detailed in the attachments: Ceebuild standard "${l.description}" (${l.section} x ${l.lengthMm} mm, ${per} per piece) x ${part.perUnit} per unit – confirm the size with the client.`,
    rows: [{ markNo: l.markNo, description: l.description, section: l.section, lengthMm: Number(l.lengthMm), qty: per * part.perUnit, kgPerM: l.kgPerM ? Number(l.kgPerM) : null, unitWtKg: null }],
  };
}
