import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { PDFDocument } from 'pdf-lib';
import {
  approvalBlock,
  bomMarks,
  canMove,
  evaluateChecklist,
  fyOf,
  formatCallNo,
  nextCallNo,
  readyByMark,
  rmTypeOf,
  splitEmails,
  stageAcceptedByMark,
  type ChecklistInput,
} from '../src/lib/inspection/core';
import { annexureRows, annexureXlsx, longDate, renderCallLetterPdf, type CallLetterData } from '../src/lib/inspection/callLetter';

const D = (s: string) => new Date(`${s}T00:00:00Z`);

// ---------------------------------------------------------------- numbering

test('FY runs April to March', () => {
  assert.equal(fyOf(D('2026-11-28')), '2026-27');
  assert.equal(fyOf(D('2027-03-31')), '2026-27');
  assert.equal(fyOf(D('2027-04-01')), '2027-28');
  assert.equal(fyOf(D('2026-04-01')), '2026-27');
  assert.equal(fyOf(D('2026-03-31')), '2025-26');
  assert.equal(fyOf(D('2099-06-01')), '2099-00');
});

test('CCPL number continues from the last used, restarts in a new FY', () => {
  assert.equal(formatCallNo(34, '2026-27'), 'CCPL/0034/2026-27');
  assert.deepEqual(nextCallNo({ no: 33, fy: '2026-27' }, D('2026-11-28')), { no: 34, fy: '2026-27', callNo: 'CCPL/0034/2026-27' });
  // Blank FY counts as the current year.
  assert.equal(nextCallNo({ no: 33, fy: null }, D('2026-11-28')).callNo, 'CCPL/0034/2026-27');
  // March -> April rollover.
  assert.equal(nextCallNo({ no: 87, fy: '2026-27' }, D('2027-03-31')).callNo, 'CCPL/0088/2026-27');
  assert.equal(nextCallNo({ no: 88, fy: '2026-27' }, D('2027-04-01')).callNo, 'CCPL/0001/2027-28');
});

// ---------------------------------------------------------------- ready qty

const BOM = bomMarks([
  { markNo: 'acl-1', section: '30X3', sectionKey: '30X3', lengthMm: 447, totalQty: 100, unitWtKg: 0.316, kgPerM: null, totalWtKg: null },
  { markNo: 'ACL-2', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 1000, totalQty: 50, unitWtKg: null, kgPerM: 4.5, totalWtKg: null },
  { markNo: 'ACL-2', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 1000, totalQty: 10, unitWtKg: null, kgPerM: 4.5, totalWtKg: null },
  { markNo: 'ABCL-1', section: '50X6', sectionKey: '50X6', lengthMm: 426, totalQty: 40, unitWtKg: 1.022, kgPerM: null, totalWtKg: null },
]);

test('BOM rows group by mark with unit weight from kg/m', () => {
  assert.equal(BOM.length, 3);
  const a2 = BOM.find((b) => b.markNo === 'ACL-2')!;
  assert.equal(a2.bomQty, 60);
  assert.equal(a2.unitWtKg, 4.5);
  assert.equal(a2.bomKg, 270);
  assert.equal(BOM[0].markNo, 'ACL-1');
});

test('stage accepted: final stage wins, else the largest stage (never summed across stages)', () => {
  const m = stageAcceptedByMark([
    { stage: 'After cutting', markNo: 'acl-1', accepted: 80 },
    { stage: 'After punching', markNo: 'ACL-1', accepted: 70 },
    { stage: 'Final (before galvanising)', markNo: 'ACL-1', accepted: 40 },
    { stage: 'Final (before galvanising)', markNo: 'ACL-1', accepted: 20 },
    { stage: 'After cutting', markNo: 'ACL-2', accepted: 30 },
    { stage: 'After punching', markNo: 'ACL-2', accepted: 25 },
    { stage: 'After cutting', markNo: null, accepted: 999 },
  ]);
  assert.equal(m.get('ACL-1'), 60);
  assert.equal(m.get('ACL-2'), 30);
  assert.equal(m.size, 2);
});

test('ready = min(stage-accepted, galvanised, BOM) less other calls; rework comes back', () => {
  const r = readyByMark({
    bom: BOM,
    stage: [
      { stage: 'Final', markNo: 'ACL-1', accepted: 90 },
      { stage: 'Final', markNo: 'ACL-2', accepted: 60 },
      { stage: 'Final', markNo: 'ABCL-1', accepted: 70 },
    ],
    galvIn: { 'ACL-1': 75, 'ACL-2': 100, 'ABCL-1': 10 },
    called: [
      { markNo: 'ACL-1', inspQty: 30, acceptedQty: null },
      // Inspected: 18 accepted out of 20, the 2 rework pieces are available again.
      { markNo: 'acl-2', inspQty: 20, acceptedQty: 18 },
    ],
    fabricated: new Map([['ACL-1', 100]]),
  });
  const by = Object.fromEntries(r.map((x) => [x.markNo, x]));
  assert.equal(by['ACL-1'].ready, 75);
  assert.equal(by['ACL-1'].alreadyCalled, 30);
  assert.equal(by['ACL-1'].available, 45);
  assert.equal(by['ACL-1'].fabricated, 100);
  assert.equal(by['ACL-2'].ready, 60); // capped by BOM qty
  assert.equal(by['ACL-2'].available, 42);
  assert.equal(by['ABCL-1'].ready, 10);
  assert.equal(by['ABCL-1'].available, 10);
  // Over-called never goes negative.
  const over = readyByMark({ bom: BOM, stage: [], galvIn: {}, called: [{ markNo: 'ACL-1', inspQty: 5, acceptedQty: null }] });
  assert.equal(over[0].available, 0);
});

test('RM type from the section', () => {
  assert.equal(rmTypeOf('ISA 50x50x6'), 'ANGLE');
  assert.equal(rmTypeOf('ISMC 100x50'), 'CHANNEL');
  assert.equal(rmTypeOf('30X3'), 'FLAT');
  assert.equal(rmTypeOf('FLAT 50x6'), 'FLAT');
  assert.equal(rmTypeOf(null), '');
});

test('mail address list', () => {
  assert.deepEqual(splitEmails('a@x.com; b@y.in, bad , c@z.co'), ['a@x.com', 'b@y.in', 'c@z.co']);
  assert.deepEqual(splitEmails(null), []);
});

// ---------------------------------------------------------------- checklist gating

const baseCheck = (): ChecklistInput => ({
  lines: [
    { markNo: 'ACL-1', inspQty: 40, drawingNo: 'LNL/DRG/01', sectionKey: '30X3' },
    { markNo: 'ACL-2', inspQty: 20, drawingNo: 'LNL/DRG/01', sectionKey: 'ISA50X50X6' },
  ],
  orderDrawingApproved: false,
  stageAccepted: new Map([['ACL-1', 40], ['ACL-2', 25]]),
  galvanised: new Map([['ACL-1', 40], ['ACL-2', 20]]),
  rmLots: [{ sectionKey: '30X3', heatNo: 'H123' }, { sectionKey: 'ISA50X50X6', heatNo: 'H9' }],
  checkQap: true,
  checkCalibration: true,
  calibrationValidTill: '2027-01-31',
  checkPacking: true,
  today: '2026-11-28',
});

test('checklist all green when every record is there', () => {
  const items = evaluateChecklist(baseCheck());
  assert.ok(items.every((i) => i.ok), JSON.stringify(items.filter((i) => !i.ok)));
  assert.equal(approvalBlock(items, { isAdmin: false, note: null }), null);
});

test('checklist goes red item by item', () => {
  const red = (patch: Partial<ChecklistInput>) => evaluateChecklist({ ...baseCheck(), ...patch }).filter((i) => !i.ok).map((i) => i.key);
  assert.deepEqual(red({ stageAccepted: new Map([['ACL-1', 39], ['ACL-2', 25]]) }), ['stage']);
  assert.deepEqual(red({ galvanised: new Map([['ACL-1', 40]]) }), ['galv']);
  assert.deepEqual(red({ rmLots: [{ sectionKey: '30X3', heatNo: 'H1' }, { sectionKey: 'ISA50X50X6', heatNo: null }] }), ['heat']);
  assert.deepEqual(red({ rmLots: [{ sectionKey: '30X3', heatNo: 'H1' }] }), ['heat']);
  assert.deepEqual(red({ calibrationValidTill: '2026-11-27' }), ['calibration']);
  assert.deepEqual(red({ checkQap: false, checkPacking: false }), ['qap', 'packing']);
  const noDrg = { ...baseCheck(), lines: baseCheck().lines.map((l, i) => (i ? { ...l, drawingNo: null } : l)) };
  assert.deepEqual(evaluateChecklist(noDrg).filter((i) => !i.ok).map((i) => i.key), ['drawing']);
  // Approved per PO: marks need no drawing no of their own.
  assert.ok(evaluateChecklist({ ...noDrg, orderDrawingApproved: true }).every((i) => i.ok));
});

test('approval gate: red needs an Admin override remark; an empty lot never passes', () => {
  const items = evaluateChecklist({ ...baseCheck(), checkPacking: false });
  assert.match(approvalBlock(items, { isAdmin: false, note: 'please approve' })!, /Admin can approve/);
  assert.match(approvalBlock(items, { isAdmin: true, note: '' })!, /override remark/);
  assert.equal(approvalBlock(items, { isAdmin: true, note: 'Packing list follows with dispatch' }), null);
  const empty = evaluateChecklist({ ...baseCheck(), lines: [] });
  assert.match(approvalBlock(empty, { isAdmin: true, note: 'override all of it' })!, /no marks/);
});

test('status moves', () => {
  assert.ok(canMove('DRAFT', 'APPROVED'));
  assert.ok(!canMove('DRAFT', 'SENT'));
  assert.ok(canMove('APPROVED', 'SENT'));
  assert.ok(canMove('SENT', 'SCHEDULED'));
  assert.ok(canMove('SCHEDULED', 'INSPECTED'));
  assert.ok(canMove('INSPECTED', 'REWORK'));
  assert.ok(canMove('ACCEPTED', 'MICC_RECEIVED'));
  assert.ok(!canMove('ACCEPTED', 'CANCELLED'));
  assert.ok(!canMove('CANCELLED', 'DRAFT'));
});

// ---------------------------------------------------------------- letter

function letter(n: number): CallLetterData {
  return {
    callNo: 'CCPL/0034/2026-27',
    callDate: '2026-11-28',
    addresseeName: 'LaNarsy Infra Ltd.',
    addresseeAddress: 'Plot 12, Jubilee Hills\nHyderabad 500033',
    poNo: 'LNL/PO/2026/118',
    poDate: '2026-09-02',
    project: 'RDSS-SASARAM',
    agency: 'SBPDCL / TPIA',
    inspectionDate: '2026-12-10',
    place: 'Ceebuild Company Private Limited, Clipcon Complex, NH-6 Dhulagore, Sankrail, Howrah 711302',
    contactPerson: 'Mr Sambhu Chakraborty',
    contactMobile: '9674755214',
    planningNo: 'IND-12-1',
    lines: Array.from({ length: n }, (_, i) => ({
      drawingNo: 'LNL/DRG/01',
      drawingRev: '1',
      markNo: `ACL-${i + 1}`,
      rmType: 'FLAT',
      section: '30X3',
      lengthMm: 447,
      unitWtKg: 0.316,
      bomQty: 100,
      bomKg: 31.6,
      inspQty: 50,
      inspKg: 15.8,
    })),
  };
}

test('long date', () => {
  assert.equal(longDate('2026-04-30'), '30th April, 2026');
  assert.equal(longDate('2026-12-01'), '1st December, 2026');
  assert.equal(longDate('2026-12-22'), '22nd December, 2026');
  assert.equal(longDate('2026-12-13'), '13th December, 2026');
});

test('call letter PDF: letter page + Annexure-A pages', async () => {
  const small = await PDFDocument.load(await renderCallLetterPdf(letter(8)));
  assert.ok(small.getPageCount() >= 2, `pages ${small.getPageCount()}`);
  const big = await PDFDocument.load(await renderCallLetterPdf(letter(120)));
  assert.ok(big.getPageCount() >= 4, `pages ${big.getPageCount()}`);
  const [w, h] = [small.getPage(0).getWidth(), small.getPage(0).getHeight()];
  assert.ok(Math.abs(w - 595.3) < 1 && Math.abs(h - 841.9) < 1, `A4 portrait, got ${w} x ${h}`);
});

test('Annexure-A Excel has the 13 columns and totals', () => {
  const d = letter(3);
  const { head, total } = annexureRows(d);
  assert.equal(head.length, 13);
  assert.equal(total[11], 150);
  assert.equal(total[12], 47.4);
  const wb = XLSX.read(annexureXlsx(d), { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Annexure-A'], { header: 1 });
  assert.equal(rows[4][4], 'Drg Mark No.');
  assert.equal(rows[5][4], 'ACL-1');
  assert.equal(rows[8][0], 'Total');
  assert.equal(rows[8][11], 150);
});
