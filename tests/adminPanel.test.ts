import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { decryptSecret, emailList, encryptSecret, maskSecret, parseVaultKey, stripSecrets } from '../src/lib/admin/vault';
import { base32Decode, base32Encode, hotp, otpauthUri, totp, verifyTotp } from '../src/lib/admin/totp';
import { buildUsageRows, cleanPath, idleState, keepDraftField, parseDevice, parseWorkingDays, splitActiveIdle, usageSummaryText, workingDaysBetween } from '../src/lib/admin/usage';
import { isNeverExempt, suggestExempt } from '../src/lib/admin/exempt';
import { belongsInRegister, breakdownHours, capexBudgetCheck, capexStatus, costPerMt, fyOf, missingVendorDocs, paybackMonths, repairOrReplace, verificationDue, vendorPoAllowed } from '../src/lib/admin/assets';
import { ADMIN_REGISTRY, visibleEntries } from '../src/lib/admin/registry';
import { can, canSeeNav, pathCapability } from '../src/lib/auth/permissions';
import { NAV_HREFS } from '../src/lib/navigation';

// ---------- vault
test('vault: AES-256-GCM round trip, random IV, tamper detected, key parsing', () => {
  const key = randomBytes(32);
  const a = encryptSecret('S3cret!pw', key);
  const b = encryptSecret('S3cret!pw', key);
  assert.ok(a.startsWith('v1:'));
  assert.notEqual(a, b, 'random IV');
  assert.equal(decryptSecret(a, key), 'S3cret!pw');
  assert.ok(!a.includes('S3cret'));
  const parts = a.split(':');
  const tampered = [parts[0], parts[1], parts[2], Buffer.from('xxxx').toString('base64')].join(':');
  assert.throws(() => decryptSecret(tampered, key));
  assert.throws(() => decryptSecret(a, randomBytes(32)));
  assert.equal(parseVaultKey(key.toString('hex'))?.length, 32);
  assert.equal(parseVaultKey(key.toString('base64'))?.length, 32);
  assert.equal(parseVaultKey('short'), null);
  assert.equal(parseVaultKey(''), null);
  assert.equal(maskSecret(false), '– not set –');
  assert.equal(maskSecret(true, 'ab12'), '••••••••ab12');
  assert.deepEqual(emailList('Puja.Agarwal@laserpowerinfra.com, x , b@c.in'), ['puja.agarwal@laserpowerinfra.com', 'b@c.in']);
  const s = stripSecrets({ name: 'x', passwordEnc: 'v1:..', keyEnc: 'v1:..', password: 'p' });
  assert.deepEqual(Object.keys(s), ['name']);
});

// ---------- TOTP (RFC 6238 test vector: secret "12345678901234567890", SHA-1)
test('totp: RFC 6238 vectors, drift window, base32', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(totp(secret, 59_000), '287082'); // 94287082 -> 6 digits
  assert.equal(totp(secret, 1111111109_000), '081804');
  assert.equal(hotp(secret, 0), '755224'); // RFC 4226
  assert.ok(verifyTotp(secret, '287082', 59_000));
  assert.ok(verifyTotp(secret, totp(secret, 59_000 + 30_000), 59_000), 'one step ahead accepted');
  assert.ok(!verifyTotp(secret, totp(secret, 59_000 + 120_000), 59_000), 'far step refused');
  assert.ok(!verifyTotp(secret, '12345', 59_000));
  assert.ok(!verifyTotp(secret, 'abcdef', 59_000));
  assert.match(otpauthUri(secret, 'a@b.com'), /^otpauth:\/\/totp\/Ceebuild%3Aa%40b\.com\?secret=GEZ/);
});

// ---------- usage / auto logout
test('auto logout: warn at 25, logout at 30, exempt never', () => {
  const s = { warnMin: 25, logoutMin: 30 };
  const t0 = 0;
  assert.equal(idleState(t0, 24 * 60_000, s, false), 'active');
  assert.equal(idleState(t0, 25 * 60_000, s, false), 'warn');
  assert.equal(idleState(t0, 30 * 60_000, s, false), 'logout');
  assert.equal(idleState(t0, 300 * 60_000, s, true), 'active');
});

test('usage: active / idle split, device, working days, paths, drafts', () => {
  // 60 s interval, last input 10 s in, idle after 30 s -> idle from 40 s: 40 active, 20 idle
  assert.deepEqual(splitActiveIdle(0, 60_000, 10_000, 30), { activeSec: 40, idleSec: 20 });
  assert.deepEqual(splitActiveIdle(0, 60_000, 59_000, 30), { activeSec: 60, idleSec: 0 });
  assert.match(parseDevice('Mozilla/5.0 (Linux; Android 13) AppleWebKit Chrome/120 Mobile Safari'), /^Mobile · Android · Chrome$/);
  assert.match(parseDevice('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari Edg/120'), /^Desktop · Windows · Edge$/);
  assert.deepEqual(parseWorkingDays(''), [1, 2, 3, 4, 5, 6]);
  // 2026-11-29 is a Sunday
  assert.deepEqual(workingDaysBetween('2026-11-28', '2026-11-30', [1, 2, 3, 4, 5, 6]), ['2026-11-28', '2026-11-30']);
  assert.equal(cleanPath('/orders/12?tab=bom'), '/orders/12');
  assert.equal(cleanPath('//evil.com'), null);
  assert.ok(!keepDraftField('password', 'x'));
  assert.ok(!keepDraftField('text', 'INPUT|otp|1'));
  assert.ok(keepDraftField('text', 'INPUT|remarks|2'));
});

test('usage report: flags for no login on a working day and overdue tasks', () => {
  const users = [
    { id: 1, name: 'Satya', role: 'Production', isActive: true, isAdminExempt: false, lastLoginAt: '2026-12-01T05:00:00Z' },
    { id: 2, name: 'Puja', role: 'Admin', isActive: true, isAdminExempt: true, lastLoginAt: '2026-12-02T05:00:00Z' },
    { id: 3, name: 'Old', role: 'User', isActive: false, isAdminExempt: false, lastLoginAt: null },
  ];
  const rows = buildUsageRows(
    users,
    [
      { userId: 1, logins: 1, activeSec: 1800, idleSec: 600, pageViews: 5, autoLogouts: 1, lastSeen: '2026-12-01T09:00:00Z', lastDevice: 'Mobile', activeDays: ['2026-12-01'], topPages: [] },
      { userId: 2, logins: 2, activeSec: 3600, idleSec: 0, pageViews: 9, autoLogouts: 0, lastSeen: '2026-12-02T09:00:00Z', lastDevice: 'Desktop', activeDays: ['2026-12-01', '2026-12-02'], topPages: [] },
    ],
    [{ userId: 1, total: 4, byTable: { production_entries: 3, approval_requests: 1 } }],
    [{ userId: 1, assigned: 2, closed: 1, overdue: 1, avgCloseHours: 5 }],
    ['2026-12-01', '2026-12-02'],
  );
  assert.equal(rows.length, 2, 'inactive users left out');
  const satya = rows.find((r) => r.id === 1)!;
  assert.deepEqual(satya.missedWorkingDays, ['2026-12-02']);
  assert.deepEqual(satya.flags.map((f) => f.code), ['NO_LOGIN', 'OVERDUE_TASKS']);
  assert.equal(satya.activePct, 75);
  assert.deepEqual(satya.actionsByKind.map((k) => k.kind).sort(), ['Approvals', 'Entries / edits']);
  assert.equal(rows[0].id, 1, 'flagged first');
  assert.deepEqual(rows.find((r) => r.id === 2)!.flags, []);
  const text = usageSummaryText('daily', '2026-12-02', '2026-12-02', rows);
  assert.match(text, /Satya \(Production\).*FLAG/);
  assert.ok(!/password/i.test(text));
});

// ---------- admin-exempt users
test('admin-exempt: named admins suggested, Amit Goel never', () => {
  assert.ok(suggestExempt('Puja Agarwal', 'puja.agarwal@laserpowerinfra.com'));
  assert.ok(suggestExempt('Minmoy Dholey', null));
  assert.ok(suggestExempt('Deepak Goel', null));
  assert.ok(suggestExempt('Devesh Goel', null));
  assert.ok(suggestExempt('Rakhi Goel', null));
  assert.ok(isNeverExempt('Amit Goel', null));
  assert.ok(!suggestExempt('Amit Goel', 'amit@x.com'));
  assert.ok(!suggestExempt('Satya Nayak', null));
});

// ---------- assets / capex / vendor approval
test('asset rules: repair or replace, cost per MT, verification, threshold, breakdown hours', () => {
  const s = { repairReplacePct: 50, breakdownHoursFlag: 48 };
  assert.equal(repairOrReplace({ costRs: 100000, maint12mRs: 40000, breakdownHours12m: 10 }, s).flag, false);
  const r = repairOrReplace({ costRs: 100000, maint12mRs: 60000, breakdownHours12m: 60 }, s);
  assert.equal(r.flag, true);
  assert.equal(r.reasons.length, 2);
  assert.equal(repairOrReplace({ costRs: null, maint12mRs: 60000, breakdownHours12m: 0 }, { repairReplacePct: 50, breakdownHoursFlag: null }).flag, false);
  assert.equal(costPerMt(5000, 10_000), 500);
  assert.equal(costPerMt(5000, 0), null);
  assert.deepEqual(verificationDue(null, '2026-12-02', 365), { due: true, nextDue: null });
  assert.equal(verificationDue('2026-01-01', '2026-12-02', 365).due, false);
  assert.equal(verificationDue('2025-11-01', '2026-12-02', 365).due, true);
  assert.equal(belongsInRegister('TOOL', 4000, 5000), false);
  assert.equal(belongsInRegister('TOOL', 4000, null), true, 'threshold pending -> register');
  assert.equal(belongsInRegister('PLANT', 10, 5000), true);
  const h = breakdownHours([{ fromAt: new Date(0), toAt: new Date(3_600_000 * 5) }, { fromAt: new Date(3_600_000 * 10), toAt: null }], 0, 3_600_000 * 12);
  assert.equal(h, 7);
});

test('capex: FY, two approvals, payback, budget check', () => {
  assert.equal(fyOf('2026-12-02'), '2026-27');
  assert.equal(fyOf('2027-03-31'), '2026-27');
  assert.equal(fyOf('2027-04-01'), '2027-28');
  assert.equal(capexStatus('APPROVED', null), 'PENDING');
  assert.equal(capexStatus('APPROVED', 'APPROVED'), 'APPROVED');
  assert.equal(capexStatus(null, 'REJECTED'), 'REJECTED');
  assert.equal(paybackMonths(1_200_000, 600_000), 24);
  assert.equal(paybackMonths(1_200_000, null), null);
  assert.equal(capexBudgetCheck(1_000_000, 700_000, 400_000).over, true);
  assert.equal(capexBudgetCheck(1_000_000, 500_000, 400_000).over, false);
  assert.equal(capexBudgetCheck(null, 0, 1).balanceRs, null);
});

test('vendor approval: no PO without approval and documents', () => {
  const base = { status: 'APPROVED', validTill: '2027-03-31', vendorStatus: 'ACTIVE', gstNo: '19ABCDE1234F1Z5', panNo: null, docs: [{ docType: 'PAN', validTo: null }] };
  assert.deepEqual(vendorPoAllowed(base, ['GST', 'PAN'], '2026-12-02'), { ok: true, reasons: [] });
  assert.equal(vendorPoAllowed({ ...base, status: null }, ['GST'], '2026-12-02').ok, false);
  assert.match(vendorPoAllowed({ ...base, validTill: '2026-11-30' }, [], '2026-12-02').reasons[0], /expired/);
  assert.match(vendorPoAllowed({ ...base, vendorStatus: 'ON_HOLD' }, [], '2026-12-02').reasons[0], /hold/);
  assert.deepEqual(missingVendorDocs({ ...base, gstNo: null, docs: [{ docType: 'GST', validTo: '2026-01-01' }] }, ['GST', 'PAN', 'PF'], '2026-12-02'), ['GST expired', 'PAN missing', 'PF missing']);
});

// ---------- registry / permissions / navigation
test('admin registry: every live link has a page, keys unique, coming entries not clickable', () => {
  const keys = ADMIN_REGISTRY.map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const e of ADMIN_REGISTRY.filter((x) => x.live)) {
    const path = e.href.split('?')[0];
    if (path === '/') continue;
    const candidates = [`src/app/(ops)${path}/page.tsx`, `src/app${path}/page.tsx`];
    assert.ok(candidates.some((c) => existsSync(c)), `${e.key}: ${e.href} has no page`);
  }
  for (const e of ADMIN_REGISTRY.filter((x) => !x.live)) {
    const path = e.href.split('?')[0];
    assert.ok(![`src/app/(ops)${path}/page.tsx`, `src/app${path}/page.tsx`].some((c) => existsSync(c)), `${e.key} now exists: set live: true`);
  }
  const prod = visibleEntries((c) => can('Production', c), false);
  assert.ok(!prod.some((e) => e.key === 'digital-assets' || e.key === 'usage' || e.key === 'capex'));
  const admin = visibleEntries((c) => can('Admin', c), false);
  assert.ok(!admin.some((e) => e.key === 'digital-assets'), 'vault only for the vault owner');
  assert.ok(visibleEntries((c) => can('Admin', c), true).some((e) => e.key === 'digital-assets'));
});

test('permissions: admin pages gated, Production sees no usage / capex / assets money', () => {
  assert.equal(pathCapability('/admin/usage'), 'usage.view');
  assert.equal(pathCapability('/admin/digital-assets'), 'users.manage');
  assert.ok(!can('User', 'usage.view'));
  assert.ok(!can('Production', 'assets.view'));
  assert.ok(can('Admin', 'capex.view'));
  assert.ok(!can('Production', 'admin.view'));
  assert.ok(canSeeNav('Admin', 'admin-usage'));
  assert.ok(!canSeeNav('User', 'admin-usage'));
  for (const h of ['/admin', '/admin/users', '/admin/usage', '/admin/assets', '/admin/capex']) assert.ok(NAV_HREFS.includes(h), h);
});

test('migration: additive, seeds settings, exempt list excludes Amit Goel', () => {
  const dir = readdirSync('prisma/migrations').find((d) => d.endsWith('_admin_panel_usage_vault_assets'))!;
  const sql = readFileSync(`prisma/migrations/${dir}/migration.sql`, 'utf8');
  assert.ok(!/\bDROP\b/i.test(sql));
  assert.ok(!/ALTER TABLE \w+ ALTER/i.test(sql));
  for (const k of ['IDLE_LOGOUT_MIN', 'IDLE_WARN_MIN', 'VAULT_OWNER_EMAILS', 'TWO_STEP_ENFORCED', 'ASSET_VALUE_THRESHOLD_RS', 'CAPEX_APPROVER2_EMAIL']) assert.ok(sql.includes(`'${k}'`), k);
  assert.match(sql, /name NOT ILIKE '%amit%'/);
  assert.ok(sql.includes('ON CONFLICT'));
});
