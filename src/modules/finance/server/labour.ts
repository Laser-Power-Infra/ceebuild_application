import 'server-only';
import { prisma } from '@/lib/prisma';
import { markFeatureCounts, type ProdCount } from '@/lib/finance/profit';
import { splitMark } from '@/lib/planning/jobSteps';

// Counts behind the contractor rate lines per piece / hole / cut / running metre of weld (finance –
// fabrication labour). Pieces and operations come from the production entries; holes and weld metres per
// piece from the drawing features of the mark's approved drawing (drawing_features, as the job steps
// read them: BOM line Drawing No. → latest APPROVED library drawing → features of the mark). A mark
// without stored features gets null counts (the labour head then shows "–" with the reason).

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Production entries of the orders with per-piece holes / weld metres of each mark. `withFeatures` false skips the drawing lookup. */
export async function productionCounts(orderIds: number[], withFeatures: boolean): Promise<Map<number, ProdCount[]>> {
  const out = new Map<number, ProdCount[]>();
  if (!orderIds.length) return out;
  const entries = await prisma.productionEntry.findMany({
    // In-house labour (user 05-12-2026) and legacy work before job cards (Puja 06-12-2026) are not contractor work:
    // no per piece / hole / cut / weld labour on them.
    where: { orderId: { in: orderIds }, OR: [{ labourBy: null }, { labourBy: { notIn: ['INHOUSE', 'LEGACY'] } }] },
    orderBy: [{ entryDate: 'asc' }, { id: 'asc' }],
    select: { id: true, orderId: true, entryDate: true, operation: true, markNo: true, pieces: true, sectionKey: true },
  });
  if (!entries.length) return out;
  // order → mark → counts
  const counts = new Map<number, Map<string, { holesPerPc: number | null; weldMPerPc: number | null; sectionKey: string | null }>>();
  if (withFeatures) {
    const ids = [...new Set(entries.map((e) => e.orderId))];
    const uploads = await prisma.bomUpload.findMany({ where: { orderId: { in: ids } }, orderBy: { id: 'desc' }, select: { id: true, orderId: true } });
    const latest = new Map<number, number>();
    for (const u of uploads) if (!latest.has(u.orderId)) latest.set(u.orderId, u.id);
    const pieces = await prisma.bomPiece.findMany({ where: { uploadId: { in: [...latest.values()] } }, select: { orderId: true, markNo: true, lengthMm: true, sectionKey: true, raw: true } });
    const parts = pieces
      .filter((p) => p.markNo)
      .map((p) => {
        const hint = (p.raw as Record<string, unknown> | null)?.Drawing;
        return { orderId: p.orderId, markNo: p.markNo!.trim().toUpperCase(), sectionKey: p.sectionKey, ...splitMark(p.markNo!, p.lengthMm, typeof hint === 'string' ? hint : null) };
      });
    const drawingNos = [...new Set(parts.map((p) => p.drawingNo).filter((x): x is string => !!x))];
    const drawings = drawingNos.length ? await prisma.approvedDrawing.findMany({ where: { drawingNo: { in: drawingNos }, status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true } }) : [];
    const dwg = new Map<string, number>();
    for (const d of drawings) if (!dwg.has(d.drawingNo)) dwg.set(d.drawingNo, d.id);
    const feats = dwg.size ? await prisma.drawingFeature.findMany({ where: { drawingId: { in: [...dwg.values()] } }, select: { drawingId: true, markNo: true, kind: true, count: true, positions: true, weldLength: true } }) : [];
    const featBy = new Map<string, { kind: string; count: number | null; positions: string | null; weldLength: number | null }[]>();
    for (const f of feats) {
      const k = `${f.drawingId}|${f.markNo.trim().toUpperCase()}`;
      featBy.set(k, [...(featBy.get(k) ?? []), { kind: f.kind, count: f.count, positions: f.positions, weldLength: f.weldLength ? f.weldLength.toNumber() : null }]);
    }
    for (const p of parts) {
      const id = p.drawingNo ? dwg.get(p.drawingNo) : undefined;
      const c = markFeatureCounts(id ? (featBy.get(`${id}|${p.mark.trim().toUpperCase()}`) ?? []) : []);
      const m = counts.get(p.orderId) ?? new Map();
      if (!m.has(p.markNo)) m.set(p.markNo, { ...c, sectionKey: p.sectionKey });
      counts.set(p.orderId, m);
    }
  }
  for (const e of entries) {
    const c = counts.get(e.orderId)?.get(e.markNo.trim().toUpperCase());
    const row: ProdCount = { date: ymd(e.entryDate), ref: `Production entry ${ymd(e.entryDate)} ${e.operation} ${e.markNo}`, markNo: e.markNo, operation: e.operation, pieces: e.pieces, sectionKey: e.sectionKey ?? c?.sectionKey ?? null, holesPerPc: c?.holesPerPc ?? null, weldMPerPc: c?.weldMPerPc ?? null };
    const xs = out.get(e.orderId);
    if (xs) xs.push(row);
    else out.set(e.orderId, [row]);
  }
  return out;
}
