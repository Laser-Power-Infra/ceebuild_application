import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COL,
  TBC,
  classifyIndent,
  date,
  deriveState,
  draftPieces,
  normaliseParty,
  sectionText,
  parseRoute,
  parseSetSplit,
  poLabel,
  splitPoCell,
  transformRegister,
  yesNo,
} from '../src/lib/register/transform';

const header = Array.from({ length: 113 }, (_, i) => `C${i}`);
/** A sheet row (113 cells) from a few named columns. */
function row(cells: Partial<Record<keyof typeof COL, string>>, extra: Record<number, string> = {}): string[] {
  const v = Array<string>(113).fill('');
  for (const [k, x] of Object.entries(cells)) v[COL[k as keyof typeof COL]] = x as string;
  for (const [i, x] of Object.entries(extra)) v[Number(i)] = x;
  return v;
}
const base = {
  po: 'BW25Y-00006', poDate: '29-May-2025', uom: 'MT', poQty: '241.728', project: 'RDSS NADIA PK-29',
  party: 'LASER POWER & INFRA PVT LTD', mcNo: 'AW25Y-012', mcDate: '23-May-2025', mcQty: '195.928',
  planningNo: 'CPL0000001', planningDate: '2-Jun-2025', planningQty: '190.867', bomSlNo: '1',
  markNo: '8ABCL-1', section: '65X6', lengthMm: '465', unitWtKg: '1.420', qtyPerSet: '1', setsRequired: '2200',
  reqNos: '2200', reqKg: '3124.000', indentNo: 'CIND101/25-26', rmKgPerM: '', rmKgPerMIs: '3.06',
};

test('cells: numbers, dates, errors', () => {
  assert.equal(date('2-Jun-2025'), '2025-06-02');
  assert.equal(date('02/06/2025'), '2025-06-02');
  assert.equal(date('Y'), null);
  assert.equal(date('31-Feb-2025'), null);
  assert.equal(yesNo('Y'), 'YES');
  assert.equal(yesNo('INSP NOT REQUIRED'), 'NOT_REQUIRED');
  assert.equal(yesNo('145'), TBC);
  assert.equal(yesNo(''), null);
});

test('party to master name, state from project', () => {
  assert.equal(normaliseParty('LASER POWER & INFRA PVT LTD'), 'Laser Power & Infra Limited');
  assert.equal(normaliseParty('UNIVERSAL MEP PROJECTS & ENGINEERING SERVICES LIMITED'), 'Universal MEP Projects & Engineering Services Limited');
  assert.equal(normaliseParty('M/S Lanarsy Infra Limited'), 'Lanarsy Infra Limited');
  assert.equal(normaliseParty('K.G.N. Trading'), 'KGN Trading');
  assert.equal(deriveState('RDSS-RISHIKESH UTTARAKHAND'), 'Uttarakhand');
  assert.equal(deriveState('RDSS- JHARIA'), 'Jharkhand');
  assert.equal(deriveState('UMPESL_PVVNL_RDSS_Noida'), 'Uttar Pradesh');
  assert.equal(deriveState('AIIB - BONGAIGAON'), 'Assam');
  assert.equal(deriveState(null, 'NADIA'), 'West Bengal');
  assert.equal(poLabel('BW25Y-00006', 'Laser Power & Infra Limited', 'RDSS NADIA PK-29', 'West Bengal'), 'BW25Y-00006 (RDSS NADIA PK-29, West Bengal)');
  assert.equal(poLabel('X1', 'KGN Trading', 'P', 'Bihar'), 'X1');
});

test('PO cell split only when every token is a PO no', () => {
  assert.deepEqual(splitPoCell('NC26Y-00008/NC26Y-00016'), ['NC26Y-00008', 'NC26Y-00016']);
  assert.deepEqual(splitPoCell('BE25Y-00013@O225Y-00062'), ['BE25Y-00013', 'O225Y-00062']);
  assert.deepEqual(splitPoCell('CD25305-001\nCG25Y-00019\nCH25Y-00019'), ['CD25305-001', 'CG25Y-00019', 'CH25Y-00019']);
  assert.deepEqual(splitPoCell('LIL/SBPDCL/RDSS/GI Fabrication Material/2025-26/072'), ['LIL/SBPDCL/RDSS/GI Fabrication Material/2025-26/072']);
  assert.deepEqual(splitPoCell('<tapassaha@umpesl.com>/22/07/2026, 17:10'), ['<tapassaha@umpesl.com>/22/07/2026, 17:10']);
  assert.deepEqual(splitPoCell('117, 118/123/PR/NBPDCL/2025'), ['117, 118/123/PR/NBPDCL/2025']);
});

test('route, indent / stock, set split', () => {
  assert.deepEqual(parseRoute('CUTTING, PUNCHING,MARKING, BENDING,ANNEALINGGAL_OUT'), ['CUTTING', 'PUNCHING', 'MARKING', 'BENDING', 'ANNEALING', 'GALVANISING']);
  assert.deepEqual(parseRoute('Cut, Punch, Stamp, Bend, HT & Galv.'), ['CUTTING', 'PUNCHING', 'MARKING', 'BENDING', 'ANNEALING', 'GALVANISING']);
  assert.deepEqual(parseRoute('Brought out'), ['BOUGHT_OUT']);
  assert.deepEqual(classifyIndent('CIND120/25-26(HOLD FOR PRODUCTION)'), { kind: 'INDENT', indentNo: 'CIND120/25-26', note: 'HOLD FOR PRODUCTION' });
  assert.equal(classifyIndent('OLD STOCK-65X5').kind, 'FROM_STOCK');
  assert.equal(classifyIndent('OLD RM').kind, 'FROM_STOCK');
  assert.equal(classifyIndent('USE FG FROM PLANING NO 56').kind, 'FROM_STOCK');
  assert.equal(classifyIndent('OBND').kind, 'OTHER');
  assert.equal(classifyIndent('').kind, 'NONE');
  assert.deepEqual(parseSetSplit('Rangia RDSS: 45 Sets, Cachar RDSS: 20 Sets, Badarpur RDSS: 100 Sets.'), [
    { name: 'Rangia RDSS', sets: 45 },
    { name: 'Cachar RDSS', sets: 20 },
    { name: 'Badarpur RDSS', sets: 100 },
  ]);
});

test('row -> PO, lot, BOM line, indent; blank formula rows skipped; partial rows rejected', () => {
  const r = transformRegister(
    [
      { row: 4, values: row(base) },
      { row: 5, values: row({}) },
      { row: 6, values: row({ markNo: '8SC-2', section: '65X6' }) },
    ],
    header,
  );
  assert.equal(r.blankRows, 1);
  assert.equal(r.rejected.length, 1);
  assert.equal(r.rejected[0].sheetRow, 6);
  assert.equal(r.records.length, 1);
  const x = r.records[0];
  assert.equal(x.client, 'Laser Power & Infra Limited');
  assert.equal(x.state, 'West Bengal');
  assert.equal(x.lot.planningNo, 'CPL0000001');
  assert.equal(x.lot.planningDate, '2025-06-02');
  assert.equal(x.lot.mcNo, 'AW25Y-012');
  assert.equal(x.reqNos, 2200);
  assert.equal(x.reqKg, 3124);
  assert.equal(x.indentKind, 'INDENT');
  assert.equal(x.indentNo, 'CIND101/25-26');
  assert.equal(x.rowKey, 'CPL0000001|BW25Y-00006|1|8ABCL-1');
  // 1.420 kg over 465 mm = 3.054 kg/m vs IS 3.06: rounding only, not flagged.
  assert.ok(!x.flags.includes('KGM_DIFF_IS'));
});

test('#N/A / #REF! status cells are "To be confirmed", never zero; done columns kept as a snapshot', () => {
  const v = row(base, { 63: '2200', 90: '3124', 71: '#N/A', 98: '#N/A', 75: '#N/A', 107: '#REF!', 48: '2200', 49: '0' });
  const x = transformRegister([{ row: 4, values: v }], header).records[0];
  assert.ok(x.flags.includes('TBC'));
  assert.deepEqual(x.processDone.CUTTING, { nos: 2200, kg: 3124 });
  assert.deepEqual(x.jobWork.ANL_OUT, { nos: TBC, kg: TBC });
  assert.deepEqual(x.processDone.SEGREGATION, { nos: TBC, kg: null });
  assert.equal(x.estFinishWtKg, null);
  assert.ok(x.tbcFields.includes('Estimated finish weight'));
  assert.ok(x.tbcFields.includes('C71'));
  // FINAL SFG_DONE / BAL_TO_SFG are computed by the app: not on the record.
  assert.ok(!('FINAL_SFG_DONE' in x.processDone));
});

test('kg/m vs IS: a different RM kg/m is flagged', () => {
  const x = transformRegister([{ row: 4, values: row({ ...base, section: '75X40', rmKgPerM: '7', rmKgPerMIs: '7.14' }) }], header).records[0];
  assert.ok(x.flags.includes('KGM_DIFF_IS'));
  assert.equal(x.kgmDiffPct, -1.96);
});

test('multi-PO cell: one record per PO; qty split from the sets in the delivery address', () => {
  const v = row({
    ...base,
    po: 'OZ26826-003/OZ26826-002/OZ26826-001',
    project: 'BADARPUR RDSS PROJECT -PKG-2/RANGIA RDSS PROJECT -PKG-2/CACHAR RDSS PROJECT -PKG-2',
    mcNo: 'M926Y-090/M926Y-089/M926Y-088',
    delAddress: 'Rangia RDSS: 45 Sets, Cachar RDSS: 20 Sets, Badarpur RDSS: 100 Sets.',
    qtyPerSet: '3', setsRequired: '165', reqNos: '495', reqKg: '7876.44', planningQty: '165',
  });
  const r = transformRegister([{ row: 10, values: v }], header);
  assert.equal(r.multiPoRows, 1);
  assert.deepEqual(r.records.map((x) => [x.poNumber, x.lot.mcNo, x.setsRequired, x.reqNos]), [
    ['OZ26826-003', 'M926Y-090', 100, 300],
    ['OZ26826-002', 'M926Y-089', 45, 135],
    ['OZ26826-001', 'M926Y-088', 20, 60],
  ]);
  assert.ok(r.records.every((x) => x.flags.includes('QTY_SPLIT_FROM_SETS') && !x.flags.includes('QTY_SPLIT_UNCLEAR')));
  assert.equal(r.records[0].state, 'Assam');
});

test('multi-PO cell without a stated split: combined qty kept, per-PO qty blank, flagged', () => {
  const v = row({ ...base, po: 'NC26Y-00008/NC26Y-00016', project: 'RDSS-RISHIKESH UTTARAKHAND', mcNo: 'RC26Y-018/RC26Y-019', reqNos: '404', reqKg: '22906.8' });
  const r = transformRegister([{ row: 2449, values: v }], header);
  assert.equal(r.records.length, 2);
  for (const x of r.records) {
    assert.ok(x.flags.includes('QTY_SPLIT_UNCLEAR'));
    assert.equal(x.reqNos, null);
    assert.equal(x.combinedReqNos, 404);
    assert.equal(x.project, 'RDSS-RISHIKESH UTTARAKHAND');
    assert.equal(x.lot.splitUnclear, true);
  }
  assert.deepEqual(r.records.map((x) => x.lot.mcNo), ['RC26Y-018', 'RC26Y-019']);
  // RM ordered / received qty stays on the first PO only (no double count).
  assert.notEqual(r.records[0].rowKey, r.records[1].rowKey);
});

test('exact duplicate rows are rejected; same key with other values is kept and flagged', () => {
  const a = row(base);
  const b = row({ ...base, reqNos: '100' });
  const r = transformRegister([{ row: 4, values: a }, { row: 5, values: [...a] }, { row: 6, values: b }], header);
  assert.equal(r.rejected.length, 1);
  assert.match(r.rejected[0].reason, /Duplicate of sheet row 4/);
  assert.equal(r.records.length, 2);
  assert.ok(r.records[1].flags.includes('REPEAT_KEY'));
  assert.equal(r.records[1].rowKey, 'CPL0000001|BW25Y-00006|1|8ABCL-1#2');
});

test('draft BOM pieces: one per mark, lots added up, unclear splits add no qty', () => {
  const recs = transformRegister(
    [
      { row: 4, values: row(base) },
      { row: 5, values: row({ ...base, planningNo: 'CPL0000002', reqNos: '100', reqKg: '142', setsRequired: '100' }) },
      { row: 6, values: row({ ...base, po: 'BW25Y-00006/BW25Y-00007', planningNo: 'CPL0000003', reqNos: '50', reqKg: '71' }) },
    ],
    header,
  ).records.filter((r) => r.poNumber === 'BW25Y-00006');
  const p = draftPieces(recs.map((r) => ({ ...r, planningNo: r.lot.planningNo })));
  assert.equal(p.length, 1);
  assert.equal(p[0].totalQty, 2300);
  assert.equal(p[0].totalWtKg, 3266);
  assert.equal(p[0].sets, 2300);
  assert.equal(p[0].splitUnclear, true);
  assert.equal(p[0].rowKeys.length, 3);
  assert.deepEqual(p[0].planningNos, ['CPL0000001', 'CPL0000002', 'CPL0000003']);
  assert.equal(sectionText('FLAT', '65X6'), 'FLAT 65X6');
  assert.equal(sectionText('CHANNEL', 'ISMC 125X65'), 'ISMC 125X65');
});

test('PO refs that are not PO numbers are flagged', () => {
  const x = transformRegister([{ row: 4, values: row({ ...base, po: '<tapassaha@umpesl.com>/22/07/2026, 17:10', party: 'UNIVERSAL MEP PROJECTS & ENGINEERING SERVICES LIMITED', project: 'UMPESL_PVVNL_RDSS_Noida' }) }], header).records[0];
  assert.ok(x.flags.includes('PO_REF_NOT_PO'));
  assert.equal(x.state, 'Uttar Pradesh');
});
