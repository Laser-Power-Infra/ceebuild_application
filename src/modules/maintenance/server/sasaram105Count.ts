// Bihar Sasaram (PO UA26Y-00011, order #162), planning CPL0000105 – physical count by Abhijit Roy (WhatsApp 21-12-2026
// 4:26 pm, job cards 22-12-2026; Puja 22-12-2026 "mila lo aur add krdo data m"):
//   8DCL-1 30x3 654 mm 3500 pcs · 8ACL-2 30x3 409 mm 7000 · 8ACL-1 30x3 391 mm 6874 · STP-8ACL-1 30x3 282 mm 2000.
// The three 8ACL marks match the app (booked from the galvanising IN, 16-11 / 20-12) – marked physically verified.
// 8DCL-1 (danger board clamp, cut on job card CPL0000105 BOM sl 1 by Pintu Kundu 22-09-2026, galvanised out 1/10, back
// 3/10) was not in the app – loaded as galvanised ready stock and allocated to the order by the rule (no approval).
// STP-8DCL-1 (384 mm, 500 pcs) not counted yet – left as it is.
import type { AuthUser } from '@/lib/auth/server';

export const SASARAM105_TAG = 'SASARAM_105_COUNT_2112';
const SRC = 'Physical count Abhijit Roy 21-12-2026 (WhatsApp), planning CPL0000105 job cards';
const VERIFIED = ['8ACL-1', '8ACL-2', 'STP-8ACL-1'];

export async function runSasaram105Count(user: AuthUser): Promise<string[]> {
  const { prisma } = await import('@/lib/prisma');
  const { GALV_TAG, FINISHED_TAG } = await import('@/lib/factory/readyParts');
  const out: string[] = [];
  const [o] = await prisma.$queryRaw<{ id: number; po_number: string }[]>`SELECT id, po_number FROM orders WHERE upper(regexp_replace(po_number, '[^A-Za-z0-9]', '', 'g')) = 'UA26Y00011' AND coalesce(cancel_status, '') = '' ORDER BY id DESC LIMIT 1`;
  if (!o) return ['order UA26Y-00011 not found'];
  const orderId = o.id;

  // 1. the three 8ACL marks – counted = app; physically verified.
  const cp = await prisma.cutPieceStock.updateMany({ where: { markNo: { in: VERIFIED }, physicalVerificationPending: true, note: { contains: 'UA26Y-00011' } }, data: { physicalVerificationPending: false } });
  const sa = await prisma.stockAllocation.updateMany({ where: { orderId, markNo: { in: VERIFIED }, physicalVerificationPending: true }, data: { physicalVerificationPending: false } });
  await prisma.editLog.create({ data: { tableName: 'stock_allocations', recordId: orderId, fieldName: 'physical_verification_pending', oldValue: 'true', newValue: `false – ${VERIFIED.join(', ')} counted = app (8ACL-1 6874, 8ACL-2 7000, STP-8ACL-1 2000) | ${SRC} | ${SASARAM105_TAG}`, userId: user.id || null, userName: user.name } });
  out.push(`verified: ${cp.count} stock row(s), ${sa.count} allocation(s) for ${VERIFIED.join(', ')}`);

  // 2. 8DCL-1 – 3500 pcs not in the app.
  const exists = await prisma.cutPieceStock.findFirst({ where: { markNo: '8DCL-1', note: { contains: SASARAM105_TAG } }, select: { id: true } });
  if (exists) return [...out, `8DCL-1 already loaded (cut piece #${exists.id})`];
  const [bp] = await prisma.$queryRaw<{ id: number; total_qty: number; length_mm: number | null }[]>`
    SELECT p.id, p.total_qty::float AS total_qty, p.length_mm FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id
    WHERE u.order_id = ${orderId} AND upper(trim(p.mark_no)) = '8DCL-1' ORDER BY u.id DESC, p.id LIMIT 1`;
  const pcs = 3500;
  const lengthMm = 654;
  const kg = Math.round(pcs * (lengthMm / 1000) * 0.03 * 0.003 * 7850 * 1000) / 1000; // flat 30x3 = 0.7065 kg/m
  const by = user.name;
  // Section key = the one the 8ACL rows of this order carry (same flat 30x3), else the BOM line's.
  const ref = await prisma.cutPieceStock.findFirst({ where: { markNo: { in: VERIFIED }, note: { contains: 'UA26Y-00011' } }, select: { sectionKey: true, sectionLabel: true, grade: true } });
  const [bk] = await prisma.$queryRaw<{ section_key: string | null }[]>`SELECT section_key FROM bom_pieces WHERE id = ${bp?.id ?? 0}`;
  const sectionKey = ref?.sectionKey ?? bk?.section_key ?? 'FL 30X3';
  const sectionLabel = ref?.sectionLabel ?? 'Flat 30x3';
  const r = await prisma.$transaction(async (tx) => {
    const note = `${GALV_TAG} ${FINISHED_TAG} ready for inspection | ${SRC}: 8DCL-1 30x3 654 mm 3500 pcs; job card BOM sl 1, Pintu Kundu 22-09-2026, galv out 1/10 back 3/10 | ${SASARAM105_TAG}`.slice(0, 500);
    const c = await tx.cutPieceStock.create({ data: { sectionKey, sectionLabel, grade: ref?.grade ?? null, lengthMm, pcs, markNo: '8DCL-1', physicalVerificationPending: false, note, createdByName: by } });
    await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ mark: '8DCL-1', lengthMm, pcs, kg, note }), userId: user.id || null, userName: by } });
    let allocId: number | null = null;
    if (bp) {
      const a = await tx.stockAllocation.create({ data: { orderId, sourceKind: 'CUT_PIECE', sourceId: c.id, sectionKey, sourceLengthMm: lengthMm, bars: pcs, bomPieceId: bp.id, markNo: '8DCL-1', cutLengthMm: lengthMm, pcs, kg, grade: ref?.grade ?? null, physicalVerificationPending: false, createdByName: by } });
      await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: a.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, source: `cut piece #${c.id}`, mark: '8DCL-1', pcs, kg, job: SASARAM105_TAG }), userId: user.id || null, userName: by } });
      allocId = a.id;
    }
    return { cut: c.id, allocId };
  });
  out.push(`8DCL-1: cut piece #${r.cut} ${pcs} pcs / ${kg} kg${bp ? '' : ' – BOM line not found, kept FREE'}`);
  if (r.allocId) {
    const { createApprovalRequest, decideApprovalRequest } = await import('@/modules/approvalRequests/server');
    const { AUTO_RULE_USER } = await import('@/modules/satya/server/stockAssignAuto');
    const req = await createApprovalRequest({ type: 'STOCK_ALLOCATION', orderId, reason: `Counted ready stock → ${o.po_number}: 8DCL-1 ${pcs} pcs / ${kg} kg (${SRC}).`, payload: { allocationIds: [r.allocId], pcs, kg, job: SASARAM105_TAG, source: SRC } }, user);
    await prisma.stockAllocation.update({ where: { id: r.allocId }, data: { approvalRequestId: req.id } });
    try {
      await decideApprovalRequest(req.id, true, 'Rule (Puja 20-12-2026): ready stock goes to the order without approval', AUTO_RULE_USER);
      out.push(`allocation request #${req.id} approved by the rule – 8DCL-1 booked as made`);
    } catch (e) {
      out.push(`allocation request #${req.id} stays PENDING: ${(e as Error).message}`);
    }
  }
  return out;
}
