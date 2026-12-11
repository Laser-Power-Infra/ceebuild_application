import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getObject } from '@/lib/s3';
import { geminiMimeOf } from '@/lib/gemini';
import { claudeConfigured, claudeJson, claudeRunSettings, CLAUDE_MAX_FILE_BYTES, type ClaudeFile } from '@/lib/ai/claudeRead';
import { RunBudget } from '@/lib/ai/runBudget';
import { resolveDrawing } from '@/modules/drawingmap/server/files';
import { holdBomChecks, releaseBomChecks, requestBomCheck } from '@/modules/bomCheck/server/trigger';
import { addBomLine, loadItem, updateBomLine } from './itemBom';

/**
 * AI BOM set-up (Minmoy 11-12-2026: "use Claude, read and decide what BOM is required and configure all
 * things one by one"). Claude reads the drawing behind the BOM (approved library sheet or the enquiry
 * drawing) together with the enquiry line and the current BOM lines, and decides line by line:
 * keep / correct (mark, description, section, length, qty per set, category, scope) / add a missing line.
 * Every change goes through updateBomLine / addBomLine (edit_logs, BOM check re-runs once at the end).
 * Never: weights (kg/m comes from the section master), deleting lines (listed as open points), prices.
 * One Claude call, inside the per-run cap (ai_run_max_usd). DRAFT BOMs only.
 */

const CATS = ['STRUCTURE', 'NUTS_BOLTS', 'BOUGHT_OUT'] as const;
const SCOPES = ['IN_SCOPE', 'NOT_IN_SCOPE', 'BOUGHT_OUT', 'CLIENT_SUPPLY'] as const;
const FIELDS = ['category', 'scope', 'markNo', 'description', 'section', 'lengthMm', 'qtyPerSet'] as const;
type Field = (typeof FIELDS)[number];

interface AiLine {
  rowNo?: number | null;
  action?: string;
  markNo?: string | null;
  description?: string | null;
  section?: string | null;
  lengthMm?: number | null;
  qtyPerSet?: number | null;
  category?: string | null;
  scope?: string | null;
  reason?: string | null;
}
interface AiAnswer {
  summary?: string;
  drawingRead?: boolean;
  lines?: AiLine[];
  add?: AiLine[];
  openPoints?: string[];
}

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'One or two sentences: what the item is and what you changed.' },
    drawingRead: { type: 'boolean', description: 'true when a drawing was attached and you could read its members.' },
    lines: {
      type: 'array',
      description: 'One entry per CURRENT BOM row (by rowNo).',
      items: {
        type: 'object',
        properties: {
          rowNo: { type: 'integer' },
          action: { type: 'string', enum: ['KEEP', 'UPDATE', 'REMOVE?'] },
          markNo: { type: 'string', nullable: true },
          description: { type: 'string', nullable: true },
          section: { type: 'string', nullable: true },
          lengthMm: { type: 'number', nullable: true },
          qtyPerSet: { type: 'number', nullable: true },
          category: { type: 'string', enum: [...CATS], nullable: true },
          scope: { type: 'string', enum: [...SCOPES], nullable: true },
          reason: { type: 'string', nullable: true },
        },
        required: ['rowNo', 'action'],
      },
    },
    add: { type: 'array', description: 'Members on the drawing / required by the enquiry that the BOM is missing.', items: { type: 'object', properties: { markNo: { type: 'string', nullable: true }, description: { type: 'string', nullable: true }, section: { type: 'string', nullable: true }, lengthMm: { type: 'number', nullable: true }, qtyPerSet: { type: 'number', nullable: true }, category: { type: 'string', enum: [...CATS] }, scope: { type: 'string', enum: [...SCOPES] }, reason: { type: 'string' } }, required: ['category', 'scope', 'reason'] } },
    openPoints: { type: 'array', items: { type: 'string' }, description: 'What a person must confirm (finish, unit, missing dimensions, rows that look wrong but you did not change).' },
  },
  required: ['summary', 'lines', 'add', 'openPoints'],
};

const SYSTEM = `You are the BOM engineer of Ceebuild, a steel-structure fabrication and galvanising company (power distribution / transmission structures: cross arms, clamps, channels, angles, flats, rods, DTR fencing, nuts & bolts).
You decide the bill of materials (BOM) for ONE enquiry line, row by row, and answer with ONE JSON object only.
Rules:
- The drawing (when attached) is the authority for members, sections, lengths and quantities. The enquiry line says what the customer asks for (item, size, quantity, unit, finish).
- For each current row: KEEP when it is right; UPDATE with ONLY the fields that must change (give the corrected value; leave the other fields null); "REMOVE?" when the row should not be in the BOM (a person decides – it is not deleted).
- Add every member the drawing shows (or the enquiry requires) that the BOM is missing. Do not add a member twice.
- section as written on drawings: "ISMC 100x50", "ISA 50x50x6", "Flat 50x6", "PL 200x12", "RB 16". lengthMm in millimetres. qtyPerSet = quantity for ONE set / unit of the line.
- category: STRUCTURE (we fabricate it from steel – clamps, cleats, brackets, plates, channels, angles, eye bolts are ALWAYS STRUCTURE), NUTS_BOLTS (bolts, nuts, washers – size like M16x40 in section), BOUGHT_OUT (danger plate, insulator, stay set, barbed wire, hardware fittings).
- scope: IN_SCOPE (we supply), BOUGHT_OUT (we buy and supply), NOT_IN_SCOPE (shown on the drawing but not asked in this enquiry line), CLIENT_SUPPLY.
- Never guess a number: when a dimension or quantity is not on the drawing or in the enquiry, leave it null and write an open point.
- Never give weights (kg/m comes from the section master) or prices.
- Finish (black / painted / galvanised) and the unit of quote are decided by people: if the enquiry wording is unclear, write an open point.
- reason: short, e.g. "drawing shows 2 per set", "length 1500 per elevation".`;

export interface AiConfigureResult {
  bomId: number;
  model: string;
  costUsd: number;
  summary: string;
  drawing: string | null;
  changed: { rowNo: number; field: string; from: string; to: string; reason: string | null }[];
  added: { rowNo: number; section: string | null; reason: string | null }[];
  removeAsk: { rowNo: number; reason: string | null }[];
  skipped: string[];
  openPoints: string[];
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** The drawing file behind the BOM (approved library sheet, else the enquiry drawing kept on the BOM). */
async function drawingFile(bom: { source: string; drawingId: number | null; s3Key: string | null; fileName: string | null }): Promise<ClaudeFile | null> {
  let key: string | null = null;
  let name = '';
  if (bom.drawingId) {
    const d = await prisma.approvedDrawing.findUnique({ where: { id: bom.drawingId }, select: { drawingNo: true } });
    const hit = d ? await resolveDrawing(new URLSearchParams({ kind: 'APPROVED', no: d.drawingNo })).catch(() => null) : null;
    if (hit) [key, name] = [hit.s3Key, hit.fileName];
  }
  if (!key && bom.s3Key) [key, name] = [bom.s3Key, bom.fileName ?? 'enquiry drawing.pdf'];
  if (!key) return null;
  const obj = await getObject(key).catch(() => null);
  if (!obj) return null;
  const mime = geminiMimeOf(name) ?? (obj.contentType || 'application/pdf');
  if (!/^(application\/pdf|image\/(png|jpeg|gif|webp))$/.test(mime) || obj.body.length > CLAUDE_MAX_FILE_BYTES) return null;
  return { mimeType: mime, data: Buffer.from(obj.body), name };
}

export async function aiConfigureBom(bomId: number, user: AuthUser): Promise<AiConfigureResult> {
  if (!claudeConfigured()) throw new UserError('Claude is not configured on the server (CLAUDE_API_KEY).');
  const bom = await prisma.itemBom.findUnique({ where: { id: bomId }, include: { lines: { orderBy: { rowNo: 'asc' } }, groups: { orderBy: { seq: 'asc' } } } });
  if (!bom) throw new UserError('BOM not found.');
  if (bom.status !== 'DRAFT') throw new UserError('This BOM is confirmed. Reopen it to let the AI set it up again.');
  const { item, docket } = await loadItem(bom.itemId);
  const file = await drawingFile(bom);

  const enquiry = [
    `Item (party wording): ${item.itemNameParty ?? '–'}`,
    `Our item name: ${item.ourItemName ?? '–'}${item.size ? ` | size: ${item.size}` : ''}`,
    `Quantity: ${item.qty ?? '–'} ${item.uom ?? ''}${item.uomOfQtn ? ` | quoted per: ${item.uomOfQtn}` : ''}`,
    `Finish: ${item.finish ?? 'not specified'}${item.finishNote ? ` (${item.finishNote})` : ''}`,
    `Utility / state: ${docket?.utility ?? '–'} / ${docket?.state ?? '–'}${docket?.deliveryLocation ? ` (delivery ${docket.deliveryLocation})` : ''}`,
    `Structure type: ${bom.structureType ?? '–'}; BOM source: ${bom.source}${bom.drawingRef ? ` (${bom.drawingRef})` : ''}`,
  ].join('\n');
  const rows = bom.lines.map((l) => `${l.rowNo} | ${str(l.markNo)} | ${str(l.description)} | ${str(l.section)} | ${str(l.lengthMm)} | ${str(l.qtyPerSet)} | ${l.category} | ${l.scope}`).join('\n');
  const prompt = `Enquiry line:\n${enquiry}\n\nCurrent BOM rows (rowNo | mark | description | section | length mm | qty per set | category | scope):\n${rows || '(no rows yet)'}\n\n${file ? `The drawing "${file.name}" is attached: read every view, the BOM table and the GTP.` : 'No drawing file is available: judge from the enquiry line and the rows only, and say so in an open point.'}\nDecide the BOM row by row. Answer with one JSON object following this schema:\n${JSON.stringify(SCHEMA)}`;

  const st = await claudeRunSettings();
  const ai = await claudeJson<AiAnswer>({ files: file ? [file] : [], system: SYSTEM, prompt, budget: new RunBudget(st.capUsd), model: st.model, effort: 'medium', purpose: 'bom_ai_configure', refTable: 'item_boms', refId: bomId, userName: user.name });
  const ans = ai.data ?? {};

  // Changes are logged under the user who asked, marked as the AI's.
  const who: AuthUser = { ...user, name: `${user.name} (AI – Claude)` };
  const out: AiConfigureResult = { bomId, model: ai.model, costUsd: ai.costUsd, summary: str(ans.summary).slice(0, 600), drawing: file?.name ?? null, changed: [], added: [], removeAsk: [], skipped: [], openPoints: (ans.openPoints ?? []).map((p) => str(p).slice(0, 300)).filter(Boolean).slice(0, 20) };
  const docketId = bom.docketId;
  if (docketId) holdBomChecks(docketId);
  try {
    const apply = async (lineId: number, rowNo: number, f: Field, cur: unknown, v: unknown, reason: string | null) => {
      if (v === null || v === undefined || str(v).trim() === '') return;
      if (f === 'category' && !(CATS as readonly string[]).includes(str(v))) return;
      if (f === 'scope' && !(SCOPES as readonly string[]).includes(str(v))) return;
      const to = f === 'lengthMm' ? String(Math.round(Number(v))) : str(v).trim();
      if ((f === 'lengthMm' || f === 'qtyPerSet') && !(Number(to) >= 0)) return;
      const from = cur === null || cur === undefined ? '' : String(cur);
      if (from === to || (f === 'qtyPerSet' && from !== '' && Number(from) === Number(to))) return;
      try {
        await updateBomLine(lineId, f, to, who);
        out.changed.push({ rowNo, field: f, from, to, reason });
      } catch (e) {
        out.skipped.push(`row ${rowNo} ${f} = ${to}: ${(e as Error).message}`.slice(0, 300));
      }
    };
    for (const a of ans.lines ?? []) {
      const l = bom.lines.find((x) => x.rowNo === Number(a.rowNo));
      if (!l) continue;
      const act = str(a.action).toUpperCase();
      if (act.startsWith('REMOVE')) {
        out.removeAsk.push({ rowNo: l.rowNo, reason: a.reason ?? null });
        continue;
      }
      if (act !== 'UPDATE') continue;
      const cur: Record<Field, unknown> = { category: l.category, scope: l.scope, markNo: l.markNo, description: l.description, section: l.section, lengthMm: l.lengthMm, qtyPerSet: l.qtyPerSet?.toNumber() ?? null };
      // Category first: the section key and N&B / bought-out rate key follow the category.
      for (const f of FIELDS) await apply(l.id, l.rowNo, f, cur[f], a[f], a.reason ?? null);
    }
    for (const a of (ans.add ?? []).slice(0, 40)) {
      if (!a.section && !a.description) continue;
      const created = await addBomLine(bomId, bom.groups.length === 1 ? bom.groups[0].id : null, who);
      const row = await prisma.itemBomLine.findUnique({ where: { id: created.id }, select: { rowNo: true } });
      const rowNo = row?.rowNo ?? 0;
      for (const f of FIELDS) await apply(created.id, rowNo, f, f === 'category' ? 'STRUCTURE' : f === 'scope' ? 'IN_SCOPE' : null, a[f], a.reason ?? null);
      out.added.push({ rowNo, section: a.section ?? null, reason: a.reason ?? null });
    }
    // The AI's summary and open points stay on the BOM (note shown on the BOM card), logged.
    const note = [`AI set-up (Claude, ${new Date().toISOString().slice(0, 10)}): ${out.summary}`, ...out.openPoints.map((p) => `• ${p}`), ...out.removeAsk.map((r) => `• Row ${r.rowNo}: AI suggests removing${r.reason ? ` – ${r.reason}` : ''} (decide by hand)`)].join('\n').slice(0, 1000);
    await prisma.$transaction(async (tx) => {
      await tx.itemBom.update({ where: { id: bomId }, data: { extractNote: note } });
      await tx.editLog.create({ data: { tableName: 'item_boms', recordId: bomId, fieldName: 'AI_CONFIGURE', oldValue: bom.extractNote ?? '', newValue: JSON.stringify({ model: out.model, costUsd: out.costUsd, drawing: out.drawing, changed: out.changed.length, added: out.added.length, removeAsk: out.removeAsk.length }), ...auditUser(who) } });
    });
  } finally {
    if (docketId) releaseBomChecks(docketId);
  }
  requestBomCheck({ bomId }, 'BOM_CHANGED', `AI set-up: ${out.changed.length} change(s), ${out.added.length} line(s) added`, user);
  return out;
}
