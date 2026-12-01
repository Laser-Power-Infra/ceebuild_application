// Legacy load steps 2–3 (Puja 30-11 "past data – COMPLETE mapping"): load old sheets AS-IS into the
// read-only legacy store (lg_source + lg_row) and (re)create one view per source tab (lg_movement,
// lg_drawing, lg_equipment, lg_planning_bom, lg_derived_*, later lg_indent_domestic / lg_ad_* / …).
//
// Every cell is kept as text exactly as shown in the sheet, with source file, tab, row no. and load date.
// Idempotent on source file + tab + row: a re-run inserts only rows not loaded yet; a row whose content
// changed in a newer copy of the file is NOT overwritten (counted as "changed – legacy kept").
// Completely blank rows are not loaded and are counted. Dry-run (default) prints the count report only.
//
// Run:
//   node --env-file=.env --conditions=react-server --import tsx scripts/legacy_load.ts --dir=<folder with the files>
//        [--manifest=scripts/legacy/sources.json] [--only=S1,S4] [--apply] [--out=<report.json>]
//   ad hoc (S5–S10 later):
//   node ... scripts/legacy_load.ts --dir=<folder> --file=S5.xlsx --source=S5 --tab="DOMESTIC RM INDENT FORMAT CEEBUILD"
//        --table=lg_indent_domestic [--header-row=1] [--snapshot="30-11-2026"] [--exclude=formula_residue] [--apply]
// Exclusion rules (manifest "exclude": ["formula_residue"], S4): such rows are still loaded as-is but get
// lg_row_flags.excluded_reason, so the lg_* views, difference rules and the planning import skip them.
// Sources with "status": "EXCLUDED" (Puja's derived workbook) are never loaded.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { PrismaClient } from './db';
import { checkRows, gridToSheet, jsonToSheet, rowHash, tableName, viewColumns, viewSql, type RowCheck, type SheetData } from '../src/lib/legacy/loadCore';
import { EXCLUSION_LABELS, exclusionFor, type ExclusionRule } from '../src/lib/legacy/planningClean';
import { writeRowFlags } from '../src/lib/legacy/planningCleanDb';

interface SourceSpec {
  source: string;
  file: string;
  originalName?: string;
  tab: string;
  table?: string;
  tablePrefix?: string;
  headerRow?: number;
  snapshot?: string;
  checks?: RowCheck[];
  kind?: string;
  /** Row exclusion rules (rows still loaded as-is, flagged in lg_row_flags, hidden from the views). */
  exclude?: ExclusionRule[];
  /** "EXCLUDED": not source data (e.g. Puja's derived workbook) – never loaded again. */
  status?: string;
}

const args = process.argv.slice(2);
const opt = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const apply = args.includes('--apply');
const dir = opt('dir') ?? path.join('scratch', 'legacy');
const only = opt('only')?.split(',').map((s) => s.trim().toUpperCase());

function specs(): SourceSpec[] {
  if (opt('file')) {
    const table = opt('table');
    if (!opt('source') || !opt('tab') || !table) throw new Error('--file needs --source, --tab and --table');
    if (!/^lg_[a-z0-9_]+$/.test(table)) throw new Error('--table must look like lg_<name> (lower case)');
    const exclude = opt('exclude')?.split(',').map((x) => x.trim()) as ExclusionRule[] | undefined;
    return [{ source: opt('source')!, file: opt('file')!, tab: opt('tab')!, table, headerRow: Number(opt('header-row') ?? 1), snapshot: opt('snapshot'), exclude }];
  }
  const manifest = JSON.parse(fs.readFileSync(opt('manifest') ?? path.join('scripts', 'legacy', 'sources.json'), 'utf8')) as { sources: SourceSpec[] };
  // "kind": "powerbi" entries (S11) are extracted by scripts/powerbi_s11.ts, not read from a file.
  const picked = manifest.sources.filter((s) => s.kind !== 'powerbi' && (!only || only.includes(s.source.toUpperCase())));
  for (const s of picked.filter((x) => x.status)) console.log(`skipped ${s.source}: ${s.status}${s.status === 'PENDING_ACCESS' ? ' (export the sheet into --dir, then remove "status" in the manifest)' : ''}`);
  return picked.filter((s) => !s.status);
}

/** One entry per tab: the sheet data and the spec it came from. */
function readSource(spec: SourceSpec): { spec: SourceSpec; tab: string; table: string; sheet: SheetData; sha: string }[] {
  const file = path.join(dir, spec.file);
  const buf = fs.readFileSync(file);
  const sha = createHash('sha256').update(buf).digest('hex');
  if (file.toLowerCase().endsWith('.json')) {
    const j = JSON.parse(buf.toString('utf8'));
    return [{ spec, tab: spec.tab, table: spec.table!, sheet: jsonToSheet(j, spec.headerRow ?? 1), sha }];
  }
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: false });
  const tabs = spec.tab === '*' ? wb.SheetNames : [spec.tab];
  return tabs.map((tab) => {
    const ws = wb.Sheets[tab];
    if (!ws) throw new Error(`${spec.file}: tab "${tab}" not found (tabs: ${wb.SheetNames.join(', ')})`);
    const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r + 1 : 1;
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '', blankrows: true });
    const table = spec.table ?? tableName(spec.tablePrefix ?? 'lg_', tab);
    return { spec, tab, table, sheet: gridToSheet(grid, firstRow, spec.headerRow ?? firstRow), sha };
  });
}

export interface TabResult {
  source: string;
  file: string;
  tab: string;
  table: string;
  snapshot: string | null;
  rowsInFile: number;
  blankRows: number;
  alreadyLoaded: number;
  toInsert: number;
  inserted: number;
  changedNotOverwritten: number;
  excluded: number;
  loadedTotal: number;
  columns: number;
  exceptions: { reason: string; count: number; rows: number[] }[];
}

const prisma = new PrismaClient();

async function loadTab(t: ReturnType<typeof readSource>[number]): Promise<TabResult> {
  const { spec, tab, table, sheet, sha } = t;
  const width = Math.max(sheet.header.length, ...sheet.rows.map((r) => r.values.length));
  const columns = viewColumns(sheet.header, width);
  const fileName = spec.originalName ? `${spec.file} (${spec.originalName})` : spec.file;
  const existingSrc = await prisma.lgSource.findUnique({ where: { sourceFile_sourceTab: { sourceFile: fileName, sourceTab: tab } } });
  if (existingSrc?.status === 'EXCLUDED') throw new Error(`${fileName} / ${tab}: source is EXCLUDED (${existingSrc.statusReason ?? 'not source data'}) – not loaded.`);
  if (existingSrc && JSON.stringify(existingSrc.header) !== JSON.stringify(sheet.header)) {
    throw new Error(`${fileName} / ${tab}: header differs from the one already loaded – load it as a new source (new file name / table), legacy rows are never overwritten.`);
  }
  const existing = new Map<number, string>();
  if (existingSrc) {
    for (const r of await prisma.lgRow.findMany({ where: { sourceId: existingSrc.id }, select: { sourceRow: true, rowHash: true } })) existing.set(r.sourceRow, r.rowHash);
  }
  const fresh: { row: number; values: string[]; hash: string }[] = [];
  let already = 0;
  const changed: number[] = [];
  for (const r of sheet.rows) {
    const hash = rowHash(r.values);
    const old = existing.get(r.row);
    if (old === undefined) fresh.push({ ...r, hash });
    else if (old === hash) already++;
    else changed.push(r.row);
  }
  const exceptions = checkRows(sheet, spec.checks ?? []).map((e) => ({ reason: `Loaded – ${e.reason}`, count: e.rows.length, rows: e.rows.slice(0, 50) }));
  if (sheet.blankRows) exceptions.unshift({ reason: 'Blank row inside the sheet – not loaded', count: sheet.blankRows, rows: [] });
  if (changed.length) exceptions.push({ reason: 'Row changed in this copy of the file – legacy row kept, not overwritten', count: changed.length, rows: changed.slice(0, 50) });
  // Exclusion rules: the row is loaded as-is but flagged, so no view / rule / import uses it.
  const excludedRows = new Map<string, number[]>();
  for (const r of sheet.rows) {
    const why = exclusionFor(spec.exclude, sheet.header, r.values);
    if (why) excludedRows.set(why, [...(excludedRows.get(why) ?? []), r.row]);
  }
  for (const [why, rows] of excludedRows) exceptions.push({ reason: `Excluded – ${EXCLUSION_LABELS[why] ?? why}`, count: rows.length, rows: rows.slice(0, 50) });
  const excludedCount = [...excludedRows.values()].reduce((a, r) => a + r.length, 0);

  let inserted = 0;
  let sourceId = existingSrc?.id ?? null;
  if (apply) {
    const src =
      existingSrc ??
      (await prisma.lgSource.create({
        data: {
          sourceCode: spec.source,
          sourceFile: fileName,
          sourceTab: tab,
          legacyTable: table,
          snapshotDate: spec.snapshot ?? null,
          header: sheet.header,
          columns,
          headerRow: sheet.headerRow,
          fileSha256: sha,
        },
      }));
    sourceId = src.id;
    for (let i = 0; i < fresh.length; i += 1000) {
      const part = fresh.slice(i, i + 1000);
      inserted += await prisma.$executeRawUnsafe(
        `INSERT INTO lg_row (source_id, source_file, source_tab, source_row, vals, row_hash)
         SELECT $1, $2, $3, x.r, x.v::jsonb, x.h FROM unnest($4::int[], $5::text[], $6::text[]) AS x(r, v, h)`,
        src.id,
        fileName,
        tab,
        part.map((p) => p.row),
        part.map((p) => JSON.stringify(p.values)),
        part.map((p) => p.hash),
      );
    }
    if (spec.exclude?.length) {
      // lg_row is read-only: the flag goes to lg_row_flags (rows no longer excluded are cleared).
      const ids = await prisma.lgRow.findMany({ where: { sourceId: src.id }, select: { id: true, sourceRow: true } });
      const why = new Map<number, string>();
      for (const [w, rows] of excludedRows) for (const r of rows) why.set(r, w);
      await writeRowFlags(prisma, src.id, ids.filter((r) => why.has(r.sourceRow)).map((r) => ({ id: r.id, excludedReason: why.get(r.sourceRow)! })), 'scripts/legacy_load.ts', 'excluded_reason');
    }
    const total = await prisma.lgRow.count({ where: { sourceId: src.id } });
    await prisma.lgSource.update({
      where: { id: src.id },
      data: { rowsInFile: sheet.rows.length, rowsLoaded: total, blankRows: sheet.blankRows, exceptions, lastRunOn: new Date(), fileSha256: sha, columns: (src.columns as string[]).length >= columns.length ? src.columns! : columns },
    });
    const cols = (src.columns as string[]).length >= columns.length ? (src.columns as string[]) : columns;
    await prisma.$executeRawUnsafe(viewSql(table, src.id, cols));
    await prisma.lgLoadRun.create({
      data: {
        sourceId: src.id,
        sourceFile: fileName,
        sourceTab: tab,
        mode: 'APPLY',
        rowsInFile: sheet.rows.length,
        inserted,
        alreadyLoaded: already,
        changedNotOverwritten: changed.length,
        blankRows: sheet.blankRows,
        exceptions,
        runBy: 'scripts/legacy_load.ts',
      },
    });
    await prisma.editLog.create({
      data: {
        tableName: 'lg_source',
        recordId: src.id,
        fieldName: 'LEGACY_LOAD',
        oldValue: existingSrc ? `${existing.size} rows` : 'NONE (New Record)',
        newValue: JSON.stringify({ file: fileName, tab, table, rowsInFile: sheet.rows.length, inserted, alreadyLoaded: already, changedNotOverwritten: changed.length, excluded: excludedCount }),
        userName: 'legacy_load script',
      },
    });
  }
  const loadedTotal = apply ? await prisma.lgRow.count({ where: { sourceId: sourceId! } }) : existing.size;
  return {
    source: spec.source,
    file: fileName,
    tab,
    table,
    snapshot: spec.snapshot ?? null,
    rowsInFile: sheet.rows.length,
    blankRows: sheet.blankRows,
    alreadyLoaded: already,
    toInsert: fresh.length,
    inserted,
    changedNotOverwritten: changed.length,
    excluded: excludedCount,
    loadedTotal,
    columns: columns.length,
    exceptions,
  };
}

(async () => {
  const results: TabResult[] = [];
  for (const spec of specs()) for (const t of readSource(spec)) results.push(await loadTab(t));
  console.log(`${apply ? 'APPLIED' : 'DRY RUN (nothing written; add --apply)'} – legacy as-is load`);
  console.log(['Source', 'Tab', 'Legacy table', 'Rows in file', 'Already loaded', apply ? 'Inserted' : 'To insert', 'Changed (kept)', 'Blank', 'Excluded', 'Loaded total', 'Cols'].join(' | '));
  for (const r of results) {
    console.log([r.source, r.tab, r.table, r.rowsInFile, r.alreadyLoaded, apply ? r.inserted : r.toInsert, r.changedNotOverwritten, r.blankRows, r.excluded, r.loadedTotal, r.columns].join(' | '));
    for (const e of r.exceptions) console.log(`    exception: ${e.reason}: ${e.count}${e.rows.length ? ` (rows ${e.rows.slice(0, 10).join(', ')}${e.count > 10 ? ' …' : ''})` : ''}`);
  }
  const out = opt('out');
  if (out) fs.writeFileSync(out, JSON.stringify({ apply, at: new Date().toISOString(), results }, null, 2));
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
