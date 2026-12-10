import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { nextAdRevision } from '../src/lib/assembly/core';
import {
  adAction,
  adTaskPlan,
  adTypeOf,
  adsToValidate,
  annexReady,
  annexStamp,
  compareAdKeys,
  groupAnnex,
  indexCheck,
  indexHash,
  isAnnexSheet,
  isDrawnAd,
  lineAssembly,
  parseAnnexInput,
  partsListHash,
  partsListModel,
  perSetWeight,
  viewRefs,
  type AnnexHeader,
  type AnnexIndexRow,
  type AnnexLine,
} from '../src/lib/assembly/annex';
import { renderAnnexIndexPdf, renderPartsListAdPdf, stampAnnexStatus } from '../src/lib/assembly/annexRender';

// Assembly drawing annexure for every order (Puja 10-12-2026: "Every order will have assembly drawing annex."), rule 217.

let seq = 0;
const line = (o: Partial<AnnexLine> & { markNo: string | null }): AnnexLine => {
  seq++;
  return {
    pieceId: seq,
    rowNo: seq,
    partNo: null,
    prefix: null,
    text: '',
    description: o.markNo,
    section: 'ISA 50x50x6',
    lengthMm: 1000,
    qtyPerSet: 2,
    sets: 10,
    totalQty: 20,
    unitWtKg: 4.5,
    totalWtKg: 90,
    boughtOut: false,
    supplyHold: false,
    supplyHoldReason: null,
    itemKey: 'dwg:A',
    itemLabel: 'Four-pole structure (A)',
    partDrawing: { drawingNo: `CB/CEE-000523/PD/P-${o.markNo}`, revision: '0' },
    approvedNo: 'LPIL/4P/01',
    approvedRev: '2',
    approvedState: 'AVAILABLE',
    approvedLetter: null,
    ...o,
  };
};

const HEADER: AnnexHeader = { company: 'Ceebuild Company Pvt. Ltd.', client: 'Laser Power & Infra Limited (Assam – LCC)', poNumber: '42008150', docketNo: 'CEE-000523', project: 'LCC', state: 'Assam', forApproval: true };
const H2 = { ...HEADER, drawingNo: 'CB/CEE-000523/AD-4P', revision: '', date: '', preparedBy: '', revNote: null };

test('grouping: prefix marks, bought-out wording, same-item lines, item groups, EXCLUDE', () => {
  const lines = [
    line({ markNo: '4P-1' }),
    line({ markNo: '4P-2' }),
    line({ markNo: 'BO-1', text: 'M16 x 50 bolt (Four-pole supporting structure)', boughtOut: true, section: null, totalWtKg: 0, unitWtKg: null }),
    line({ markNo: 'N1', text: 'Nut M16', boughtOut: true, section: null, totalWtKg: 0, unitWtKg: null }),
    line({ markNo: '1', itemKey: 'bom:7|DP', itemLabel: 'DP structure' }),
    line({ markNo: '2', itemKey: 'bom:7|DP', itemLabel: 'DP structure' }),
    line({ markNo: 'C1', prefix: 'EXCLUDE', itemKey: 'bom:7|DP', itemLabel: 'DP structure', totalWtKg: 12 }),
  ];
  const g = groupAnnex(lines);
  assert.deepEqual(
    g.groups.map((x) => [x.key, x.kind, x.lines.length]),
    [
      ['4P', 'PREFIX', 4],
      ['IT2', 'ITEM', 2],
    ],
  );
  // The nut has no prefix of its own: it goes with the only assembly of its item (flagged), never a part no. invented.
  assert.equal(g.how.get(lines[3].pieceId), 'SAME_ITEM');
  assert.equal(g.how.get(lines[2].pieceId), 'PREFIX');
  assert.equal(g.excluded.length, 1);
  assert.ok(g.problems.some((p) => p.kind === 'NO_PREFIX' && p.mark === 'N1' && /placed with assembly 4P/.test(p.text)));
  assert.ok(g.problems.some((p) => p.kind === 'NO_PREFIX' && p.mark === '1' && /item IT2/.test(p.text)));
  assert.ok(g.problems.some((p) => p.kind === 'EXCLUDED' && p.mark === 'C1'));
  const m = partsListModel(g.groups[0], H2, g.how);
  assert.equal(m.parts.length, 2);
  assert.equal(m.boughtOut.length, 2);
  assert.equal(m.boughtOut.find((r) => r.mark === 'N1')!.partNo, '');
  assert.equal(m.parts[0].partNo, '4P-1');
});

test('grouping: a line without a prefix never joins a drawn AD (views tagged) – its item group instead', () => {
  const lines = [line({ markNo: 'LA-1', itemKey: 'dwg:LA', itemLabel: 'LA structure' }), line({ markNo: 'W1', itemKey: 'dwg:LA', itemLabel: 'LA structure' })];
  const g = groupAnnex(lines, { drawn: ['LA'] });
  assert.deepEqual(
    g.groups.map((x) => [x.key, x.drawn, x.lines.length]),
    [
      ['LA', true, 1],
      ['IT1', false, 1],
    ],
  );
  // Stored BO / JB is no assembly; a stored prefix wins over the mark.
  assert.equal(lineAssembly({ prefix: 'BO', markNo: 'BO-3', text: 'foundation bolt' }), null);
  assert.equal(lineAssembly({ prefix: '8P', markNo: '4P-3', text: '' }), '8P');
  assert.equal(lineAssembly({ prefix: null, markNo: 'BO-4', text: 'M20 foundation/anchor bolt' }), 'FB');
});

test('AD-00: total of the ADs = BOM weight (check), EXCLUDE lines make the mismatch', () => {
  const lines = [line({ markNo: '4P-1', totalWtKg: 90 }), line({ markNo: '4P-2', totalWtKg: 45.5 }), line({ markNo: 'G-1', totalWtKg: 30.25, itemKey: 'dwg:G', itemLabel: 'Gate' })];
  const g = groupAnnex(lines);
  const rows = g.groups.map((x) => ({ weightKg: partsListModel(x, H2, g.how).orderKg }));
  const bom = lines.reduce((s, l) => s + (l.totalWtKg ?? 0), 0);
  assert.equal(indexCheck(rows, bom).ok, true);
  assert.equal(indexCheck(rows, bom).total, 165.75);
  const withEx = [...lines, line({ markNo: 'CIVIL', prefix: 'EXCLUDE', totalWtKg: 12 })];
  const g2 = groupAnnex(withEx);
  const rows2 = g2.groups.map((x) => ({ weightKg: partsListModel(x, H2, g2.how).orderKg }));
  const c = indexCheck(rows2, withEx.reduce((s, l) => s + (l.totalWtKg ?? 0), 0));
  assert.equal(c.ok, false);
  assert.equal(c.diff, -12);
});

test('no invented geometry: parts-list sheet = tables + a text View box (see approved drawing / red not available)', async () => {
  const lines = [
    line({ markNo: '4P-1' }),
    line({ markNo: '4P-2', approvedNo: 'LPIL/4P/02', approvedRev: null, approvedState: 'LETTER', approvedLetter: '2333 dt 28-07-2025' }),
    line({ markNo: '4P-3', approvedNo: 'LPIL/4P/09', approvedRev: null, approvedState: 'MISSING' }),
    line({ markNo: '4P-4', approvedNo: null, approvedRev: null, approvedState: null, partDrawing: null }),
  ];
  const g = groupAnnex(lines);
  const v = viewRefs(g.groups[0].lines);
  assert.equal(v.find((x) => x.drawingNo === 'LPIL/4P/01')!.text, 'View: see approved drawing LPIL/4P/01 Rev 2 (sheet on file – views not tagged)');
  assert.equal(v.find((x) => x.drawingNo === 'LPIL/4P/01')!.red, false);
  assert.match(v.find((x) => x.drawingNo === 'LPIL/4P/02')!.text, /approved by letter 2333 dt 28-07-2025 – sheet not uploaded/);
  assert.equal(v.find((x) => x.drawingNo === 'LPIL/4P/09')!.red, true);
  assert.match(v.find((x) => x.drawingNo === null)!.text, /^Approved drawing not available – 1 line/);
  assert.deepEqual(viewRefs([line({ markNo: 'X', approvedNo: null, approvedState: null })]).map((x) => [x.text, x.red]), [['Approved drawing not available – 1 line(s) without an approved drawing no.', true]]);
  // No views tagged = parts-list sheet, never the drawn path.
  assert.equal(adAction(false, null, 'h'), 'NEW');
  assert.equal(adAction(true, null, 'h'), 'DRAWN');
  const m = { ...partsListModel(g.groups[0], H2, g.how), revision: 'R0', date: '10-12-2026', preparedBy: 'test' };
  assert.equal(m.parts.find((r) => r.mark === '4P-4')!.partDrawing, 'not made yet');
  const out = await renderPartsListAdPdf(m);
  const doc = await PDFDocument.load(out.bytes);
  assert.equal(doc.getPageCount(), out.sheets);
  for (const page of doc.getPages()) {
    // No image, no embedded page (form XObject): nothing is drawn from anywhere, only lines and text.
    const xo = page.node.Resources()?.get(PDFName.of('XObject'));
    assert.ok(xo === undefined || (xo instanceof PDFDict && xo.keys().length === 0), 'no image / embedded page on a parts-list sheet');
    const [w, h] = [page.getWidth(), page.getHeight()];
    assert.ok(Math.abs(w - (420 * 72) / 25.4) < 1 && Math.abs(h - (297 * 72) / 25.4) < 1, 'A3 landscape');
  }
});

test('a big assembly runs over several A3 sheets', async () => {
  const lines = Array.from({ length: 90 }, (_, i) => line({ markNo: `4P-${i + 1}` }));
  const g = groupAnnex(lines);
  const out = await renderPartsListAdPdf({ ...partsListModel(g.groups[0], H2, g.how), revision: 'R0', date: '10-12-2026', preparedBy: 'test' });
  assert.ok(out.sheets >= 2);
  assert.equal((await PDFDocument.load(out.bytes)).getPageCount(), out.sheets);
});

test('re-run idempotent: same BOM = same content hash = unchanged (date / prepared by / revision not part of it)', () => {
  const mk = () => [line({ markNo: '4P-1', pieceId: 1, rowNo: 1 }), line({ markNo: '4P-2', pieceId: 2, rowNo: 2 })];
  const a = groupAnnex(mk());
  const b = groupAnnex(mk());
  const ha = partsListHash(partsListModel(a.groups[0], H2, a.how));
  const hb = partsListHash({ ...partsListModel(b.groups[0], { ...H2, date: '11-12-2026', preparedBy: 'system (auto)', revision: 'R3' }, b.how) });
  assert.equal(ha, hb);
  const current = { meta: { adType: 'PARTS_LIST', hash: ha }, itemKey: 'AD:4P' };
  assert.equal(adAction(false, current, hb), 'UNCHANGED');
  assert.equal(adAction(false, current, hb, true), 'REVISION');
  const rows: AnnexIndexRow[] = [{ key: '4P', drawingNo: 'CB/CEE-000523/AD-4P', revision: 'R0', title: '4P', type: 'PARTS_LIST', sheets: 1, parts: 2, weightKg: 180, heldKg: 0, disclaimers: 0 }];
  assert.equal(indexHash({ ...HEADER, rows, bomKg: 180, unassigned: [] }), indexHash({ ...HEADER, rows: rows.map((r) => ({ ...r })), bomKg: 180, unassigned: [] }));
});

test('revision on BOM / part drawing change: new hash -> next revision, the old one superseded', () => {
  const base = groupAnnex([line({ markNo: '4P-1', pieceId: 1, rowNo: 1 })]);
  const h0 = partsListHash(partsListModel(base.groups[0], H2, base.how));
  const cur = { meta: { adType: 'PARTS_LIST', hash: h0 }, itemKey: 'AD:4P' };
  const longer = groupAnnex([line({ markNo: '4P-1', pieceId: 1, rowNo: 1, lengthMm: 1200 })]);
  assert.equal(adAction(false, cur, partsListHash(partsListModel(longer.groups[0], H2, longer.how))), 'REVISION');
  const newPd = groupAnnex([line({ markNo: '4P-1', pieceId: 1, rowNo: 1, partDrawing: { drawingNo: 'CB/CEE-000523/PD/P-4P-1', revision: '1' } })]);
  assert.equal(adAction(false, cur, partsListHash(partsListModel(newPd.groups[0], H2, newPd.how))), 'REVISION');
  const sheetUp = groupAnnex([line({ markNo: '4P-1', pieceId: 1, rowNo: 1, approvedState: 'MISSING' })]);
  assert.notEqual(partsListHash(partsListModel(sheetUp.groups[0], H2, sheetUp.how)), h0);
  assert.equal(nextAdRevision(['R0']), 'R1');
  // A drawn AD (views no longer tagged) is replaced by a parts-list revision; drawn ADs alone gate the part drawings.
  assert.equal(adAction(false, { meta: { prefix: '4P', hash: h0 }, itemKey: 'AD:4P' }, h0), 'REVISION');
  assert.equal(isDrawnAd({ prefix: '4P' }, 'AD:4P'), true);
  assert.equal(isDrawnAd({ adType: 'PARTS_LIST' }, 'AD:4P'), false);
  assert.equal(adTypeOf({ prefix: '00' }, 'AD:00'), 'INDEX');
  assert.equal(isAnnexSheet({ prefix: '00' }), false);
  assert.equal(isAnnexSheet({ adType: 'INDEX' }), true);
});

test('weight per set and for the order; bought-outs per set', () => {
  const lines = [line({ markNo: '4P-1', unitWtKg: 4.5, qtyPerSet: 2, totalWtKg: 90, sets: 10 }), line({ markNo: '4P-2', unitWtKg: 10, qtyPerSet: 1, totalWtKg: 100, sets: 10 })];
  assert.deepEqual(perSetWeight(lines), { sets: 10, perSetKg: 19, orderKg: 190 });
  assert.deepEqual(perSetWeight([...lines.slice(0, 1), line({ markNo: 'X', unitWtKg: null, qtyPerSet: null, totalWtKg: 50, sets: 10 })]), { sets: 10, perSetKg: 14, orderKg: 140 });
  assert.deepEqual(perSetWeight([line({ markNo: 'A', sets: 10, unitWtKg: null }), line({ markNo: 'B', sets: 5, unitWtKg: null })]).perSetKg, null);
});

test('DISCLAIMER lines stay marked on the parts-list sheet', () => {
  const g = groupAnnex([line({ markNo: '4P-1' }), line({ markNo: '4P-2', supplyHold: true, supplyHoldReason: 'not in views', totalWtKg: 10 })]);
  const m = partsListModel(g.groups[0], H2, g.how);
  assert.equal(m.heldKg, 10);
  assert.match(m.parts.find((r) => r.mark === '4P-2')!.remark, /^DISCLAIMER/);
});

test('status at print: DRAFT until validated, awaiting the client, superseded', () => {
  assert.deepEqual(annexStamp({ superseded: false, validation: null, forApproval: true, clientApproved: false }), { text: 'DRAFT – not validated by the factory (Satya)', tone: 'red', superseded: false });
  assert.equal(annexStamp({ superseded: false, validation: { status: 'VALIDATED', by: 'Satya', at: '2026-12-10T06:30:00Z' }, forApproval: true, clientApproved: false }).tone, 'amber');
  assert.match(annexStamp({ superseded: false, validation: { status: 'VALIDATED', by: 'Satya', at: '2026-12-10T06:30:00Z' }, forApproval: true, clientApproved: false }).text, /Satya, 10-12-2026 12:00\) – awaiting client approval/);
  assert.equal(annexStamp({ superseded: false, validation: { status: 'VALIDATED', by: 'Satya', at: null }, forApproval: false, clientApproved: false }).tone, 'green');
  assert.equal(annexStamp({ superseded: true, validation: null, forApproval: true, clientApproved: false }).superseded, true);
});

test('AD-00 renders with the check, and the status stamp keeps the pages', async () => {
  const rows: AnnexIndexRow[] = [
    { key: '4P', drawingNo: 'CB/CEE-000523/AD-4P', revision: 'R0', title: '4P – parts-list assembly sheet', type: 'PARTS_LIST', sheets: 1, parts: 2, weightKg: 180, heldKg: 0, disclaimers: 0 },
    { key: 'LA', drawingNo: 'CB/CEE-000523/AD-LA', revision: 'R1', title: 'LA – item-wise assembly drawing', type: 'DRAWN', sheets: 3, parts: 5, weightKg: 70, heldKg: 7, disclaimers: 1 },
  ];
  const c = indexCheck(rows, 250);
  const out = await renderAnnexIndexPdf({ ...HEADER, drawingNo: 'CB/CEE-000523/AD-00', revision: 'R0', date: '10-12-2026', preparedBy: 'test', revNote: null, rows, bomKg: c.bomKg, totalKg: c.total, diffKg: c.diff, ok: c.ok, unassigned: [], notes: ['n'] });
  assert.equal(c.ok, true);
  const stamped = await stampAnnexStatus(out.bytes, annexStamp({ superseded: true, validation: null, forApproval: true, clientApproved: false }));
  assert.equal((await PDFDocument.load(stamped)).getPageCount(), out.sheets);
});

test('one task per order: create, never a second, refreshed when its text changes', () => {
  const tv = adsToValidate([
    { key: '4P', drawingNo: 'CB/X/AD-4P', revision: 'R0', validated: false },
    { key: '00', drawingNo: 'CB/X/AD-00', revision: 'R0', validated: false },
    { key: 'G', drawingNo: 'CB/X/AD-G', revision: 'R0', validated: true },
  ]);
  assert.deepEqual(tv.map((a) => a.key), ['00', '4P']);
  assert.equal(adTaskPlan({ po: '42008150', toValidate: tv, open: null, details: 'd' }).action, 'CREATE');
  assert.equal(adTaskPlan({ po: '42008150', toValidate: tv, open: null, details: 'd' }).title, 'Validate assembly drawings of 42008150');
  assert.equal(adTaskPlan({ po: '42008150', toValidate: tv, open: { id: 9, details: 'd' }, details: 'd' }).action, 'NONE');
  assert.equal(adTaskPlan({ po: '42008150', toValidate: tv, open: { id: 9, details: 'old' }, details: 'd' }).action, 'REFRESH');
  assert.equal(adTaskPlan({ po: '42008150', toValidate: [], open: null, details: 'd' }).action, 'NONE');
});

test('input box, sheet order, annexure readiness', () => {
  assert.deepEqual(parseAnnexInput({ po: '42008150|OZ26826-003', force: 'true' }), { pos: ['42008150', 'OZ26826-003'], force: true });
  assert.deepEqual(parseAnnexInput(null), { pos: [], force: false });
  assert.deepEqual(['IT2', 'LA', '00', 'IT10', '4P', '8P', 'FB'].sort(compareAdKeys), ['00', '4P', '8P', 'FB', 'LA', 'IT2', 'IT10']);
  assert.equal(annexReady({ groups: 3, withAd: 3, index: true, weightOk: true }).ready, true);
  assert.match(annexReady({ groups: 3, withAd: 3, index: true, weightOk: false }).why, /weight/);
});
