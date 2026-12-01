// Power BI REST client for the S11 extract: executeQueries (DAX), discovery (COLUMNSTATISTICS), paged
// table extraction within the 100,000 rows / 1,000,000 values per query limits, and datasources.
// No DB, no secrets: the token comes from auth.ts (env). fetch / sleep are injectable (tests mock them).

import { authConfig, getAccessToken, PowerBiError, resetTokenCache, type TokenDeps } from './auth';
import { cellText } from '../legacy/loadCore';
import {
  choosePagingColumn,
  colType,
  dateMs,
  daxDate,
  daxNumber,
  daxString,
  isSkippedTable,
  parseColumnStatistics,
  qCol,
  qTable,
  rowsPerQuery,
  stripColumnName,
  stripRows,
  type ColumnStat,
  type DiscoveredTable,
  type Limits,
  type PagingChoice,
} from './dax';

export const PBI_API = 'https://api.powerbi.com/v1.0/myorg';

export interface PbiTarget {
  groupId: string;
  datasetId: string;
}

export interface PbiDeps extends TokenDeps {
  sleep?: (ms: number) => Promise<void>;
  /** Retries on 429 / 5xx (default 3). */
  maxRetries?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Error text from a Power BI error body (top-level error, pbi.error details, or results[0].error). */
export function pbiErrorText(j: unknown): string | null {
  const o = j as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  const e = (o.error ?? (o.results as { error?: unknown }[] | undefined)?.[0]?.error) as Record<string, unknown> | undefined;
  if (!e) return null;
  const pbi = e['pbi.error'] as { code?: string; details?: { code?: string; detail?: { value?: string } }[] } | undefined;
  const details = [
    ...(pbi?.details ?? []).map((d) => d.detail?.value).filter(Boolean),
    ...((e.details as { message?: string }[] | undefined) ?? []).map((d) => d.message).filter(Boolean),
  ] as string[];
  return [e.code ?? pbi?.code, e.message, ...details].filter(Boolean).join(' – ').slice(0, 600) || 'unknown error';
}

function accessMessage(status: number, what: string, errText: string | null, env?: NodeJS.ProcessEnv) {
  const sp = authConfig(env ?? process.env)?.mode === 'service_principal';
  const causes = [
    'Build permission missing on the dataset for this account',
    'tenant setting "Dataset Execute Queries REST API" disabled',
    sp ? 'service principal not a Member / Contributor of the workspace, or tenant setting "Allow service principals to use Power BI APIs" off' : 'the signed-in user has view access only',
  ];
  return `Power BI refused ${what} (HTTP ${status}${errText ? `: ${errText.slice(0, 200)}` : ''}). Likely: ${causes.join('; or ')}. See docs/S11_POWERBI.md.`;
}

/** One authorised Power BI REST call with retry on 429 (Retry-After) / 5xx and one token refresh on 401. */
async function pbiCall(url: string, init: RequestInit, what: string, deps: PbiDeps): Promise<unknown> {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const max = deps.maxRetries ?? 3;
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    const token = await getAccessToken(deps);
    let res: Response;
    try {
      res = await f(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    } catch (e) {
      if (attempt < max) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw new PowerBiError(`Power BI not reachable for ${what}: ${(e as Error).message.slice(0, 160)}`, 'HTTP');
    }
    const text = await res.text();
    let j: unknown = null;
    try {
      j = text ? JSON.parse(text) : null;
    } catch {
      j = null;
    }
    if (res.status === 401 && !refreshed) {
      // Token may have expired / been revoked: one fresh sign-in, then report.
      refreshed = true;
      resetTokenCache();
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new PowerBiError(accessMessage(res.status, what, pbiErrorText(j), deps.env), 'ACCESS', res.status);
    if (res.status === 429 || res.status >= 500) {
      if (attempt < max) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2000 * 2 ** attempt);
        continue;
      }
      throw new PowerBiError(`Power BI ${res.status === 429 ? 'throttled' : 'server error'} for ${what} after ${max} retries (HTTP ${res.status}).`, res.status === 429 ? 'THROTTLED' : 'HTTP', res.status);
    }
    const err = pbiErrorText(j);
    if (!res.ok || err) {
      const limit = /row ?limit|value ?limit|exceed|too (many|large)|maximum/i.test(err ?? '');
      throw new PowerBiError(`Power BI ${what} failed (HTTP ${res.status}): ${err ?? text.slice(0, 300)}`, limit ? 'LIMIT' : res.ok ? 'QUERY' : 'HTTP', res.status);
    }
    return j;
  }
}

/** POST executeQueries: one DAX query, nulls included; returns results[0].tables[0].rows (keys as returned). */
export async function executeQueries(groupId: string, datasetId: string, dax: string, deps: PbiDeps = {}): Promise<Record<string, unknown>[]> {
  const j = (await pbiCall(
    `${PBI_API}/groups/${encodeURIComponent(groupId)}/datasets/${encodeURIComponent(datasetId)}/executeQueries`,
    { method: 'POST', body: JSON.stringify({ queries: [{ query: dax }], serializerSettings: { includeNulls: true } }) },
    'the DAX query (executeQueries)',
    deps,
  )) as { results?: { tables?: { rows?: Record<string, unknown>[] }[] }[] };
  const rows = j?.results?.[0]?.tables?.[0]?.rows;
  if (!Array.isArray(rows)) throw new PowerBiError('Power BI executeQueries returned no result table.', 'QUERY');
  return rows;
}

export interface Datasource {
  datasourceType: string;
  connectionDetails: Record<string, unknown>;
  datasourceId?: string;
  gatewayId?: string;
  /** Our reading: Tally / Google Sheets / AppSheet / SQL / Excel-SharePoint / other. */
  looksLike: string;
}

/** What a datasource most likely is, so Puja can see whether the report reads Tally, Google Sheets or AppSheet. */
export function classifyDatasource(type: string, details: Record<string, unknown>): string {
  const s = `${type} ${JSON.stringify(details)}`.toLowerCase();
  if (/tally/.test(s) || (/odbc/.test(s) && /9000/.test(s))) return 'Tally (ODBC)';
  if (/appsheet/.test(s)) return 'AppSheet';
  if (/docs\.google\.com|googlesheets|google sheets|spreadsheets/.test(s)) return 'Google Sheets';
  if (/sharepoint|onedrive|\.xlsx?|excel/.test(s)) return 'Excel / SharePoint / OneDrive';
  if (/sql|postgres|mysql|oracle/.test(s)) return 'Database (SQL)';
  if (/odbc/.test(s)) return 'ODBC (check DSN – may be Tally)';
  if (/web|http/.test(s)) return 'Web / API';
  return 'Other';
}

/** GET datasets/{id}/datasources. */
export async function datasources(t: PbiTarget, deps: PbiDeps = {}): Promise<Datasource[]> {
  const j = (await pbiCall(`${PBI_API}/groups/${encodeURIComponent(t.groupId)}/datasets/${encodeURIComponent(t.datasetId)}/datasources`, { method: 'GET' }, 'the datasource list', deps)) as {
    value?: { datasourceType?: string; connectionDetails?: Record<string, unknown>; datasourceId?: string; gatewayId?: string }[];
  };
  return (j?.value ?? []).map((d) => ({
    datasourceType: d.datasourceType ?? '',
    connectionDetails: d.connectionDetails ?? {},
    datasourceId: d.datasourceId,
    gatewayId: d.gatewayId,
    looksLike: classifyDatasource(d.datasourceType ?? '', d.connectionDetails ?? {}),
  }));
}

/** Prefix-stripped rows of a DAX query. */
export async function query(t: PbiTarget, dax: string, deps: PbiDeps = {}) {
  return stripRows(await executeQueries(t.groupId, t.datasetId, dax, deps));
}

/** EVALUATE COLUMNSTATISTICS() + COUNTROWS per table -> tables with columns (min / max / cardinality). */
export async function discover(t: PbiTarget, skipPrefixes: string[], deps: PbiDeps = {}): Promise<DiscoveredTable[]> {
  const stats = parseColumnStatistics(await executeQueries(t.groupId, t.datasetId, 'EVALUATE COLUMNSTATISTICS()', deps), skipPrefixes);
  const out: DiscoveredTable[] = [];
  for (const [name, columns] of stats) {
    if (isSkippedTable(name, skipPrefixes)) continue;
    const r = await query(t, `EVALUATE ROW("Rows", COUNTROWS(${qTable(name)}))`, deps);
    out.push({ name, rowCount: Number(r[0]?.Rows ?? 0) || 0, columns });
  }
  return out;
}

/** Distinct count of a column combination (key proposal check). */
export async function distinctCount(t: PbiTarget, table: string, cols: string[], deps: PbiDeps = {}): Promise<number> {
  const r = await query(t, `EVALUATE ROW("N", COUNTROWS(SUMMARIZE(${qTable(table)}, ${cols.map((c) => qCol(table, c)).join(', ')})))`, deps);
  return Number(r[0]?.N ?? 0) || 0;
}

export interface Extracted {
  table: string;
  header: string[];
  rows: string[][];
  queries: number;
  paging: (PagingChoice & { perPage: number }) | { column: null; perPage: number };
  /** Rows extracted vs COUNTROWS at discovery (a mismatch is a warning, e.g. data refreshed meanwhile). */
  countMismatch: string | null;
}

/**
 * EVALUATE '<table>' within the per-query limits. Small tables: one query. Larger: paged on the column
 * chosen from COLUMNSTATISTICS – date / numeric ranges (bisected again when a range is still full) or a
 * text keyset (TOPN … ORDER BY, ties included) – plus one query for the blank values of that column.
 * Column names are returned without the 'Table'[…] prefix; every cell is text (null -> "").
 */
export async function extractTable(t: PbiTarget, table: DiscoveredTable, limits: Limits, deps: PbiDeps = {}): Promise<Extracted> {
  const header = table.columns.map((c) => c.column);
  const perPage = rowsPerQuery(header.length, limits);
  const T = qTable(table.name);
  let queries = 0;
  const all: Record<string, unknown>[] = [];
  const run = async (dax: string) => {
    queries++;
    return query(t, dax, deps);
  };
  const full = (n: number) => n >= perPage;

  let paging: Extracted['paging'] = { column: null, perPage };
  let done = false;
  if (table.rowCount < perPage) {
    try {
      const rows = await run(`EVALUATE ${T}`);
      if (!full(rows.length)) {
        all.push(...rows);
        done = true;
      }
    } catch (e) {
      if (!(e instanceof PowerBiError && e.code === 'LIMIT')) throw e;
    }
  }
  if (!done) {
    const choice = choosePagingColumn(table.columns, Math.max(table.rowCount, perPage), perPage);
    if (!choice) throw new PowerBiError(`Table "${table.name}" has ${table.rowCount} rows (over ${perPage} per query) and no date / key column to page on.`, 'CANNOT_PAGE');
    paging = { ...choice, perPage };
    const C = qCol(table.name, choice.column);
    if (choice.kind === 'text') {
      let last: string | null = null;
      for (;;) {
        const rows = await run(`EVALUATE TOPN(${perPage}, FILTER(${T}, NOT ISBLANK(${C})${last === null ? '' : ` && ${C} > ${daxString(last)}`}), ${C}, ASC) ORDER BY ${C} ASC`);
        if (!rows.length) break;
        all.push(...rows);
        const next = String(rows[rows.length - 1][choice.column] ?? '');
        if (next === last) throw new PowerBiError(`Paging on "${choice.column}" of "${table.name}" did not advance.`, 'CANNOT_PAGE');
        last = next;
        if (rows.length < perPage) break;
      }
    } else {
      const stat = table.columns.find((c) => c.column === choice.column)!;
      const toN = (v: unknown) => (choice.kind === 'date' ? dateMs(v) : Number(v));
      const lit = (n: number) => (choice.kind === 'date' ? daxDate(n) : daxNumber(n));
      const lo = toN(stat.min);
      const hi = toN(stat.max);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new PowerBiError(`Min / max of "${choice.column}" in "${table.name}" not readable for paging.`, 'CANNOT_PAGE');
      const minWidth = choice.kind === 'date' ? 1000 : 1e-6;
      const n = Math.max(1, Math.ceil(table.rowCount / perPage) * 2);
      const w = (hi - lo) / n;
      // [a, b) segments; the last one is open-ended (>= a) so nothing above the old max is missed.
      const stack: { a: number; b: number | null }[] = [];
      for (let i = n - 1; i >= 0; i--) stack.push({ a: i === 0 ? lo : lo + i * w, b: i === n - 1 ? null : lo + (i + 1) * w });
      // Values below the discovered min (data refreshed meanwhile) go in a first open-start segment.
      const below = await run(`EVALUATE FILTER(${T}, NOT ISBLANK(${C}) && ${C} < ${lit(lo)})`);
      if (full(below.length)) throw new PowerBiError(`Too many new rows below the old minimum of "${choice.column}" in "${table.name}" – re-run discovery.`, 'CANNOT_PAGE');
      all.push(...below);
      while (stack.length) {
        const s = stack.pop()!;
        const cond = `NOT ISBLANK(${C}) && ${C} >= ${lit(s.a)}${s.b === null ? '' : ` && ${C} < ${lit(s.b)}`}`;
        let rows: Record<string, unknown>[] | null = null;
        try {
          rows = await run(`EVALUATE FILTER(${T}, ${cond})`);
        } catch (e) {
          if (!(e instanceof PowerBiError && e.code === 'LIMIT')) throw e;
        }
        if (rows && !full(rows.length)) {
          all.push(...rows);
          continue;
        }
        const end = s.b ?? Math.max(hi, s.a) + (choice.kind === 'date' ? 366 * 86_400_000 : Math.abs(hi) + 1);
        if (end - s.a <= minWidth) throw new PowerBiError(`One value of "${choice.column}" in "${table.name}" holds more rows than one query allows.`, 'CANNOT_PAGE');
        const mid = choice.kind === 'date' ? Math.floor((s.a + end) / 2000) * 1000 : (s.a + end) / 2;
        stack.push({ a: mid, b: s.b }, { a: s.a, b: mid });
      }
    }
    const blanks = await run(`EVALUATE FILTER(${T}, ISBLANK(${C}))`);
    if (full(blanks.length)) throw new PowerBiError(`Too many blank "${choice.column}" rows in "${table.name}" to fetch in one query.`, 'CANNOT_PAGE');
    all.push(...blanks);
  }

  // Header in COLUMNSTATISTICS order; any extra column returned is added at the end.
  const cols = [...header];
  for (const r of all) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const rows = all.map((r) => cols.map((c) => cellText(r[c])));
  const countMismatch = table.rowCount && rows.length !== table.rowCount ? `extracted ${rows.length} rows, COUNTROWS gave ${table.rowCount} at discovery` : null;
  return { table: table.name, header: cols, rows, queries, paging, countMismatch };
}

export { stripColumnName, colType, type ColumnStat, type DiscoveredTable };
