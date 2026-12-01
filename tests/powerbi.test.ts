// S11 Power BI extract – everything with mocked HTTP (no call to Microsoft / Power BI).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getAccessToken, resetTokenCache, PowerBiError, authStatus, POWERBI_SCOPE } from '../src/lib/powerbi/auth';
import { executeQueries, extractTable, datasources, discover, classifyDatasource } from '../src/lib/powerbi/client';
import { stripColumnName, choosePagingColumn, rowsPerQuery, parseColumnStatistics, sheetTabName, type DiscoveredTable } from '../src/lib/powerbi/dax';
import { keyCandidates, proposeKey, planAppend } from '../src/lib/powerbi/keys';
import { matchPages, ruleSourceRows } from '../src/lib/powerbi/ruleMap';
import { keyFor, s11Config } from '../src/lib/powerbi/config';

const SP_ENV = { POWERBI_TENANT_ID: 'tenant-x', POWERBI_CLIENT_ID: 'client-x', POWERBI_CLIENT_SECRET: 'test-secret' } as unknown as NodeJS.ProcessEnv;
const T = { groupId: 'g1', datasetId: 'd1' };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const tokenOk = () => json(200, { access_token: 'tok-1', expires_in: 3600 });
const noSleep = async () => {};

type Call = { url: string; init: RequestInit };
function mockFetch(handler: (url: string, init: RequestInit, calls: Call[]) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init, calls);
  }) as typeof fetch;
  return { f, calls };
}
const isToken = (u: string) => u.startsWith('https://login.microsoftonline.com/');
const daxOf = (init: RequestInit) => (JSON.parse(String(init.body)) as { queries: { query: string }[] }).queries[0].query;

beforeEach(() => resetTokenCache());

test('token: client credentials with the Power BI scope, cached', async () => {
  const { f, calls } = mockFetch(() => tokenOk());
  assert.equal(await getAccessToken({ fetch: f, env: SP_ENV }), 'tok-1');
  assert.equal(await getAccessToken({ fetch: f, env: SP_ENV }), 'tok-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://login.microsoftonline.com/tenant-x/oauth2/v2.0/token');
  const body = new URLSearchParams(String(calls[0].init.body));
  assert.equal(body.get('grant_type'), 'client_credentials');
  assert.equal(body.get('scope'), POWERBI_SCOPE);
  assert.equal(body.get('client_id'), 'client-x');
});

test('token: delegated refresh-token mode when there is no service principal', async () => {
  const { f, calls } = mockFetch(() => tokenOk());
  await getAccessToken({ fetch: f, env: { POWERBI_CLIENT_ID: 'c', POWERBI_REFRESH_TOKEN: 'rt' } as unknown as NodeJS.ProcessEnv });
  const body = new URLSearchParams(String(calls[0].init.body));
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'rt');
  assert.match(calls[0].url, /\/organizations\/oauth2/);
});

test('token: missing env -> "Power BI access not configured", sign-in error never echoes the secret', async () => {
  await assert.rejects(getAccessToken({ env: {} as unknown as NodeJS.ProcessEnv }), (e: PowerBiError) => e.code === 'NOT_CONFIGURED' && /Power BI access not configured/.test(e.message) && /POWERBI_CLIENT_SECRET/.test(e.message));
  assert.deepEqual(authStatus({ POWERBI_CLIENT_ID: 'x' } as unknown as NodeJS.ProcessEnv).missing, ['POWERBI_TENANT_ID', 'POWERBI_CLIENT_SECRET']);
  const { f } = mockFetch(() => json(401, { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.\r\nTrace ID: x' }));
  await assert.rejects(getAccessToken({ fetch: f, env: SP_ENV }), (e: PowerBiError) => e.code === 'AUTH' && /AADSTS7000215/.test(e.message) && !e.message.includes('test-secret'));
});

test('executeQueries: body, rows; 401 -> Build permission / tenant setting message', async () => {
  const ok = mockFetch((u, init) => (isToken(u) ? tokenOk() : json(200, { results: [{ tables: [{ rows: [{ 'T[A]': 1 }] }] }] })));
  assert.deepEqual(await executeQueries('g1', 'd1', 'EVALUATE T', { fetch: ok.f, env: SP_ENV }), [{ 'T[A]': 1 }]);
  const q = ok.calls.find((c) => !isToken(c.url))!;
  assert.equal(q.url, 'https://api.powerbi.com/v1.0/myorg/groups/g1/datasets/d1/executeQueries');
  assert.deepEqual(JSON.parse(String(q.init.body)), { queries: [{ query: 'EVALUATE T' }], serializerSettings: { includeNulls: true } });
  assert.equal((q.init.headers as Record<string, string>).Authorization, 'Bearer tok-1');

  resetTokenCache();
  const denied = mockFetch((u) => (isToken(u) ? tokenOk() : json(401, { error: { code: 'PowerBINotAuthorizedException' } })));
  await assert.rejects(executeQueries('g1', 'd1', 'EVALUATE T', { fetch: denied.f, env: SP_ENV }), (e: PowerBiError) => {
    assert.equal(e.code, 'ACCESS');
    assert.match(e.message, /Build permission missing/);
    assert.match(e.message, /Dataset Execute Queries REST API/);
    assert.match(e.message, /PowerBINotAuthorizedException/);
    return true;
  });
  // one fresh sign-in is tried before giving up
  assert.equal(denied.calls.filter((c) => isToken(c.url)).length, 2);
});

test('executeQueries: 429 waits Retry-After, then succeeds; DAX error in the payload is reported', async () => {
  const waits: number[] = [];
  let n = 0;
  const { f } = mockFetch((u) => (isToken(u) ? tokenOk() : ++n === 1 ? json(429, {}, { 'Retry-After': '7' }) : json(200, { results: [{ tables: [{ rows: [] }] }] })));
  assert.deepEqual(await executeQueries('g1', 'd1', 'EVALUATE T', { fetch: f, env: SP_ENV, sleep: async (ms) => void waits.push(ms) }), []);
  assert.deepEqual(waits, [7000]);
  const bad = mockFetch((u) => (isToken(u) ? tokenOk() : json(200, { results: [{ error: { code: 'DAXQueryFailure', message: 'Table X not found' } }] })));
  await assert.rejects(executeQueries('g1', 'd1', 'EVALUATE X', { fetch: bad.f, env: SP_ENV, sleep: noSleep }), /Table X not found/);
});

test('column-name stripping', () => {
  assert.equal(stripColumnName('Sales[Party Name]'), 'Party Name');
  assert.equal(stripColumnName("'PO Pending'[PO No]"), 'PO No');
  assert.equal(stripColumnName("'It''s'[A]]B]"), 'A]B');
  assert.equal(stripColumnName('[Rows]'), 'Rows');
  assert.equal(stripColumnName('plain'), 'plain');
  assert.equal(sheetTabName('Zinc Due / Black: Due'), 'Zinc Due Black Due');
  assert.equal(sheetTabName('readme'), 'readme (table)');
});

// ---------------------------------------------------------------- a tiny fake Power BI for the paging tests
interface FakeRow {
  Id: number | null;
  Code: string;
  Amt: number;
}
function fakePbi(rows: FakeRow[], maxRows: number) {
  const out = (rs: FakeRow[]) => rs.slice(0, maxRows).map((r) => ({ 'Data[Id]': r.Id, 'Data[Code]': r.Code, 'Data[Amt]': r.Amt }));
  return mockFetch((u, init) => {
    if (isToken(u)) return tokenOk();
    const q = daxOf(init);
    const ok = (r: unknown[]) => json(200, { results: [{ tables: [{ rows: r }] }] });
    if (q === 'EVALUATE COLUMNSTATISTICS()') {
      const ids = rows.map((r) => r.Id).filter((x): x is number => x !== null);
      return ok([
        { '[Table Name]': 'Data', '[Column Name]': 'RowNumber-2662979B', '[Min]': null, '[Max]': null, '[Cardinality]': rows.length, '[Max Length]': null },
        { '[Table Name]': 'Data', '[Column Name]': 'Id', '[Min]': Math.min(...ids), '[Max]': Math.max(...ids), '[Cardinality]': new Set(ids).size, '[Max Length]': null },
        { '[Table Name]': 'Data', '[Column Name]': 'Code', '[Min]': 'A', '[Max]': 'Z', '[Cardinality]': new Set(rows.map((r) => r.Code)).size, '[Max Length]': 4 },
        { '[Table Name]': 'Data', '[Column Name]': 'Amt', '[Min]': 0, '[Max]': 9, '[Cardinality]': 3, '[Max Length]': null },
        { '[Table Name]': 'LocalDateTable_abc', '[Column Name]': 'Date', '[Min]': null, '[Max]': null, '[Cardinality]': 1, '[Max Length]': null },
      ]);
    }
    if (q.startsWith('EVALUATE ROW("Rows"')) return ok([{ '[Rows]': rows.length }]);
    if (q === "EVALUATE 'Data'") return ok(out(rows));
    if (/^EVALUATE TOPN/.test(q)) {
      const n = Number(q.match(/TOPN\((\d+)/)![1]);
      const after = q.match(/\[Code\] > "((?:[^"]|"")*)"/)?.[1];
      const sorted = rows.filter((r) => after === undefined || r.Code > after).sort((a, b) => a.Code.localeCompare(b.Code));
      const cut = sorted.slice(0, n);
      const lastV = cut[cut.length - 1]?.Code;
      return ok(out([...cut, ...sorted.slice(n).filter((r) => r.Code === lastV)]).slice(0, maxRows));
    }
    if (/ISBLANK\('Data'\[(Id|Code)\]\)\)$/.test(q) && !/NOT ISBLANK/.test(q)) return ok(out(rows.filter((r) => r.Id === null)));
    const ge = q.match(/\[Id\] >= ([-\d.e]+)/)?.[1];
    const lt = q.match(/\[Id\] < ([-\d.e]+)/)?.[1];
    let rs = rows.filter((r) => r.Id !== null);
    if (ge !== undefined) rs = rs.filter((r) => r.Id! >= Number(ge));
    if (lt !== undefined) rs = rs.filter((r) => r.Id! < Number(lt));
    return ok(out(rs));
  });
}
const limits = (maxRows: number) => ({ maxRows, maxValues: 1_000_000, safety: 1 });

test('discover: COLUMNSTATISTICS -> tables (auto date tables and RowNumber columns skipped) with row counts', async () => {
  const rows: FakeRow[] = Array.from({ length: 5 }, (_, i) => ({ Id: i + 1, Code: `C${i}`, Amt: i }));
  const { f } = fakePbi(rows, 100);
  const t = await discover(T, ['LocalDateTable_'], { fetch: f, env: SP_ENV });
  assert.equal(t.length, 1);
  assert.equal(t[0].name, 'Data');
  assert.equal(t[0].rowCount, 5);
  assert.deepEqual(t[0].columns.map((c) => c.column), ['Id', 'Code', 'Amt']);
});

test('paging: numeric key ranges bisected until each query is under the row limit, blanks fetched once, nothing lost or doubled', async () => {
  // 57 rows, ids clustered (1..50 and 1000..1006) + 2 blank ids; max 10 rows per query.
  const rows: FakeRow[] = [...Array.from({ length: 50 }, (_, i) => i + 1), ...Array.from({ length: 5 }, (_, i) => 1000 + i)].map((id, i) => ({ Id: id, Code: `K${String(i).padStart(3, '0')}`, Amt: i % 3 }));
  rows.push({ Id: null, Code: 'B1', Amt: 0 }, { Id: null, Code: 'B2', Amt: 1 });
  const { f, calls } = fakePbi(rows, 10);
  const [table] = await discover(T, ['LocalDateTable_'], { fetch: f, env: SP_ENV });
  const ext = await extractTable(T, table, limits(10), { fetch: f, env: SP_ENV });
  assert.equal(ext.paging.column, 'Id');
  assert.equal(ext.rows.length, rows.length);
  assert.equal(new Set(ext.rows.map((r) => r[1])).size, rows.length);
  assert.deepEqual(ext.header, ['Id', 'Code', 'Amt']);
  assert.equal(ext.countMismatch, null);
  assert.ok(ext.rows.some((r) => r[0] === '' && r[1] === 'B1'), 'blank id kept as ""');
  // every data query stayed under the limit (a full answer was split again)
  assert.ok(calls.filter((c) => !isToken(c.url)).length > 8);
});

test('paging: text key with TOPN keyset when there is no date / numeric key', async () => {
  const rows: FakeRow[] = Array.from({ length: 23 }, (_, i) => ({ Id: i % 2, Code: `P${String(i).padStart(2, '0')}`, Amt: 1 }));
  const { f } = fakePbi(rows, 10);
  const [table] = await discover(T, ['LocalDateTable_'], { fetch: f, env: SP_ENV });
  const choice = choosePagingColumn(table.columns, table.rowCount, 10);
  assert.deepEqual(choice && [choice.column, choice.kind], ['Code', 'text']);
  const ext = await extractTable(T, table, limits(10), { fetch: f, env: SP_ENV });
  assert.equal(ext.rows.length, 23);
  assert.equal(new Set(ext.rows.map((r) => r[1])).size, 23);
});

test('limits: rows per query from 100,000 rows / 1,000,000 values', () => {
  assert.equal(rowsPerQuery(5, { maxRows: 100_000, maxValues: 1_000_000, safety: 0.9 }), 90_000);
  assert.equal(rowsPerQuery(40, { maxRows: 100_000, maxValues: 1_000_000, safety: 0.9 }), 22_500);
  const stats = parseColumnStatistics([{ '[Table Name]': 'X', '[Column Name]': 'D', '[Min]': '2024-04-01T00:00:00', '[Max]': '2026-11-30T00:00:00', '[Cardinality]': 900, '[Max Length]': null }, { '[Table Name]': 'X', '[Column Name]': 'N', '[Min]': 1, '[Max]': 99999, '[Cardinality]': 99999, '[Max Length]': null }], []).get('X')!;
  assert.equal(choosePagingColumn(stats, 200_000, 22_500)?.kind, 'date', 'a date column is preferred');
});

test('key proposal: unique single column, else a checked combination; TBD when none', async () => {
  const t: DiscoveredTable = {
    name: 'PO Pending',
    rowCount: 100,
    columns: [
      { table: 'PO Pending', column: 'Party', min: 'A', max: 'Z', cardinality: 12, maxLength: 30 },
      { table: 'PO Pending', column: 'PO No', min: 'A', max: 'Z', cardinality: 40, maxLength: 12 },
      { table: 'PO Pending', column: 'Item Code', min: 'A', max: 'Z', cardinality: 30, maxLength: 10 },
      { table: 'PO Pending', column: 'Qty', min: 1, max: 9, cardinality: 9, maxLength: null },
    ],
  };
  assert.equal(keyCandidates(t).single.length, 0);
  const p = await proposeKey(t, async (cols) => (cols.includes('PO No') && cols.includes('Item Code') ? 100 : 60));
  assert.deepEqual(p.key, ['PO No', 'Item Code']);
  const single = await proposeKey({ ...t, columns: [...t.columns, { table: 'PO Pending', column: 'Line ID', min: 1, max: 100, cardinality: 100, maxLength: null }] });
  assert.deepEqual(single.key, ['Line ID']);
  const none = await proposeKey(t, async () => 50);
  assert.equal(none.key, null);
});

test('append-only by key: new rows, unchanged skipped, changed row -> new version, nothing removed', () => {
  const header = ['PO No', 'Item', 'Qty'];
  const first = planAppend(header, [['P1', 'A', '10'], ['P1', 'B', '5']], ['PO No', 'Item'], new Map());
  assert.equal(first.inserts.length, 2);
  assert.ok(first.inserts.every((i) => i.version === 1 && i.kind === 'NEW'));
  const loaded = new Map(first.inserts.map((i) => [i.key, { version: i.version, hash: i.hash }]));
  // next day: P1/A unchanged, P1/B qty changed, P2/A new, (an old key could also be missing – kept)
  const second = planAppend(header, [['P1', 'A', '10'], ['P1', 'B', '7'], ['P2', 'A', '1']], ['PO No', 'Item'], loaded);
  assert.equal(second.unchanged, 1);
  assert.equal(second.newRows, 1);
  assert.equal(second.newVersions, 1);
  const v = second.inserts.find((i) => i.kind === 'VERSION')!;
  assert.deepEqual(v.values, ['P1', 'B', '7']);
  assert.equal(v.version, 2);
  const third = planAppend(header, [['P2', 'A', '1']], ['PO No', 'Item'], new Map([...loaded, ...second.inserts.map((i) => [i.key, { version: i.version, hash: i.hash }] as const)]));
  assert.equal(third.notInExtract, 2);
  assert.equal(third.inserts.length, 0);
});

test('append-only TBD: whole-row match, identical repeated rows kept apart, missing key column falls back to TBD', () => {
  const header = ['A', 'B'];
  const p = planAppend(header, [['1', 'x'], ['1', 'x'], ['2', 'y']], 'TBD', new Map());
  assert.equal(p.keyMode, 'TBD');
  assert.equal(p.inserts.length, 3);
  const again = planAppend(header, [['1', 'x'], ['1', 'x'], ['2', 'y'], ['2', 'z']], 'TBD', new Map(p.inserts.map((i) => [i.key, { version: 1, hash: i.hash }])));
  assert.equal(again.unchanged, 3);
  assert.equal(again.newRows, 1);
  const miss = planAppend(header, [['1', 'x']], ['Nope'], new Map());
  assert.equal(miss.keyMode, 'TBD');
  assert.deepEqual(miss.missingKeyColumns, ['Nope']);
});

test('datasources: list + what it looks like (Tally / Google Sheets / AppSheet)', async () => {
  const { f } = mockFetch((u) =>
    isToken(u)
      ? tokenOk()
      : json(200, {
          value: [
            { datasourceType: 'ODBC', connectionDetails: { connectionString: 'dsn=TallyODBC64_9000' } },
            { datasourceType: 'Web', connectionDetails: { url: 'https://docs.google.com/spreadsheets/d/abc/export' } },
            { datasourceType: 'Web', connectionDetails: { url: 'https://api.appsheet.com/api/v2/apps/x' } },
          ],
        }),
  );
  const d = await datasources(T, { fetch: f, env: SP_ENV });
  assert.deepEqual(d.map((x) => x.looksLike), ['Tally (ODBC)', 'Google Sheets', 'AppSheet']);
  assert.equal(classifyDatasource('Sql', { server: 'x', database: 'y' }), 'Database (SQL)');
});

test('S11 config, keys TBD, page -> table -> rule map', () => {
  const c = s11Config();
  assert.equal(c.powerbi.datasetId, 'd0866ff7-289f-4759-8347-a6f5bc9db7a2');
  assert.equal(c.pages.length, 21);
  assert.equal(keyFor('PO Pending'), 'TBD');
  assert.deepEqual(keyFor('X', { X: ['A', 'B'] }), ['A', 'B']);
  const m = matchPages(c.pages, ['PO_Pending', 'tbl Ceebuild Stock', 'Debtors and Creditors', 'Machine Running Status', 'Calendar']);
  const by = new Map(m.matches.map((x) => [x.page, x.table]));
  assert.equal(by.get('PO Pending'), 'PO_Pending');
  assert.equal(by.get('Ceebuild Stock'), 'tbl Ceebuild Stock');
  assert.equal(by.get('Debtors & Creditors'), 'Debtors and Creditors');
  assert.deepEqual(m.unmatchedTables, ['Calendar']);
  assert.equal(m.unmatchedPages.length, 17);
  const rs = ruleSourceRows(c.ruleMap, m.matches);
  assert.ok(rs.some((r) => r.ruleCode === 'X5' && r.table === 'tbl Ceebuild Stock'));
  assert.ok(rs.some((r) => r.ruleCode === 'D25' && r.page === 'PO Pending' && r.table === 'PO_Pending'));
  assert.ok(rs.some((r) => r.ruleCode === 'D16' && r.page === 'Contractor Bill' && r.table === null));
});
