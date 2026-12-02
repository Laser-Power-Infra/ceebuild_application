// M-list tracker (Puja 01-12-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { autoStatus, effectiveStatus, seedRows, type SetupFacts } from '../src/lib/setupItems';
import { d17, d18, type IndentSheetLine } from '../src/lib/legacy/diffRules';

const doc = JSON.parse(fs.readFileSync('scripts/setup/not_configured_M.json', 'utf8'));

test('seed: M01–M22, M21 split into one data request per line, M07 excluded', () => {
  const rows = seedRows(doc);
  assert.equal(rows.filter((r) => r.kind === 'SETUP').length, 22);
  const m21 = rows.filter((r) => r.parentCode === 'M21');
  assert.equal(m21.length, 8);
  assert.equal(m21[0].code, 'M21.01');
  assert.equal(m21[0].status, 'WAITING');
  assert.equal(rows.filter((r) => r.parentCode === 'M22').length, 1);
  assert.equal(rows.find((r) => r.code === 'M07')!.status, 'EXCLUDED');
  assert.equal(new Set(rows.map((r) => r.code)).size, rows.length);
});

const FACTS: SetupFacts = {
  s4Snapshot: '28-11-2026 (the 30-11 snapshot copy is not accessible yet)',
  residueExcluded: 874,
  legacyRows: { lg_indent_domestic: 917, lg_indent_export: 9, lg_indent_trading: 13, lg_rm_ext: 6, lg_ad_inout: 1, lg_ad_out: 1, lg_ad_pi: 1 },
  derivedActive: 0,
  derivedExcluded: 13,
  diffRuleActive: { D17: true },
  tallyRuns: null,
  downloadsFailed: { deleted: 405, http500: 7, other: 0 },
  itemsToVerify: 357,
  dispatchNoPo: 1793,
  partCodes: 0,
  productionCards: 0,
  bomCheckRuns: 3,
};

test('auto status from app facts', () => {
  assert.equal(autoStatus('M01', FACTS)!.status, 'OPEN');
  assert.equal(autoStatus('M02', FACTS)!.status, 'DONE');
  assert.equal(autoStatus('M03', FACTS)!.status, 'DONE');
  assert.equal(autoStatus('M04', FACTS)!.status, 'OPEN'); // consumption tab missing
  assert.equal(autoStatus('M09', FACTS)!.status, 'DONE');
  assert.equal(autoStatus('M10', FACTS)!.status, 'WAITING');
  assert.match(autoStatus('M16', FACTS)!.note, /7 still failing/);
  assert.equal(autoStatus('M21', FACTS), null);
});

test('a status set by a user wins over the auto check', () => {
  const auto = autoStatus('M02', FACTS);
  assert.equal(effectiveStatus('OPEN', false, auto), 'DONE');
  assert.equal(effectiveStatus('IN_PROGRESS', true, auto), 'IN_PROGRESS');
  assert.equal(effectiveStatus('WAITING', false, null), 'WAITING');
});

test('D17 / D18: indent kg/m and order kg vs IS (M03 weight difference rule)', () => {
  const kgm = new Map([['ISMC100X50', 9.56]]);
  const base: IndentSheetLine = { lgRowId: 1, row: 2, sourceTab: 'lg_indent_domestic', indentNo: 'CIND115/25-26', sectionKey: 'ISMC100X50', sectionLabel: 'CHANNEL 100X50', lengthMm: 6600, nos: 274, kgmRaw: '8.9', kgRaw: '16094.76' };
  const r17 = d17([base, { ...base, row: 3, kgmRaw: '9.5' }], kgm, 2);
  assert.equal(r17.length, 1);
  assert.equal(r17[0].diffPct, -6.9);
  const r18 = d18([base], kgm, 2);
  assert.equal(r18.length, 1);
  assert.equal(r18[0].newValue, String(Math.round(274 * 6600 * 9.56 / 10) / 100));
});
