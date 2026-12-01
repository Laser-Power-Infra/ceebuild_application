export {};
// Puja 01-12-2026 (M-list, high priority) – planning register clean-up on the rows already loaded:
//  1. S4 (lg_planning_bom): flag the formula-residue rows (and the rows with no PLANING NO) in lg_row_flags
//     (lg_row itself is read-only: rules lg_row_no_update / lg_row_no_delete).
//  2. Puja's derived workbook (source DERIVED, "Data_Derived_from_Samrat_30-11.xlsx"): lg_source status EXCLUDED.
//  3. Recreate the per-source views (they skip excluded rows and EXCLUDED sources).
//  4. Repeated planning lines: lg_row_flags.duplicate_of (S4) and register_lines.duplicate_of_id (keep first).
// Flags only – no legacy / register row is changed or deleted. Every change is written to edit_logs.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/legacy_clean_planning.ts [--apply] [--out=<report.json>]

import fs from 'node:fs';
import { PrismaClient } from './db';
import { viewSql } from '../src/lib/legacy/loadCore';
import { EXCLUSION_LABELS } from '../src/lib/legacy/planningClean';
import { applyRegisterDuplicates, registerDuplicates, s4Duplicates, s4Exclusions, writeRowFlags } from '../src/lib/legacy/planningCleanDb';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const out = args.find((a) => a.startsWith('--out='))?.slice(6);
const DERIVED_REASON = "Puja 01-12-2026: her derived workbook (Ceebuild_Data_Derived_from_Samrat_Files_30-11-2026.xlsx) is a calculation, not source data – the app computes these figures itself.";

const prisma = new PrismaClient();
const log = (tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: string) =>
  prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue: newValue.slice(0, 4000), userName: 'legacy_clean_planning script' } });

(async () => {
  console.log(apply ? 'APPLY – planning register clean-up' : 'DRY RUN – planning register clean-up (add --apply)');
  const report: Record<string, unknown> = { apply, at: new Date().toISOString() };

  // 1. S4 exclusions.
  const ex = await s4Exclusions(prisma);
  const byReason = new Map<string, number[]>();
  for (const r of ex.rows) if (r.reason) byReason.set(r.reason, [...(byReason.get(r.reason) ?? []), r.row]);
  const toSet = ex.rows.filter((r) => r.reason !== r.current);
  const excludedTotal = ex.rows.filter((r) => r.reason).length;
  console.log(`S4 rows ${ex.rows.length}: excluded ${excludedTotal} (${[...byReason].map(([k, v]) => `${k} ${v.length}`).join(', ')}), kept ${ex.rows.length - excludedTotal}; to change ${toSet.length}`);
  report.s4 = { rows: ex.rows.length, excluded: excludedTotal, kept: ex.rows.length - excludedTotal, byReason: Object.fromEntries([...byReason].map(([k, v]) => [k, { label: EXCLUSION_LABELS[k], count: v.length, rows: v }])) };
  if (apply && ex.sourceId) {
    await writeRowFlags(prisma, ex.sourceId, ex.rows.filter((r) => r.reason).map((r) => ({ id: r.id, excludedReason: r.reason })), 'legacy_clean_planning', 'excluded_reason');
    const src = await prisma.lgSource.findUnique({ where: { id: ex.sourceId } });
    const exc = ((src?.exceptions as { reason: string; count: number; rows: number[] }[]) ?? []).filter((e) => !e.reason.startsWith('Excluded – '));
    for (const [k, v] of byReason) exc.push({ reason: `Excluded – ${EXCLUSION_LABELS[k]}`, count: v.length, rows: v.slice(0, 50) });
    await prisma.lgSource.update({ where: { id: ex.sourceId }, data: { exceptions: exc } });
    if (toSet.length) await log('lg_row_flags', ex.sourceId, 'excluded_reason', null, JSON.stringify({ source: 'S4', changed: toSet.length, excluded: excludedTotal, byReason: Object.fromEntries([...byReason].map(([k, v]) => [k, v.length])) }));
  }

  // 2. Derived workbook sources.
  const derived = await prisma.$queryRawUnsafe<{ id: number; sourceTab: string; legacyTable: string; rowsLoaded: number; status: string }[]>(
    `SELECT id, source_tab AS "sourceTab", legacy_table AS "legacyTable", rows_loaded AS "rowsLoaded", status FROM lg_source
     WHERE source_code = 'DERIVED' OR source_file ILIKE '%Derived_from_Samrat%' ORDER BY id`,
  );
  const derivedRows = await prisma.lgRow.count({ where: { sourceId: { in: derived.map((d) => d.id) } } });
  console.log(`Derived workbook: ${derived.length} tabs, ${derivedRows} rows -> EXCLUDED (${derived.filter((d) => d.status !== 'EXCLUDED').length} to change)`);
  report.derived = derived.map((d) => ({ id: d.id, tab: d.sourceTab, table: d.legacyTable, rows: d.rowsLoaded, status: d.status }));
  if (apply)
    for (const d of derived.filter((x) => x.status !== 'EXCLUDED')) {
      // Raw SQL: works whichever generated client is installed.
      await prisma.$executeRawUnsafe(`UPDATE lg_source SET status = 'EXCLUDED', status_reason = $2, status_changed_at = now() WHERE id = $1`, d.id, DERIVED_REASON);
      await log('lg_source', d.id, 'status', d.status, 'EXCLUDED');
    }

  // 3. Views (file sources; S11 Power BI views are rebuilt by its own run with the same rule).
  const sources = await prisma.lgSource.findMany({ where: { NOT: { sourceCode: 'S11' } }, orderBy: { id: 'asc' } });
  if (apply) for (const s of sources) await prisma.$executeRawUnsafe(viewSql(s.legacyTable, s.id, s.columns as string[]));
  console.log(`Views ${apply ? 'recreated' : 'to recreate'}: ${sources.length}`);

  // 4. Duplicates.
  const lgDup = await s4Duplicates(prisma);
  const regDup = apply ? await applyRegisterDuplicates(prisma) : await registerDuplicates(prisma);
  if (apply) {
    if (ex.sourceId) {
      await writeRowFlags(prisma, ex.sourceId, [...lgDup].map(([id, kept]) => ({ id, duplicateOf: kept })), 'legacy_clean_planning', 'duplicate_of');
      await log('lg_row_flags', ex.sourceId, 'duplicate_of', null, JSON.stringify({ source: 'S4', duplicates: lgDup.size }));
    }
    await log('register_lines', 0, 'duplicate_of_id', null, JSON.stringify({ duplicates: regDup.size }));
  }
  const regStats = await prisma.$queryRawUnsafe<{ planning_no: string; po_number: string; mark_no: string | null; lines: number; req_nos: string | null; dup_nos: string | null; dup_kg: string | null }[]>(
    `SELECT p.planning_no, l.po_number, l.mark_no, count(*)::int + 1 AS lines, max(l.req_nos)::text AS req_nos, sum(l.req_nos)::text AS dup_nos, round(sum(l.req_kg), 1)::text AS dup_kg
     FROM register_lines l JOIN register_planning_lots p ON p.id = l.lot_id WHERE l.id = ANY($1::int[])
     GROUP BY 1, 2, 3 ORDER BY count(*) DESC`,
    [...regDup.keys()],
  );
  const dupNos = regStats.reduce((a, r) => a + Number(r.dup_nos ?? 0), 0);
  const dupKg = regStats.reduce((a, r) => a + Number(r.dup_kg ?? 0), 0);
  console.log(`Duplicates: S4 legacy rows ${lgDup.size}; register_lines ${regDup.size} in ${regStats.length} groups (over-stated requirement ${dupNos.toLocaleString('en-IN')} pcs / ${(dupKg / 1000).toFixed(1)} MT)`);
  for (const r of regStats.slice(0, 15)) console.log(`   ${r.planning_no} / ${r.po_number} / ${r.mark_no}: ${r.lines} lines of ${r.req_nos} pcs`);
  report.duplicates = { s4LegacyRows: lgDup.size, registerLines: regDup.size, groups: regStats, overstatedPcs: dupNos, overstatedKg: Math.round(dupKg) };

  if (out) fs.writeFileSync(out, JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? String(v) : v), 2));
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
