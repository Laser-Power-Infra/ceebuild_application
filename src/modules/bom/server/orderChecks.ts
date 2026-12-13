import 'server-only';
import { prisma } from '@/lib/prisma';
import { normalizeDocketNo } from '@/lib/dockets';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { lineApprovedNo } from '@/lib/drawingmap/approvedLink';
import { runOrderChecks, type OrderCheckResult } from '@/lib/bomCheck/orderChecks';

// Order BOM checks C2 / C4 / C6 / C7 / C8 / C11 for one BOM upload (Puja 13-12-2026) – loads the inputs of
// src/lib/bomCheck/orderChecks.ts (rules only). Shown on the BOM tab ("To validate this BOM"); a FAIL keeps "✓ Correct
// BOM" for an Admin with a note (like the row flags), a hard fail (section missing / quantity blank) is never confirmed.

const n = (v: { toNumber(): number } | null) => (v === null ? null : v.toNumber());

export async function orderBomChecks(uploadId: number): Promise<OrderCheckResult[]> {
  const up = await prisma.bomUpload.findUnique({ where: { id: uploadId }, select: { orderId: true, order: { select: { docketId: true } } } });
  if (!up) return [];
  const rows = await prisma.bomPiece.findMany({ where: { uploadId, scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' } });
  const pieces = rows.map((p) => ({ id: p.id, rowNo: p.rowNo, markNo: p.markNo, description: p.description, section: p.section, sectionKey: p.sectionKey, lengthMm: p.lengthMm, qtyPerSet: n(p.qtyPerSet), sets: n(p.sets), totalQty: n(p.totalQty), kgPerM: n(p.kgPerM), totalWtKg: n(p.totalWtKg), raw: p.raw }));
  const keys = new Set(pieces.map((p) => lineApprovedNo(p.markNo, p.raw, p.lengthMm)).filter((x): x is string => !!x).map(drawingKey));
  const masters = keys.size ? (await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true } })).filter((d) => keys.has(drawingKey(d.drawingNo))) : [];
  const newest = new Map<string, number>();
  for (const m of masters) if (!newest.has(drawingKey(m.drawingNo))) newest.set(drawingKey(m.drawingNo), m.id);
  const dl = newest.size ? await prisma.approvedDrawingLine.findMany({ where: { drawingId: { in: [...newest.values()] } }, orderBy: [{ drawingId: 'asc' }, { rowNo: 'asc' }], include: { drawing: { select: { drawingNo: true } } } }) : [];
  const sections = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, approved: true } })).map((s) => [s.sectionKey, { kgPerM: s.kgPerM.toNumber(), approved: s.approved }]));
  const docket = up.order?.docketId ? await prisma.dockerPartyName.findUnique({ where: { id: up.order.docketId }, select: { docketNoQtnNo: true } }) : null;
  const no = docket?.docketNoQtnNo ? normalizeDocketNo(docket.docketNoQtnNo) : '';
  const items = no ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, select: { finish: true } }) : [];
  const { allRates } = await import('@/modules/costing/server/master');
  const { tolerances } = await import('@/modules/bomCheck/server/load');
  const t = await tolerances(await allRates(), new Date().toISOString().slice(0, 10));
  return runOrderChecks({
    pieces,
    drawingLines: dl.map((l) => ({ drawingNo: l.drawing.drawingNo, markNo: l.markNo, description: l.description, section: l.section, sectionKey: l.sectionKey, lengthMm: l.lengthMm, qtyPerSet: n(l.qtyPerSet), category: l.category })),
    sections,
    finishes: items.map((i) => i.finish),
    tol: { lenTolMm: t.lenTolMm, wtTolPct: t.wtTolPct, kgmTolPct: t.kgmTolPct, maxSupplyMm: t.maxSupplyMm },
  });
}
