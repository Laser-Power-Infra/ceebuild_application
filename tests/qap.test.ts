import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { applyOverrides, checkpointsOf, diffOverrides, fillQap, fillText, type QapRecord, type QapTemplateBody } from '../src/lib/qap/fill';
import { renderQapPdf } from '../src/lib/qap/render';
import { deemedLapsed, addWorkingDays, qapNumber } from '../src/lib/qap/rules';

const TEMPLATE_RAW = readFileSync('src/lib/qap/templates/stages_gi_structures.json', 'utf8');
const TEMPLATE = JSON.parse(TEMPLATE_RAW) as QapTemplateBody;
const LCC = JSON.parse(readFileSync('src/lib/qap/fixtures/order_lcc_7100.json', 'utf8')) as QapRecord;

/** Text drawn on each page (pdf-lib writes Helvetica text as hex strings in Flate streams). */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const out: string[] = [];
  const re = /stream\r?\n([\s\S]*?)endstream/g;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const t of body.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) out.push(Buffer.from(t[1], 'hex').toString('latin1'));
  }
  return out.join(' ');
}

/** An order with only the auto-derived values (no LCC narrative), like Lanarsy. */
function lanarsyRecord(): QapRecord {
  return {
    qap_no: 'CB/QAP/CEE000612/002',
    rev: '0',
    date: '29-11-2026',
    status: 'DRAFT',
    header_subtitle: 'Hot-dip galvanized steel structures – Lanarsy substation',
    document_control: [
      ['QAP No. / Rev.', 'CB/QAP/CEE000612/002 · Rev. 0'],
      ['Purchaser (PO issuer)', 'Lanarsy Power Pvt. Ltd. – PO No. LP/24/118 dated 12-11-2026'],
      ['Reference drawing', ''],
    ],
    revision_history: [['0', '29-11-2026', 'First issue', 'Ceebuild']],
    scope_intro: 'The scope covers 8,200.00 kg (8.200 MT) of hot-dip galvanized structural steel per the order BOM.',
    assemblies: [['Fabricated structures (BOM)', '', 'ISMC 100, ISA 50x50x5', '8,200.00']],
    assembly_total: '8,200.00',
    boughtouts_intro: 'Bought-out items in scope:',
    boughtouts: [],
    fill: {
      welding_process: 'SMAW, or MIG/FCAW if the approved WPS covers it',
      galvaniser: 'M/s Sinha',
      notice_days: '3',
      steel_sections: 'ISMC 100, ISA 50x50x5',
    },
    clarifications_intro: 'Unless advised within {notice_days} working days of this QAP, Ceebuild will proceed on the assumptions stated below.',
    clarifications: [['QAP format', 'If the Purchaser has its own QAP format, Ceebuild will transpose this plan into it.']],
    approval: { prepared: 'Ceebuild (Manufacturer)', reviewed: 'Lanarsy Power Pvt. Ltd. (Purchaser)', approved: 'Client / Consultant' },
  };
}

test('template is clean and generic (no corrupted glyphs, no LCC-specific text)', () => {
  assert.equal(TEMPLATE.template_id, 'QAP-GI-STRUCTURES');
  assert.equal(TEMPLATE.template_version, '1.1');
  // Puja 01-12-2026 (LCC Rev 3): steel make = standard makes as per IS 2062, never "client-approved make".
  assert.ok(!/approved[- ]make/i.test(TEMPLATE_RAW), 'no approved-make wording');
  assert.ok(!TEMPLATE_RAW.includes('�'), 'no replacement characters');
  assert.ok(!/\d\?\d/.test(TEMPLATE_RAW), 'no "3?25" style lost dashes');
  for (const bad of ['LCC', 'Chheligada', 'M20 × 615', 'Drawing sheet 0', 'PT JB', 'sheets 02 and 06', 'PO item 4', 'note 12']) {
    assert.ok(!TEMPLATE_RAW.includes(bad), `template contains "${bad}"`);
  }
});

test('fillText: replaces keys, lists blank and unknown keys', () => {
  const missing = new Set<string>();
  assert.equal(fillText('a {x} b {y} c {z}', { x: '1', y: ' ' }, missing), 'a 1 b [MISSING: y] c [MISSING: z]');
  assert.deepEqual([...missing].sort(), ['y', 'z']);
});

test('LCC fixture: fills with no missing keys; three hold points incl. 7.1', () => {
  const f = fillQap(TEMPLATE, LCC);
  assert.deepEqual(f.missing, []);
  const holds = f.checkpoints.filter((c) => c.kind === 'H').map((c) => c.sl);
  assert.deepEqual(holds, ['3.1', '4.1', '7.1']);
  assert.ok(f.checkpoints.some((c) => c.sl === '2.7' && c.kind === 'W'), 'JB post row shown for LCC');
  assert.ok(f.template.sections[0].rows.some((r) => r.sl === '1.7'));
});

test('LCC fixture renders a multi-page PDF like the reference', async () => {
  const bytes = await renderQapPdf({ template: TEMPLATE, record: LCC });
  assert.ok(bytes.length > 10 * 1024, `PDF is ${bytes.length} bytes`);
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() >= 3, `pages: ${pdf.getPageCount()}`);
  const text = pdfText(bytes);
  for (const want of ['QUALITY', 'CB/QAP/MSDSS/001', 'DOCUMENT', 'release', 'galvanizing', 'Chheligada', 'APPROVAL', 'M/s', 'Sinha']) {
    assert.ok(text.includes(want), `missing "${want}"`);
  }
  assert.ok(!text.includes('MISSING'));
});

test('Lanarsy-like order: missing keys listed, no LCC text printed', async () => {
  const rec = lanarsyRecord();
  const f = fillQap(TEMPLATE, rec);
  for (const k of ['drawing_no', 'bom_ref', 'coating_mean', 'po_quantities', 'unit_weights', 'boughtouts', 'document_control: Reference drawing']) {
    assert.ok(f.missing.includes(k), `expected missing ${k}: ${f.missing.join(', ')}`);
  }
  // Conditional rows are not printed without the order flag.
  const sls = f.template.sections.flatMap((s) => s.rows.map((r) => r.sl));
  for (const sl of ['1.4', '1.7', '1.9', '2.7', '6.3']) assert.ok(!sls.includes(sl), `row ${sl} printed`);
  assert.ok(!f.template.standards.some((s) => s[0] === 'IS 5624'));
  const bytes = await renderQapPdf({ template: TEMPLATE, record: rec });
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() >= 3);
  const text = pdfText(bytes);
  for (const bad of ['LCC', 'Chheligada', 'CHHELIGADA', '615']) assert.ok(!text.includes(bad), `printed "${bad}"`);
  assert.ok(text.includes('[MISSING:'));
});

test('overrides: only changed fields are kept and merged back per fill key', () => {
  const derived = lanarsyRecord();
  const edited = { ...derived, scope_intro: derived.scope_intro, fill: { ...derived.fill, drawing_no: 'Drawing LP-01 R0', galvaniser: 'M/s Sinha' } };
  const ov = diffOverrides(derived, edited);
  assert.deepEqual(ov, { fill: { drawing_no: 'Drawing LP-01 R0' } });
  const merged = applyOverrides({ ...derived, fill: { ...derived.fill, galvaniser: 'M/s Other' } }, ov);
  assert.equal(merged.fill.drawing_no, 'Drawing LP-01 R0');
  assert.equal(merged.fill.galvaniser, 'M/s Other');
});

test('checkpoints: H and W rows; QAP number and deemed release', () => {
  const cps = checkpointsOf(TEMPLATE);
  assert.ok(cps.some((c) => c.sl === '1.2' && c.kind === 'W'), 'W/V row is a witness point');
  assert.ok(!cps.some((c) => c.sl === '1.1'));
  assert.equal(qapNumber('CEE-000612', 7), 'CB/QAP/CEE000612/007');
  // Friday 27-11-2026 + 3 working days (Sunday skipped) = Tuesday 01-12-2026
  assert.equal(addWorkingDays('2026-11-27', 3), '2026-12-01');
  assert.equal(deemedLapsed({ plannedDate: '2026-11-27', callDate: null, responseDate: null, releasedDate: null }, 3, '2026-12-01'), false);
  assert.equal(deemedLapsed({ plannedDate: '2026-11-27', callDate: null, responseDate: null, releasedDate: null }, 3, '2026-12-02'), true);
  assert.equal(deemedLapsed({ plannedDate: '2026-11-20', callDate: '2026-11-27', responseDate: null, releasedDate: '2026-11-28' }, 3, '2026-12-09'), false);
});
