import 'server-only';
import { prisma } from '@/lib/prisma';
import { authStatus } from '@/lib/powerbi/auth';
import { allKeys, keyFor, s11Config } from '@/lib/powerbi/config';
import { sheetTabName } from '@/lib/powerbi/dax';
import { matchPages } from '@/lib/powerbi/ruleMap';
import type { S11Overview } from '../types';

/** Everything the "S11 Power BI" tab on /admin/legacy shows. */
export async function s11Overview(): Promise<S11Overview> {
  const cfg = s11Config();
  const [runs, tables, ruleRows] = await Promise.all([
    prisma.powerbiRun.findMany({ orderBy: { id: 'desc' }, take: 20 }),
    prisma.powerbiTable.findMany({ orderBy: { tableName: 'asc' } }),
    prisma.legacyRuleSource.findMany({ where: { sourceCode: cfg.source }, orderBy: [{ ruleCode: 'asc' }, { page: 'asc' }] }),
  ]);
  const { matches, unmatchedTables } = matchPages(
    cfg.pages,
    tables.map((t) => t.tableName),
  );
  const auth = authStatus();
  return {
    configured: auth.configured,
    authMode: auth.mode,
    missingEnv: auth.missing,
    ids: cfg.powerbi,
    schedule: cfg.schedule ?? '',
    sheetName: cfg.sheetName,
    keysFile: allKeys(),
    runs: runs.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      triggeredBy: r.triggeredBy,
      tables: Object.keys((r.rows as object) ?? {}).length,
      inserted: Object.values((r.rows as Record<string, { inserted?: number }>) ?? {}).reduce((a, t) => a + (t.inserted ?? 0), 0),
      versions: Object.values((r.rows as Record<string, { newVersions?: number }>) ?? {}).reduce((a, t) => a + (t.newVersions ?? 0), 0),
      errors: (r.errors as { step: string; table?: string; message: string }[]) ?? [],
      datasources: (r.datasources as { datasourceType: string; looksLike: string; connectionDetails: Record<string, unknown> }[] | null) ?? null,
      report: r.kind === 'DISCOVER' ? r.notes : null,
      notes: r.kind === 'DISCOVER' ? null : r.notes,
    })),
    tables: tables.map((t) => {
      const p = t.proposedKey as { key: string[] | null; basis: string } | null;
      const k = keyFor(t.tableName);
      return {
        table: t.tableName,
        page: t.reportPage,
        legacyTable: t.legacyTable,
        pbiRows: t.rowCount,
        columns: Array.isArray(t.columns) ? (t.columns as unknown[]).length : 0,
        lastExtractRows: t.lastExtractRows,
        lastInserted: t.lastInserted,
        lastVersions: t.lastVersions,
        lastRefresh: t.lastRefresh?.toISOString() ?? null,
        key: k === 'TBD' ? 'TBD' : k.join(' + '),
        proposedKey: p?.key ? p.key.join(' + ') : null,
        proposedWhy: p?.basis ?? null,
        paging: (t.paging as { column?: string | null } | null)?.column ?? null,
        lastError: t.lastError,
      };
    }),
    pages: matches.map((m) => ({ page: m.page, table: m.table, how: m.how })),
    unmatchedTables,
    rules: ruleRows.map((r) => ({ rule: r.ruleCode, what: r.what, page: r.page, table: r.sourceTable, rows: r.rows, status: r.status })),
    ruleMapPending: ruleRows.length === 0 ? cfg.ruleMap.flatMap((e) => e.rules.flatMap((rule) => e.pages.map((page) => ({ rule, what: e.what, page, table: null, rows: 0, status: 'PENDING_SOURCE' })))) : [],
  };
}

/** README + table index for the Google Sheet (n8n), or one table's rows (offset / limit). */
export async function s11Snapshot(opts: { table?: string | null; offset?: number; limit?: number }) {
  const cfg = s11Config();
  const tables = await prisma.powerbiTable.findMany({ orderBy: { tableName: 'asc' } });
  if (opts.table) {
    const t = tables.find((x) => x.tableName === opts.table);
    if (!t) return null;
    const offset = Math.max(0, opts.offset ?? 0);
    const limit = Math.min(Math.max(1, opts.limit ?? 50_000), 100_000);
    const [rows, total] = await Promise.all([
      prisma.powerbiSnapshot.findMany({ where: { tableName: t.tableName }, orderBy: { rowNo: 'asc' }, skip: offset, take: limit, select: { vals: true } }),
      prisma.powerbiSnapshot.count({ where: { tableName: t.tableName } }),
    ]);
    return {
      table: t.tableName,
      tab: sheetTabName(t.tableName),
      header: ['source', 'tab', 'row', 'loaded_on', ...((t.header as string[] | null) ?? [])],
      total,
      offset,
      next: offset + rows.length < total ? offset + rows.length : null,
      rows: rows.map((r, i) => ['S11', t.tableName, String(offset + i + 1), t.lastRefresh?.toISOString() ?? '', ...(r.vals as string[])]),
    };
  }
  const runs = await prisma.powerbiRun.findMany({ orderBy: { id: 'desc' }, take: 30 });
  return {
    sheet: cfg.sheetName,
    generatedAt: new Date().toISOString(),
    readme: {
      header: ['Table', 'Sheet tab', 'Report page', 'Rows (Power BI)', 'Rows in snapshot', 'Rows in app (legacy, all versions)', 'Last refresh', 'Key', 'Last error'],
      rows: await Promise.all(
        tables.map(async (t) => {
          const k = keyFor(t.tableName);
          const inApp = t.sourceId ? await prisma.lgRow.count({ where: { sourceId: t.sourceId } }) : 0;
          return [t.tableName, sheetTabName(t.tableName), t.reportPage ?? '', String(t.rowCount ?? ''), String(t.lastExtractRows ?? 0), String(inApp), t.lastRefresh?.toISOString() ?? '', k === 'TBD' ? 'TBD' : k.join(' + '), t.lastError ?? ''];
        }),
      ),
    },
    runLog: {
      header: ['Run', 'Kind', 'Status', 'Started', 'Finished', 'By', 'Rows added', 'New versions', 'Errors'],
      rows: runs.map((r) => {
        const rows = (r.rows as Record<string, { inserted?: number; newVersions?: number }>) ?? {};
        return [
          String(r.id),
          r.kind,
          r.status,
          r.startedAt.toISOString(),
          r.finishedAt?.toISOString() ?? '',
          r.triggeredBy ?? '',
          String(Object.values(rows).reduce((a, t) => a + (t.inserted ?? 0), 0)),
          String(Object.values(rows).reduce((a, t) => a + (t.newVersions ?? 0), 0)),
          ((r.errors as { step: string; table?: string; message: string }[]) ?? []).map((e) => `${e.step}${e.table ? `/${e.table}` : ''}: ${e.message}`).join(' | ').slice(0, 2000),
        ];
      }),
    },
    tables: tables.map((t) => ({ table: t.tableName, tab: sheetTabName(t.tableName), rows: t.lastExtractRows ?? 0, lastRefresh: t.lastRefresh?.toISOString() ?? null })),
  };
}
