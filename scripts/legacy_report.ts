// Count report for the legacy load (Puja 30-11 steps 1–7 + difference rules): rows in file vs loaded per
// source / tab with exceptions and reasons, link checks, masters built and differences per rule.
// Writes <out>.md and <out>.xlsx.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/legacy_report.ts --out=<path without extension>
//        [--masters=<legacy_masters --out json>]

import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { PrismaClient } from './db';

const args = process.argv.slice(2);
const opt = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const out = opt('out') ?? 'legacy_report';
const mastersJson = opt('masters');
const prisma = new PrismaClient();
const q = <T>(s: string) => prisma.$queryRawUnsafe<T[]>(s);
const n = (v: unknown) => Number(v ?? 0).toLocaleString('en-IN');

(async () => {
  const sources = await prisma.lgSource.findMany({ orderBy: { id: 'asc' } });
  const [link] = await q<Record<string, number>>(`
    WITH mv AS (SELECT DISTINCT "PLANNING_BOM SLNO" k FROM lg_movement WHERE coalesce("PLANNING_BOM SLNO", '') <> ''),
         pl AS (SELECT DISTINCT "PLANING NO" || '@' || "BOM SLNO" k FROM lg_planning_bom WHERE "PLANING NO" <> '')
    SELECT (SELECT count(*) FROM mv)::int AS mv_keys,
           (SELECT count(*) FROM mv WHERE k IN (SELECT k FROM pl))::int AS mv_keys_matched,
           (SELECT count(*) FROM lg_movement WHERE "PLANNING_BOM SLNO" <> '' AND "PLANNING_BOM SLNO" NOT IN (SELECT k FROM pl))::int AS orphan_rows,
           (SELECT count(*) FROM lg_planning_bom WHERE "PLANING NO" <> '')::int AS plan_lines,
           (SELECT count(*) FROM lg_planning_bom p WHERE "PLANING NO" <> '' AND "PLANING NO" || '@' || "BOM SLNO" NOT IN (SELECT k FROM mv))::int AS never_moved`);
  const orphans = await q<{ k: string; rows: number }>(`SELECT "PLANNING_BOM SLNO" k, count(*)::int rows FROM lg_movement WHERE "PLANNING_BOM SLNO" <> '' AND "PLANNING_BOM SLNO" NOT IN (SELECT "PLANING NO" || '@' || "BOM SLNO" FROM lg_planning_bom WHERE "PLANING NO" <> '') GROUP BY 1 ORDER BY 1`);
  const [drg] = await q<Record<string, number>>(`
    WITH d AS (SELECT DISTINCT upper(btrim("Drg Mark No")) m FROM lg_drawing)
    SELECT count(*)::int AS lines, count(*) FILTER (WHERE upper(btrim(regexp_replace("Drg Mark No", '^[0-9]+ (?=[A-Za-z]+-[0-9])', ''))) IN (SELECT m FROM d))::int AS with_drawing
    FROM lg_planning_bom WHERE "PLANING NO" <> ''`);
  const items = await q<{ status: string; n: number }>(`SELECT status, count(*)::int n FROM item_master GROUP BY 1 ORDER BY 1`);
  const itemLinks = await q<{ role: string; n: number }>(`SELECT role, count(*)::int n FROM item_legacy_links GROUP BY 1 ORDER BY 1`);
  const [alt] = await q<{ merged: number; codes: number }>(`SELECT count(*) FILTER (WHERE cardinality(alt_codes) > 0)::int merged, sum(cardinality(alt_codes))::int codes FROM item_master`);
  const parties = await prisma.partyMaster.findMany({ include: { aliases: true }, orderBy: { name: 'asc' } });
  const secs = await q<{ type: string; raw: boolean; locked: boolean; n: number }>(`SELECT coalesce(section_type, '-') AS type, is_raw_material raw, kg_locked locked, count(*)::int n FROM section_master GROUP BY 1, 2, 3 ORDER BY 1`);
  const secTotal = await prisma.sectionMaster.count();
  const machines = await q<{ status: string; active: boolean; n: number }>(`SELECT coalesce(machine_status, 'not in S3') status, active, count(*)::int n FROM machines GROUP BY 1, 2 ORDER BY 1, 2`);
  const machTotal = await prisma.machine.count();
  const rules = await prisma.legacyDiffRule.findMany({ orderBy: { sortOrder: 'asc' } });
  const diffCounts = await q<{ rule_code: string; status: string; n: number }>(`SELECT rule_code, status, count(*)::int n FROM legacy_differences WHERE active GROUP BY 1, 2`);
  const [reg] = await q<{ lines: number; linked: number }>(`SELECT count(*)::int lines, count(lg_row_id)::int linked FROM register_lines WHERE source = 'REGISTER_2811'`);
  const m = mastersJson ? (JSON.parse(fs.readFileSync(mastersJson, 'utf8')) as Record<string, any>) : null;

  const md: string[] = [];
  md.push('# Legacy load – count report (steps 1–7)', '', `Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC on the live DB. Old data is loaded AS-IS (all cells as text, read-only: \`lg_row\` + one view per source tab). Nothing cleaned, merged or deleted; legacy rows are never overwritten (re-run inserts only new rows).`, '');
  md.push('## 1. Sources – rows in file vs rows loaded', '', '| Source | File | Tab | Legacy table | Snapshot | Rows in file | Rows loaded | Columns | Exceptions (reason: rows) |', '|---|---|---|---|---|---:|---:|---:|---|');
  const srcSheet: unknown[][] = [['Source', 'File', 'Tab', 'Legacy table', 'Snapshot', 'Rows in file', 'Rows loaded', 'Blank rows (not loaded)', 'Columns', 'Exceptions']];
  for (const s of sources) {
    const ex = (s.exceptions as { reason: string; count: number }[]).map((e) => `${e.reason}: ${n(e.count)}`).join('; ') || 'none';
    md.push(`| ${s.sourceCode} | ${s.sourceFile} | ${s.sourceTab} | \`${s.legacyTable}\` | ${s.snapshotDate ?? ''} | ${n(s.rowsInFile)} | ${n(s.rowsLoaded)} | ${(s.columns as string[]).length} | ${ex} |`);
    srcSheet.push([s.sourceCode, s.sourceFile, s.sourceTab, s.legacyTable, s.snapshotDate ?? '', s.rowsInFile, s.rowsLoaded, s.blankRows, (s.columns as string[]).length, ex]);
  }
  const tf = sources.reduce((a, s) => a + s.rowsInFile, 0);
  const tl = sources.reduce((a, s) => a + s.rowsLoaded, 0);
  md.push(`| **Total** | | | | | **${n(tf)}** | **${n(tl)}** | | |`, '');
  md.push('Not loaded yet (no access / not received): S5 RM indent sheet, S6 AD report, S7 Power BI export, S8 CEEBUILD masters, S9 item-wise quotations, S10 process flow (purchase), Tally. They load with the same script (`scripts/legacy_load.ts --file=… --source=S5 --tab=… --table=lg_indent_domestic`, dry-run first). S4 is the 28-11 snapshot; the 30-11 snapshot copy Puja mentions is not accessible yet – when it is, it loads as a new source (old rows are kept).', '');

  md.push('## 2. Link checks (Puja tab 3 / 4)', '', '| Check | Result |', '|---|---|');
  const checks: [string, string][] = [
    ['S4 planning ↔ S1 movement (PLANING NO + BOM SLNO = PLANNING_BOM SLNO)', `${n(link.mv_keys_matched)} of ${n(link.mv_keys)} movement keys match; ${orphans.length} keys (${n(link.orphan_rows)} rows) not in planning: ${orphans.map((o) => `${o.k} (${o.rows})`).join(', ')}; ${n(link.never_moved)} of ${n(link.plan_lines)} planning lines have no movement`],
    ['S4 planning ↔ S2 drawings (mark)', `${n(drg.with_drawing)} of ${n(drg.lines)} planning lines find their mark in the drawing register`],
    ['register_lines (cleaned 28-11 import) ↔ lg_planning_bom', `${n(reg.linked)} of ${n(reg.lines)} lines linked (register_lines.lg_row_id, same sheet row + planning no + BOM sl no)`],
  ];
  for (const [a, b] of checks) md.push(`| ${a} | ${b} |`);
  md.push('');

  md.push('## 3. Masters (steps 4–7)', '');
  md.push(`**Section master (step 4)** – ${n(secTotal)} sections (${m ? `${m.sections.before} before, ${m.sections.created} added, ${m.sections.updated} extended` : ''}). Std kg/m locked for raw material (IS 808 / IS 1239 / W×T×0.00785 / d²×0.00617); existing kg/m never changed here (differences → rule X2); bought-outs have weight per piece (sized plates calculated, bolts / nuts / washers / mesh to be given).`, '');
  md.push('| Type | Raw material | kg/m locked | Sections |', '|---|---|---|---:|');
  for (const s of secs) md.push(`| ${s.type} | ${s.raw ? 'yes' : 'no'} | ${s.locked ? 'yes' : 'no'} | ${s.n} |`);
  if (m?.sections?.exceptions?.length) {
    md.push('', 'Sections seen in S1 / S4 but not added (no standard weight):', '');
    for (const e of m.sections.exceptions) md.push(`- ${e.label} (${e.key}, ${e.rows} rows) – ${e.reason}`);
  }
  md.push('', `**Item master (step 5)** – ${n(items.reduce((a, i) => a + i.n, 0))} items: ${items.map((i) => `${i.status} ${n(i.n)}`).join(', ')}. Key = mark + section + length; unit weight always calculated (view \`item_master_std\`). Tab 8b has 1,107 proposed codes; ${n(alt.codes)} of them share a key with another code (same mark + section + length, other description) and are kept as alt codes on ${n(alt.merged)} items (rule X3). ${m ? `${m.items.fromS1Only} items only in S1 and ${m.items.fromS4Only} only in S4 got new codes after CB-1107.` : ''} TO_VERIFY items (legacy MISMATCH or only placeholder 1.0) are blocked from new indents until an Admin confirms them (Legacy data → Item master). Legacy links: ${itemLinks.map((l) => `${l.role} ${n(l.n)}`).join(', ')}.`, '');
  md.push(`**Party master (step 6)** – ${parties.length} parties, ${n(parties.reduce((a, p) => a + p.aliases.length, 0))} spellings as aliases. GST / PAN / address blank (from Tally later).`, '', '| Party | Types | Aliases |', '|---|---|---|');
  for (const p of parties) md.push(`| ${p.name} | ${p.partyTypes.join(', ')} | ${p.aliases.map((a) => a.alias).join(' ; ')} |`);
  md.push('', `**Machine master (step 7)** – ${machTotal} machines (${m ? `S3 ${m.machines.s3Rows}: ${m.machines.matched} matched on code, ${m.machines.added} added inactive` : ''}). Blank S3 status → "To confirm".`, '', '| S3 status | Active in app | Machines |', '|---|---|---:|');
  for (const x of machines) md.push(`| ${x.status} | ${x.active ? 'yes' : 'no'} | ${x.n} |`);
  if (m) md.push('', `Matched: ${m.machines.matchedCodes.join(', ')}.`, '', `Added (inactive): ${m.machines.addedCodes.join(', ')}. Probably the same machine under another code – to confirm: HN-1 ~ BULL, MW1 / MW2 / MW 3 ~ W1 / W2 / W3, AR1 ~ ARC1, ARC - 2 ~ 201I, HP-2 ~ HYD-PRESS, AM1 ~ ANN1.`);
  md.push('');

  md.push('## 4. Differences per rule (old value kept, review open / accepted / corrected)', '', '| Rule | What | State | Open | Accepted | Corrected | Needs |', '|---|---|---|---:|---:|---:|---|');
  const ruleSheet: unknown[][] = [['Rule', 'What', 'Flag when', 'State', 'Open', 'Accepted', 'Corrected', 'Needs']];
  for (const r of rules) {
    const c = (st: string) => diffCounts.find((d) => d.rule_code === r.code && d.status === st)?.n ?? 0;
    const state = r.status === 'ACTIVE' ? 'run' : r.status === 'MERGED' ? 'merged' : 'pending source';
    md.push(`| ${r.code} | ${r.title} | ${state} | ${r.status === 'ACTIVE' ? n(c('open')) : '–'} | ${r.status === 'ACTIVE' ? c('accepted') : '–'} | ${r.status === 'ACTIVE' ? c('corrected') : '–'} | ${r.needs ?? ''} |`);
    ruleSheet.push([r.code, r.title, r.flagWhen, state, c('open'), c('accepted'), c('corrected'), r.needs ?? '']);
  }
  md.push('', 'Screen: Administration → Legacy Data (past sheets) – count report, rules, differences (filter by rule / status; Admin writes remarks and sets accepted / corrected, logged in edit_logs) and the item master.', '');

  fs.writeFileSync(`${out}.md`, md.join('\n'));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(srcSheet), 'Sources');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Check', 'Result'], ...checks]), 'Link checks');
  const exRows: unknown[][] = [['Source', 'Tab', 'Exception', 'Rows', 'Sheet rows (first 50)']];
  for (const s of sources) for (const e of s.exceptions as { reason: string; count: number; rows: number[] }[]) exRows.push([s.sourceCode, s.sourceTab, e.reason, e.count, e.rows.join(', ')]);
  for (const o of orphans) exRows.push(['S1', 'Sheet1', `Planning key ${o.k} not in S4`, o.rows, '']);
  if (m?.sections?.exceptions) for (const e of m.sections.exceptions) exRows.push(['S1/S4', '', `Section ${e.label} (${e.key}): ${e.reason}`, e.rows, '']);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exRows), 'Exceptions');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Status', 'Items'], ...items.map((i) => [i.status, i.n])]), 'Items');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Party', 'Types', 'Aliases', 'Alias count'], ...parties.map((p) => [p.name, p.partyTypes.join(', '), p.aliases.map((a) => a.alias).join(' ; '), p.aliases.length])]), 'Parties');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['S3 status', 'Active', 'Machines'], ...machines.map((x) => [x.status, x.active ? 'yes' : 'no', x.n])]), 'Machines');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Type', 'Raw material', 'Locked', 'Sections'], ...secs.map((s) => [s.type, s.raw ? 'yes' : 'no', s.locked ? 'yes' : 'no', s.n])]), 'Sections');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ruleSheet), 'Difference rules');
  XLSX.writeFile(wb, `${out}.xlsx`);
  console.log(`Wrote ${out}.md and ${out}.xlsx`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
