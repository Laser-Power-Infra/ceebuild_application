import 'server-only';
import { prisma } from '@/lib/prisma';
import { itemKey } from '@/lib/legacy/masters';

// Puja 25-12-2026 ("ye to pehle supply hua hai … double validation bhi kara lo"): an item master row "To verify" that
// was already supplied before is confirmed by itself when two independent sources agree on its unit weight:
// (1) the standard – section master kg/m × length, (2) the earlier supply – the ✓ Correct BOM of an earlier order with the
// same mark + section + length. Agree within WT_TOL (2 %) = ACTIVE with the standard weight, logged. Disagree / no
// earlier supply / no standard = stays "To verify" with both figures in the reason (a person decides).
const WT_TOL = 0.02;

export async function autoVerifyItems(keys: string[], by = 'Auto – double validation (supplied before + standard weight)', opts: { noContinue?: boolean } = {}): Promise<{ verified: string[]; left: string[] }> {
  const items = await prisma.itemMaster.findMany({ where: { itemKey: { in: keys }, status: 'TO_VERIFY' } });
  const verified: string[] = [];
  const left: string[] = [];
  if (!items.length) return { verified, left };
  const { kgPerMOf } = await import('./receiptWeight');
  const kgm = await kgPerMOf(items.map((i) => i.sectionKey ?? '').filter(Boolean));
  for (const it of items) {
    const len = it.lengthMm !== null ? Number(it.lengthMm) : null;
    const std = it.sectionKey && len && kgm.get(it.sectionKey) ? Math.round(kgm.get(it.sectionKey)! * (len / 1000) * 1000) / 1000 : null;
    const earlier = await prisma.bomPiece.findMany({
      where: { sectionKey: it.sectionKey, lengthMm: len !== null ? Math.round(len) : undefined, unitWtKg: { not: null }, upload: { status: 'CORRECT' } },
      select: { markNo: true, sectionKey: true, lengthMm: true, unitWtKg: true, upload: { select: { orderId: true } } },
      take: 200,
    });
    const same = earlier.filter((p) => itemKey(p.markNo, p.sectionKey, p.lengthMm) === it.itemKey);
    const prevWt = same.length ? Number(same[0].unitWtKg) : null;
    const prevOrders = [...new Set(same.map((p) => p.upload.orderId))].slice(0, 3);
    const label = `${it.itemCode} ${it.markNo}`;
    if (std && prevWt && Math.abs(prevWt - std) <= std * WT_TOL) {
      await prisma.itemMaster.update({ where: { id: it.id }, data: { status: 'ACTIVE', statusReason: `Double validation: standard ${std} kg = earlier supply ${prevWt} kg (order ${prevOrders.join(', ')})`, legacyUnitWtKg: std, confirmedBy: by, confirmedAt: new Date() } });
      await prisma.editLog.create({ data: { tableName: 'item_master', recordId: it.id, fieldName: 'status', oldValue: 'TO_VERIFY', newValue: `ACTIVE – standard ${std} kg = earlier supply ${prevWt} kg (orders ${prevOrders.join(', ')})`, userName: by } });
      verified.push(`${label}: ${std} kg`);
    } else {
      const why = `To verify – standard ${std ?? 'n/a'} kg, earlier supply ${prevWt ?? 'none found'} kg${prevOrders.length ? ` (orders ${prevOrders.join(', ')})` : ''}${std && prevWt ? ' – do not agree' : ''}`;
      if (why !== it.statusReason) await prisma.itemMaster.update({ where: { id: it.id }, data: { statusReason: why.slice(0, 500) } });
      left.push(`${label}: ${why}`);
    }
  }
  if (verified.length && !opts.noContinue) await continueOrdersFor(items.filter((i) => verified.some((v) => v.startsWith(`${i.itemCode} `))).map((i) => i.itemKey));
  return { verified, left };
}

/** Orders whose indent job stopped on these items get their job continued (Puja 25-12-2026: no one has to press a button). */
async function continueOrdersFor(keys: string[]) {
  if (!keys.length) return;
  const pieces = await prisma.bomPiece.findMany({ where: { upload: { order: { jobStatus: { not: 'INDENT_DRAFTED' }, cancelStatus: null } } }, select: { markNo: true, sectionKey: true, lengthMm: true, upload: { select: { orderId: true } } }, take: 20000 });
  const set = new Set(keys);
  const orders = [...new Set(pieces.filter((p) => set.has(itemKey(p.markNo, p.sectionKey, p.lengthMm))).map((p) => p.upload.orderId))];
  const { continueOrderJob } = await import('@/modules/poIntake/server/job');
  for (const id of orders.slice(0, 30)) await continueOrderJob(id, 'items confirmed by double validation');
}

/** Daily: every "To verify" item re-tried (job bom-check-autofix). */
export async function autoVerifyAll() {
  const keys = (await prisma.itemMaster.findMany({ where: { status: 'TO_VERIFY' }, select: { itemKey: true } })).map((x) => x.itemKey);
  const r = await autoVerifyItems(keys);
  return { verified: r.verified.length, left: r.left.length };
}
