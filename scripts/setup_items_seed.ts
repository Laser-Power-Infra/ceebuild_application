export {};
// M-list tracker seed (Puja 01-12-2026, not_configured_M.json): insert M01–M22 (+ one DATA_REQUEST row per
// M21 / M22 line) into setup_items. Insert-if-missing only: rows already there (edited status, owner,
// target date, remarks) are never overwritten.
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/setup_items_seed.ts [--file=<json>] [--apply]
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from './db';
import { seedRows, type MItemJson } from '../src/lib/setupItems';

const args = process.argv.slice(2);
const file = args.find((a) => a.startsWith('--file='))?.slice(7) ?? path.join('scripts', 'setup', 'not_configured_M.json');
const apply = args.includes('--apply');
const prisma = new PrismaClient();

(async () => {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { date?: string; document?: string; missing: MItemJson[] };
  const rows = seedRows(doc);
  const have = new Set((await prisma.setupItem.findMany({ select: { code: true } })).map((r) => r.code));
  const fresh = rows.filter((r) => !have.has(r.code));
  console.log(`${rows.length} rows in ${path.basename(file)}; ${have.size} already in setup_items; ${fresh.length} to insert`);
  if (apply && fresh.length) {
    await prisma.setupItem.createMany({
      data: fresh.map((r) => ({
        ...r,
        requestedOn: r.requestedOn ? new Date(`${r.requestedOn}T00:00:00Z`) : null,
        details: (r.details ?? undefined) as object | undefined,
        sourceDoc: `${doc.document ?? 'not_configured_M.json'} (${doc.date ?? ''})`,
        updatedByName: 'setup_items_seed',
      })),
    });
    await prisma.editLog.create({ data: { tableName: 'setup_items', recordId: 0, fieldName: 'SEED', oldValue: `${have.size} rows`, newValue: JSON.stringify({ file: path.basename(file), inserted: fresh.length }), userName: 'setup_items_seed script' } });
    console.log(`inserted ${fresh.length}`);
  } else if (!apply) console.log('DRY RUN – add --apply');
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
