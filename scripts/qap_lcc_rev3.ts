export {};
// LCC Chheligada (order #5, PO 42008150): record QAP CB/QAP/MSDSS/001 Rev 3 dated 01-12-2026, sent to
// LCC (Puja's mail 01-12-2026: steel make = "standard makes as per IS 2062" instead of the
// client / WRD-approved make; nothing else changed). Idempotent: does nothing once Rev 3 is stored.
// The order's fill override for the make is changed (audited), the WRD-make clarification dropped,
// and Rev 3 stored as SENT with the issued document ref. Revs 1–2 were issued outside the app.
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/qap_lcc_rev3.ts [--dry]
import { prisma } from '../src/lib/prisma';
import { recordIssuedRevision } from '../src/modules/qap/server/service';
import type { AuthUser } from '../src/lib/auth/server';

const ORDER_ID = 5;
const MAKE = 'standard makes as per IS 2062';
const dry = process.argv.includes('--dry');

(async () => {
  const order = await prisma.order.findUnique({ where: { id: ORDER_ID }, select: { poNumber: true } });
  if (order?.poNumber !== '42008150') throw new Error(`Order ${ORDER_ID} is not PO 42008150`);
  const q = await prisma.orderQap.findUnique({ where: { orderId: ORDER_ID }, include: { revisions: { select: { rev: true } } } });
  if (!q) throw new Error('Order 5 has no QAP yet – generate it first.');
  if (q.revisions.some((r) => r.rev === 3)) {
    console.log(`${q.qapNo}: Rev 3 already recorded – nothing to do.`);
    process.exit(0);
  }
  const u =
    (await prisma.user.findFirst({ where: { OR: [{ username: { contains: 'minmoy', mode: 'insensitive' } }, { name: { contains: 'minmoy', mode: 'insensitive' } }] } })) ??
    (await prisma.user.findFirst({ where: { role: 'Admin' }, orderBy: { id: 'asc' } }));
  if (!u) throw new Error('No user to record the change.');
  const user = { id: u.id, username: u.username, name: `${u.name ?? u.username} (QAP Rev 3, Puja 01-12)`, role: 'Admin' } as AuthUser;

  const before = (q.overrides ?? {}) as { fill?: Record<string, string>; clarifications?: [string, string][] };
  const after = {
    ...before,
    fill: { ...(before.fill ?? {}), approved_make_clause: MAKE },
    ...(Array.isArray(before.clarifications) ? { clarifications: before.clarifications.filter(([h]) => !/approved make/i.test(String(h))) } : {}),
  };
  console.log('make:', before.fill?.approved_make_clause ?? '(default)', '->', MAKE);
  console.log('clarifications:', before.clarifications?.length ?? '(default)', '->', after.clarifications?.length ?? '(default)');
  if (dry) {
    console.log('dry run – nothing saved');
    process.exit(0);
  }
  await prisma.$transaction(async (tx) => {
    await tx.orderQap.update({ where: { id: q.id }, data: { overrides: after } });
    await tx.editLog.create({
      data: { tableName: 'order_qaps', recordId: q.id, fieldName: 'overrides', oldValue: JSON.stringify(before), newValue: JSON.stringify(after), userId: user.id, userName: `${user.name} (${user.username})` },
    });
  });
  const r = await recordIssuedRevision(
    ORDER_ID,
    {
      rev: 3,
      date: '2026-12-01',
      sentTo: 'LCC Engineering (for approval)',
      changeNote: 'Steel make: standard makes as per IS 2062 (was client-approved make); nothing else changed. Revs 1–2 issued outside the app.',
      issuedRef: 'CB/QAP/MSDSS/001 Rev 3 dated 01-12-2026',
    },
    user,
  );
  console.log(`${q.qapNo}: Rev ${r.rev} recorded, status ${r.status}, missing: ${r.missing.join(', ') || 'none'}`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
