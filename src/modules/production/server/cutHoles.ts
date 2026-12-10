import 'server-only';
import { prisma } from '@/lib/prisma';
import { norm } from '@/lib/drawingmap/mapping';
import { splitMark } from '@/lib/planning/jobSteps';
import { holesFromFeatures, holesFromPositions, holesFromRouting, type FeatureRowLite, type HoleSources, type MarkHoles } from '@/lib/planning/cutNextStep';
import { currentPartDrawings } from '@/modules/drawingValidation/server/service';

// Hole data per mark for the "next step" against every bar cut on the printed cards (Puja 10-12-2026). Reads the
// stored sources 1, 2 and 5 of src/lib/planning/cutNextStep.ts (order of preference there):
//  1. part drawing data of the mark's current part drawing (drawing_validations.data.holes, validated / revised by Satya),
//  2. drawing features of the mark on its approved drawing (drawing_features HOLE rows),
//  5. holes per piece on the mark's routing (piece_routings.holes, count only).
// Sources 3 (job line steps) and 4 (card route label) are on the job / card line itself. Read only, never throws.

export interface HoleQuery {
  orderId: number;
  /** BOM mark (as on the card / job line). */
  markNo: string;
  /** Drawing no. of the mark's approved drawing (BOM line Drawing No. / job line drawing no.). */
  drawingNo?: string | null;
  /** The mark as written on the approved drawing (job line drawing mark), when known. */
  drawingMark?: string | null;
  lengthMm?: number | null;
}

/** Key of a mark in the result: `${orderId}|${MARK}`. */
export const holeKey = (orderId: number, markNo: string) => `${orderId}|${norm(markNo)}`;

export async function markHoleSources(marks: HoleQuery[]): Promise<Map<string, HoleSources>> {
  const out = new Map<string, HoleSources>();
  if (!marks.length) return out;
  try {
    const orderIds = [...new Set(marks.map((m) => m.orderId))];
    const drawingNos = [...new Set(marks.map((m) => m.drawingNo?.trim()).filter((x): x is string => !!x))];
    const [current, vals, drawings, routings] = await Promise.all([
      currentPartDrawings(orderIds).catch(() => new Map<string, { ref: string }>()),
      prisma.drawingValidation
        .findMany({ where: { orderId: { in: orderIds }, unitKind: 'PART', deletedAt: null, status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { orderId: true, markNo: true, drawingRef: true, data: true } })
        .catch(() => []),
      drawingNos.length ? prisma.approvedDrawing.findMany({ where: { drawingNo: { in: drawingNos }, status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true } }).catch(() => []) : Promise.resolve([]),
      prisma.pieceRouting.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, markNo: true, holes: true } }).catch(() => []),
    ]);
    // Approved drawing per drawing no.: the newest approved revision (as the job plan reads its features).
    const dwg = new Map<string, number>();
    for (const d of drawings) if (!dwg.has(d.drawingNo)) dwg.set(d.drawingNo, d.id);
    const feats = dwg.size
      ? await prisma.drawingFeature
          .findMany({ where: { drawingId: { in: [...dwg.values()] } }, orderBy: { id: 'asc' }, select: { drawingId: true, itemBomId: true, markNo: true, kind: true, diaMm: true, count: true, positions: true, toConfirm: true, source: true } })
          .catch(() => [])
      : [];
    const featBy = new Map<string, FeatureRowLite[]>();
    for (const f of feats) {
      const k = `${f.drawingId}|${norm(f.markNo)}`;
      featBy.set(k, [...(featBy.get(k) ?? []), { kind: f.kind, diaMm: f.diaMm?.toNumber() ?? null, count: f.count, positions: f.positions, itemBomId: f.itemBomId, toConfirm: f.toConfirm, source: f.source }]);
    }
    const routingBy = new Map(routings.map((r) => [holeKey(r.orderId, r.markNo), r.holes]));
    for (const m of marks) {
      const key = holeKey(m.orderId, m.markNo);
      if (out.has(key)) continue;
      const names = [...new Set([norm(m.markNo), norm(m.drawingMark), splitMark(m.markNo, m.lengthMm ?? null).mark].filter(Boolean))];
      // 1. Latest validation row of the mark's current part drawing with drawing data.
      let partDrawing: MarkHoles | null = null;
      for (const n of names) {
        const cur = current.get(`${m.orderId}|${n}`);
        if (!cur) continue;
        const v = vals.find((x) => x.orderId === m.orderId && norm(x.markNo) === n && x.drawingRef === cur.ref && x.data);
        partDrawing = holesFromPositions((v?.data as { holes?: { diaMm: unknown }[] | null } | null)?.holes);
        if (partDrawing) break;
      }
      // 2. Feature rows of the approved drawing + the mark's name on it.
      let features: MarkHoles | null = null;
      const did = m.drawingNo ? dwg.get(m.drawingNo.trim()) : undefined;
      if (did) for (const n of names) if ((features = holesFromFeatures(featBy.get(`${did}|${n}`) ?? []))) break;
      out.set(key, { partDrawing, features, routing: holesFromRouting(routingBy.get(key)) });
    }
  } catch (e) {
    console.error('[cards] hole data', e);
  }
  return out;
}
