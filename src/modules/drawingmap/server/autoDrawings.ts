import 'server-only';
import { PDFDocument } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { norm } from '@/lib/drawingmap/mapping';
import { buildPartModels, renderGeneratedDrawingPdf, type DrawingContext } from '@/lib/fabdrawing/partAssembly';
import type { DraftBom, DraftBomLine } from '@/lib/drawingCapture/types';
import { clientLabel, projectRef } from '@/lib/orders/clientRef';
import { loadMapping } from './load';
import { saveDrawingFile } from './files';
import { partDrawingGate } from '@/modules/assembly/server/service';
import { approvedRefs } from './approvedRefs';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { approvalRefText, isApprovedForProduction } from '@/lib/drawingmap/approvedRef';
import { featureOperations, type DrawingData } from '@/lib/drawingValidation/data';
import { markFeatures, markGeometry } from '@/modules/drawingValidation/server/service';
import { featureOps, type PartFeature } from '@/lib/drawingmap/partLayout';
import { stageInfoFor, withStageInfo } from '@/modules/production/server/markRoutes';

// Missing drawings (Minmoy 30-11-2026): "if the drawing is not present, generate it, store it and give
// the link". Only OUR production (part) drawings are generated: one page per BOM mark (section, cut
// length, qty, parent approved drawing, operations "to confirm" until the holes / bends are captured).
// The party / department APPROVED drawing is the client's document and is never generated: it must
// come from the client (PO documents are linked automatically, see files.ts syncOrderDocuments).

const MAX_PAGES = 400;

/** Production part drawings for every BOM line of the order that has none; one PDF, stored in S3, linked per mark. */
export async function generateMissingPartDrawings(orderId: number, user: AuthUser | null, opts: { marks?: string[]; toConfirm?: Record<string, string[]> } = {}) {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, galvSpec: true },
  });
  if (!order) throw new UserError('Order not found.');
  const m = await loadMapping(orderId);
  // opts.marks (Puja 09-12-2026, OZ26826-003 M1 / M2): those marks get their own part drawing even when an
  // assembly-level production sheet already lists them.
  // opts.toConfirm (Puja 09-12-2026, HINGE_PARTS_OZ26826): per mark, values not on the approved sheet are printed in
  // the TO CONFIRM list (e.g. the hinge hole dia), never as a firm dimension.
  const extra = (mk: string) => (opts.toConfirm ? Object.entries(opts.toConfirm).filter(([k]) => norm(k) === mk).flatMap(([, v]) => v) : []);
  const only = opts.marks?.length ? new Set(opts.marks.map((x) => norm(x))) : null;
  let todo = only ? m.rows.filter((r) => r.section && only.has(norm(r.markNo))) : m.rows.filter((r) => !r.production && r.section);
  // Rule 216 (Puja 10-12-2026): a mark listed only on a combined / multi-mark drawing has no part drawing of its own – it
  // gets its per-mark sheet (validated data carried over when identical, holes never assumed). Default path only: the
  // jobs / automatic path call perMarkSheetsForOrder themselves.
  let perMark = '';
  let perMarkMade = 0;
  if (!only && m.rows.some((r) => r.production?.combined)) {
    const { perMarkSheetsForOrder, perMarkNote } = await import('./perMarkSheets');
    const pm = await perMarkSheetsForOrder(orderId, user ? { id: user.id, name: user.name } : { id: null, name: 'system' }, { apply: true });
    perMarkMade = pm.made;
    perMark = pm.combinedOnly ? ` ${perMarkNote(pm, true)}.${pm.errors.length ? ` Errors: ${pm.errors.slice(0, 3).join('; ')}` : ''}` : '';
  }
  if (!todo.length) return { orderId, generated: perMarkMade, fileId: null as number | null, note: perMark ? perMark.trim() : 'Every BOM line already has a production drawing.' };
  // Puja 01-12-2026 (message 8): with item-wise assembly drawings, part drawings are made only after the
  // client has approved the line's assembly drawing (AD-<prefix>); lines on a disclaimer hold wait too.
  const gate = await partDrawingGate(orderId);
  let gateNote = '';
  if (gate) {
    const before = todo.length;
    todo = todo.filter((r) => gate.allowed(r.pieceId));
    if (before > todo.length) gateNote = ` ${before - todo.length} line(s) wait for the assembly drawing approval (${gate.blocked.slice(0, 6).join('; ')}${gate.blocked.length > 6 ? ' …' : ''}).`;
    if (!todo.length) return { orderId, generated: perMarkMade, fileId: null as number | null, note: `No part drawing made: part drawings are generated only after the assembly drawing is approved by the client.${gateNote}${perMark}` };
  }

  // One part drawing per mark (repeated marks across items share it).
  const seen = new Set<string>();
  const lines: (DraftBomLine & { marks: string[]; parent: string | null; sets: number })[] = [];
  for (const r of todo) {
    const mk = norm(r.approved?.mark ?? r.markNo);
    if (!mk || seen.has(mk)) continue;
    seen.add(mk);
    const qty = r.totalQty ?? 0;
    const parent = r.approved?.drawingNo ?? r.approvedNo ?? null;
    lines.push({
      mark: r.approved?.mark ?? r.markNo,
      member: r.description ?? r.markNo,
      item: r.itemLabel,
      section: r.section ?? '',
      kgPerM: null,
      lengthMm: r.lengthMm,
      qtyPerSet: r.qtyPerSet ?? 0,
      unitWtKg: r.totalWtKg && qty ? Math.round((r.totalWtKg / qty) * 1000) / 1000 : null,
      wtPerSetKg: null,
      totalQty: qty,
      totalWtKg: r.totalWtKg,
      category: 'STRUCTURE',
      group: r.itemLabel,
      basis: `Order BOM line ${r.rowNo}${parent ? ` · approved drawing ${parent}` : ''}`,
      confidence: 1,
      flags: [
        r.production ? '' : `Holes / notches / bends: take from the approved drawing${parent ? ` ${parent}` : ''} (not captured yet) – production to confirm`,
        ...extra(mk),
        ...(norm(r.markNo) !== mk ? extra(norm(r.markNo)) : []),
      ].filter(Boolean),
      marks: [...new Set([norm(r.markNo), mk].filter(Boolean))],
      parent,
      sets: r.sets ?? (r.qtyPerSet ? Math.round((qty / r.qtyPerSet) * 1000) / 1000 : 1),
    });
    if (lines.length >= MAX_PAGES) break;
  }

  const base = `CB/${order.docketNo ?? `ORD-${order.id}`}/PD`;
  // Each run is a new sheet (batch) of the same drawing no., so earlier batches stay current for their marks.
  const rev = 0;
  const batch = (await prisma.drawingFile.count({ where: { orderId, kind: 'PRODUCTION', source: 'GENERATED', drawingNo: base } })) + 1;
  // Approved drawing stamped in the title block (drawing no., rev, approval letter), else red "not available".
  const refs = await approvedRefs(lines.map((l) => l.parent), orderId);
  const parentOf = (no: string | null): DrawingContext['parent'] => {
    const r = no ? refs.get(drawingKey(no)) : undefined;
    if (!r) return { drawingNo: no, revision: null, approvalRef: null, available: false, sheet: false };
    return { drawingNo: r.drawingNo, revision: r.revision, approvalRef: approvalRefText(r), available: isApprovedForProduction(r), sheet: r.state === 'AVAILABLE' };
  };
  const ctx = (parent: string | null): DrawingContext => ({
    company: 'Ceebuild Company Pvt. Ltd.',
    poNumber: order.poNumber,
    // Plain client: the renderer adds the project ref. in brackets itself.
    client: clientLabel(order) || order.client,
    projectRef: projectRef(order),
    state: order.state ?? null,
    parent: parentOf(parent),
    finish: order.galvSpec || 'Hot-dip galvanised',
    date: new Date().toISOString().slice(0, 10),
    preparedBy: user?.name ?? 'system',
  });

  // Holes / bends captured for the marks (drawing features), drawn and dimensioned on the part view.
  const geometry = await markGeometry(orderId).catch((e) => {
    console.error('[part drawings] mark geometry', orderId, e);
    return new Map<string, DrawingData>();
  });
  const featuresByMark: Map<string, PartFeature[]> = await markFeatures(orderId).catch(() => new Map());
  const stageInfo = await stageInfoFor(orderId);
  const out = await PDFDocument.create();
  // Page -> mark (drawing validation stamps each page by its mark's validation, spec section 2); page -> model, so
  // the page is re-drawn with the current part-drawing layout when opened (one part per page, ~70 % view).
  const pageMarks: string[] = [];
  const pageModels: unknown[] = [];
  for (const l of lines) {
    const bom: DraftBom = { template: 'AI_TAKEOFF', sets: l.sets, lines: [l], wtPerSetKg: 0, totalWtKg: l.totalWtKg ?? 0, openPoints: [] };
    const [model] = buildPartModels(bom, base, () => ({ drawingNo: `${base}/P-${l.mark.replace(/\s+/g, '')}`, rev, status: 'DRAFT' }), ctx(l.parent));
    if (!model) continue;
    // Order BOM lines have no item / assembly drawing here: say so instead of naming one that does not exist.
    model.assemblyDrawingNo = 'none (order BOM, no item drawing yet)';
    // Rule checks on the sheet (Puja 08-12-2026): the part against its order BOM line.
    model.bom = { section: l.section || null, lengthMm: l.lengthMm };
    const geo = l.marks.map((m) => geometry.get(m)).find((g) => g && (g.holes !== null || g.bends !== null));
    model.holes = geo?.holes ?? null;
    model.bends = geo?.bends ?? null;
    // Production drawing: slots / notches / welds of the mark.
    const feats: PartFeature[] = l.marks.map((m) => featuresByMark.get(m)).find((x) => x && x.length) ?? [];
    model.features = feats;
    if (feats.length) model.operations = [...model.operations, ...featureOps(feats)];
    if (geo) {
      model.operations = [...model.operations, ...featureOperations(geo)];
      model.toConfirm = model.toConfirm.filter((t) => !(geo.holes && /hole/i.test(t)) && !(geo.bends && /bend/i.test(t)));
    }
    // Process stages on the sheet (Puja 07-12-2026): the mark's route + kerf, stored with the page model.
    withStageInfo(model, stageInfo, l.mark, ...l.marks);
    const one = await PDFDocument.load(await renderGeneratedDrawingPdf(model));
    for (const p of await out.copyPages(one, one.getPageIndices())) {
      out.addPage(p);
      pageMarks.push(norm(l.mark));
      pageModels.push(model);
    }
  }
  const bytes = Buffer.from(await out.save());
  const fileName = `${base.replace(/\//g, '_')}_Rev${rev}_Sh${batch}_part_drawings.pdf`;
  const key = await archiveFile(`drawing-files/order-${orderId}`, fileName, bytes, 'application/pdf');
  if (!key) throw new UserError('File storage is not configured on the server.');
  const saved = await saveDrawingFile(
    {
      kind: 'PRODUCTION',
      orderId,
      approvedDrawingId: null,
      drawingNo: base,
      basisDrawingNo: null,
      revision: String(rev),
      sheet: String(batch),
      marks: [...new Set(lines.flatMap((l) => l.marks))],
      fileName,
      s3Key: key,
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      source: 'GENERATED',
      orderDocumentId: null,
    },
    user,
  );
  await prisma.drawingFile.update({ where: { id: saved.id }, data: { meta: JSON.parse(JSON.stringify({ pageMarks, pageModels })) } });
  return { orderId, generated: lines.length + perMarkMade, fileId: saved.id, note: `${lines.length} part drawing(s) generated as ${base} sheet ${batch} (${lines.length} page(s)).${gateNote}${perMark}` };
}
