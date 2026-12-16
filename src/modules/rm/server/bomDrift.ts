import 'server-only';
import { prisma } from '@/lib/prisma';
import { isNotFabricated } from '@/lib/bom/checks';
import { bomDrift, type DriftLine, type DriftPiece } from '@/lib/rm/bomDrift';

export interface IssuedIndentDrift {
  indentId: number;
  indentNo: string;
  /** The latest BOM is ✓ Correct (else it is still a draft – the difference may change). */
  latestCorrect: boolean;
  /** Supplementary indents of the order (not cancelled) – not counted in the difference, named so nobody buys twice. */
  supplementary: string[];
  lines: DriftLine[];
}

/** Issued primary indent of the order planned on an older BOM: what changed since. null = nothing to show. Read only. */
export async function issuedIndentDrift(orderId: number): Promise<IssuedIndentDrift | null> {
  const [ind, latest] = await Promise.all([
    prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'ISSUED' }, orderBy: { id: 'desc' }, select: { id: true, indentNo: true, bomUploadId: true } }),
    prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } }),
  ]);
  if (!ind?.bomUploadId || !latest || latest.id === ind.bomUploadId) return null;
  const [rows, supp] = await Promise.all([
    prisma.bomPiece.findMany({
      where: { uploadId: { in: [ind.bomUploadId, latest.id] }, scopeRemoved: false, clientSupply: false },
      select: { uploadId: true, markNo: true, sectionKey: true, lengthMm: true, qtyPerSet: true, sets: true, totalQty: true, kgPerM: true, raw: true },
    }),
    prisma.rmIndent.findMany({ where: { orderId, kind: 'SUPPLEMENTARY', status: { not: 'CANCELLED' } }, orderBy: { id: 'asc' }, select: { indentNo: true } }),
  ]);
  const of = (uploadId: number): DriftPiece[] =>
    rows
      .filter((r) => r.uploadId === uploadId && !isNotFabricated(r.raw))
      .map((r) => ({
        markNo: r.markNo,
        sectionKey: r.sectionKey,
        lengthMm: r.lengthMm,
        qty: r.totalQty?.toNumber() ?? (r.qtyPerSet && r.sets ? r.qtyPerSet.toNumber() * r.sets.toNumber() : null),
        kgPerM: r.kgPerM?.toNumber() ?? null,
      }));
  const lines = bomDrift(of(ind.bomUploadId), of(latest.id));
  if (!lines.length) return null;
  return { indentId: ind.id, indentNo: ind.indentNo, latestCorrect: latest.status === 'CORRECT', supplementary: supp.map((s) => s.indentNo), lines };
}
