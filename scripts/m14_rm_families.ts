export {};
// M14 (Puja 01-12-2026, audit B task 4): RM rate families PLATE / SQ / ROD (round bar, "RD") + Round 20.
//  1. Round 20 in the section master (key RB20 – sectionKey() maps "RD 20" / "Round 20" / "Rod 20" to RB20),
//     standard kg/m = π/4 · d² · 0.00785 = 2.466. An existing row is never overwritten: only empty
//     section_type / std_basis are filled and a kg/m difference is reported.
//  2. RM_RATE family rows for PLATE / SQ / ROD, ONLY from a real source rate in the DB: the latest
//     PO date in erp_po_lines (Power BI PO details, unit kg, qty-weighted on that date) – same rule as
//     the ERP import. A family with no PO is listed as missing (nothing is invented). A family that
//     already has a row on / after that PO date with the same value is skipped (idempotent).
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/m14_rm_families.ts [--apply]
import { prisma } from '../src/lib/prisma';

const apply = process.argv.includes('--apply');
const WHO = { createdByName: 'M14 RM families script' };
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const FAMILY_ITEM: Record<string, RegExp> = {
  PLATE: /^M\.?\s?S\.? ?PLATE/i,
  SQ: /^M\.?\s?S\.? ?SQ(UARE)?\.? ?BAR/i,
  ROD: /^M\.?\s?S\.? ?ROUND|^NON ALLOY STEEL ROUND/i,
};

async function round20() {
  const d = 20;
  const std = r3((Math.PI / 4) * d * d * 0.00785);
  const row = await prisma.sectionMaster.findUnique({ where: { sectionKey: 'RB20' } });
  if (!row) {
    console.log(`RB20 missing -> ${apply ? 'ADD' : 'would add'} Round bar 20 dia, ${std} kg/m`);
    if (apply) {
      const c = await prisma.sectionMaster.create({ data: { sectionKey: 'RB20', label: 'Round bar 20 dia', kgPerM: std, sectionType: 'ROUND', stdBasis: 'π/4·d²·0.00785', kgLocked: true, source: 'M14 RM families (std formula)' } });
      await prisma.editLog.create({ data: { tableName: 'section_master', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ sectionKey: 'RB20', kgPerM: std }), userName: WHO.createdByName } });
    }
    return;
  }
  const kg = row.kgPerM.toNumber();
  console.log(`RB20 exists (id ${row.id}): ${kg} kg/m, standard ${std} (diff ${r3(kg - std)}) – kg/m kept`);
  const fill: Record<string, string> = {};
  if (!row.sectionType) fill.sectionType = 'ROUND';
  if (!row.stdBasis) fill.stdBasis = 'π/4·d²·0.00785';
  if (Object.keys(fill).length) {
    console.log(`  ${apply ? 'fill' : 'would fill'} ${JSON.stringify(fill)}`);
    if (apply) {
      await prisma.sectionMaster.update({ where: { id: row.id }, data: fill });
      await prisma.editLog.create({ data: { tableName: 'section_master', recordId: row.id, fieldName: Object.keys(fill).join(','), oldValue: null, newValue: JSON.stringify(fill), userName: WHO.createdByName } });
    }
  }
}

async function familyRates() {
  const po = await prisma.erpPoLine.findMany({ where: { rate: { gt: 0 }, poQty: { gt: 0 } } });
  const missing: string[] = [];
  for (const [fam, re] of Object.entries(FAMILY_ITEM)) {
    const lines = po.filter((p) => re.test((p.itemName ?? '').trim()) && /^KGS?$/i.test(p.uom ?? '') && p.orderDate);
    if (!lines.length) {
      missing.push(fam);
      continue;
    }
    const last = lines.reduce((m, p) => (p.orderDate! > m ? p.orderDate! : m), lines[0].orderDate!);
    const day = lines.filter((p) => p.orderDate!.getTime() === last.getTime());
    const qty = day.reduce((s, p) => s + p.poQty!.toNumber(), 0);
    const amt = day.reduce((s, p) => s + p.poQty!.toNumber() * p.rate!.toNumber(), 0);
    const value = Math.round((amt / qty) * 100) / 100;
    const date = last.toISOString().slice(0, 10);
    const party = [...new Set(day.map((p) => p.party ?? ''))].join(', ').slice(0, 120);
    const prev = await prisma.costRate.findFirst({ where: { kind: 'RM_RATE', subject: fam, effectiveFrom: { lte: last }, withdrawnAt: null }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
    const newer = await prisma.costRate.findFirst({ where: { kind: 'RM_RATE', subject: fam, effectiveFrom: { gt: last }, withdrawnAt: null } });
    const tag = `${fam}: latest PO ${date} Rs ${value}/kg (${r3(qty)} kg, ${party})`;
    if (newer) {
      console.log(`${tag} – SKIP, a newer ${fam} row exists (${newer.effectiveFrom.toISOString().slice(0, 10)} Rs ${newer.value})`);
      continue;
    }
    if (prev && Math.abs(prev.value.toNumber() - value) <= 0.005) {
      console.log(`${tag} – SKIP, unchanged`);
      continue;
    }
    console.log(`${tag} – ${apply ? 'ADD' : 'would add'}`);
    if (apply) {
      const c = await prisma.costRate.create({
        data: { kind: 'RM_RATE', subject: fam, value, unit: 'Rs/kg', effectiveFrom: last, rateType: 'PO', supplier: party, owner: 'Purchase', updateFreqDays: 1, source: `Power BI PO details (${date}, qty-weighted) – M14 family seed`, ...WHO },
      });
      await prisma.editLog.create({ data: { tableName: 'cost_rates', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind: 'RM_RATE', subject: fam, value, date }), userName: WHO.createdByName } });
    }
  }
  console.log(missing.length ? `MISSING family rates (no kg PO in the DB): ${missing.join(', ')}` : 'No family rate missing.');
}

(async () => {
  console.log(apply ? '== APPLY ==' : '== DRY RUN (add --apply) ==');
  await round20();
  await familyRates();
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
