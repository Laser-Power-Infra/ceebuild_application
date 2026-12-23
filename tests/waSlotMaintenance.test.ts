import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXEC_DEFAULTS } from '../src/lib/orderExec/settings';
import { planFlush } from '../src/lib/wa/outboxRules';

const root = join(__dirname, '..');

// Puja 23-12-2026: "AI team no se time slot jo define h tabhi".
test('app number sends only in the set slot by default', () => {
  assert.equal(EXEC_DEFAULTS.WA_STAFF_HOURS_ONLY, 'true');
  assert.match(readFileSync(join(root, 'src/modules/stores/server/common.ts'), 'utf8'), /anyTime: String\(ex\.WA_STAFF_HOURS_ONLY \?\? 'true'\) === 'false'/);
  const row = { id: 1, kind: 'K', toNumber: '9000000002', toName: null, body: 'A', urgent: false };
  const o = { holidays: '', fromNumbers: [], bossNumbers: [] };
  assert.ok('hold' in planFlush([row], new Map(), { ...o, now: new Date('2026-12-21T16:00:00Z') })[0]); // 21:30 IST
  assert.ok('send' in planFlush([row], new Map(), { ...o, now: new Date('2026-12-21T05:00:00Z') })[0]); // 10:30 IST
});

// Puja 23-12-2026: "hatado".
test('no Maintenance page and no API for it; migrations still run at app start', () => {
  assert.ok(!existsSync(join(root, 'src/app/(ops)/admin/maintenance')));
  assert.ok(!existsSync(join(root, 'src/app/api/admin/maintenance')));
  assert.match(readFileSync(join(root, 'src/instrumentation.ts'), 'utf8'), /applyPendingMigrations\(\)/);
});
