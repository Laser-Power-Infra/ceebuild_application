import 'server-only';
import { prisma } from '@/lib/prisma';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { drawingRefLabel, joinOurDrawingNos, ourDrawingNo } from '@/lib/drawings/drawingRef';
import { partDrawingFilesFor, pieceDrawingNo } from './approvedRefs';

// Printed drawing no. "client (ours)" per mark (Puja 09-12-2026, src/lib/drawings/drawingRef.ts). Read only: never
// changes a stored value, and never breaks a letter / offer – any failure prints the client's no. as before.

const up = (s: string) => s.trim().toUpperCase();

export interface MarkDrawingRef {
  /** Client's approved drawing no. (as given, else from the BOM line). */
  client: string | null;
  /** Our production / part drawing no. with its sheet ("CB/CEE-000532/PD-2"), null when not made yet. */
  ours: string | null;
  /** "client (ours)" / client alone / ours alone / ''. */
  label: string;
}

/** Client's drawing no. per mark from the order's latest BOM (Drawing column, else the drawing prefix of the mark). */
async function bomClientNos(orderId: number): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!u) return out;
  const ps = await prisma.bomPiece.findMany({ where: { uploadId: u.id }, select: { id: true, markNo: true, raw: true, lengthMm: true, assemblyPrefix: true } });
  // Linking rule (Puja 10-12-2026): approved no. on the line > assembly sheet > the order's only approved drawing set;
  // our production drawing no. is never printed as the client's.
  const links = await (await import('./approvedLink')).approvedNosFor(orderId, ps).catch(() => null);
  for (const p of ps) {
    if (!p.markNo?.trim()) continue;
    const no = links ? (links.get(p.id)?.drawingNo ?? null) : pieceDrawingNo(p.markNo, p.raw, p.lengthMm);
    if (no && !out.has(up(p.markNo))) out.set(up(p.markNo), no);
  }
  return out;
}

/**
 * Drawing ref per mark (key = upper-case mark) of one order. `clientNo` given (inspection call line) = that no.;
 * missing = the BOM line's drawing no.
 */
export async function drawingRefsForMarks(orderId: number, marks: { markNo: string; clientNo?: string | null }[]): Promise<Map<string, MarkDrawingRef>> {
  const out = new Map<string, MarkDrawingRef>();
  if (!marks.length) return out;
  let parts: Awaited<ReturnType<typeof partDrawingFilesFor>> = new Map();
  let bom = new Map<string, string>();
  try {
    const needBom = marks.some((m) => !m.clientNo?.trim());
    [parts, bom] = await Promise.all([partDrawingFilesFor([orderId]), needBom ? bomClientNos(orderId) : Promise.resolve(new Map<string, string>())]);
  } catch (e) {
    console.error('[drawing ref] load', orderId, e);
  }
  for (const m of marks) {
    const k = up(m.markNo);
    const client = m.clientNo?.trim() || bom.get(k) || null;
    const f = parts.get(`${orderId}|${k}`);
    const ours = f ? ourDrawingNo(f.drawingNo, f.sheet) : null;
    out.set(k, { client, ours, label: drawingRefLabel(client, ours) });
  }
  return out;
}

/**
 * Our part drawing no(s). per client drawing no. of an order (offer items: the item's approved drawing -> the BOM
 * marks drawn from it -> their production drawing sheets). Key = drawingKey(client no.).
 */
export async function ourDrawingsByClientNo(orderId: number): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const [bom, parts] = await Promise.all([bomClientNos(orderId), partDrawingFilesFor([orderId])]);
    const acc = new Map<string, (string | null)[]>();
    for (const [mark, client] of bom) {
      const f = parts.get(`${orderId}|${mark}`);
      if (!f) continue;
      const k = drawingKey(client);
      acc.set(k, [...(acc.get(k) ?? []), ourDrawingNo(f.drawingNo, f.sheet)]);
    }
    for (const [k, nos] of acc) {
      const j = joinOurDrawingNos(nos);
      if (j) out.set(k, j);
    }
  } catch (e) {
    console.error('[drawing ref] by client no', orderId, e);
  }
  return out;
}
