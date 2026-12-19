import 'server-only';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { generatedDrawingPdf } from '@/modules/drawingCapture/server/service';
import { generatedPartPagePdf, itemPartDrawings, stampGeneratedDrawing, type ItemPartDrawing } from './service';

// Validation PDF of one item (user 04-12-2026): every part drawing of the item in ONE file, either one drawing per page
// or 5 per A3 landscape page (5-in-1, each labelled with part code / mark), to be scrolled next to the item's approved
// drawing. Production cards keep a separate print per part drawing – this file is only for validation.

const MM = 72 / 25.4;

/** One-page PDF bytes of a part drawing (generated → rendered with the factory stamp; stored file → its page). */
export async function partPage(p: ItemPartDrawing): Promise<{ doc: PDFDocument; index: number } | null> {
  if (!p.current) return null;
  if (p.current.kind === 'GD') {
    const { bytes } = await generatedDrawingPdf(p.current.id);
    const stamped = await stampGeneratedDrawing(p.current.id, bytes).catch(() => bytes);
    return { doc: await PDFDocument.load(stamped), index: 0 };
  }
  // Generated part drawing file: the mark's page re-drawn one part per page (Puja 05-12-2026), stamped.
  const one = await generatedPartPagePdf(p.current.id, p.current.page, p.mark).catch(() => null);
  if (one) return { doc: await PDFDocument.load(one), index: 0 };
  const f = await prisma.drawingFile.findUnique({ where: { id: p.current.id }, select: { s3Key: true } });
  if (!f?.s3Key) return null;
  const { getObject } = await import('@/lib/s3');
  const obj = await getObject(f.s3Key);
  if (!obj) return null;
  const doc = await PDFDocument.load(obj.body, { ignoreEncryption: true });
  return { doc, index: Math.min(Math.max(0, p.current.page ?? 0), doc.getPageCount() - 1) };
}

export async function itemPartDrawingsPdf(orderId: number, itemKey: string, perPage: 1 | 5): Promise<{ bytes: Uint8Array; fileName: string; missing: string[] }> {
  const item = await itemPartDrawings(orderId, itemKey);
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  out.setTitle(`Part drawings – ${item.itemLabel}`);
  const missing: string[] = [];
  const pages: { label: string; src: { doc: PDFDocument; index: number } }[] = [];
  for (const p of item.parts) {
    const src = await partPage(p).catch(() => null);
    if (!src) {
      missing.push(p.mark);
      continue;
    }
    pages.push({ label: `${p.partCode ? `${p.partCode} · ` : ''}mark ${p.mark}${p.qty ? ` · qty ${p.qty}` : ''}`, src });
  }
  if (!pages.length) throw new UserError('No part drawing generated for this item yet.');
  if (perPage === 1) {
    for (const pg of pages) {
      const [copy] = await out.copyPages(pg.src.doc, [pg.src.index]);
      out.addPage(copy);
    }
  } else {
    // A3 landscape, 3 × 2 grid: 5 drawings + an index cell (or a 6th drawing slot left for the index).
    const W = 420 * MM;
    const H = 297 * MM;
    const margin = 8 * MM;
    const cols = 3;
    const rows = 2;
    const cw = (W - margin * 2) / cols;
    const ch = (H - margin * 2 - 10 * MM) / rows;
    for (let i = 0; i < pages.length; i += 5) {
      const page = out.addPage([W, H]);
      page.drawText(`${item.itemLabel} – part drawings ${i + 1}–${Math.min(i + 5, pages.length)} of ${pages.length}`, { x: margin, y: H - margin - 10, size: 11, font: bold });
      const chunk = pages.slice(i, i + 5);
      for (let k = 0; k < chunk.length; k++) {
        const c = chunk[k];
        const emb = await out.embedPage(c.src.doc.getPage(c.src.index));
        const col = k % cols;
        const row = Math.floor(k / cols);
        const x0 = margin + col * cw;
        const yTop = H - margin - 10 * MM - row * ch;
        const labelH = 12;
        const scale = Math.min((cw - 6) / emb.width, (ch - labelH - 8) / emb.height);
        const w = emb.width * scale;
        const h = emb.height * scale;
        page.drawText(c.label, { x: x0 + 3, y: yTop - labelH + 2, size: 9, font: bold });
        page.drawPage(emb, { x: x0 + (cw - w) / 2, y: yTop - labelH - 4 - h, width: w, height: h });
        page.drawRectangle({ x: x0 + 1, y: yTop - ch + 2, width: cw - 2, height: ch - 2, borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 0.6 });
      }
      // Index cell: the marks on this sheet.
      if (chunk.length < 6) {
        const x0 = margin + 2 * cw;
        const yTop = H - margin - 10 * MM - ch;
        page.drawText('On this sheet', { x: x0 + 6, y: yTop - 16, size: 10, font: bold });
        chunk.forEach((c, n) => page.drawText(`${i + n + 1}. ${c.label}`.slice(0, 70), { x: x0 + 6, y: yTop - 32 - n * 13, size: 8.5, font }));
        if (missing.length && i === 0) page.drawText(`No part drawing yet: ${missing.join(', ')}`.slice(0, 90), { x: x0 + 6, y: yTop - 32 - 6 * 13, size: 8, font, color: rgb(0.75, 0.1, 0.15) });
      }
    }
  }
  const bytes = await out.save();
  return { bytes, fileName: `Part_drawings_${item.itemLabel.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}_${perPage}up.pdf`, missing };
}

export interface AiPartFinding {
  mark: string;
  ok: boolean;
  issues: string[];
}

/**
 * AI check of an item's part drawings against its approved drawing (user 04-12-2026: e.g. eye bolts not matching):
 * one Gemini call with the approved sheet + the item's part drawings (one per page). Per mark: section, length, holes
 * (dia / positions), bends, threads (size / length), eye / bend dia, qty. Cached by the two files (guardedAiCall),
 * so opening it again costs nothing. Findings are advice: Satya still approves or comments each part.
 */
export async function aiCheckItem(orderId: number, itemKey: string): Promise<{ findings: AiPartFinding[]; model: string; note: string | null }> {
  const item = await itemPartDrawings(orderId, itemKey);
  if (!item.approved) throw new UserError('This item has no approved drawing sheet mapped – the AI check needs it.');
  const { geminiConfigured, geminiJson } = await import('@/lib/gemini');
  if (!geminiConfigured()) throw new UserError('AI is not set up on this server.');
  const f = await prisma.drawingFile.findUnique({ where: { id: item.approved.fileId }, select: { s3Key: true, fileName: true } });
  const { getObject } = await import('@/lib/s3');
  const appr = f?.s3Key ? await getObject(f.s3Key) : null;
  if (!appr) throw new UserError('Approved drawing file not found in storage.');
  const parts = await itemPartDrawingsPdf(orderId, itemKey, 1);
  const marks = item.parts.filter((p) => p.current).map((p) => `${p.mark}${p.partCode ? ` (part ${p.partCode})` : ''}${p.qty ? `, qty ${p.qty}` : ''}`);
  const r = await geminiJson<{ parts: AiPartFinding[]; note?: string }>({
    files: [
      { name: f!.fileName || 'approved.pdf', mimeType: 'application/pdf', data: Buffer.from(appr.body) },
      { name: 'part_drawings.pdf', mimeType: 'application/pdf', data: Buffer.from(parts.bytes) },
    ],
    prompt: `File 1 is the client's approved drawing of the item "${item.itemLabel}". File 2 has our generated part drawings, one per page, for these marks: ${marks.join('; ')}. For EACH mark, compare the part drawing with that mark on the approved drawing: section / size, cut length, number, diameter and positions of holes, slots, bends (angle, position), threads (size, pitch, threaded length), eye / bend inside diameter for eye bolts and U-bolts, welds, and quantity. Return ok=true only when everything shown matches; otherwise list each difference as a short line "approved X, part drawing Y". If the approved drawing does not show that mark, say so as an issue. Never guess a value that is not printed.`,
    schema: { type: 'object', properties: { parts: { type: 'array', items: { type: 'object', properties: { mark: { type: 'string' }, ok: { type: 'boolean' }, issues: { type: 'array', items: { type: 'string' } } }, required: ['mark', 'ok', 'issues'] } }, note: { type: 'string' } }, required: ['parts'] },
    purpose: 'part_drawing_ai_check',
  });
  return { findings: r.data.parts ?? [], model: r.model, note: r.data.note ?? (parts.missing.length ? `No part drawing yet: ${parts.missing.join(', ')}` : null) };
}
