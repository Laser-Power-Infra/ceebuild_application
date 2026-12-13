import 'server-only';
import type { Prisma } from '@prisma/client';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { LOW_CONFIDENCE, type DraftBomLine } from '@/lib/drawingCapture/types';
import { captureFeatures, featureMarkKey } from '@/lib/drawingCapture/featuresFromCapture';

// Rule 249 (Puja 13-12-2026): when a BOM is made from a drawing read (draft upload / release), the holes and shop
// operations the AI read per mark go to drawing_features (source DRAWING) – on the drawing's approved library row when
// there is one, else on the order (order_id, migration 20261221090000_drawing_features_order). A mark that already has
// feature rows there is left as it is (nothing overwritten). A line read with low confidence = every row to confirm.

type Tx = Prisma.TransactionClient;

export async function saveCaptureFeatures(
  tx: Tx,
  o: { orderId: number; drawingNo: string | null; lines: DraftBomLine[]; user: { id: number | null; name: string }; source: string },
): Promise<{ saved: number; marks: number; target: string }> {
  const master = o.drawingNo
    ? ((await tx.approvedDrawing.findMany({ where: { status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true } })).find((m) => drawingKey(m.drawingNo) === drawingKey(o.drawingNo!)) ?? null)
    : null;
  const lengths = new Map<string, Set<number>>();
  for (const l of o.lines) if (l.mark && l.lengthMm) lengths.set(l.mark.toUpperCase(), (lengths.get(l.mark.toUpperCase()) ?? new Set()).add(l.lengthMm));
  let saved = 0;
  let marks = 0;
  // Without a library row the features are kept on the order – only once the order_id column exists (migration
  // 20261221090000); an error inside the caller's transaction would abort it, so it is checked first.
  if (!master) {
    const col = (await tx.$queryRawUnsafe<{ n: number }[]>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'drawing_features' AND column_name = 'order_id'"))[0]?.n > 0;
    if (!col) return { saved: 0, marks: 0, target: 'not saved – migration 20261221090000_drawing_features_order pending' };
    // The link check must accept an order link (migration 20261222090000) – else the insert would abort the BOM.
    const chk = (await tx.$queryRawUnsafe<{ d: string }[]>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'drawing_features_link_chk'"))[0]?.d ?? '';
    if (chk && !chk.includes('order_id')) return { saved: 0, marks: 0, target: 'not saved – migration 20261222090000_drawing_features_order_link pending' };
  }
  for (const l of o.lines) {
    if (!l.mark || l.category === 'BOUGHT_OUT') continue;
    const fs = captureFeatures(l.holes, l.shopOps);
    if (!fs.length) continue;
    const key = featureMarkKey(l.mark, l.lengthMm, lengths.get(l.mark.toUpperCase()));
    const have = master
      ? await tx.drawingFeature.count({ where: { drawingId: master.id, markNo: key } })
      : Number((await tx.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM drawing_features WHERE order_id = $1 AND mark_no = $2', o.orderId, key))[0]?.n ?? 0);
    if (have) continue;
    const low = l.confidence < LOW_CONFIDENCE;
    for (const f of fs) {
      const made = await tx.drawingFeature.create({
        data: {
          drawingId: master?.id ?? null,
          orderId: master ? null : o.orderId,
          markNo: key,
          kind: f.kind,
          positions: f.positionsMm.length ? f.positionsMm.join(', ') : null,
          diaMm: f.diaMm,
          offsetMm: f.offsetMm,
          face: f.face,
          count: f.count,
          bendAngle: f.bendAngle,
          weldType: f.weldType,
          weldSize: f.weldSize,
          weldLength: f.weldLength,
          source: 'DRAWING',
          toConfirm: f.toConfirm || low,
          note: [f.note, `read from ${o.source} (AI)`].filter(Boolean).join(' · ').slice(0, 300),
          createdByName: o.user.name,
        },
        select: { id: true },
      });
      await tx.editLog.create({ data: { tableName: 'drawing_features', recordId: made.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ rule: 249, order: o.orderId, drawing: master?.drawingNo ?? o.drawingNo, mark: key, ...f }).slice(0, 4000), userId: o.user.id, userName: o.user.name } });
      saved++;
    }
    marks++;
  }
  return { saved, marks, target: master ? `approved drawing ${master.drawingNo}` : `order ${o.orderId}` };
}
