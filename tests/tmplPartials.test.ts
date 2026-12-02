// WP13 / WP14 (02-12-2026 r3): Ask Ceebuild @record / context menu, and the factory / office template partials.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mentionAtCaret, mentionText, parseMentions } from '../src/lib/assistant/mentions';
import { menuItemsFor, movedTooFar, pageTextOf, PAGE_MENU_ITEMS } from '../src/lib/ui/contextMenu';
import {
  assignLotNos,
  canMoveIndent,
  escalationText,
  formatLotNo,
  heatsForLots,
  hourlyEscalations,
  indentAge,
  itemsReleaseShort,
  mergeSnapshots,
  netOfOpenIndents,
  ownTripsCheck,
  pickupBand,
  splitLines,
  storesIndentNo,
  sumMarks,
  zincVsNorm,
} from '../src/lib/tmpl/rules';
import { renderQcPdf, qcPdfFileName } from '../src/lib/tmpl/qcPdf';

// ---------------------------------------------------------------- WP13

test('@mentions: kinds, aliases, quoted vendor, bare docket / lot, rest of the question', () => {
  const r = parseMentions('status of @PO 4500012345 and @docket:531 for @vendor "Aanchal Steel" @CEE-000538 @G-12 please');
  assert.deepEqual(
    r.mentions.map((m) => [m.kind, m.term]),
    [
      ['po', '4500012345'],
      ['docket', '531'],
      ['vendor', 'Aanchal Steel'],
      ['docket', 'CEE-000538'],
      ['lot', 'G-12'],
    ],
  );
  assert.equal(r.rest, 'status of and for please');
  assert.equal(parseMentions('@mark SC-1, @mark sc-1').mentions.length, 1, 'duplicates removed');
  assert.equal(parseMentions('mail me at a@b.com').mentions.length, 0, 'an e-mail is not a mention');
  assert.equal(parseMentions('@x 1 @po 1 @po 2 @po 3 @po 4 @po 5 @po 6').mentions.length, 5, 'max 5');
});

test('@mention at the caret + inserted text', () => {
  assert.deepEqual(mentionAtCaret('ask @po 45', 10), { kind: 'po', term: '45', start: 4 });
  assert.deepEqual(mentionAtCaret('ask @', 5), { kind: null, term: '', start: 4 });
  assert.equal(mentionAtCaret('ask @po 45 now', 14), null);
  assert.equal(mentionText('vendor', 'Aanchal Steel'), '@vendor "Aanchal Steel" ');
});

test('context menu: page items only with nothing selected; long-press move limit', () => {
  assert.deepEqual(menuItemsFor({ hasSelection: false, hasElementText: true }).slice(-2), [...PAGE_MENU_ITEMS]);
  assert.ok(!menuItemsFor({ hasSelection: true, hasElementText: true }).includes('Read this page'));
  assert.deepEqual(menuItemsFor({ hasSelection: false, hasElementText: false }), ['Read this page', 'Ask about this page']);
  assert.equal(movedTooFar({ x: 0, y: 0 }, { x: 3, y: 4 }), false);
  assert.equal(movedTooFar({ x: 0, y: 0 }, { x: 30, y: 4 }), true);
  assert.equal(pageTextOf('  a \n\n b  ', 10), 'a b');
  const src = readFileSync(join(__dirname, '../src/components/ui/template/TemplateContextMenu.tsx'), 'utf8');
  assert.match(src, /touchstart/);
  assert.match(src, /Ask about this page/);
});

// ---------------------------------------------------------------- WP14 galvanising

test('G-nn lot series: from date, date order, continues after the highest seq', () => {
  assert.equal(formatLotNo('G-', 7), 'G-07');
  assert.equal(formatLotNo('G-', 123), 'G-123');
  const out = assignLotNos(
    [
      { id: 5, date: '2026-12-03', direction: 'OUT' },
      { id: 4, date: '2026-12-02', direction: 'OUT' },
      { id: 3, date: '2026-11-20', direction: 'OUT' },
      { id: 6, date: '2026-12-02', direction: 'IN' },
      { id: 2, date: '2026-12-01', direction: 'OUT' },
    ],
    [{ challanId: 2, seq: 4 }],
    'G-',
    '2026-12-01',
  );
  assert.deepEqual(out, [
    { challanId: 4, seq: 5, lotNo: 'G-05' },
    { challanId: 5, seq: 6, lotNo: 'G-06' },
  ]);
});

test('4.1 release on OUT items: other challans + this challan within the release', () => {
  const released = new Map([['SC-1', 100], ['CL-2', 10]]);
  const other = new Map([['SC-1', 60]]);
  assert.deepEqual(itemsReleaseShort(released, other, sumMarks([{ markNo: 'sc-1', pieces: 40 }])), []);
  assert.deepEqual(itemsReleaseShort(released, other, sumMarks([{ markNo: 'SC-1', pieces: 41 }, { markNo: 'XX', pieces: 1 }])), [
    { markNo: 'SC-1', released: 100, sentOther: 60, wanted: 41 },
    { markNo: 'XX', released: 0, sentOther: 0, wanted: 1 },
  ]);
});

test('zinc vs norm red above the setting; pick-up band; own vehicle trips', () => {
  assert.deepEqual(zincVsNorm(100.4, 100, 0.5), { diffPct: 0.4, red: false });
  assert.deepEqual(zincVsNorm(100.6, 100, 0.5), { diffPct: 0.6, red: true });
  assert.deepEqual(zincVsNorm(null, 100, 0.5), { diffPct: null, red: false });
  assert.equal(pickupBand(1000, 1060, 6, 1).outside, false);
  assert.equal(pickupBand(1000, 1080, 6, 1).outside, true);
  assert.equal(pickupBand(1000, 1080, null, 1).outside, false);
  assert.equal(ownTripsCheck(3, 2).over, true);
  assert.equal(ownTripsCheck(2, 2).over, false);
});

// ---------------------------------------------------------------- WP14 RM inward

test('heat no. from the TC: by section, only heat, never overwrite, ambiguous left', () => {
  const lots = [
    { id: 1, heatNo: null, sectionLabel: 'ISA 50x50x6', sectionKey: 'ISA50X50X6' },
    { id: 2, heatNo: 'H9', sectionLabel: 'ISMC 100', sectionKey: 'ISMC100' },
    { id: 3, heatNo: null, sectionLabel: 'ISMC 100', sectionKey: 'ISMC100' },
  ];
  const heats = [
    { heatNo: 'H1', sectionLabel: 'ISA 50 x 50 x 6' },
    { heatNo: 'H2', sectionLabel: 'ISMC100' },
    { heatNo: 'H3', sectionLabel: 'ISMC 100' },
  ];
  assert.deepEqual(heatsForLots(lots, heats), [{ lotId: 1, heatNo: 'H1', how: 'SECTION' }]);
  assert.deepEqual(heatsForLots([{ id: 7, heatNo: '', sectionLabel: 'FLAT 25x3', sectionKey: 'FLAT25X3' }], [{ heatNo: 'K1', sectionLabel: null }]), [{ lotId: 7, heatNo: 'K1', how: 'ONLY_HEAT' }]);
});

// ---------------------------------------------------------------- WP14 stores indents, hourly, open stock, WC

test('stores indent register rules', () => {
  assert.equal(storesIndentNo('2026-12-04', 3), 'SI-2612-003');
  assert.equal(canMoveIndent('RAISED', 'ORDERED'), true);
  assert.equal(canMoveIndent('RECEIVED', 'RAISED'), false);
  assert.equal(netOfOpenIndents(10, 4), 6);
  assert.equal(netOfOpenIndents(3, 4), 0);
  assert.deepEqual(indentAge('2026-12-01T10:00:00Z', '2026-12-03', '2026-12-04'), { days: 3, overdue: true });
});

test('hourly escalation: +15 Satya, +60 Puja, only machines without entry', () => {
  const base = { slots: [8, 9, 10], machines: [{ id: 1, code: 'M1' }, { id: 2, code: 'M2' }], entered: [{ machineId: 1, hourSlot: 9 }, { machineId: 1, hourSlot: 8 }, { machineId: 2, hourSlot: 8 }], satyaMin: 15, pujaMin: 60 };
  // now 10:20 -> slot 9 ended 20 min ago: Satya only; slot 8 complete.
  assert.deepEqual(hourlyEscalations({ ...base, nowMinutes: 10 * 60 + 20 }), [{ hourSlot: 9, level: 'SATYA', missing: ['M2'], lateMin: 20 }]);
  // now 11:05 -> slot 9 65 min late (Satya + Puja), slot 10 5 min (nothing yet).
  const r = hourlyEscalations({ ...base, nowMinutes: 11 * 60 + 5 });
  assert.deepEqual(r.map((x) => [x.hourSlot, x.level]), [[9, 'SATYA'], [9, 'PUJA']]);
  assert.match(escalationText('2026-12-04', r[1]), /to Puja.*09:00–10:00[\s\S]*M2/);
});

test('open stock line-wise: picked approved, the rest rejected', () => {
  assert.deepEqual(splitLines([1, 2, 3], [3, 1, 9]), { approve: [1, 3], reject: [2] });
});

test('working-capital snapshots: Tally as-on wins, app snapshot fills the gaps', () => {
  const m = mergeSnapshots(
    [{ month: '2026-11', receivable: 50, payable: null }],
    [
      { month: '2026-10', receivable: 10, payable: 5 },
      { month: '2026-11', receivable: 40, payable: 20 },
    ],
  );
  assert.deepEqual(m, [
    { month: '2026-10', receivable: 10, payable: 5 },
    { month: '2026-11', receivable: 50, payable: 20 },
  ]);
});

test('QC summary PDF renders (pdf-lib, non-WinAnsi text safe)', async () => {
  const bytes = await renderQcPdf({
    poNumber: 'PO/1',
    client: 'Laser Power & Infra Limited',
    generatedAt: '2026-12-04 10:00',
    tiles: [{ label: 'Checks due', value: '2' }],
    summary: Array.from({ length: 60 }, (_, i) => ['PO/1', `ISA 50x50x6 → ${i}`, 'Cutting', 5, 3, 3, 0, 1]),
    lots: [['L1 / H1', 'Mill', 'A', 'C 0.2', 'YS 250', 'Clear']],
  });
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
  assert.equal(qcPdfFileName('PO/1 x', '2026-12-04'), 'QC-summary_PO_1_x_2026-12-04.pdf');
});

test('migration: additive, seeds the settings row and the two scheduler jobs', () => {
  const sql = readFileSync(join(__dirname, '../prisma/migrations/20261204000000_template_partials/migration.sql'), 'utf8');
  assert.doesNotMatch(sql, /\bDROP\b|^\s*DELETE\b|^\s*UPDATE\b/im);
  for (const t of ['tmpl_settings', 'galv_lot_nos', 'galv_sample_markers', 'qc_email_sends', 'stores_indents', 'wc_month_snapshots', 'rm_receipt_nabl']) assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${t}`));
  assert.match(sql, /'hourly-escalation'/);
  assert.match(sql, /'wc-snapshot'/);
  assert.match(sql, /qc_email_auto_send BOOLEAN NOT NULL DEFAULT FALSE/);
});
