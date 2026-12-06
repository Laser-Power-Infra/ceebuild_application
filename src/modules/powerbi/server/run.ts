import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { callN8n, n8nConfigured } from '@/lib/n8n';
import { authStatus, NOT_CONFIGURED, PowerBiError } from '@/lib/powerbi/auth';
import { datasources as fetchDatasources, discover, distinctCount, extractTable, type Datasource, type Extracted, type PbiDeps } from '@/lib/powerbi/client';
import { alertRecipients, keyFor, s11Config, type KeySpec } from '@/lib/powerbi/config';
import type { DiscoveredTable } from '@/lib/powerbi/dax';
import { planAppend, proposeKey, type ExistingVersion, type KeyProposal } from '@/lib/powerbi/keys';
import { matchPages, ruleSourceRows } from '@/lib/powerbi/ruleMap';
import { discoveryReport, type ReportTable } from '@/lib/powerbi/report';
import { ident, tableName, viewColumns, viewSql } from '@/lib/legacy/loadCore';

// S11 Power BI run (Puja 01-12-2026): discovery (COLUMNSTATISTICS, row counts, datasources, key proposal,
// page / rule match) and, for EXTRACT, every table appended AS-IS into the legacy store (lg_source /
// lg_row, view lg_s11_<table> + lg_s11_<table>_latest) by key, plus the latest snapshot (replaced).
// Legacy rows are never updated: a changed row with the same key is inserted as a new version.

export type RunKind = 'EXTRACT' | 'DISCOVER';
export type RunStatus = 'RUNNING' | 'OK' | 'PARTIAL' | 'FAILED' | 'NOT_CONFIGURED';

export interface TableRun {
  pbiRows: number;
  extracted: number;
  inserted: number;
  newRows: number;
  newVersions: number;
  unchanged: number;
  notInExtract: number;
  duplicateKeys: number;
  keyMode: 'KEY' | 'TBD';
  queries: number;
  legacyTable: string;
  warnings: string[];
}

export interface RunError {
  step: string;
  table?: string;
  message: string;
}

export interface RunResult {
  runId: number;
  kind: RunKind;
  status: RunStatus;
  startedAt: string;
  finishedAt: string;
  tables: Record<string, TableRun>;
  errors: RunError[];
  datasources: Datasource[] | null;
  report?: string;
  alert?: { sent: boolean; to: string[]; error?: string };
}

const STALE_MS = 3 * 3600_000;

/** Create the run row (refuses when another run started in the last 3 hours is still RUNNING). */
export async function startRun(kind: RunKind, triggeredBy: string): Promise<number> {
  const busy = await prisma.powerbiRun.findFirst({ where: { status: 'RUNNING', startedAt: { gt: new Date(Date.now() - STALE_MS) } }, orderBy: { id: 'desc' } });
  if (busy) throw new UserError(`Power BI run #${busy.id} is still running (started ${busy.startedAt.toISOString()}).`);
  await prisma.powerbiRun.updateMany({ where: { status: 'RUNNING' }, data: { status: 'FAILED', finishedAt: new Date(), notes: 'abandoned (no finish within 3 hours)' } });
  const r = await prisma.powerbiRun.create({ data: { kind, status: 'RUNNING', triggeredBy } });
  return r.id;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 800);
const sourceFile = () => {
  const c = s11Config();
  return `S11 Power BI – ${c.name} (dataset ${c.powerbi.datasetId})`;
};
const specText = (s: KeySpec) => (s === 'TBD' ? 'TBD' : JSON.stringify(s));

/** Run discovery (and extraction for EXTRACT) for an existing run row. Never throws: errors go to the run. */
export async function executeRun(runId: number, kind: RunKind, deps: PbiDeps = {}): Promise<RunResult> {
  const cfg = s11Config();
  const target = cfg.powerbi;
  const started = (await prisma.powerbiRun.findUniqueOrThrow({ where: { id: runId } })).startedAt;
  const errors: RunError[] = [];
  const tables: Record<string, TableRun> = {};
  let ds: Datasource[] | null = null;
  let report: string | undefined;

  const finish = async (status: RunStatus): Promise<RunResult> => {
    const finishedAt = new Date();
    await prisma.powerbiRun.update({
      where: { id: runId },
      data: { status, finishedAt, rows: tables as never, errors: errors as never, datasources: (ds ?? undefined) as never, notes: report ?? null },
    });
    await prisma.editLog.create({
      data: {
        tableName: 'powerbi_runs',
        recordId: runId,
        fieldName: `POWERBI_${kind}`,
        oldValue: null,
        newValue: JSON.stringify({ status, tables: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, { inserted: v.inserted, versions: v.newVersions }])), errors: errors.length }).slice(0, 4000),
        userName: 'powerbi S11 run',
      },
    });
    return { runId, kind, status, startedAt: started.toISOString(), finishedAt: finishedAt.toISOString(), tables, errors, datasources: ds, report };
  };

  const auth = authStatus(deps.env ?? process.env);
  if (!auth.configured) {
    errors.push({ step: 'auth', message: `${NOT_CONFIGURED} (missing: ${auth.missing.join(', ')}).` });
    return finish('NOT_CONFIGURED');
  }

  let dsError: string | null = null;
  try {
    ds = await fetchDatasources(target, deps);
  } catch (e) {
    dsError = msg(e);
    errors.push({ step: 'datasources', message: dsError });
    if (e instanceof PowerBiError && (e.code === 'AUTH' || e.code === 'NOT_CONFIGURED')) return finish('FAILED');
  }

  let found: DiscoveredTable[];
  try {
    found = await discover(target, cfg.skipTablePrefixes, deps);
  } catch (e) {
    errors.push({ step: 'discover', message: msg(e) });
    return finish('FAILED');
  }

  // Page match + key proposals, stored per table.
  const { matches, unmatchedTables } = matchPages(cfg.pages, found.map((t) => t.name));
  const pageOf = new Map(matches.filter((m) => m.table).map((m) => [m.table!, m.page]));
  const existing = new Map((await prisma.powerbiTable.findMany()).map((t) => [t.tableName, t]));
  const proposals = new Map<string, KeyProposal | null>();
  let ok = 0;
  for (const t of found) {
    const spec = keyFor(t.name);
    const old = existing.get(t.name)?.proposedKey as KeyProposal | null | undefined;
    let p: KeyProposal | null = old ?? null;
    if (spec === 'TBD' && (kind === 'DISCOVER' || !old || old.rowCount !== t.rowCount)) {
      try {
        p = await proposeKey(t, kind === 'DISCOVER' ? (cols) => distinctCount(target, t.name, cols, deps) : undefined);
      } catch (e) {
        errors.push({ step: 'key proposal', table: t.name, message: msg(e) });
      }
    }
    proposals.set(t.name, p);
    const data = { rowCount: t.rowCount, columns: t.columns as never, proposedKey: (p ?? undefined) as never, reportPage: pageOf.get(t.name) ?? null, updatedAt: new Date() };
    await prisma.powerbiTable.upsert({ where: { tableName: t.name }, create: { tableName: t.name, ...data }, update: data });
  }

  if (kind === 'DISCOVER') {
    const rt: ReportTable[] = found.map((t) => ({ name: t.name, rowCount: t.rowCount, columns: t.columns, proposal: proposals.get(t.name) ?? null, keyInUse: keyFor(t.name), page: pageOf.get(t.name) ?? null }));
    report = discoveryReport({ when: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC', datasetId: target.datasetId, tables: rt, datasources: ds, datasourceError: dsError, matches, unmatchedTables });
    for (const t of found) tables[t.name] = { pbiRows: t.rowCount, extracted: 0, inserted: 0, newRows: 0, newVersions: 0, unchanged: 0, notInExtract: 0, duplicateKeys: 0, keyMode: keyFor(t.name) === 'TBD' ? 'TBD' : 'KEY', queries: 0, legacyTable: existing.get(t.name)?.legacyTable ?? '', warnings: [] };
  } else {
    ok = 0;
    for (const t of found) {
      try {
        const ext = await extractTable(target, t, cfg.limits, deps);
        tables[t.name] = await appendToLegacy(runId, t, ext, keyFor(t.name));
        await replaceSnapshot(runId, t.name, ext.rows);
        await prisma.powerbiTable.update({
          where: { tableName: t.name },
          data: { header: ext.header, paging: ext.paging as never, lastExtractRows: ext.rows.length, lastInserted: tables[t.name].inserted, lastVersions: tables[t.name].newVersions, lastRefresh: new Date(), lastRunId: runId, lastError: null, updatedAt: new Date() },
        });
        ok++;
      } catch (e) {
        errors.push({ step: 'extract', table: t.name, message: msg(e) });
        await prisma.powerbiTable.update({ where: { tableName: t.name }, data: { lastError: msg(e), lastRunId: runId, updatedAt: new Date() } });
      }
    }
  }
  await syncRuleSources(found.map((t) => t.name));
  if (errors.some((e) => e.step === 'extract')) return finish(ok ? 'PARTIAL' : 'FAILED');
  return finish(errors.some((e) => e.step !== 'datasources' && e.step !== 'key proposal') ? 'PARTIAL' : 'OK');
}

/** Latest version per key already loaded for a source under one key spec. */
async function existingKeys(sourceId: number, spec: string): Promise<Map<string, ExistingVersion>> {
  const rows = await prisma.$queryRaw<{ row_key: string; version: number; row_hash: string }[]>`
    SELECT DISTINCT ON (row_key) row_key, version, row_hash FROM powerbi_row_keys WHERE source_id = ${sourceId} AND key_spec = ${spec} ORDER BY row_key, version DESC`;
  return new Map(rows.map((r) => [r.row_key, { version: r.version, hash: r.row_hash }]));
}

/** Append one extract to the legacy store (insert only) and return the counts. */
async function appendToLegacy(runId: number, t: DiscoveredTable, ext: Extracted, wanted: KeySpec): Promise<TableRun> {
  const cfg = s11Config();
  const file = sourceFile();
  const warnings: string[] = [];
  if (ext.countMismatch) warnings.push(ext.countMismatch);
  const pt = await prisma.powerbiTable.findUnique({ where: { tableName: t.name } });
  let src = pt?.sourceId ? await prisma.lgSource.findUnique({ where: { id: pt.sourceId } }) : await prisma.lgSource.findUnique({ where: { sourceFile_sourceTab: { sourceFile: file, sourceTab: t.name } } });
  const columns = viewColumns(ext.header);

  if (src && JSON.stringify(src.header) !== JSON.stringify(ext.header)) {
    // Columns changed in Power BI: old rows stay under their header, a new source starts (never rewritten).
    warnings.push(`Columns changed in Power BI – new legacy source started (old rows kept in ${src.legacyTable}).`);
    src = null;
  }
  if (!src) {
    const base = tableName(cfg.tablePrefix, t.name).slice(0, 48);
    let legacyTable = base;
    for (let n = 2; await prisma.lgSource.findUnique({ where: { legacyTable } }); n++) legacyTable = `${base}_v${n}`;
    const tab = (await prisma.lgSource.findUnique({ where: { sourceFile_sourceTab: { sourceFile: file, sourceTab: t.name } } })) ? `${t.name} [columns from run ${runId}]` : t.name;
    src = await prisma.lgSource.create({
      data: { sourceCode: cfg.source, sourceFile: file, sourceTab: tab, legacyTable, snapshotDate: 'Power BI – appended by key each run', header: ext.header, columns, headerRow: 1, notes: `Power BI table "${t.name}"` },
    });
  }

  // Key columns missing from the table -> whole-row match (TBD) until the key file is fixed.
  let spec: KeySpec = wanted;
  if (spec !== 'TBD') {
    const miss = spec.filter((c) => !ext.header.some((h) => h.trim().toLowerCase() === c.trim().toLowerCase()));
    if (miss.length) {
      warnings.push(`Key column(s) not in the table: ${miss.join(', ')} – whole-row match used (fix scripts/legacy/powerbi_keys.json).`);
      spec = 'TBD';
    }
  }
  const sText = specText(spec);
  let existing = await existingKeys(src.id, sText);
  if (!existing.size && (await prisma.lgRow.count({ where: { sourceId: src.id } }))) {
    existing = await rebaseKeys(src.id, ext.header, spec, sText, runId);
    warnings.push(`Key changed to ${sText}: ${existing.size} loaded rows re-keyed (no rows copied).`);
  }
  const plan = planAppend(ext.header, ext.rows, spec, existing);
  if (plan.duplicateKeys) warnings.push(`${plan.duplicateKeys} rows repeat a key in this extract (kept apart as key#2 …) – the key may not be unique.`);

  let inserted = 0;
  const maxRow = (await prisma.lgRow.aggregate({ where: { sourceId: src.id }, _max: { sourceRow: true } }))._max.sourceRow ?? 0;
  for (let i = 0; i < plan.inserts.length; i += 1000) {
    const part = plan.inserts.slice(i, i + 1000);
    const rowsNo = part.map((_, j) => maxRow + i + j + 1);
    inserted += await prisma.$executeRawUnsafe(
      `WITH ins AS (
         INSERT INTO lg_row (source_id, source_file, source_tab, source_row, vals, row_hash)
         SELECT $1, $2, $3, x.r, x.v::jsonb, x.h FROM unnest($4::int[], $5::text[], $6::text[]) AS x(r, v, h)
         RETURNING id, source_row)
       INSERT INTO powerbi_row_keys (source_id, key_spec, row_key, version, lg_row_id, row_hash, run_id)
       SELECT $1, $7, x.k, x.ver, ins.id, x.h, $8 FROM unnest($4::int[], $9::text[], $10::int[], $6::text[]) AS x(r, k, ver, h) JOIN ins ON ins.source_row = x.r`,
      src.id,
      src.sourceFile,
      src.sourceTab,
      rowsNo,
      part.map((p) => JSON.stringify(p.values)),
      part.map((p) => p.hash),
      sText,
      runId,
      part.map((p) => p.key),
      part.map((p) => p.version),
    );
  }

  const total = await prisma.lgRow.count({ where: { sourceId: src.id } });
  const cols = (src.columns as string[]).length >= columns.length ? (src.columns as string[]) : columns;
  const exceptions = [
    ...(plan.newVersions ? [{ reason: 'Changed in Power BI (same key) – new version row added, old row kept', count: plan.newVersions, rows: [] }] : []),
    ...(plan.notInExtract ? [{ reason: 'Loaded earlier, not in the latest Power BI extract – kept', count: plan.notInExtract, rows: [] }] : []),
    ...(plan.duplicateKeys ? [{ reason: 'Key repeated within one extract', count: plan.duplicateKeys, rows: [] }] : []),
  ];
  await prisma.lgSource.update({ where: { id: src.id }, data: { rowsInFile: ext.rows.length, rowsLoaded: total, exceptions, lastRunOn: new Date(), columns: cols } });
  await prisma.$executeRawUnsafe(viewSql(src.legacyTable, src.id, cols));
  await prisma.$executeRawUnsafe(
    `CREATE OR REPLACE VIEW ${ident(`${src.legacyTable}_latest`)} AS SELECT k.row_key AS pbi_row_key, k.version AS pbi_version, v.* FROM ${ident(src.legacyTable)} v JOIN (SELECT DISTINCT ON (row_key) row_key, version, lg_row_id FROM powerbi_row_keys WHERE source_id = ${Number(src.id)} AND key_spec = '${sText.replace(/'/g, "''")}' ORDER BY row_key, version DESC) k ON k.lg_row_id = v.lg_row_id`,
  );
  await prisma.lgLoadRun.create({
    data: { sourceId: src.id, sourceFile: src.sourceFile, sourceTab: src.sourceTab, mode: 'POWERBI', rowsInFile: ext.rows.length, inserted, alreadyLoaded: plan.unchanged, changedNotOverwritten: plan.newVersions, blankRows: 0, exceptions, runBy: `powerbi run #${runId}` },
  });
  await prisma.powerbiTable.update({ where: { tableName: t.name }, data: { sourceId: src.id, legacyTable: src.legacyTable, keyUsed: (spec === 'TBD' ? 'TBD' : spec) as never } });
  return {
    pbiRows: t.rowCount,
    extracted: ext.rows.length,
    inserted,
    newRows: plan.newRows,
    newVersions: plan.newVersions,
    unchanged: plan.unchanged,
    notInExtract: plan.notInExtract,
    duplicateKeys: plan.duplicateKeys,
    keyMode: plan.keyMode,
    queries: ext.queries,
    legacyTable: src.legacyTable,
    warnings,
  };
}

/**
 * A Power BI export FILE of one table (manual export while the API access is pending, Puja 06-12-2026), appended to
 * the same S11 legacy store by key, exactly like an extract. The caller leaves out rows already in other legacy data.
 * dry = counts only (nothing written, no run row).
 */
export async function appendPbiFile(o: { table: string; header: string[]; rows: string[][]; key: string[]; triggeredBy: string; dry: boolean }) {
  if (o.dry) {
    const pt = await prisma.powerbiTable.findUnique({ where: { tableName: o.table } }).catch(() => null);
    const src = pt?.sourceId ? await prisma.lgSource.findUnique({ where: { id: pt.sourceId } }) : await prisma.lgSource.findUnique({ where: { sourceFile_sourceTab: { sourceFile: sourceFile(), sourceTab: o.table } } });
    const sameHeader = !!src && JSON.stringify(src.header) === JSON.stringify(o.header);
    const existing = src && sameHeader ? await existingKeys(src.id, specText(o.key)) : new Map<string, ExistingVersion>();
    const plan = planAppend(o.header, o.rows, o.key, existing);
    return { runId: null, newRows: plan.newRows, newVersions: plan.newVersions, unchanged: plan.unchanged, duplicateKeys: plan.duplicateKeys, inserted: 0, legacyTable: src?.legacyTable ?? null, newSource: !src || !sameHeader };
  }
  const runId = await startRun('EXTRACT', o.triggeredBy);
  await prisma.powerbiTable.upsert({
    where: { tableName: o.table },
    create: { tableName: o.table, rowCount: o.rows.length, header: o.header, reportPage: o.table, keyUsed: o.key, lastExtractRows: o.rows.length, lastRefresh: new Date() },
    update: { rowCount: o.rows.length, header: o.header, lastExtractRows: o.rows.length, lastRefresh: new Date() },
  });
  const t: DiscoveredTable = { name: o.table, rowCount: o.rows.length, columns: [] };
  const ext: Extracted = { table: o.table, header: o.header, rows: o.rows, queries: 0, paging: { column: null, perPage: 0 }, countMismatch: null };
  const errors: RunError[] = [];
  let tr: TableRun | null = null;
  try {
    tr = await appendToLegacy(runId, t, ext, o.key);
    await prisma.powerbiTable.update({ where: { tableName: o.table }, data: { lastInserted: tr.inserted, lastVersions: tr.newVersions } });
  } catch (e) {
    errors.push({ step: 'file', table: o.table, message: msg(e) });
  }
  await prisma.powerbiRun.update({ where: { id: runId }, data: { status: tr ? 'OK' : 'FAILED', finishedAt: new Date(), rows: (tr ? { [o.table]: tr } : {}) as never, errors: errors as never, notes: `Power BI export file loaded by ${o.triggeredBy}` } });
  await prisma.editLog.create({ data: { tableName: 'powerbi_runs', recordId: runId, fieldName: 'POWERBI_FILE', oldValue: null, newValue: JSON.stringify({ table: o.table, inserted: tr?.inserted ?? 0, versions: tr?.newVersions ?? 0, errors: errors.length, by: o.triggeredBy }), userName: o.triggeredBy } });
  if (errors.length) throw new Error(errors[0].message);
  return { runId, newRows: tr!.newRows, newVersions: tr!.newVersions, unchanged: tr!.unchanged, duplicateKeys: tr!.duplicateKeys, inserted: tr!.inserted, legacyTable: tr!.legacyTable, newSource: false };
}

/**
 * Key spec changed (e.g. TBD -> confirmed key): register the rows loaded so far under the new key, pointing
 * at the existing legacy rows (latest version under the previous spec, else every row). Nothing is copied.
 */
async function rebaseKeys(sourceId: number, header: string[], spec: KeySpec, sText: string, runId: number): Promise<Map<string, ExistingVersion>> {
  const prev = await prisma.$queryRaw<{ key_spec: string }[]>`SELECT key_spec FROM powerbi_row_keys WHERE source_id = ${sourceId} AND key_spec <> ${sText} ORDER BY id DESC LIMIT 1`;
  const rows = prev.length
    ? await prisma.$queryRaw<{ id: bigint; vals: string[] }[]>`
        SELECT r.id, r.vals FROM lg_row r JOIN (SELECT DISTINCT ON (row_key) lg_row_id FROM powerbi_row_keys WHERE source_id = ${sourceId} AND key_spec = ${prev[0].key_spec} ORDER BY row_key, version DESC) k ON k.lg_row_id = r.id ORDER BY r.source_row`
    : await prisma.$queryRaw<{ id: bigint; vals: string[] }[]>`SELECT id, vals FROM lg_row WHERE source_id = ${sourceId} ORDER BY source_row`;
  const plan = planAppend(header, rows.map((r) => r.vals.map(String)), spec, new Map());
  // With an empty map every row yields exactly one insert, in order.
  for (let i = 0; i < plan.inserts.length; i += 1000) {
    const part = plan.inserts.slice(i, i + 1000);
    await prisma.$executeRawUnsafe(
      `INSERT INTO powerbi_row_keys (source_id, key_spec, row_key, version, lg_row_id, row_hash, run_id)
       SELECT $1, $2, x.k, 1, x.id, x.h, $3 FROM unnest($4::text[], $5::bigint[], $6::text[]) AS x(k, id, h) ON CONFLICT DO NOTHING`,
      sourceId,
      sText,
      runId,
      part.map((p) => p.key),
      part.map((_, j) => String(rows[i + j].id)),
      part.map((p) => p.hash),
    );
  }
  return existingKeys(sourceId, sText);
}

/** Replace the latest snapshot of one table (the "snapshot" view / Google Sheet). */
async function replaceSnapshot(runId: number, table: string, rows: string[][]) {
  await prisma.$transaction(
    async (tx) => {
      await tx.powerbiSnapshot.deleteMany({ where: { tableName: table } });
      for (let i = 0; i < rows.length; i += 2000) {
        const part = rows.slice(i, i + 2000);
        await tx.$executeRawUnsafe(
          `INSERT INTO powerbi_snapshot (table_name, row_no, vals, run_id) SELECT $1, x.n, x.v::jsonb, $2 FROM unnest($3::int[], $4::text[]) AS x(n, v)`,
          table,
          runId,
          part.map((_, j) => i + j + 1),
          part.map((r) => JSON.stringify(r)),
        );
      }
    },
    { timeout: 300_000, maxWait: 30_000 },
  );
}

/** S11 rule map -> legacy_rule_sources (PENDING_SOURCE until the matched table has rows). */
export async function syncRuleSources(discovered?: string[]) {
  const cfg = s11Config();
  const known = discovered ?? (await prisma.powerbiTable.findMany({ select: { tableName: true } })).map((t) => t.tableName);
  const { matches } = matchPages(cfg.pages, known);
  const counts = new Map((await prisma.powerbiTable.findMany({ select: { tableName: true, lastExtractRows: true } })).map((t) => [t.tableName, t.lastExtractRows ?? 0]));
  const rules = new Set((await prisma.legacyDiffRule.findMany({ select: { code: true } })).map((r) => r.code));
  for (const r of ruleSourceRows(cfg.ruleMap, matches)) {
    if (!rules.has(r.ruleCode)) continue;
    const rows = r.table ? (counts.get(r.table) ?? 0) : 0;
    const data = { what: r.what, sourceTable: r.table, match: r.how, rows, status: rows > 0 ? 'DATA_LOADED' : 'PENDING_SOURCE', updatedAt: new Date() };
    await prisma.legacyRuleSource.upsert({ where: { ruleCode_sourceCode_page: { ruleCode: r.ruleCode, sourceCode: cfg.source, page: r.page } }, create: { ruleCode: r.ruleCode, sourceCode: cfg.source, page: r.page, ...data }, update: data });
  }
}

/** Failure alert by mail through the app's mail route (n8n workflow "ceebuild-send-mail"). */
export async function sendRunAlert(r: RunResult): Promise<RunResult['alert']> {
  const to = alertRecipients();
  if (!n8nConfigured()) return { sent: false, to, error: 'Mail is not set up on the server (n8n webhook) – alert from the n8n workflow using this response.' };
  const cfg = s11Config();
  const lines = [
    'Dear Madam,',
    '',
    `The Power BI extract of "${cfg.name}" (S11) ${r.status === 'PARTIAL' ? 'finished with errors' : 'failed'} – run #${r.runId}, started ${r.startedAt.replace('T', ' ').slice(0, 16)} UTC.`,
    '',
    ...r.errors.map((e) => `- ${e.step}${e.table ? ` / ${e.table}` : ''}: ${e.message}`),
    '',
    `Tables loaded: ${Object.entries(r.tables).filter(([, t]) => t.extracted > 0).length}. Details: Legacy data > S11 Power BI on the dashboard.`,
    '',
    'Ceebuild dashboard (automatic mail)',
  ];
  try {
    const res = await callN8n<{ ok?: boolean; error?: string }>(
      'ceebuild-send-mail',
      { from: cfg.alertFrom, to, cc: [], subject: `CEEBUILD Power BI extract ${r.status} – run #${r.runId}`, body: lines.join('\n'), attachments: [], ref: { kind: 'POWERBI_RUN', runId: r.runId } },
      AbortSignal.timeout(60_000),
    );
    if (res?.ok === false) return { sent: false, to, error: res.error ?? 'n8n refused the mail' };
    return { sent: true, to };
  } catch (e) {
    return { sent: false, to, error: msg(e).slice(0, 300) };
  }
}

/** Start + run + alert on FAILED / PARTIAL (NOT_CONFIGURED is not mailed: it is expected until access is given). */
export async function runPowerBi(kind: RunKind, triggeredBy: string, deps: PbiDeps = {}): Promise<RunResult> {
  const id = await startRun(kind, triggeredBy);
  return finishWithAlert(await safeExecute(id, kind, deps));
}

export async function safeExecute(id: number, kind: RunKind, deps: PbiDeps = {}): Promise<RunResult> {
  try {
    return await executeRun(id, kind, deps);
  } catch (e) {
    const errors = [{ step: 'run', message: msg(e) }];
    const row = await prisma.powerbiRun.update({ where: { id }, data: { status: 'FAILED', finishedAt: new Date(), errors } });
    return { runId: id, kind, status: 'FAILED', startedAt: row.startedAt.toISOString(), finishedAt: new Date().toISOString(), tables: {}, errors, datasources: null };
  }
}

export async function finishWithAlert(r: RunResult): Promise<RunResult> {
  if (r.status === 'FAILED' || r.status === 'PARTIAL') {
    r.alert = await sendRunAlert(r);
    await prisma.powerbiRun.update({ where: { id: r.runId }, data: { notes: `alert ${r.alert?.sent ? 'mailed' : 'NOT mailed'} to ${r.alert?.to.join(', ')}${r.alert?.error ? ` (${r.alert.error})` : ''}` } });
  }
  return r;
}
