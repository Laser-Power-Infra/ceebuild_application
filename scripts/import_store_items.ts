/**
 * Stores master importer (Puja 01-12-2026: 248 items from purchases incl. earth / GI pipes) and the purchase
 * reference list (old indent sheet × PO, 484 lines) for backward traceability.
 *
 *   npx tsx scripts/import_store_items.ts --items <purchases.csv>            dry run: items found, duplicates, categories
 *   npx tsx scripts/import_store_items.ts --items <purchases.csv> --apply    insert new items (existing keys skipped)
 *   npx tsx scripts/import_store_items.ts --refs <old_indent.csv> [--apply]  old indent lines -> rm_purchase_refs
 *
 * Items CSV: header with item / description / name, uom / unit, rate, vendor / supplier / party (export of the
 * purchase register sheet). Refs CSV: ref, section, length, qty, po, po date, vendor.
 * DRY RUN BY DEFAULT. Take a DB backup before --apply. Not run by the builder (02-12-2026).
 */
import { readFileSync } from 'fs';
import { PrismaClient } from './db';
import { itemsFromPurchaseRows, parseCsv } from '../src/lib/stores/storesMaster';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const after = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};

async function main() {
  const itemsFile = after('--items');
  const refsFile = after('--refs');
  if (!itemsFile && !refsFile) throw new Error('Give --items <csv> and / or --refs <csv>.');
  const prisma = apply ? new PrismaClient() : null;
  try {
    if (itemsFile) {
      const { items, skipped } = itemsFromPurchaseRows(parseCsv(readFileSync(itemsFile, 'utf8')));
      const byCat = new Map<string, number>();
      for (const i of items) byCat.set(i.category, (byCat.get(i.category) ?? 0) + 1);
      console.log(`Items: ${items.length} distinct (blank rows skipped: ${skipped})`);
      console.log('By category:', Object.fromEntries(byCat));
      for (const i of items.slice(0, 30)) console.log(`  ${i.category.padEnd(11)} ${i.uom.padEnd(5)} ${i.name}  (${i.purchases} purchase(s), last ${i.lastVendor ?? '-'})`);
      if (prisma) {
        let added = 0;
        for (const i of items) {
          const exists = await prisma.storeItem.findUnique({ where: { itemKey: i.key } });
          if (exists) continue;
          const row = await prisma.storeItem.create({ data: { itemKey: i.key, name: i.name, category: i.category, uom: i.uom, lastRate: i.lastRate, lastVendor: i.lastVendor, source: `IMPORT ${itemsFile}` } });
          await prisma.editLog.create({ data: { tableName: 'store_items', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ name: i.name, category: i.category, source: 'import' }), userName: 'import_store_items' } });
          added++;
        }
        console.log(`Applied: ${added} new item(s).`);
      }
    }
    if (refsFile) {
      const rows = parseCsv(readFileSync(refsFile, 'utf8'));
      const h = rows[0].map((x) => x.trim().toLowerCase());
      const col = (...n: string[]) => h.findIndex((x) => n.some((y) => x.includes(y)));
      const [cr, cs, cl, cq, cp, cd, cv] = [col('ref', 'indent'), col('section', 'item'), col('length'), col('qty', 'nos'), col('po no', 'po'), col('po date', 'date'), col('vendor', 'supplier')];
      const refs = rows.slice(1).map((r, n) => ({ ref: (cr >= 0 && r[cr]?.trim()) || `L${n + 1}`, sectionKey: String(r[cs] ?? '').toUpperCase().replace(/\s+/g, ''), lengthMm: Number(r[cl]) || null, qty: Number(r[cq]) || null, poNo: cp >= 0 ? r[cp]?.trim() || null : null, poDate: cd >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(r[cd]?.trim() ?? '') ? r[cd].trim() : null, vendor: cv >= 0 ? r[cv]?.trim() || null : null })).filter((r) => r.sectionKey);
      console.log(`Purchase refs: ${refs.length} line(s), ${refs.filter((r) => r.poNo).length} with a PO.`);
      if (prisma) {
        let added = 0;
        for (const r of refs) {
          if (await prisma.rmPurchaseRef.findUnique({ where: { oldIndentRef: r.ref } })) continue;
          await prisma.rmPurchaseRef.create({ data: { oldIndentRef: r.ref, sectionKey: r.sectionKey, lengthMm: r.lengthMm, qty: r.qty, poNo: r.poNo, poDate: r.poDate ? new Date(r.poDate + 'T00:00:00Z') : null, vendorName: r.vendor, matchHow: r.poNo ? 'MANUAL' : 'NONE', confirmed: !!r.poNo, source: `IMPORT ${refsFile}`, updatedByName: 'import_store_items' } });
          added++;
        }
        console.log(`Applied: ${added} new purchase ref(s).`);
      }
    }
    if (!apply) console.log('\nDry run – nothing written. Add --apply after a DB backup.');
  } finally {
    await prisma?.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
