// M14b audit A (Puja 01-12-2026): seed
//  - NB_RATE SMALL_LOT Rs 147/kg (Fasteners India May/Jun-2026, 146–148; 172–175 incl.) and
//    NB_SMALL_LOT_KG = 100 kg (below this total bolt kg the small-lot rate is used).
//  - sqm per set 28.8 (one KESCo DTR fencing enclosure) on the KESCo docket's per-sqm items where blank.
// Idempotent; never overwrites a value already set. Every change goes to edit_logs.
//   node --env-file=.env --conditions=react-server --import tsx scripts/m14b_auditA_seed.ts [--dry] [--user=<admin id>]

export {};

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const userId = Number(args.find((a) => a.startsWith('--user='))?.split('=')[1] ?? 1);
const KESCO_DOCKET = 'CEE-000536';
const KESCO_SQM_PER_SET = '28.8';

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { addRate } = await import('../src/modules/costing/server/master');
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u || u.role !== 'Admin') throw new Error(`User ${userId} must be an Admin`);
  const user = { id: u.id, username: u.username, name: u.name, role: 'Admin' as const };

  const seeds = [
    { kind: 'NB_RATE', subject: 'SMALL_LOT', value: 147, unit: 'Rs/kg', effectiveFrom: '2026-06-01', rateType: 'PO', supplier: 'Fasteners India', owner: 'Purchase – Baptu', updateFreqDays: 30, source: 'Puja 01-12-2026: small lots < 100 kg (M20 nut + washer, Fasteners India May/Jun-2026) Rs 146–148/kg (172–175 incl.)' },
    { kind: 'NB_SMALL_LOT_KG', subject: 'DEFAULT', value: 100, unit: 'kg', effectiveFrom: '2026-06-01', rateType: 'ACTUAL', owner: 'Puja', source: 'Puja 01-12-2026: DEFAULT nuts & bolts rate for >= 100 kg, small-lot rate below' },
  ];
  for (const s of seeds) {
    const exists = await prisma.costRate.findFirst({ where: { kind: s.kind, subject: s.subject } });
    if (exists) {
      console.log(`skip ${s.kind} ${s.subject} (already ${exists.value.toString()} ${exists.unit})`);
      continue;
    }
    if (!dry) await addRate(s, user);
    console.log(`add  ${s.kind} ${s.subject} = ${s.value} ${s.unit}`);
  }

  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: KESCO_DOCKET }, select: { id: true, uom: true, sqmPerSet: true, itemNameParty: true } });
  const { quoteUnit } = await import('../src/lib/costing/units');
  for (const i of items) {
    if (quoteUnit(i.uom) !== 'SQM' || i.sqmPerSet) continue;
    if (!dry) {
      await prisma.itemTable.update({ where: { id: i.id }, data: { sqmPerSet: KESCO_SQM_PER_SET } });
      await prisma.editLog.create({ data: { tableName: 'iteam-table', recordId: i.id, fieldName: 'sqmPerSet', oldValue: null, newValue: KESCO_SQM_PER_SET, userId: u.id, userName: `${u.name} (m14b seed: 28.8 sqm per KESCo enclosure)` } });
    }
    console.log(`item ${i.id} sqm per set = ${KESCO_SQM_PER_SET} (${String(i.itemNameParty).slice(0, 60)})`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
