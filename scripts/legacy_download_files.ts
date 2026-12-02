// Step 14 (Puja 30-11): download every legacy drawing and job card into app storage (S3), so the old
// WorkOnGrid / AppSheet / Google Drive links are no longer needed. One row per file in
// legacy_file_downloads (type + legacy id). Re-runnable: a file already stored (status OK) from the
// same source link is skipped, so a stopped run just continues; failures are retried on the next run.
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/legacy_download_files.ts \
//     [--xlsx <Legacy_Load_Complete_Mapping.xlsx>] [--type DRAWING|JOB_CARD] [--limit N] [--concurrency 4]
//     [--failed-reason "HTTP 500"]  (M16: retry only rows that FAILED with exactly this reason)
//     [--report <dir>]   (only writes report_step14_downloads.md + failure xlsx from the table, no downloads)
//
// The list is the workbook tab "7 Downloads" (Type, legacy_id, Project, Mark, Link, Save as), built by
// Puja from S2_DRAWINGS.xlsx (new URL else old URL) and the planning register "Print Button" column.
// Google Drive links are fetched anonymously (uc?export=download, virus-scan confirm page handled);
// a file that needs a Google login is logged "Drive login required" – no user credentials are used.
// TODO (Puja): a copy in the Drive backup folder needs server-side Drive credentials, which we do not
// have yet. Once a service account with access to that folder exists, upload each OK file from S3.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { PrismaClient } from './db';
import { putObject, s3Configured } from '../src/lib/s3';
import { detectFile, driveFileId, legacyKey, legacyType, parseDriveConfirm, saveAsName } from '../src/lib/legacyFiles';

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const XLSX_PATH = arg('--xlsx') ?? path.resolve('scratch/legacy/Legacy_Load_Complete_Mapping_30-11.xlsx');
const ONLY_TYPE = arg('--type');
const LIMIT = Number(arg('--limit')) || Infinity;
const CONCURRENCY = Number(arg('--concurrency')) || 4;
const REPORT_DIR = arg('--report');
const FAILED_REASON = arg('--failed-reason');
const TIMEOUT_MS = 60_000;
const RETRIES = 2;
const DELAY_MS = 400;
const MAX_BYTES = 200 * 1024 * 1024;
const UA = 'Mozilla/5.0 (compatible; CeebuildLegacyDownload/1.0)';

const prisma = new PrismaClient();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Fail extends Error {
  constructor(message: string, readonly retry = false) {
    super(message);
  }
}

interface Row {
  type: 'DRAWING' | 'JOB_CARD';
  legacyId: string;
  project: string | null;
  mark: string | null;
  sourceUrl: string;
  saveAs: string;
}

function readList(): Row[] {
  const wb = XLSX.read(fs.readFileSync(XLSX_PATH));
  const ws = wb.Sheets['7 Downloads'];
  if (!ws) throw new Error('Tab "7 Downloads" not found in ' + XLSX_PATH);
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  return rows
    .map((r) => {
      const type = legacyType(String(r['Type'] ?? ''));
      const legacyId = String(r['legacy_id'] ?? '').trim();
      const project = String(r['Project'] ?? '').trim() || null;
      const mark = String(r['Mark'] ?? '').trim() || null;
      return type && legacyId
        ? { type, legacyId, project, mark, sourceUrl: String(r['Link'] ?? '').trim(), saveAs: saveAsName(String(r['Save as'] ?? ''), project, type, legacyId) }
        : null;
    })
    .filter((r): r is Row => !!r);
}

// WorkOnGrid allows about 10 requests a minute (x-ratelimit-*, retry-after): all workers pause per host
// until the window resets instead of failing.
const pausedUntil = new Map<string, number>();
const MAX_RATE_WAITS = 20;

async function get(url: string, cookie?: string) {
  const host = new URL(url).host;
  let res!: Response;
  for (let waits = 0; ; waits++) {
    const wait = (pausedUntil.get(host) ?? 0) - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}) } });
    } catch (e) {
      throw new Fail(`Network error: ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message}`, true);
    }
    const reset = Number(res.headers.get('retry-after') ?? res.headers.get('x-ratelimit-reset') ?? 0) || 30;
    if (res.status === 429) {
      await res.body?.cancel();
      pausedUntil.set(host, Math.max(pausedUntil.get(host) ?? 0, Date.now() + reset * 1000 + 1000));
      if (waits < MAX_RATE_WAITS) continue;
      throw new Fail('HTTP 429 (rate limited)', true);
    }
    if (res.headers.get('x-ratelimit-remaining') === '0') pausedUntil.set(host, Math.max(pausedUntil.get(host) ?? 0, Date.now() + reset * 1000 + 1000));
    break;
  }
  if (res.status >= 500) throw new Fail(`HTTP ${res.status}`, true);
  const finalHost = (() => {
    try {
      return new URL(res.url).host;
    } catch {
      return '';
    }
  })();
  if (finalHost === 'accounts.google.com') throw new Fail('Drive login required');
  if (res.status === 401 || res.status === 403) throw new Fail(url.includes('google.com') ? 'Drive login required' : `HTTP ${res.status} (no access)`);
  // Drive answers 404 ("Page not found") for a deleted file; a private one redirects to the login.
  if (res.status === 404) throw new Fail(url.includes('google.com') ? 'Drive file not found (deleted)' : 'HTTP 404 (file not found)');
  if (!res.ok) throw new Fail(`HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new Fail(`File larger than ${MAX_BYTES / 1024 / 1024} MB`);
  const body = Buffer.from(await res.arrayBuffer());
  return { body, contentType: res.headers.get('content-type') || '', disposition: res.headers.get('content-disposition') || '', setCookie: res.headers.get('set-cookie') || '' };
}

const isHtml = (ct: string, body: Buffer) => /text\/html/i.test(ct) || /^\s*<(!doctype html|html)/i.test(body.subarray(0, 200).toString('latin1'));

/** Downloads one link; Drive links via the direct-download form with the virus-scan confirm page. */
async function fetchFile(url: string) {
  const driveId = driveFileId(url);
  if (!driveId) {
    const r = await get(url);
    if (isHtml(r.contentType, r.body)) throw new Fail('Link returned a web page, not a file');
    return r;
  }
  const r = await get(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}`);
  if (!isHtml(r.contentType, r.body)) return r;
  const html = r.body.toString('utf8');
  if (/accounts\.google\.com\/(ServiceLogin|v3\/signin)|Sign in - Google Accounts/i.test(html)) throw new Fail('Drive login required');
  const confirm = parseDriveConfirm(html, driveId);
  if (!confirm) {
    if (/you need access|request access|need permission/i.test(html)) throw new Fail('Drive login required');
    if (/not found|does not exist|404/i.test(html)) throw new Fail('Drive file not found');
    throw new Fail('Drive returned a web page, not a file');
  }
  const cookie = r.setCookie.split(/,(?=\s*[A-Za-z0-9_]+=)/).map((c) => c.split(';')[0].trim()).filter(Boolean).join('; ');
  const r2 = await get(confirm, cookie || undefined);
  if (isHtml(r2.contentType, r2.body)) throw new Fail('Drive login required');
  return r2;
}

// Raw SQL on purpose: the script then works with any generated Prisma client (the table is ours alone).
interface Stored {
  type: string;
  legacyId: string;
  project: string | null;
  mark: string | null;
  sourceUrl: string;
  saveAs: string;
  s3Key: string | null;
  contentType: string | null;
  bytes: number | null;
  status: string;
  failReason: string | null;
  attempts: number;
}

function loadRows(one?: Row): Promise<Stored[]> {
  const cols = `type, legacy_id AS "legacyId", project, mark, source_url AS "sourceUrl", save_as AS "saveAs", s3_key AS "s3Key", content_type AS "contentType", bytes, status, fail_reason AS "failReason", attempts`;
  return one
    ? prisma.$queryRawUnsafe<Stored[]>(`SELECT ${cols} FROM legacy_file_downloads WHERE type = $1 AND legacy_id = $2`, one.type, one.legacyId)
    : prisma.$queryRawUnsafe<Stored[]>(`SELECT ${cols} FROM legacy_file_downloads ORDER BY type, project, legacy_id`);
}

interface Result {
  project: string | null;
  mark: string | null;
  sourceUrl: string;
  saveAs: string;
  s3Key: string | null;
  contentType: string | null;
  bytes: number | null;
  sha256: string | null;
  status: string;
  failReason: string | null;
  attempts: number;
  downloadedAt: Date | null;
}

async function saveRow(row: Row, d: Result) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO legacy_file_downloads (type, legacy_id, project, mark, source_url, save_as, s3_key, content_type, bytes, sha256, status, fail_reason, attempts, downloaded_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW())
     ON CONFLICT (type, legacy_id) DO UPDATE SET project = EXCLUDED.project, mark = EXCLUDED.mark, source_url = EXCLUDED.source_url, save_as = EXCLUDED.save_as,
       s3_key = EXCLUDED.s3_key, content_type = EXCLUDED.content_type, bytes = EXCLUDED.bytes, sha256 = EXCLUDED.sha256, status = EXCLUDED.status,
       fail_reason = EXCLUDED.fail_reason, attempts = EXCLUDED.attempts, downloaded_at = EXCLUDED.downloaded_at, updated_at = NOW()`,
    row.type, row.legacyId, d.project, d.mark, d.sourceUrl, d.saveAs, d.s3Key, d.contentType, d.bytes, d.sha256, d.status, d.failReason, d.attempts, d.downloadedAt,
  );
}

async function processRow(row: Row, stats: Record<string, number>) {
  const prev = (await loadRows(row)).at(0);
  if (prev?.status === 'OK' && prev.sourceUrl === row.sourceUrl && prev.s3Key) {
    stats.skipped++;
    return;
  }
  const base = { project: row.project, mark: row.mark, sourceUrl: row.sourceUrl, saveAs: row.saveAs };
  let attempts = prev?.attempts ?? 0;
  let reason = '';
  if (!/^https?:\/\//i.test(row.sourceUrl)) reason = 'No link';
  else {
    for (let i = 0; i <= RETRIES; i++) {
      attempts++;
      try {
        const r = await fetchFile(row.sourceUrl);
        if (!r.body.length) throw new Fail('Empty file');
        const det = detectFile(r.body, r.contentType, r.disposition);
        const key = legacyKey(row.type, row.saveAs, det.ext);
        await putObject(key, r.body, det.contentType);
        const sha256 = crypto.createHash('sha256').update(r.body).digest('hex');
        const data = { ...base, s3Key: key, contentType: det.contentType, bytes: r.body.length, sha256, status: 'OK', failReason: null, attempts, downloadedAt: new Date() };
        await saveRow(row, data);
        stats.ok++;
        stats.bytes += r.body.length;
        return;
      } catch (e) {
        reason = e instanceof Fail ? e.message : `Error: ${(e as Error).message}`.slice(0, 300);
        const retry = !(e instanceof Fail) || e.retry;
        if (!retry || i === RETRIES) break;
        await sleep(2000 * (i + 1));
      }
    }
  }
  const data = { ...base, status: 'FAILED', failReason: reason, attempts, s3Key: null, contentType: null, bytes: null, sha256: null, downloadedAt: null };
  await saveRow(row, data);
  stats.failed++;
  console.log(`FAILED ${row.type} ${row.legacyId} ${row.saveAs}: ${reason}`);
}

async function run() {
  if (!s3Configured) throw new Error('S3 is not configured (S3_ACCESS_KEY / S3_SECRET_KEY).');
  let rows = readList();
  if (ONLY_TYPE) rows = rows.filter((r) => r.type === ONLY_TYPE);
  if (FAILED_REASON) {
    const failed = new Set((await loadRows()).filter((x) => x.status === 'FAILED' && x.failReason === FAILED_REASON).map((x) => `${x.type}|${x.legacyId}`));
    rows = rows.filter((r) => failed.has(`${r.type}|${r.legacyId}`));
  }
  rows = rows.slice(0, LIMIT);
  console.log(`${rows.length} files to check (${CONCURRENCY} at a time)`);
  const stats = { ok: 0, failed: 0, skipped: 0, bytes: 0 };
  let next = 0;
  let done = 0;
  const started = Date.now();
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < rows.length) {
        const row = rows[next++];
        await processRow(row, stats);
        if (++done % 50 === 0) console.log(`${done}/${rows.length}  ok ${stats.ok}  failed ${stats.failed}  skipped ${stats.skipped}  ${(stats.bytes / 1048576).toFixed(1)} MB  ${Math.round((Date.now() - started) / 1000)} s`);
        await sleep(DELAY_MS);
      }
    }),
  );
  console.log('Done', stats);
  await prisma.editLog.create({
    data: { tableName: 'legacy_file_downloads', recordId: 0, fieldName: 'DOWNLOAD_RUN', oldValue: null, newValue: JSON.stringify({ list: path.basename(XLSX_PATH), rows: rows.length, ...stats }), userName: 'Legacy download (step 14)' },
  });
}

async function report(dir: string) {
  const all = await loadRows();
  const label = (t: string) => (t === 'DRAWING' ? 'Drawings' : 'Job cards');
  const mb = (b: number) => (b / 1048576).toFixed(1) + ' MB';
  const lines: string[] = ['# Step 14 – legacy drawings and job cards downloaded into app storage', '', `Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from table \`legacy_file_downloads\` (script \`scripts/legacy_download_files.ts\`).`, ''];
  lines.push('| Type | Listed | OK | Failed | Stored size |', '|---|---:|---:|---:|---:|');
  for (const t of ['DRAWING', 'JOB_CARD']) {
    const r = all.filter((x) => x.type === t);
    const ok = r.filter((x) => x.status === 'OK');
    lines.push(`| ${label(t)} | ${r.length} | ${ok.length} | ${r.length - ok.length} | ${mb(ok.reduce((s, x) => s + (x.bytes ?? 0), 0))} |`);
  }
  const okAll = all.filter((x) => x.status === 'OK');
  lines.push(`| **Total** | ${all.length} | ${okAll.length} | ${all.length - okAll.length} | ${mb(okAll.reduce((s, x) => s + (x.bytes ?? 0), 0))} |`, '');
  lines.push('## Stored file types', '', '| Type | Content type | Files |', '|---|---|---:|');
  const ct: Record<string, number> = {};
  for (const x of okAll) ct[`${label(x.type)}|${x.contentType}`] = (ct[`${label(x.type)}|${x.contentType}`] ?? 0) + 1;
  for (const [k, n] of Object.entries(ct).sort()) lines.push(`| ${k.split('|')[0]} | ${k.split('|')[1]} | ${n} |`);
  lines.push('', '## Failures by reason', '');
  const failed = all.filter((x) => x.status !== 'OK');
  if (!failed.length) lines.push('None.');
  else {
    lines.push('| Type | Reason | Files |', '|---|---|---:|');
    const fr: Record<string, number> = {};
    for (const x of failed) fr[`${label(x.type)}|${x.failReason}`] = (fr[`${label(x.type)}|${x.failReason}`] ?? 0) + 1;
    for (const [k, n] of Object.entries(fr).sort((a, b) => b[1] - a[1])) lines.push(`| ${k.split('|')[0]} | ${k.split('|')[1]} | ${n} |`);
    lines.push('', 'Full list: `report_step14_failures.xlsx` (same as the app export).');
  }
  lines.push(
    '',
    '## Notes',
    '',
    '- Storage: S3 bucket, keys `legacy/drawings/<Save as>.<ext>` and `legacy/jobcards/<Save as>.<ext>`; extension from the file content (magic bytes), else the server file name / content type. Six drawing rows with a blank "Save as" were named `<Project>_<legacy_id>`.',
    '- In the app: Orders & Planning → Legacy Files (`/planning/legacy-files`): filters by type / status / project / mark, open each file (signed in, via `/api/legacy-files/<id>`), failures list and failure export (`/api/legacy-files/export?status=FAILED`, xlsx).',
    '- Re-run the script any time: stored files with the same link are skipped and only failures / new rows are tried again.',
    '- **Drive backup copy (TODO):** not done – there are no server-side Google Drive credentials. Needs a service account (or shared-drive access) for the backup folder; then the OK files can be copied from S3.',
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'report_step14_downloads.md'), lines.join('\n') + '\n');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(failed.map((x) => ({ Type: label(x.type), legacy_id: x.legacyId, Project: x.project ?? '', Mark: x.mark ?? '', Link: x.sourceUrl, 'Save as': x.saveAs, Reason: x.failReason ?? '', Attempts: x.attempts }))),
    'Failures',
  );
  fs.writeFileSync(path.join(dir, 'report_step14_failures.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  console.log(lines.join('\n'));
}

(REPORT_DIR ? report(REPORT_DIR) : run())
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
