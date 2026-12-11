import 'server-only';
import { UserError } from '@/lib/actionResult';
import { getGroqApiKey, groqChat } from '@/lib/groqHelper';
import { autoMapHeaders, findHeaderRow, parsePieces } from '@/lib/bom/parse';
import { cleanLines, parseAiLines, type BomLineDraft } from '@/lib/costing/drawings';
import { parseMixedBom, type MixedGroup } from '@/lib/costing/mixedBom';
import { readWorkbook, sheetCells } from '@/modules/bom/server/workbook';

// Piece list out of an enquiry drawing / BOM. Spreadsheets are read by the column rules of the
// order BOM import (no AI needed). PDFs: the browser extracts the text (pdf.js) - or, for a scanned
// PDF, renders page images - and the AI turns that into lines. The user always checks the result.

export interface ExtractResult {
  lines: BomLineDraft[];
  note: string;
  /** Mixed BOM: several structures, each with its own set count (lines is then all lines). */
  groups?: MixedGroup[];
  sites?: string[];
}

/** xlsx/csv -> lines, via the same header detection as the client BOM import. */
export function extractFromSheet(buffer: Buffer): ExtractResult {
  const wb = readWorkbook(buffer);
  // A multi-structure BOM (structure rows with set counts, e.g. SBPDCL RDSS) is read first.
  for (const name of wb.SheetNames) {
    const mixed = parseMixedBom(sheetCells(wb, name).cells);
    if (mixed && mixed.groups.length > 0) {
      return { lines: mixed.groups.flatMap((g) => g.lines), groups: mixed.groups, sites: mixed.sites, note: `Sheet "${name}". ${mixed.note}` };
    }
  }
  for (const name of wb.SheetNames) {
    const { cells } = sheetCells(wb, name);
    const headerRow = findHeaderRow(cells);
    const headers = (cells[headerRow] ?? []).map((c) => String(c ?? '').trim());
    const map = autoMapHeaders(headers);
    if (!map.section && !map.description) continue;
    const pieces = parsePieces(cells, headerRow, map);
    const lines = cleanLines(
      pieces.map((p) => ({
        markNo: p.markNo,
        description: p.description,
        section: p.section,
        lengthMm: p.lengthMm,
        qtyPerSet: p.qtyPerSet ?? p.totalQty,
        kgPerM: p.kgPerM,
        unitWtKg: p.unitWtKg,
      })),
    );
    if (lines.length) {
      const mapped = Object.entries(map).map(([f, h]) => `${f}=“${h}”`).join(', ');
      return { lines, note: `Read sheet "${name}", header row ${headerRow + 1} (${mapped}). Qty is taken as qty per set${map.qtyPerSet ? '' : ' (from the Total qty column – check it is per set)'}.` };
    }
  }
  throw new UserError('No piece list found in the workbook (need Section or Description columns).');
}

const SYSTEM = `You read steel-structure fabrication drawings and BOM tables (power transmission / distribution structures: cross arms, clamps, channels, angles, flats, rods, nuts & bolts).
Return ONLY JSON: {"lines":[{"markNo":string|null,"description":string|null,"section":string|null,"lengthMm":number|null,"qtyPerSet":number|null,"kgPerM":number|null,"unitWtKg":number|null,"category":"STRUCTURE"|"NUTS_BOLTS"|"BOUGHT_OUT"}]}
Rules:
- One line per row of the bill of materials / piece list. Do not invent rows. Skip total rows.
- section: as written, e.g. "ISMC 100x50", "ISA 50x50x6", "Flat 50x6", "Rod 16 dia".
- lengthMm in millimetres (convert metres). qtyPerSet = quantity for ONE set/structure.
- Nuts, bolts, washers -> category NUTS_BOLTS and put the size (e.g. M16x40) in section.
- Danger board, stay set, eye bolt, insulator and similar purchased items -> BOUGHT_OUT.
- Use null when a value is not on the drawing. Never guess numbers.
- If the drawing has NO bill of materials table (e.g. a GTP / design drawing of fencing or a structure), take off the
  members from the drawing views and the GTP particulars instead: one line per member type (posts, belting flats, gate
  frame, bars, mesh, clamps, bolts) with its section, the length from the dimensions shown (sum the stacked dimensions;
  null if not dimensioned) and the qty per set counted from the views. Return an empty list only if no steel member is shown.`;

const TEXT_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];
const VISION_MODELS = ['meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct'];

/**
 * 11-12-2026 ("AI extraction failed" – Groq down): Claude reads first, inside the USD per-run cap
 * (src/lib/ai/runBudget.ts); Groq only when Claude is not configured or fails.
 */
/** The AI's own reason when it returns no lines (shown to the user instead of a bare "no piece list"). */
let lastAiNote: string | null = null;

const TAKEOFF = `
IMPORTANT – this screen needs a take-off even when the drawing has no BOM table:
- Look at every view (plan, elevation, sections, details) and the GTP / particulars table on the page images.
- List each steel member type you can see (post / pillar / column, belting / tie flats, gate frame and infill bars,
  mesh panel, clamps / cleats, base plates, bolts & nuts) with its section from the GTP or the view callouts.
- lengthMm from the dimensions on the views (add stacked dimensions); qtyPerSet by counting in the plan / elevation.
  Only these two may be null when really not shown – the line is still listed.
- Add "note": one sentence on what the drawing is and anything you could not read.
Answer: {"lines":[...],"note":"..."}`;

async function claudeFirst(text: string | null, images: string[], fileName: string): Promise<string | null> {
  lastAiNote = null;
  const { claudeConfigured, claudeJson, claudeRunSettings } = await import('@/lib/ai/claudeRead');
  if (!claudeConfigured()) return null;
  const { RunBudget } = await import('@/lib/ai/runBudget');
  const st = await claudeRunSettings();
  try {
    const files = images.map((u, i) => {
      const m = /^data:(image\/(?:png|jpeg));base64,(.*)$/.exec(u)!;
      return { mimeType: m[1], data: Buffer.from(m[2], 'base64'), name: `${fileName} page ${i + 1}` };
    });
    const r = await claudeJson<unknown>({
      files,
      system: SYSTEM + TAKEOFF,
      prompt: `${text ? `Drawing file: ${fileName}\nText extracted from the drawing (layout may be broken; rows of the BOM table are usually on one line):\n\n${text}\n\n` : ''}Read the bill of materials / piece list of this drawing (${fileName})${files.length ? ' – the page images are attached' : ''}. Answer with the JSON only.`,
      budget: new RunBudget(st.capUsd),
      model: st.model,
      purpose: 'costing_bom_extract',
      effort: 'medium',
    });
    const d = r.data as { lines?: unknown[]; note?: unknown };
    lastAiNote = typeof d?.note === 'string' ? d.note.slice(0, 400) : null;
    return JSON.stringify(r.data);
  } catch (e) {
    console.warn(`[costing] Claude extraction failed: ${(e as Error).message?.slice(0, 300)}`);
    if (e instanceof UserError && /per-run limit|cut off/.test(e.message)) throw e;
    return null;
  }
}

async function groq(models: string[], user: unknown): Promise<string> {
  const key = getGroqApiKey();
  if (!key) throw new UserError('AI is not configured (CLAUDE_API_KEY / GROQ_API_KEY missing on the server). Upload the BOM as xlsx or enter the lines.');
  const r = await groqChat({ purpose: 'costing_bom_extract', models, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], temperature: 0, maxTokens: 6000, timeoutMs: 90_000 });
  if (r.ok) return r.text;
  console.warn(`[costing] Groq failed: ${r.error.slice(0, 300)}`);
  throw new UserError('AI extraction failed. Upload the BOM as xlsx, or pick an approved drawing, or enter the lines.');
}

const MAX_TEXT = 60_000;

/** Drawing text (from pdf.js in the browser) and/or page images (data URLs) -> lines. */
export async function extractWithAi(input: { text?: string; images?: string[]; fileName?: string }): Promise<ExtractResult> {
  const text = String(input.text ?? '').slice(0, MAX_TEXT);
  const images = (input.images ?? []).filter((s) => typeof s === 'string' && /^data:image\/(png|jpeg);base64,/.test(s)).slice(0, 3);
  if (images.some((s) => s.length > 4_500_000)) throw new UserError('Page image too large.');
  let reply: string;
  let how: string;
  const fileName = input.fileName ?? 'drawing';
  const hasText = text.replace(/\s/g, '').length >= 40;
  const viaClaude = hasText || images.length ? await claudeFirst(hasText ? text : null, images, fileName) : null;
  if (viaClaude) {
    reply = viaClaude;
    how = `from ${[hasText ? 'the PDF text' : null, images.length ? `${images.length} page image(s)` : null].filter(Boolean).join(' + ')} (Claude)`;
  } else if (hasText) {
    reply = await groq(TEXT_MODELS, `Drawing file: ${input.fileName ?? 'drawing'}\nText extracted from the drawing (layout may be broken; rows of the BOM table are usually on one line):\n\n${text}`);
    how = 'from the PDF text';
  } else if (images.length) {
    reply = await groq(VISION_MODELS, [
      { type: 'text', text: `Read the bill of materials / piece list on this drawing (${input.fileName ?? 'drawing'}).` },
      ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
    ]);
    how = `from ${images.length} page image(s) (scanned drawing)`;
  } else throw new UserError('The PDF has no readable text or images.');
  const lines = cleanLines(parseAiLines(reply));
  if (lines.length === 0) throw new UserError(`The AI found no piece list on this drawing${lastAiNote ? ` (AI: ${lastAiNote})` : ''}. Upload the BOM as xlsx, or pick an approved drawing, or enter the lines.`);
  return { lines, note: `Extracted by AI ${how}: ${lines.length} line(s). Check every line against the drawing before confirming.` };
}
