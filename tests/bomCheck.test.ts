import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  c1Scope,
  c2Finish,
  c3Unit,
  c4Drawing,
  c5Assembly,
  c6Weight,
  c7Quantity,
  c8BoughtOut,
  c9Galv,
  c10History,
  c11Lengths,
  c12Costing,
  runChecks,
  sectionThickness,
  wtPerSet,
  zincFor,
} from '../src/lib/bomCheck/rules';
import { approveBlocker, explanationItems, fallbackExplanations, fingerprintOf, mergeExplanations, offerGate, runOutcome } from '../src/lib/bomCheck/gate';
import type { BomIn, BomLineIn, DocketCheckInput, DrawingIn, ItemIn } from '../src/lib/bomCheck/types';
import { normaliseCapture } from '../src/lib/drawingCapture/capture';

// ---------------------------------------------------------------------------
// Fixtures: a DTR-fencing-like item, MS painted, quoted per set, with a clean BOM.
// ---------------------------------------------------------------------------

let lineId = 1;
const line = (o: Partial<BomLineIn>): BomLineIn => ({
  id: lineId++,
  rowNo: o.rowNo ?? lineId,
  markNo: null,
  description: null,
  section: null,
  sectionKey: null,
  lengthMm: null,
  qtyPerSet: null,
  kgPerM: null,
  unitWtKg: null,
  category: 'STRUCTURE',
  scope: 'IN_SCOPE',
  rateKey: null,
  groupId: 1,
  ...o,
});

const bom = (o: Partial<BomIn> = {}): BomIn => ({
  id: 10,
  itemId: 1,
  source: 'ENQUIRY_DRAWING',
  drawingRef: 'DRG-1 rev 0',
  fileName: 'drg.pdf',
  galvanised: false,
  painted: false,
  billingBasis: 'BLACK',
  status: 'DRAFT',
  groups: [{ id: 1, name: 'Fence', sets: 10, siteSets: null }],
  lines: [
    line({ rowNo: 1, markNo: 'P1', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 2500, qtyPerSet: 4 }),
    line({ rowNo: 2, markNo: 'F1', section: 'Flat 50x6', sectionKey: 'FLAT50X6', lengthMm: 3000, qtyPerSet: 8 }),
  ],
  ...o,
});

const drawingOk = (o: Partial<Extract<DrawingIn, { status: 'OK' }>> = {}): DrawingIn => ({
  status: 'OK',
  file: 'drg.pdf',
  members: [
    { mark: 'P1', name: 'Post', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 2501, qtyPerSet: 4, page: 1 },
    { mark: 'F1', name: 'Belt', section: 'Flat 50x6', sectionKey: 'FLAT50X6', lengthMm: 3000, qtyPerSet: 8, page: 1 },
  ],
  gtp: [],
  weightKg: null,
  assembly: null,
  partMarks: null,
  ...o,
});

const item = (o: Partial<ItemIn> = {}): ItemIn => ({
  id: 1,
  label: '#1 MS fencing',
  itemNameParty: 'MS DTR fencing',
  ourItemName: 'DTR fencing',
  size: null,
  uom: 'SET',
  qty: 10,
  price: 5000,
  uomOfQtn: 'SET',
  finish: 'MS_BLACK',
  finishSource: 'ENQUIRY',
  weightPerPiece: null,
  structure: true,
  enquiryLine: null,
  bom: bom(),
  drawing: drawingOk(),
  costing: null,
  manualVa: null,
  history: null,
  rateBand: null,
  ...o,
});

const SECTIONS = { ISA50X50X6: { kgPerM: 4.5, locked: true }, FLAT50X6: { kgPerM: 2.355, locked: true }, FLAT25X3: { kgPerM: 0.589, locked: true } };
const TOL = { lenTolMm: 2, wtTolPct: 2, histWtPct: 5, kgmTolPct: 0.5, rateBandPct: 5, rateBandMonths: 6, maxSupplyMm: 7000, minVaPct: 8, pickup: { coating: [] as { subject: string; value: number }[], efficiency: 1, fallbackPct: 3.8 as number | null } };
const input = (items: ItemIn[], o: Partial<DocketCheckInput> = {}): DocketCheckInput => ({ docketId: 1, docketNo: 'CEE-000999', items, orphanBoms: [], sections: SECTIONS, tol: TOL, ...o });

// 4 x 2.5 m x 4.5 + 8 x 3 m x 2.355 = 45 + 56.52 = 101.52 kg per set
test('weight per set comes from the section master only (never the typed kg/m)', () => {
  assert.equal(wtPerSet(bom(), SECTIONS), 101.52);
  const typed = bom({ lines: [line({ sectionKey: 'ISA50X50X6', lengthMm: 1000, qtyPerSet: 1, kgPerM: 9 })] });
  assert.equal(wtPerSet(typed, SECTIONS), 4.5);
});

test('a clean docket passes every check and is Approved – auto', () => {
  const res = runChecks(input([item()]));
  const out = runOutcome(res);
  assert.deepEqual(res.filter((r) => r.status === 'FAIL').map((r) => r.code), []);
  assert.equal(out.status, 'APPROVED_AUTO');
  assert.equal(out.hardFail, false);
});

test('C1 scope: enquiry line without BOM, and a BOM without an enquiry line, fail', () => {
  assert.equal(c1Scope(input([item()])).status, 'PASS');
  assert.equal(c1Scope(input([item({ bom: null })])).status, 'FAIL');
  const r = c1Scope(input([item()], { orphanBoms: [{ bomId: 77, itemId: 99, lines: 3 }] }));
  assert.equal(r.status, 'FAIL');
  assert.match(r.reason, /BOM #77/);
  // A bought-out (non-structure) line needs no BOM.
  assert.equal(c1Scope(input([item({ structure: false, bom: null })])).status, 'NA');
});

test('C2 finish: never defaulted to galvanised; enquiry wording decides (docket 531 rule); hard fail', () => {
  assert.equal(c2Finish(input([item()])).status, 'PASS');
  const galvBom = c2Finish(input([item({ bom: bom({ galvanised: true, billingBasis: 'GALV' }) })]));
  assert.equal(galvBom.status, 'FAIL');
  assert.equal(galvBom.hardFail, true);
  assert.match(galvBom.reason, /galvanised/);
  const unstated = c2Finish(input([item({ finish: null })]));
  assert.equal(unstated.status, 'FAIL');
  assert.match(unstated.reason, /Finish not specified/);
  const wrong = c2Finish(input([item({ itemNameParty: 'GI flat 50x6', finish: 'MS_BLACK' })]));
  assert.equal(wrong.status, 'FAIL');
  assert.match(wrong.reason, /enquiry asks Hot-dip galvanised/);
  // Admin confirmed finish is accepted even when the wording does not state it.
  assert.equal(c2Finish(input([item({ itemNameParty: 'Fencing', finishSource: 'CONFIRMED' })])).status, 'PASS');
});

test('C3 unit: same unit passes with the kg working; set vs kg conversion shown; missing conversion is a soft fail (Puja may approve)', () => {
  const same = c3Unit(input([item()]));
  assert.equal(same.status, 'PASS');
  assert.match(same.reason, /101\.52 kg per set/);
  const conv = c3Unit(input([item({ uomOfQtn: 'KG' })]));
  assert.equal(conv.status, 'PASS');
  assert.match(conv.reason, /1 set = 101\.52 kg/);
  const missing = c3Unit(input([item({ uomOfQtn: 'KG', bom: bom({ lines: [line({ sectionKey: 'NOPE', lengthMm: 1, qtyPerSet: 1 })] }) })]));
  assert.equal(missing.status, 'FAIL');
  assert.equal(missing.hardFail, false);
  const sqm = c3Unit(input([item({ uom: 'SQM' })]));
  assert.equal(sqm.status, 'FAIL');
  // SQM is a unit now (M14b, KESCo fencing): without sqm per set on the item it is a conversion miss.
  assert.match(sqm.reason, /sqm per set not set/);
  assert.equal(c3Unit(input([item({ uom: 'SQM', sqmPerSet: 28.8 })])).status, 'PASS');
  // User 04-12 (CEE-000540): the enquiry mail's unit differing from the docket line's is a note, not a fail.
  const mail = c3Unit(input([item({ enquiryLine: { qty: '1', unit: 'MT' } })]));
  assert.equal(mail.status, 'PASS');
  assert.match(mail.reason, /enquiry mail asks per MT/);
  // The costing must be on the BOM weight (else the per-set conversion is wrong).
  const badCost = c3Unit(input([item({ costing: { id: 5, sets: 10, blackWtKg: 500, galvWtKg: 500, billingBasis: 'BLACK', vaPct: 12, sellPerKg: 80, applied: false } })]));
  assert.equal(badCost.status, 'FAIL');
  assert.match(badCost.reason, /costing #5/);
});

test('C4 drawing match: ±2 mm passes, any mark / section / length / qty difference is a hard fail with file + page', () => {
  assert.equal(c4Drawing(input([item()])).status, 'PASS');
  const len = c4Drawing(input([item({ drawing: drawingOk({ members: [{ mark: 'P1', name: 'Post', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 2510, qtyPerSet: 4, page: 2 }, { mark: 'F1', name: 'Belt', section: 'Flat 50x6', sectionKey: 'FLAT50X6', lengthMm: 3000, qtyPerSet: 8, page: 1 }] }) })]));
  assert.equal(len.status, 'FAIL');
  assert.equal(len.hardFail, true);
  assert.ok(len.diffs.some((d) => /length: drawing 2510 mm, BOM 2500 mm/.test(d) && /drg\.pdf p\.2/.test(d)));
  assert.ok(len.sourceRefs.some((r) => r.file === 'drg.pdf' && r.page === 2));
  const qty = c4Drawing(input([item({ drawing: drawingOk({ members: [{ mark: 'P1', name: 'Post', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 2500, qtyPerSet: 6, page: 1 }, { mark: 'F1', name: 'Belt', section: 'Flat 50x6', sectionKey: 'FLAT50X6', lengthMm: 3000, qtyPerSet: 8, page: 1 }] }) })]));
  assert.ok(qty.diffs.some((d) => /qty per set: drawing 6, BOM 4/.test(d)));
  const sec = c4Drawing(input([item({ drawing: drawingOk({ members: [{ mark: 'P1', name: 'Post', section: 'ISA 65x65x6', sectionKey: 'ISA65X65X6', lengthMm: 2500, qtyPerSet: 4, page: 1 }, { mark: 'F1', name: 'Belt', section: 'Flat 50x6', sectionKey: 'FLAT50X6', lengthMm: 3000, qtyPerSet: 8, page: 1 }] }) })]));
  assert.ok(sec.diffs.some((d) => /section: drawing ISA 65x65x6/.test(d)));
  const extra = c4Drawing(input([item({ drawing: drawingOk({ members: [...(drawingOk() as Extract<DrawingIn, { status: 'OK' }>).members, { mark: 'G1', name: 'Gate', section: 'Flat 50x6', sectionKey: 'FLAT50X6', lengthMm: 1200, qtyPerSet: 2, page: 3 }] }) })]));
  assert.ok(extra.diffs.some((d) => /G1 .* on the drawing, not in the BOM/.test(d)));
  const missingInDrawing = c4Drawing(input([item({ drawing: drawingOk({ members: [{ mark: 'P1', name: 'Post', section: 'ISA 50x50x6', sectionKey: 'ISA50X50X6', lengthMm: 2500, qtyPerSet: 4, page: 1 }] }) })]));
  assert.ok(missingInDrawing.diffs.some((d) => /is not on the drawing/.test(d)));
  assert.equal(c4Drawing(input([item({ drawing: { status: 'NONE', reason: 'typed BOM' } })])).status, 'NA');
});

test('C4 general arrangement shared by several lines: each line only against its own section, GA qty per set not compared', () => {
  const ga = drawingOk({ members: [
    { mark: 'CH-1', name: 'Cross arm', section: 'ISMC 200x75', sectionKey: 'ISMC200X75', lengthMm: 900, qtyPerSet: 6, page: 2 },
    { mark: 'PL-1', name: 'Plate', section: 'PL 200x12', sectionKey: 'PL200X12', lengthMm: 330, qtyPerSet: 6, page: 2 },
  ] });
  const ch = item({ id: 1, drawing: ga, bom: bom({ lines: [line({ rowNo: 1, markNo: 'X1', section: 'ISMC 200x75', sectionKey: 'ISMC200X75', lengthMm: 900, qtyPerSet: 1 })] }) });
  const pl = item({ id: 2, drawing: ga, bom: bom({ id: 2, itemId: 2, lines: [line({ rowNo: 1, markNo: 'X2', section: 'PL 200x12', sectionKey: 'PL200X12', lengthMm: 340, qtyPerSet: 1 })] }) });
  const nb = item({ id: 3, drawing: ga, bom: bom({ id: 3, itemId: 3, lines: [line({ rowNo: 1, markNo: 'B1', section: 'Flat 50x6', sectionKey: 'FLAT50X6', lengthMm: 100, qtyPerSet: 1 })] }) });
  const r = c4Drawing(input([ch, pl, nb]));
  const by = (id: number) => (r.details.items as { itemId: number; status: string }[]).find((x) => x.itemId === id)!;
  assert.equal(by(1).status, 'PASS');
  assert.equal(by(2).status, 'FAIL'); // length 340 vs 330 still a difference
  assert.ok(r.diffs.length === 1 && /length: drawing 330 mm, BOM 340 mm/.test(r.diffs[0]));
  assert.equal(by(3).status, 'NA');
  // Same file stored with spaces / underscores = the same GA; a drawing "PL 200x12" is the BOM's FLAT200X12 (mark pair).
  const ga2 = drawingOk({ file: 'HERO PROJECT 13M (2).pdf', members: [{ mark: 'WPB-PL-1', name: 'Plate', section: 'PL 200x12', sectionKey: null, lengthMm: 330, qtyPerSet: 6, page: 2 }, { mark: 'CH-1', name: 'Cross arm', section: 'ISMC 200x75', sectionKey: 'ISMC200X75', lengthMm: 900, qtyPerSet: 6, page: 2 }] });
  const ga2u = { ...ga2, file: 'HERO_PROJECT_13M__2_.pdf' } as DrawingIn;
  const plate = item({ id: 4, drawing: ga2u, bom: bom({ id: 4, itemId: 4, lines: [line({ rowNo: 1, markNo: 'WPB-PL-1', section: 'FLAT 200x12', sectionKey: 'FLAT200X12', lengthMm: 330, qtyPerSet: 1 })] }) });
  const board = item({ id: 5, drawing: ga2, bom: bom({ id: 5, itemId: 5, lines: [] }) });
  const r2 = c4Drawing(input([plate, board]));
  const by2 = (id: number) => (r2.details.items as { itemId: number; status: string }[]).find((x) => x.itemId === id)!;
  assert.equal(by2(4).status, 'PASS', r2.reason);
  assert.equal(by2(5).status, 'NA', r2.reason);
});

test('C6: flats not in the master take W x t x 0.00785; a stored ISMC key with the web thickness finds the master row', () => {
  const it = item({ drawing: { status: 'NONE', reason: 'typed' }, bom: bom({ lines: [
    line({ rowNo: 1, markNo: 'PL-1', section: 'FLAT 200x12', sectionKey: 'FLAT200X12', lengthMm: 330, qtyPerSet: 1 }),
    line({ rowNo: 2, markNo: 'CH-1', section: 'ISMC 200x75x6.2', sectionKey: 'ISMC200X75X6.2', lengthMm: 900, qtyPerSet: 1 }),
  ] }) });
  const inp = input([it]);
  inp.sections = { ...inp.sections, ISMC200X75: { kgPerM: 22.1, locked: true } };
  const r = c6Weight(inp);
  assert.equal(r.status, 'PASS', r.reason);
  assert.match(r.reason, /26\.107 kg per set/); // 18.84 x 0.33 + 22.1 x 0.9 = 6.217 + 19.89
});

test('C4 without AI: "Pending – AI unavailable" (not a pass, not hard); the rest still run', () => {
  const it = item({ drawing: { status: 'PENDING_AI', reason: 'Gemini monthly spending cap reached (429)', file: 'drg.pdf' } });
  const res = runChecks(input([it]));
  const c4 = res.find((r) => r.code === 'C4')!;
  assert.equal(c4.status, 'PENDING');
  assert.match(c4.reason, /Pending – AI unavailable/);
  assert.equal(res.filter((r) => r.code !== 'C4' && r.status === 'FAIL').length, 0);
  const out = runOutcome(res);
  assert.equal(out.status, 'PENDING_PUJA');
  assert.equal(out.hardFail, false);
  // Explanation falls back to the plain rule reason.
  const fb = fallbackExplanations(res);
  assert.equal(fb.C4, c4.reason);
  assert.deepEqual(mergeExplanations(fb, null), fb);
  assert.deepEqual(mergeExplanations(fb, { explanations: [{ code: 'C4', text: 'Drawing not read yet: AI quota.' }, { code: 'C9', text: 'ignored – C9 passed' }] }), { C4: 'Drawing not read yet: AI quota.' });
});

test('C5 assembly: parts vs part drawings, qty per set vs the assembly drawing, mixed BOM set counts', () => {
  assert.equal(c5Assembly(input([item()])).status, 'PASS');
  const parts = c5Assembly(input([item({ drawing: drawingOk({ partMarks: ['P1'] }) })]));
  assert.equal(parts.status, 'FAIL');
  assert.match(parts.reason, /without a part drawing: F1/);
  const asm = c5Assembly(input([item({ drawing: drawingOk({ assembly: [{ mark: 'P1', sectionKey: 'ISA50X50X6', lengthMm: 2500, qtyPerSet: 2 }] }) })]));
  assert.match(asm.reason, /mark P1: assembly drawing 2 per set, BOM 4 per set/);
  const mixed = c5Assembly(input([item({ bom: bom({ groups: [{ id: 1, name: 'A', sets: 2, siteSets: null }, { id: 2, name: 'B', sets: null, siteSets: null }] }) })]));
  assert.match(mixed.reason, /set count blank for structure B/);
  const dup = c5Assembly(input([item({ bom: bom({ lines: [line({ markNo: 'P1', sectionKey: 'ISA50X50X6', lengthMm: 2500, qtyPerSet: 1 }), line({ markNo: 'P1', sectionKey: 'ISA50X50X6', lengthMm: 2600, qtyPerSet: 1 })] }) })]));
  assert.match(dup.reason, /mark P1 is on rows/);
});

test('C6 section and weight: section missing is hard; typed kg/m / unit weight and drawing weight ±2% are soft', () => {
  assert.equal(c6Weight(input([item()])).status, 'PASS');
  const missing = c6Weight(input([item({ bom: bom({ lines: [line({ section: 'ISMC 125', sectionKey: 'ISMC125X65', lengthMm: 1000, qtyPerSet: 1 })] }) })]));
  assert.equal(missing.status, 'FAIL');
  assert.equal(missing.hardFail, true);
  const typed = c6Weight(input([item({ bom: bom({ lines: [line({ sectionKey: 'ISA50X50X6', lengthMm: 1000, qtyPerSet: 1, kgPerM: 4.7 })] }) })]));
  assert.equal(typed.status, 'FAIL');
  assert.equal(typed.hardFail, false);
  const heavy = c6Weight(input([item({ drawing: drawingOk({ weightKg: { value: 110, page: 4 } }) })]));
  assert.equal(heavy.status, 'FAIL');
  assert.match(heavy.reason, /101\.52 kg vs 110 kg on drg\.pdf p\.4/);
  assert.equal(c6Weight(input([item({ drawing: drawingOk({ weightKg: { value: 102, page: 4 } }) })])).status, 'PASS');
  assert.equal(c6Weight(input([item({ weightPerPiece: '100 KG/SET' })])).status, 'PASS');
});

test('C7 quantity: sets x qty per set; BOM tonnage vs the enquiry quantity', () => {
  const ok = c7Quantity(input([item()]));
  assert.equal(ok.status, 'PASS');
  const marks = (ok.details.items as { marks: { total: number }[] }[])[0].marks;
  assert.deepEqual(marks.map((m) => m.total), [40, 80]);
  assert.match(c7Quantity(input([item({ qty: 12 })])).reason, /BOM structure has 10 sets, enquiry asks 12/);
  assert.match(c7Quantity(input([item({ bom: bom({ lines: [line({ sectionKey: 'ISA50X50X6', lengthMm: 1000, qtyPerSet: null })] }) })])).reason, /qty per set blank/);
  // Enquiry in MT: 10 sets x 101.52 kg = 1.015 MT.
  assert.equal(c7Quantity(input([item({ uom: 'MT', qty: 1.0152, uomOfQtn: 'MT' })])).status, 'PASS');
  assert.equal(c7Quantity(input([item({ uom: 'MT', qty: 2, uomOfQtn: 'MT' })])).status, 'FAIL');
});

test('C8 bought-outs per GTP: size, grade and qty per set', () => {
  const nb = (q: number, d = 'Bolt M16x40 gr 8.8') => line({ category: 'NUTS_BOLTS', scope: 'IN_SCOPE', description: d, rateKey: 'M16X40', qtyPerSet: q });
  const withNb = (q: number, d?: string) => bom({ lines: [...bom().lines, nb(q, d)] });
  const gtp = drawingOk({ gtp: [{ item: 'Bolts and nuts', section: 'M16 x 40', specification: 'Grade 8.8, HDG, 8 nos per set', page: 2 }] });
  assert.equal(c8BoughtOut(input([item({ bom: withNb(8), drawing: gtp })])).status, 'PASS');
  assert.match(c8BoughtOut(input([item({ bom: withNb(6), drawing: gtp })])).reason, /GTP 8 per set, BOM 6 per set/);
  assert.match(c8BoughtOut(input([item({ bom: withNb(8, 'Bolt M16x40 gr 4.6'), drawing: gtp })])).reason, /grade 8\.8/);
  assert.match(c8BoughtOut(input([item({ drawing: gtp })])).reason, /not in the BOM/);
  assert.equal(c8BoughtOut(input([item()])).status, 'NA');
});

test('C9 galvanising: zinc % by thickness from the master, GI weight = black x (1 + zinc)', () => {
  assert.equal(sectionThickness('ISA50X50X6'), 6);
  assert.equal(sectionThickness('FLAT25X3'), 3);
  assert.equal(sectionThickness('ISMC100X50'), null);
  const bands = [{ subject: 'DEFAULT', value: 3.8 }, { subject: 'THK<=5', value: 5 }, { subject: 'THK>5', value: 4 }];
  assert.deepEqual(zincFor(3, bands), { value: 5, subject: 'THK<=5' });
  assert.deepEqual(zincFor(6, bands), { value: 4, subject: 'THK>5' });
  assert.deepEqual(zincFor(null, bands), { value: 3.8, subject: 'DEFAULT' });
  const gi = item({ itemNameParty: 'GI DTR fencing', finish: 'HDG', bom: bom({ galvanised: true, billingBasis: 'GALV' }) });
  assert.equal(c9Galv(input([item()])).status, 'NA');
  const ok = c9Galv(input([gi]));
  assert.equal(ok.status, 'PASS');
  assert.equal((ok.details.items as { giKgPerSet: number }[])[0].giKgPerSet, 105.378);
  assert.equal(c9Galv(input([gi], { tol: { ...TOL, pickup: null } })).status, 'FAIL');
  // Item 26: with a coating mass in the master C9 uses the theoretical pick-up by section (zincPickup).
  const th = c9Galv(input([gi], { tol: { ...TOL, pickup: { coating: [{ subject: 'DEFAULT', value: 610 }], efficiency: 1, fallbackPct: 3.8 } } }));
  const rows = (th.details.items as { rows: { section: string; zincPct: number; zincFrom: string }[] }[])[0].rows;
  assert.deepEqual(rows.map((r) => [r.section, r.zincPct]), [['ISA50X50X6', 2.71], ['FLAT50X6', 2.9]]);
  assert.match(c9Galv(input([{ ...gi, bom: bom({ galvanised: true, billingBasis: 'BLACK' }) }])).reason, /black weight/);
  const cost = { id: 9, sets: 10, blackWtKg: 1015.2, galvWtKg: 1015.2, billingBasis: 'GALV', vaPct: 12, sellPerKg: 90, applied: true };
  assert.match(c9Galv(input([{ ...gi, costing: cost }])).reason, /costing #9 GI weight/);
});

test('C10 history: >5% weight or marks added / removed vs the last approved BOM', () => {
  assert.equal(c10History(input([item()])).status, 'NA');
  const h = { bomId: 3, docketNo: 'CEE-000500', level: 'same utility + state', wtPerSetKg: 101, marks: ['P1', 'F1'], structures: 1 };
  assert.equal(c10History(input([item({ history: h })])).status, 'PASS');
  assert.match(c10History(input([item({ history: { ...h, wtPerSetKg: 90 } })])).reason, /weight per set 101\.52 kg vs 90 kg/);
  const marks = c10History(input([item({ history: { ...h, marks: ['P1', 'F1', 'G1'] } })]));
  assert.match(marks.reason, /marks removed vs CEE-000500: G1/);
});

test('C11 supply lengths above 7 m: Fail-soft (to Puja, not hard)', () => {
  assert.equal(c11Lengths(input([item()])).status, 'PASS');
  const long = c11Lengths(input([item({ bom: bom({ lines: [line({ markNo: 'P9', sectionKey: 'ISA50X50X6', lengthMm: 7500, qtyPerSet: 1 })] }) })]));
  assert.equal(long.status, 'FAIL');
  assert.equal(long.hardFail, false);
});

test('C12 costing sanity: VA below the minimum, rate outside the 6-month band', () => {
  const cost = { id: 9, sets: 10, blackWtKg: 1015.2, galvWtKg: 1015.2, billingBasis: 'BLACK', vaPct: 12, sellPerKg: 80, applied: true };
  assert.equal(c12Costing(input([item()])).status, 'NA');
  assert.equal(c12Costing(input([item({ costing: cost, rateBand: { n: 3, min: 78, max: 82 } })])).status, 'PASS');
  assert.match(c12Costing(input([item({ costing: { ...cost, vaPct: 6 } })])).reason, /VA 6% below the minimum 8%/);
  assert.match(c12Costing(input([item({ costing: cost, rateBand: { n: 2, min: 90, max: 95 } })])).reason, /outside the band Rs 85\.5/);
  assert.equal(c12Costing(input([item()], { tol: { ...TOL, minVaPct: null } })).status, 'FAIL');
  assert.equal(c12Costing(input([item({ manualVa: { vaPct: 5, ratePerKg: 70 } })])).status, 'FAIL');
});

test('gate: hard vs soft fail, Approve only for soft, offer blocked until approved', () => {
  const hard = runOutcome(runChecks(input([item({ finish: null })])));
  assert.equal(hard.status, 'PENDING_PUJA');
  assert.equal(hard.hardFail, true);
  assert.match(approveBlocker({ status: 'PENDING_PUJA', hardFail: true, stale: false, superseded: false })!, /cannot be approved/);
  assert.equal(approveBlocker({ status: 'PENDING_PUJA', hardFail: false, stale: false, superseded: false }), null);
  assert.match(approveBlocker({ status: 'PENDING_PUJA', hardFail: false, stale: true, superseded: false })!, /BOM changed/);
  assert.match(approveBlocker({ status: 'APPROVED_AUTO', hardFail: false, stale: false, superseded: false })!, /not pending/);
  const soft = runOutcome(runChecks(input([item({ bom: bom({ lines: [...bom().lines, line({ markNo: 'L1', sectionKey: 'ISA50X50X6', lengthMm: 7200, qtyPerSet: 1 })] }), drawing: { status: 'NONE', reason: 'typed' } })])));
  assert.equal(soft.status, 'PENDING_PUJA');
  assert.equal(soft.hardFail, false);

  // Offer gate.
  assert.equal(offerGate(null, null).ok, true); // never checked: docket before the BOM check (legacy)
  const run = (status: string, hardFail = false) => ({ id: 1, status, hardFail, fingerprint: 'abc' });
  assert.equal(offerGate(run('APPROVED_AUTO'), 'abc').ok, true);
  assert.equal(offerGate(run('APPROVED_PUJA'), 'abc').ok, true);
  assert.equal(offerGate(run('PENDING_PUJA'), 'abc').ok, false);
  assert.match(offerGate(run('PENDING_PUJA', true), 'abc').label, /hard fail/);
  assert.equal(offerGate(run('SENT_BACK'), 'abc').ok, false);
  const stale = offerGate(run('APPROVED_AUTO'), 'changed');
  assert.equal(stale.ok, false);
  assert.match(stale.label, /BOM changed/);
});

test('one run per BOM version: the fingerprint ignores key order and changes with the BOM', () => {
  assert.equal(fingerprintOf({ a: 1, b: [1, { x: 2, y: 3 }] }), fingerprintOf({ b: [1, { y: 3, x: 2 }], a: 1 }));
  assert.notEqual(fingerprintOf({ a: 1 }), fingerprintOf({ a: 2 }));
});

test('explanation input batches every difference of the failed checks (one AI call per run)', () => {
  const res = runChecks(input([item({ finish: null, bom: bom({ lines: [...bom().lines, line({ markNo: 'L1', sectionKey: 'ISA50X50X6', lengthMm: 7200, qtyPerSet: 1 })] }) })]));
  const items = explanationItems(res);
  assert.ok(items.some((x) => x.code === 'C2'));
  assert.ok(items.some((x) => x.code === 'C11'));
  assert.ok(items.every((x) => res.find((r) => r.code === x.code)!.status !== 'PASS'));
});

test('a failing rule never passes silently; mail is blocked under the test runner', () => {
  const broken = input([item()], { sections: null as unknown as DocketCheckInput['sections'] });
  const res = runChecks(broken);
  assert.ok(res.some((r) => r.status === 'FAIL' && /could not run/.test(r.reason)));
  // mailGuard() (src/modules/bomCheck/server/mail.ts) refuses to send when NODE_TEST_CONTEXT is set.
  assert.ok(process.env.NODE_TEST_CONTEXT);
});

test('drawing reading keeps the mark, page and drawing weight (source of every value)', () => {
  const c = normaliseCapture({ members: [{ mark: 'P1', page: 2, name: 'Post', section: 'ISA 50x50x6', lengthMm: 2500, qtyPerSet: 4, confidence: 0.9 }], gtp: [{ item: 'Bolt', section: 'M16x40', page: 3, confidence: 1 }], drawingWeightKg: { value: 101.5, page: 1, confidence: 0.9 } });
  assert.equal(c.members[0].mark, 'P1');
  assert.equal(c.members[0].page, 2);
  assert.equal(c.gtp[0].page, 3);
  assert.deepEqual(c.drawingWeightKg, { value: 101.5, page: 1, confidence: 0.9 });
});
