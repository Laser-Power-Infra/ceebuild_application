import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coerceValue, parseSettingKey, planSettingWrites, settingKeyLabel } from '../src/lib/controls/linkedSetting';
import { normalisePhone, ownerMatches, parseList, pickReassignee, splitForApproval, type PersonLite } from '../src/lib/admin/people';

const MIG = readFileSync(new URL('../prisma/migrations/20261203200000_employee_master_pending/migration.sql', import.meta.url), 'utf8');
const TPL = JSON.parse(readFileSync(new URL('../docs/ui-templates/Ceebuild_App_UI_Templates_and_Pending_02-12-2026_rev1.json', import.meta.url), 'utf8')) as { pending_inputs_by_owner: Record<string, string[]> };

describe('pending inputs – linked setting keys', () => {
  it('parses the whitelisted forms and refuses others', () => {
    assert.deepEqual(parseSettingKey('stores_settings.md_whatsapp'), { kind: 'singleton', target: 'stores_settings', field: 'md_whatsapp' });
    assert.deepEqual(parseSettingKey('company_profile'), { kind: 'singleton', target: 'company_profile', field: null });
    assert.deepEqual(parseSettingKey('person:Amit Goel.email'), { kind: 'person', name: 'Amit Goel', field: 'email' });
    assert.deepEqual(parseSettingKey('admin_settings:HR_RECORDS_OWNER'), { kind: 'admin', key: 'HR_RECORDS_OWNER' });
    assert.equal(parseSettingKey(''), null);
    assert.ok('error' in (parseSettingKey('users.password_hash') as object));
    assert.ok('error' in (parseSettingKey('stores_settings.secret') as object));
    assert.ok('error' in (parseSettingKey('person:Kalyan.password') as object));
    assert.equal(settingKeyLabel('stores_settings.md_whatsapp'), "Stores settings – MD (Rakhi ma'am) WhatsApp");
  });

  it('coerces values by type', () => {
    assert.deepEqual(coerceValue('phone', '98300 12345'), { value: '9830012345' });
    assert.ok('error' in coerceValue('phone', '12345'));
    assert.deepEqual(coerceValue('hour', '8'), { value: 8 });
    assert.ok('error' in coerceValue('hour', '25'));
    assert.deepEqual(coerceValue('weekdays', '0, 6, 0'), { value: [0, 6] });
    assert.ok('error' in coerceValue('weekdays', '7'));
    assert.deepEqual(coerceValue('gstin', '19abcde1234f1z5'), { value: '19ABCDE1234F1Z5' });
    assert.ok('error' in coerceValue('pan', 'ABC'));
    assert.ok('error' in coerceValue('pct', '120'));
    assert.ok('error' in coerceValue('text', '  '));
  });

  it('plans writes: single field = whole value, record = "field: value" lines', () => {
    const one = planSettingWrites('stores_settings.md_whatsapp', '+91 98300 12345');
    assert.ok(!('error' in one));
    assert.deepEqual(one.writes, [{ field: 'md_whatsapp', prop: 'mdWhatsapp', label: "MD (Rakhi ma'am) WhatsApp", value: '+919830012345' }]);
    const shift = planSettingWrites('factory_settings', 'shift_start_hour: 8\nshift_end_hour = 20\nOff weekdays: 0');
    assert.ok(!('error' in shift));
    assert.deepEqual(shift.writes.map((w) => [w.prop, w.value]), [['shiftStartHour', 8], ['shiftEndHour', 20], ['offWeekdays', [0]]]);
    const bad = planSettingWrites('company_profile', 'gstin: 123');
    assert.ok('error' in bad && /GSTIN/.test(bad.error));
    const unknown = planSettingWrites('company_profile', 'bank_account: 1234');
    assert.ok('error' in unknown && /Unknown field/.test(unknown.error));
    const person = planSettingWrites('person:Kalyan', 'whatsapp: 9876543210\ndesignation: Hourly entry');
    assert.ok(!('error' in person) && person.parsed.kind === 'person');
    const admin = planSettingWrites('admin_settings:ASSET_VALUE_THRESHOLD_RS', '25000');
    assert.ok(!('error' in admin) && admin.writes[0].value === '25000');
  });

  it('every setting_key seeded by the migration is valid', () => {
    const keys = [...MIG.matchAll(/^\s*\(1\d\d, .*, '([^']+)'\),?$/gm)].map((m) => m[1]);
    const seeded = [...MIG.matchAll(/^UPDATE pending_inputs SET setting_key = '([^']+)'/gm)].map((m) => m[1]);
    assert.equal(keys.length, 8);
    assert.equal(seeded.length, 2);
    for (const k of [...keys, ...seeded]) {
      const p = parseSettingKey(k);
      assert.ok(p && !('error' in p), `bad key ${k}`);
    }
  });
});

describe('pending inputs – seed migration', () => {
  it("loads Puja's 26 starting lines (101–126) + by-owner extras, idempotently", () => {
    const nums = [...MIG.matchAll(/^\s*\((1\d\d), '/gm)].map((m) => Number(m[1]));
    assert.deepEqual(nums.filter((n) => n <= 126), Array.from({ length: 26 }, (_, i) => 101 + i));
    assert.ok(nums.includes(127) && nums.includes(128));
    assert.match(MIG, /ON CONFLICT \(line_no\) DO NOTHING/);
    assert.match(MIG, /Kalyan – WhatsApp no\. and role/);
    assert.match(MIG, /Build sequence and dates for all Ceebuild app parts', NULL, 'Rollout plan', 'Awaited', 'Minmoy'/);
    // owner updates only fill blanks
    for (const m of MIG.matchAll(/^UPDATE pending_inputs SET (\w+) = .* WHERE (\w+) IS NULL/gm)) assert.equal(m[1], m[2]);
  });
  it('covers every owner group of the UI templates pending_inputs_by_owner', () => {
    assert.deepEqual(Object.keys(TPL.pending_inputs_by_owner).sort(), ['Management', 'Minmoy', 'Others', 'Puja', 'Satya']);
    assert.match(MIG, /Claude API key/);
    assert.match(MIG, /owner_name = 'Management'/);
  });
});

describe('employee master', () => {
  it('parses lists and phones', () => {
    assert.deepEqual(parseList('Cutting, drilling; cutting\nBending'), ['Cutting', 'drilling', 'cutting', 'Bending']);
    assert.deepEqual(parseList(['a', ' a ', '']), ['a']);
    assert.deepEqual(normalisePhone(' 98300-12345 '), { value: '9830012345' });
    assert.deepEqual(normalisePhone(''), { value: null });
    assert.ok('error' in normalisePhone('123'));
  });

  it('holds role / authority changes of a non-Admin for approval', () => {
    const before = { designation: 'Fitter', mobile: '9830012345', checksCanSign: [], approvalLimitRs: null };
    const data = { designation: 'Supervisor', mobile: '9830099999', checksCanSign: ['ITR'], approvalLimitRs: null };
    const s = splitForApproval(before, data, false);
    assert.deepEqual(Object.keys(s.held).sort(), ['checksCanSign', 'designation']);
    assert.deepEqual(Object.keys(s.direct).sort(), ['approvalLimitRs', 'mobile']);
    assert.deepEqual(splitForApproval(before, data, true).held, {});
  });

  it('picks the backup, else reports-to, skipping exited people', () => {
    const P = (id: number, o: Partial<PersonLite> = {}): PersonLite => ({ id, name: `P${id}`, status: 'ACTIVE', userId: id * 10, backupPersonId: null, reportsToId: null, ...o });
    const people = [P(1, { backupPersonId: 2, reportsToId: 3 }), P(2, { status: 'EXITED', reportsToId: 4 }), P(3), P(4)];
    assert.equal(pickReassignee(people[0], people)?.id, 3); // backup exited → own manager
    assert.equal(pickReassignee(P(9, { backupPersonId: 2 }), people)?.id, 4); // only the exited backup → his manager
    assert.equal(pickReassignee(P(5, { reportsToId: 3 }), people)?.id, 3);
    assert.equal(pickReassignee(P(6), people), null);
    const loop = [P(7, { backupPersonId: 8 }), P(8, { status: 'EXITED', backupPersonId: 7 })];
    assert.equal(pickReassignee(loop[0], loop), null);
  });

  it('matches pending-input owners to a person', () => {
    assert.ok(ownerMatches('Satya Nayak', 'Satya Nayak'));
    assert.ok(ownerMatches('Satya', 'Satya Nayak'));
    assert.ok(ownerMatches('Wasim (GMD)', 'Wasim'));
    assert.ok(!ownerMatches('Puja Agarwal', 'Satya Nayak'));
    assert.ok(!ownerMatches(null, 'Satya'));
  });
});
