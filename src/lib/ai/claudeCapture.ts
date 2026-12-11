import 'server-only';
import { claudeJson, claudeRunSettings, CLAUDE_MAX_FILE_BYTES, CLAUDE_MAX_PAGES } from '@/lib/ai/claudeRead';
import { RunBudget } from '@/lib/ai/runBudget';
import { splitPdf } from '@/lib/ai/pdfSplit';
import { CAPTURE_PROMPT, CAPTURE_SCHEMA, mergeCaptures, normaliseCapture } from '@/lib/drawingCapture/capture';
import type { CaptureResult } from '@/lib/drawingCapture/types';

/**
 * Drawing / GTP reading by Claude only (Minmoy 11-12-2026: "use Claude AI, not n8n" for every BOM step).
 * A large PDF is read in page parts and merged; the whole read stays under the per-run cap
 * (AI guard ai_run_max_usd, default USD 1). Used by the drawing capture and the BOM check (C4).
 */
export async function claudeCapture(
  file: { bytes: Buffer; mimeType: string; name: string },
  o: { purpose: string; refTable?: string | null; refId?: number | null; userName?: string | null; budget?: RunBudget },
): Promise<{ capture: CaptureResult; model: string; note: string }> {
  const st = await claudeRunSettings();
  const budget = o.budget ?? new RunBudget(st.capUsd);
  const chunks = file.mimeType === 'application/pdf' ? await splitPdf(file.bytes, CLAUDE_MAX_FILE_BYTES, CLAUDE_MAX_PAGES) : [{ data: file.bytes, firstPage: 1, pages: 1 }];
  const total = chunks.at(-1)!.firstPage + chunks.at(-1)!.pages - 1;
  const parts: { capture: CaptureResult; firstPage: number }[] = [];
  let model = st.model;
  for (const c of chunks) {
    const res = await claudeJson<unknown>({
      files: [{ mimeType: file.mimeType, data: c.data, name: file.name }],
      system: 'You read approved steel-structure drawings and GTPs for a fabrication shop (Ceebuild). Answer with ONE JSON object only, no other text. Never invent a value that is not on the drawing.',
      prompt: `${CAPTURE_PROMPT}${chunks.length > 1 ? `\n\nThis is pages ${c.firstPage}-${c.firstPage + c.pages - 1} of a ${total}-page document: give page numbers counted within THIS part (1 = page ${c.firstPage}).` : ''}\n\nAnswer with one JSON object following this schema (OpenAPI style; "nullable" fields may be null):\n${JSON.stringify(CAPTURE_SCHEMA)}`,
      budget,
      model: st.model,
      purpose: o.purpose,
      refTable: o.refTable ?? null,
      refId: o.refId ?? null,
      userName: o.userName ?? null,
    });
    model = res.model;
    parts.push({ capture: normaliseCapture(res.data), firstPage: c.firstPage });
  }
  return { capture: mergeCaptures(parts), model: `${model}${chunks.length > 1 ? ` (${chunks.length} parts)` : ''}`, note: budget.summary() };
}
