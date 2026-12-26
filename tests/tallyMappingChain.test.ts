import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { TALLY_MAPPING_JOB, TALLY_MAPPING_STEPS, mappingRunLine, mergeQueued, stepCounts } from '../src/lib/finance/tallyMapping';

// Rule 243 (Puja 11-12-2026, "same for the Tally data too"): every Tally load runs every rule-based Tally mapping right
// after the load, incl. the legacy backward mapping; no switch stops it.

const ROOT = join(__dirname, '..');
const src = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const walk = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(join(ROOT, p)).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });

test('the chain has every Tally mapping, in a working order', () => {
  const keys = TALLY_MAPPING_STEPS.map((s) => s.key);
  assert.deepEqual(keys, ['legacyOrders', 'obndSeries', 'voucherSize', 'purchaseRecon', 'purchaseOrders', 'sales', 'receipts', 'deliveryNotes', 'dailyOps', 'jwLegacy', 'jwOrders', 'jwAi', 'unbilled', 'galvChallans', 'legacyCycle', 'contractorBills']);
  const at = (k: string) => keys.indexOf(k as never);
  // receipts / delivery notes / unbilled / legacy cycle use the sales links; the cycle uses the saved steel sizes
  for (const k of ['receipts', 'deliveryNotes', 'unbilled', 'legacyCycle']) assert.ok(at('sales') < at(k), k);
  assert.ok(at('voucherSize') < at('legacyCycle'));
  assert.ok(at('jwLegacy') < at('jwOrders'));
  // Puja 25-12-2026: everything connected – OBND before the indent map, sizes before purchases -> indent, sales before
  // daily operations (sale bill challans), AI after the rules, contractor checks after purchases -> indent.
  assert.ok(at('obndSeries') < at('purchaseOrders') && at('voucherSize') < at('purchaseOrders'));
  assert.ok(at('sales') < at('dailyOps') && at('jwOrders') < at('jwAi') && at('purchaseOrders') < at('contractorBills'));
});

test('each step runs the mapping function named in the chain (wired in the runner, exported where it lives)', () => {
  const runner = src('src/modules/finance/server/tallyMapping.ts');
  for (const s of TALLY_MAPPING_STEPS) {
    const [file, fn] = s.where.split(' ');
    assert.ok(existsSync(join(ROOT, file)), file);
    assert.match(src(file), new RegExp(`export (async )?function ${fn}\\b`), `${fn} exported from ${file}`);
    assert.match(runner, new RegExp(`\\b${s.key}: async[^\\n]*\\n?[^\\n]*${fn}`), `${s.key} -> ${fn}`);
  }
});

test('every Tally load path triggers the mapping run', () => {
  // A load path = any file that loads Tally rows (the importer itself and the sync-DB loader function excluded).
  const files = [...walk('src'), ...walk('scripts')].filter((f) => !/\.test\.ts$/.test(f));
  const loaders = files.filter((f) => {
    const t = src(f).replace(/export async function (importTallyRows|loadFromTallySyncDb)\b/g, '');
    return /\b(importTallyRows|loadFromTallySyncDb)\(/.test(t);
  });
  const rel = loaders.map((f) => relative(ROOT, join(ROOT, f)).replace(/\\/g, '/')).sort();
  assert.deepEqual(rel, ['scripts/tally_from_sqlite.ts', 'scripts/tally_from_syncdb.ts', 'scripts/tally_import.ts', 'src/app/api/n8n/tally-import/route.ts', 'src/modules/finance/server/tallySyncDb.ts']);
  for (const f of rel) assert.match(src(f), /runTallyMapping\(/, `${f} runs the Tally mapping`);
  // The n8n reply does not wait: the run is in Next after(); no report gate (sales only with T01 …) is left.
  const route = src('src/app/api/n8n/tally-import/route.ts');
  assert.match(route, /after\(async \(\) => \{[\s\S]*runTallyMapping\(/);
  assert.doesNotMatch(route, /'T01'|'T09'|runSalesOrderAutoLink|runReceiptAutoLink/);
  // The sync job maps also when the load failed (the throw comes after the mapping run).
  const job = src('src/modules/finance/server/tallySyncDb.ts');
  const fn = job.slice(job.indexOf('export async function tallySyncLoadJob'));
  assert.ok(fn.indexOf('runTallyMapping(') > 0 && fn.indexOf('runTallyMapping(') < fn.indexOf('if (loadError) throw loadError'));
});

test('daily catch-up job runs the same chain; it cannot be switched off', () => {
  const jobs = src('src/modules/scheduler/server/jobs.ts');
  assert.match(jobs, new RegExp(`'${TALLY_MAPPING_JOB}': async \\(\\) => \\{[\\s\\S]{0,200}runTallyMapping\\(`));
  const admin = src('src/modules/scheduler/server/admin.ts');
  assert.match(admin, /ALWAYS_ON_JOBS: string\[\] = \[TALLY_MAPPING_JOB\]/);
  assert.match(admin, /if \(!enabled && ALWAYS_ON_JOBS\.includes\(jobKey\)\) throw new UserError/);
});

test('no on/off switch gates the mappings: the runner reads no setting and every step always runs', () => {
  const runner = src('src/modules/finance/server/tallyMapping.ts');
  assert.doesNotMatch(runner, /accSettings|getPlanSettings|execSettings|planSettings|_AUTO_SEND|_ENABLED|scheduledJob\.findUnique/);
  assert.match(runner, /for \(const s of TALLY_MAPPING_STEPS\)/);
  // The mapping functions themselves read only windows / tolerances (and the sales AI cap), never an on/off key.
  for (const s of TALLY_MAPPING_STEPS) {
    const t = src(s.where.split(' ')[0]);
    assert.doesNotMatch(t, /'[A-Z_]*(AUTO_LINK|AUTO_MAP|MAP_ENABLED|MATCH_ENABLED|LINK_ENABLED)[A-Z_]*'/, s.where);
  }
});

test('the legacy cycle is one function: the Maintenance job and the mapping run both call runLegacyCycle', () => {
  const jobSrc = src('src/modules/maintenance/server/jobBomBackfill.ts');
  assert.match(jobSrc, /runLegacyCycle\(\{ apply, user, extra, tag: 'BOM_BACKFILL_0612' \}\)/);
  assert.doesNotMatch(jobSrc, /mapOrderCycle|INSERT INTO legacy_cycle_entries/);
  assert.match(src('src/modules/finance/server/tallyMapping.ts'), /runLegacyCycle\(\{ apply: true/);
  // Undo of the Maintenance run restores the entries it extended.
  assert.match(src('src/modules/maintenance/server/maintenance.ts'), /field_name = 'EXTENDED'/);
});

test('run line: counts per mapping, failed steps named; queued runs merge', () => {
  assert.equal(stepCounts({ linked: 3, noOrder: 0, ai: 1, flagged: 0, restored: 0, saved: 2 }), '2 saved, 3 linked, 1 AI');
  assert.equal(stepCounts({ linked: 0, open: 4, red: 0 }), 'nothing new');
  assert.equal(stepCounts('12 bills re-run: 2 auto-linked from legacy records. Before: …'), '2 linked');
  assert.equal(stepCounts({ error: 'Tally link table not set up' }), 'Tally link table not set up');
  assert.equal(stepCounts({ inserted: 4, extended: 2, poSet: 1, skipped: 'migration x not applied' }), '4 new, 2 extended, 1 PO set (migration x not applied)');
  const line = mappingRunLine('n8n tally-import T01', [
    { key: 'sales', ok: true, ms: 10, result: { linked: 3 } },
    { key: 'receipts', ok: false, ms: 5, error: 'boom' },
    { key: 'legacyCycle', ok: true, ms: 7, result: { inserted: 1, extended: 2 } },
  ]);
  assert.equal(line, 'Tally mapping run (n8n tally-import T01): Sales -> orders: 3 linked · Receipts -> orders: FAILED – boom · Legacy cycle (backward mapping): 1 new, 2 extended');
  type Q = { trigger: string; ai?: boolean };
  const q = mergeQueued<Q>(mergeQueued<Q>(null, { trigger: 'n8n tally-import T01', ai: true }), { trigger: 'tally-sync-load', ai: false });
  assert.deepEqual(q, { trigger: 'n8n tally-import T01 + tally-sync-load', ai: true });
});

test('a mapping run cut by a restart is seen and run again on start (Puja 25-12-2026 "upay nikalo")', () => {
  const runner = src('src/modules/finance/server/tallyMapping.ts');
  assert.match(runner, /export async function resumeCutTallyMapping/);
  assert.match(runner, /status: 'RUNNING'/);
  assert.match(runner, /process\.uptime\(\)/); // only runs left by an earlier process, never the one now running
  assert.match(src('src/instrumentation.ts'), /resumeCutTallyMapping/);
});
