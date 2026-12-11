import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  GSHEET_HASH_PREFIX,
  LASER_PURCHASE_SHEET_SETTING,
  LASER_PURCHASE_SYNC_JOB,
  LASER_PURCHASE_SYNC_MIGRATION,
  isNoAccess,
  istDate,
  noAccessText,
  resolveSheetId,
  serviceAccountEmailOf,
  shareWith,
  sheetIdFrom,
  sheetUrl,
  syncDecision,
  syncKindOf,
  syncText,
  workbookCanon,
} from '../src/lib/legacy/laserPurchaseSync';
import type { SnapshotRef } from '../src/lib/legacy/laserPurchase';

// Rule 245 (Puja 11-12-2026, "connect the gsheet directly"): the Laser Power BI Google Sheet read from the server.
// The id below is only a test value shaped like a sheet id – the real one lives in the migration / setting only.
const ID = 'abcDEF1234567890_-xyzABCDEFGH';

describe('sheet id: setting first, env fallback, never in the code', () => {
  it('reads a bare id or a sheet / Drive link', () => {
    assert.equal(sheetIdFrom(ID), ID);
    assert.equal(sheetIdFrom(` https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0 `), ID);
    assert.equal(sheetIdFrom(`https://drive.google.com/file/d/${ID}/view`), ID);
    assert.equal(sheetIdFrom(`https://drive.google.com/open?id=${ID}`), ID);
    assert.equal(sheetIdFrom('not a sheet'), null);
    assert.equal(sheetIdFrom(''), null);
    assert.equal(sheetIdFrom(null), null);
  });
  it('the setting row wins; a missing / blank row falls back to env; neither = not set', () => {
    assert.deepEqual(resolveSheetId(ID, 'zzzzzzzzzzzzzzzzzzzzzzzzzz'), { id: ID, basis: 'setting', problem: null });
    assert.deepEqual(resolveSheetId(null, ID), { id: ID, basis: 'env', problem: null });
    assert.deepEqual(resolveSheetId('   ', `https://docs.google.com/spreadsheets/d/${ID}/edit`), { id: ID, basis: 'env', problem: null });
    const none = resolveSheetId(undefined, undefined);
    assert.equal(none.id, null);
    assert.match(none.problem!, /^Sheet id not set/);
    assert.ok(none.problem!.includes(LASER_PURCHASE_SHEET_SETTING) && none.problem!.includes(LASER_PURCHASE_SYNC_MIGRATION));
    assert.equal(syncKindOf(none.problem), 'not-set');
  });
  it('a bad setting value is reported, never replaced by env', () => {
    const r = resolveSheetId('hello', ID);
    assert.equal(r.id, null);
    assert.match(r.problem!, /is not a Google Sheet id or link/);
  });
  it('the sheet link opens the sheet', () => assert.equal(sheetUrl(ID), `https://docs.google.com/spreadsheets/d/${ID}/edit`));
  it('no sheet id is written in the code (only in the migration)', () => {
    const migration = readFileSync(`prisma/migrations/${LASER_PURCHASE_SYNC_MIGRATION}/migration.sql`, 'utf8');
    const real = migration.match(/'LASER_PURCHASE_SHEET_ID', '([A-Za-z0-9_-]{20,})'/)?.[1];
    assert.ok(real, 'the migration seeds the setting with the sheet id');
    assert.match(migration, /INSERT INTO exec_settings[\s\S]*ON CONFLICT \(key\) DO NOTHING/);
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.(ts|tsx)$/.test(f));
    const hits = files.filter((f) => readFileSync(join('src', f), 'utf8').includes(real!));
    assert.deepEqual(hits, []);
  });
});

describe('content hash and the no-change rule', () => {
  const book = [
    { sheet: 'ONE PAGER - PO Detail', firstRowNo: 1, rows: [['VRNO', 'ORDER VALUE'], ['OZ26826-003', 0.0015]] },
    { sheet: 'About', firstRowNo: 1, rows: [['Snapshot 09-12-2026']] },
  ];
  it('same cells = same text; trailing blank cells / rows do not count', () => {
    const padded = [
      { ...book[0], rows: [['VRNO', 'ORDER VALUE', null, ''], ['OZ26826-003', 0.0015, '  '], [], [null, '']] },
      book[1],
    ];
    assert.equal(workbookCanon(padded), workbookCanon(book));
  });
  it('a changed cell, a moved row or a renamed tab = different', () => {
    const base = workbookCanon(book);
    assert.notEqual(workbookCanon([{ ...book[0], rows: [['VRNO', 'ORDER VALUE'], ['OZ26826-003', 0.0016]] }, book[1]]), base);
    assert.notEqual(workbookCanon([{ ...book[0], firstRowNo: 2 }, book[1]]), base);
    assert.notEqual(workbookCanon([{ ...book[0], sheet: 'PO Detail' }, book[1]]), base);
  });
  const snap = (id: number, fileHash: string | null): SnapshotRef => ({ id, fileHash, snapshotDate: '2026-12-1' + id, loadedAt: '', loadedBy: null });
  const H = (x: string) => `${GSHEET_HASH_PREFIX}${x}`;
  it('new snapshot only when no loaded snapshot has the same content', () => {
    assert.deepEqual(syncDecision(H('c'), [snap(1, H('a')), snap(2, H('b'))]), { kind: 'new' });
    assert.deepEqual(syncDecision(H('c'), []), { kind: 'new' });
  });
  it('same as the latest = no change (latest); same as an older one = no change (never a duplicate)', () => {
    const list = [snap(1, H('a')), snap(3, H('b')), snap(2, null)];
    const d1 = syncDecision(H('b'), list);
    assert.equal(d1.kind, 'no-change');
    assert.ok(d1.kind === 'no-change' && d1.same.id === 3 && d1.latest);
    const d2 = syncDecision(H('a'), list);
    assert.ok(d2.kind === 'no-change' && d2.same.id === 1 && !d2.latest);
    assert.match(syncText.noChange(d1 as Extract<typeof d1, { kind: 'no-change' }>, 'Sheet'), /^No change – “Sheet” is the same as the latest snapshot #3/);
  });
  it('snapshot date fallback = the IST date of the sheet’s last change', () => {
    assert.equal(istDate('2026-12-10T19:00:00Z'), '2026-12-11');
    assert.equal(istDate('2026-12-10T10:00:00Z'), '2026-12-10');
    assert.equal(istDate(null, new Date('2026-12-11T01:00:00Z')), '2026-12-11');
  });
});

describe('access: which account to share with – addresses only, never key material', () => {
  const key = {
    type: 'service_account',
    project_id: 'cb-proj',
    private_key_id: 'f00dfeedfacecafe0123456789abcdef01234567',
    private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\n',
    client_email: 'ceebuild-files@cb-proj.iam.gserviceaccount.com',
    client_id: '1234567890',
  };
  const raw = JSON.stringify(key);
  it('the service-account e-mail is read from the key (raw JSON or base64) – nothing else', () => {
    assert.equal(serviceAccountEmailOf(raw), key.client_email);
    assert.equal(serviceAccountEmailOf(Buffer.from(raw).toString('base64')), key.client_email);
    assert.equal(serviceAccountEmailOf('garbage'), null);
    assert.equal(serviceAccountEmailOf(''), null);
    assert.equal(serviceAccountEmailOf(JSON.stringify({ private_key: key.private_key })), null);
  });
  it('the no-access text names the account(s) and how to share – no secrets in it', () => {
    const t = noAccessText({ serviceAccount: serviceAccountEmailOf(raw), mailbox: 'info@ceebuildcompany.com' });
    assert.equal(syncKindOf(t), 'no-access');
    assert.ok(t.includes(key.client_email) && t.includes('info@ceebuildcompany.com'));
    assert.match(t, /Viewer/);
    assert.match(t, /Share/);
    for (const secret of ['PRIVATE KEY', 'private_key', key.private_key_id, 'MIIEvQIBADAN', key.client_id, 'BEGIN']) assert.ok(!t.includes(secret), `no "${secret}"`);
    assert.deepEqual(shareWith({ serviceAccount: null, mailbox: null }), []);
  });
  it('nothing set up = says which server settings are missing (names only)', () => {
    const t = noAccessText({ serviceAccount: null, mailbox: null });
    assert.match(t, /^No access – no Google access is set up/);
    assert.match(t, /GOOGLE_DRIVE_SA_KEY/);
  });
  it('403 / 404 = no access; a too-large export or a rate limit is not', () => {
    assert.equal(isNoAccess(404), true);
    assert.equal(isNoAccess(403, 'insufficientFilePermissions'), true);
    assert.equal(isNoAccess(403, null), true);
    assert.equal(isNoAccess(403, 'exportSizeLimitExceeded'), false);
    assert.equal(isNoAccess(403, 'userRateLimitExceeded'), false);
    assert.equal(isNoAccess(500), false);
    assert.equal(isNoAccess(401), false);
  });
  it('result lines are told apart (header + access help)', () => {
    assert.equal(syncKindOf(syncText.loaded(12, '2026-12-11', 4321, 'Sheet', 'app service account')), 'loaded');
    assert.equal(syncKindOf('No change – x'), 'no-change');
    assert.equal(syncKindOf(syncText.error('boom')), 'error');
    assert.equal(syncKindOf(null), null);
  });
});

describe('wiring: one loader for the sync and the Maintenance job', () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  const sync = src('src/modules/legacy/server/laserPurchaseSync.ts');
  const job = src('src/modules/maintenance/server/jobLaserPurchaseHist1112.ts');
  it('the sync goes through planLaserLoad -> applyLaserLoad (cells hash, source GSHEET)', () => {
    assert.match(sync, /import \{[^}]*\bapplyLaserLoad\b[^}]*\bplanLaserLoad\b[^}]*\} from '\.\/laserPurchase'/);
    assert.match(sync, /planLaserLoad\(file\.data, [^)]*\{\s*hashOf: 'cells'/);
    assert.match(sync, /applyLaserLoad\(plan, [^)]*source: 'GSHEET'/);
    assert.doesNotMatch(sync, /INSERT INTO laser_purchase/i, 'no second loader');
  });
  it('the Maintenance job uses the same two functions', () => {
    assert.match(job, /const \{ planLaserLoad, applyLaserLoad \} = await import\('@\/modules\/legacy\/server\/laserPurchase'\)/);
    assert.match(job, /planLaserLoad\(buf, LASER_PURCHASE_FILE/);
  });
  it('service account first, then the mailbox sign-in', () => {
    const a = sync.indexOf("via: 'app service account'");
    const b = sync.indexOf('via: `mailbox ');
    assert.ok(a > 0 && b > a);
  });
  it('the job is registered and its row + setting are seeded idempotently; GSHEET allowed', () => {
    assert.match(src('src/modules/scheduler/server/jobs.ts'), new RegExp(`'${LASER_PURCHASE_SYNC_JOB}': async \\(\\) => \\(await import\\('@/modules/legacy/server/laserPurchaseSync'\\)\\)\\.laserPurchaseSyncJob\\(\\)`));
    const m = src(`prisma/migrations/${LASER_PURCHASE_SYNC_MIGRATION}/migration.sql`);
    assert.match(m, /'laser-purchase-sync', [^\n]*'SCHEDULED', '0 7 \* \* \*'/);
    assert.match(m, /ON CONFLICT \(job_key\) DO NOTHING/);
    assert.match(m, /CHECK \(source IN \('FILE', 'N8N', 'GSHEET'\)\)/);
    assert.doesNotMatch(m, /DROP TABLE|DELETE FROM/i);
  });
  it('the key stays in driveStore: only the e-mail and a short-lived token leave it', () => {
    const ds = src('src/lib/driveStore.ts');
    assert.match(ds, /export const serviceAccountEmail = /);
    assert.doesNotMatch(ds, /export (const|function|async function) saKey/);
    assert.doesNotMatch(sync, /private_key|GOOGLE_DRIVE_SA_KEY/);
  });
});
