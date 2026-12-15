import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  ADVANCE_STAMP,
  DEFAULT_WELD,
  TO_CONFIRM,
  advanceStamp,
  applyOrdinates,
  buildPartPage,
  cutLengthText,
  fencingGroup,
  firmHoles,
  gaSheets,
  groupSubAssemblies,
  holeSchedule,
  isFencingOrder,
  machineFor,
  mentionsFrom,
  nextPackRev,
  packFinish,
  packHoldOf,
  packLinks,
  packMetaOf,
  packPartNo,
  packRequestSummary,
  packScope,
  packStages,
  parsePackInput,
  subIndex,
  weightCheck,
  type MachineCtx,
  type PackMarkIn,
  type PackOrderIn,
  type SubMarkIn,
} from '../src/lib/fabdrawing/drawingPack';
import { renderGaPack, renderPdPack, renderSaPack, splitPages, stampPackStatus, type PackHeader } from '../src/lib/fabdrawing/packRender';
import { requestSummary } from '../src/lib/approvalRequests';
import { markGate } from '../src/lib/drawingValidation/gate';

const order = (o: Partial<PackOrderIn> & { id: number; poNumber: string }): PackOrderIn => ({ docketNo: `CEE-${o.id}`, client: 'Laser Power & Infra Limited', status: 'In production', onHold: false, mcState: 'MC', ...o });

const MACHINES: MachineCtx = {
  machines: [
    { code: 'UP-1', name: 'Cropping', operation: 'CROPPING', working: true },
    { code: 'SH-1', name: 'Shearing', operation: 'SHEARING', working: true },
    { code: 'PP4', name: 'Punch', operation: 'PUNCHING', working: true },
    { code: 'PP5', name: 'Punch', operation: 'PUNCHING', working: false },
    { code: 'D1', name: 'Radial drill', operation: 'DRILLING', working: true },
    { code: 'MW1', name: 'MIG', operation: 'WELDING', working: true },
    { code: 'HP-2', name: 'Hand press', operation: 'NUMBERING', working: true },
    { code: 'AG-1', name: 'Angle grinder', operation: 'OTHER', working: true },
  ],
  sectionMachines: new Map([['ISA75X75X6|SHEARING', 'SH-2 (section map)']]),
};

const mark = (m: Partial<PackMarkIn> & { mark: string }): PackMarkIn => ({
  description: 'Member',
  itemKey: 'I1',
  itemLabel: 'Four-pole structure',
  section: 'ISA 75x75x6',
  sectionKey: 'ISA75X75X6',
  lengthMm: 1200,
  qtyPerSet: 2,
  sets: 4,
  totalQty: 8,
  unitWtKg: 8.16,
  totalWtKg: 65.28,
  kgPerM: 6.8,
  approvedNo: 'CV-23-2/7-2026',
  approvedRev: '0',
  approvedSheet: '2',
  approvedOnFile: true,
  approvalRef: null,
  holes: [],
  bends: null,
  features: [],
  toleranceText: null,
  route: null,
  routeSource: null,
  weldRecord: false,
  cards: [],
  partCode: null,
  assemblyPrefix: null,
  assembly: null,
  supplyHold: null,
  boughtOut: false,
  bomLines: 1,
  conflictingLines: false,
  finish: { text: 'HDG as QAP (IS 4759)', galvanised: true, toConfirm: null },
  ...m,
});

test('input: step=0 by default, step=3, orders split on |, a wrong step is an error', () => {
  assert.deepEqual(parsePackInput(null), { step: 0, orders: [], errors: [] });
  assert.equal(parsePackInput({ step: 3 }).step, 3);
  assert.deepEqual(parsePackInput({ step: 3, orders: 'OZ26826-003|PO AWAITED – ADV-33SETS' }).orders, ['OZ26826-003', 'PO AWAITED – ADV-33SETS']);
  assert.equal(parsePackInput({ step: 2 }).errors.length, 1);
});

test('scope: orders 2 (Lanarsy …/112) and 5 (LCC 42008150) never; closed / dispatched out; advance, on hold, no MC in', () => {
  const rows = packScope([
    order({ id: 2, poNumber: 'LPIL/2026/112', client: 'Lanarsy Engineering' }),
    order({ id: 5, poNumber: '42008150', client: 'LCC Engineering' }),
    order({ id: 9, poNumber: 'OZ26826-003', client: 'Laser Power & Infra Limited', status: 'Part dispatched' }),
    order({ id: 26, poNumber: 'N926Y-00023', client: 'KESCo', onHold: true, holdReason: 'awaiting MC', mcState: 'PENDING' }),
    order({ id: 29, poNumber: 'PO AWAITED – ADV-33SETS', mcState: 'PENDING' }),
    order({ id: 31, poNumber: 'X-1', status: 'Dispatched' }),
    order({ id: 32, poNumber: 'X-2', status: 'Cancelled' }),
    order({ id: 33, poNumber: 'X-3', status: 'Supply history (from Tally)' }),
  ]);
  const by = new Map(rows.map((r) => [r.orderId, r]));
  assert.equal(by.get(2)!.included, false);
  assert.match(by.get(2)!.why, /Excluded.*Lanarsy/);
  assert.equal(by.get(5)!.included, false);
  assert.match(by.get(5)!.why, /LCC PO 42008150/);
  assert.equal(by.get(9)!.included, true);
  assert.equal(by.get(9)!.advance, null);
  assert.equal(by.get(26)!.included, true);
  assert.deepEqual(by.get(26)!.notes, ['On hold – awaiting MC', 'No MC']);
  assert.equal(by.get(26)!.advance, ADVANCE_STAMP);
  assert.equal(by.get(29)!.included, true);
  assert.ok(by.get(29)!.notes.includes('PO awaited – advance'));
  assert.equal(by.get(29)!.advance, ADVANCE_STAMP);
  for (const id of [31, 32, 33]) assert.equal(by.get(id)!.included, false, `order ${id}`);
  // Excluded by PO even under another id; orders= names orders (a closed one too) but never an excluded one.
  assert.equal(packScope([order({ id: 77, poNumber: 'PO NO-42008150' })])[0].included, false);
  const named = packScope([order({ id: 31, poNumber: 'X-1', status: 'Dispatched' }), order({ id: 40, poNumber: 'X-9' }), order({ id: 5, poNumber: '42008150' })], { only: ['x 1', '42008150'] });
  assert.deepEqual(named.map((r) => r.included), [true, false, false]);
  assert.match(named[0].why, /Named in orders=/);
});

test('ADVANCE stamp: PO awaited or MC not confirmed; a PO with MC has none', () => {
  assert.equal(advanceStamp({ poNumber: 'PO AWAITED – ADV-33SETS', mcState: 'MC' }), ADVANCE_STAMP);
  assert.equal(advanceStamp({ poNumber: 'N926Y-00023', mcState: 'PENDING' }), ADVANCE_STAMP);
  assert.equal(advanceStamp({ poNumber: 'N926Y-00023', mcState: 'TO_CONFIRM' }), ADVANCE_STAMP);
  assert.equal(advanceStamp({ poNumber: 'N926Y-00023', mcState: null }), ADVANCE_STAMP);
  assert.equal(advanceStamp({ poNumber: 'OZ26826-003', mcState: 'MC' }), null);
});

test('revision: next after every existing one, one rev for the pack; none = r0', () => {
  assert.equal(nextPackRev([]), 0);
  assert.equal(nextPackRev(['0']), 1);
  assert.equal(nextPackRev(['0', '2', 'R3', null]), 4);
  assert.equal(nextPackRev(['A', 'B']), 1);
  assert.equal(nextPackRev([0, '1', 'A']), 2);
  assert.equal(packPartNo('CEE-000538', 'A1 KIT2'), 'CB/CEE-000538/PD/P-A1KIT2');
});

test('TO CONFIRM: holes never assumed, rule values / flagged holes not firm, tolerance only from the drawing', () => {
  const none = holeSchedule({ holes: null, features: [], approvedNo: 'RDSS/ASSAM/22', sheetRef: 'sheet 1' });
  assert.equal(none.rows.length, 1);
  assert.equal(none.rows[0].toConfirm, true);
  assert.match(none.rows[0].positions, /TO CONFIRM – not captured from approved drawing RDSS\/ASSAM\/22 sheet 1; never assumed/);
  assert.equal(none.toConfirm.length, 1);
  const zero = holeSchedule({ holes: [], features: [], approvedNo: 'X' });
  assert.equal(zero.rows[0].toConfirm, false);
  assert.match(zero.rows[0].positions, /none shown/);
  const mixed = [
    { diaMm: 18, positionMm: 40, source: 'DRAWING' },
    { diaMm: 18, positionMm: 1160, source: 'DRAWING' },
    { diaMm: 22, positionMm: 600, source: 'STANDARD' },
    { diaMm: 14, positionMm: 300, source: 'MANUAL', toConfirm: true },
  ];
  const hs = holeSchedule({ holes: mixed, features: [{ kind: 'SLOT', positionMm: 500, sizeMm: 14, lengthMm: 40, source: 'STANDARD' }], approvedNo: 'X' });
  assert.equal(hs.rows.filter((r) => r.toConfirm).length, 3);
  assert.equal(hs.rows.find((r) => r.dia === 'Ø18')!.nos, '2');
  assert.equal(hs.toConfirm.length, 3);
  assert.deepEqual(firmHoles(mixed)!.map((h) => h.diaMm), [18, 18]);
  assert.equal(firmHoles(null), null);
  // Tolerance: nominal + "tolerance not in drawing" unless the approved drawing gives one; no length = TO CONFIRM.
  const nominal = cutLengthText(1200, null);
  assert.match(nominal.text, /^1,200 mm nominal – tolerance not in drawing$/);
  assert.doesNotMatch(nominal.check, /±/);
  assert.equal(nominal.toConfirm, null);
  assert.match(cutLengthText(1200, '±2').text, /1,200 mm ±2 \(approved drawing\)/);
  assert.equal(cutLengthText(null, '±2').toConfirm, 'Cut length missing on the BOM line');
});

test('part page: holes not captured / taper / missing length = On hold – drawing; firm part = no hold', () => {
  const firm = buildPartPage(mark({ mark: '4P-24', holes: [{ diaMm: 18, positionMm: 40, source: 'DRAWING' }] }), { docket: 'CEE-1', poNumber: 'P1', rev: 1, materialText: 'IS 2062', tolPct: 2, machines: MACHINES });
  assert.equal(firm.hold, null);
  assert.equal(firm.docNo, 'CB/CEE-1/PD/P-4P-24');
  assert.match(firm.title, /^PART DRAWING {2}CV-23-2\/7-2026 \/ 4P-24$/);
  assert.equal(firm.weight.ok, true);
  const open = buildPartPage(mark({ mark: '4P-2', description: 'Tapered gusset plate', section: 'FLAT 137x8', sectionKey: 'FLAT137X8', holes: null, lengthMm: null }), { docket: 'CEE-1', poNumber: 'P1', rev: 1, materialText: 'IS 2062', tolPct: 2, machines: MACHINES });
  assert.ok(open.hold);
  assert.match(open.hold!, /Holes not captured/);
  assert.match(open.hold!, /Cut length missing/);
  assert.match(open.hold!, /Tapered \/ profile cut/);
  assert.ok(open.data.some(([k, v]) => k === 'Rev / status' && /ON HOLD – drawing/.test(v)));
  // Weight beyond the Costing Master tolerance is a note for the BOM owner, not a drawing hold.
  const heavy = buildPartPage(mark({ mark: '8P-25', totalWtKg: 130 }), { docket: 'CEE-1', poNumber: 'P1', rev: 1, materialText: 'IS 2062', tolPct: 2, machines: MACHINES });
  assert.equal(heavy.hold, null);
  assert.equal(heavy.weight.ok, false);
  assert.ok(heavy.open.some((o) => /Weight:/.test(o.point) && !o.hold));
  assert.equal(weightCheck({ lengthMm: 1000, totalQty: 2, totalWtKg: 13.6 }, 6.8, null).ok, null);
});

test('stages per mark: shop order, only what the part needs, machines from the master / section map', () => {
  const angle = packStages({ mark: '4P-24', section: 'ISA 75x75x6', sectionKey: 'ISA75X75X6', lengthMm: 150, holes: [{ diaMm: 18, positionMm: 40 }, { diaMm: 18, positionMm: 110 }], cutCheck: 'Cut length 150 mm nominal', ctx: { finish: 'HDG as QAP' } }, MACHINES);
  assert.deepEqual(angle.map((s) => s.key), ['RM', 'CUT', 'HOLES', 'STAMP', 'DEBURR', 'STAGE_QC', 'GALV', 'POST_GALV', 'BUNDLE']);
  assert.deepEqual(angle.map((s) => s.no), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(angle[1].machine, 'SH-2 (section map)');
  assert.match(angle[2].machine, /PP4 \(punching\); D1/);
  assert.doesNotMatch(angle[2].machine, /PP5/); // not working
  assert.equal(angle[4].machine, 'AG-1');
  assert.match(angle[5].check, /HOLD 4\.1/);
  // Plate, holes captured = none, painted: no holing, no galvanising, a paint stage.
  const plate = packStages({ mark: '4P-1', section: 'FLAT 475x25', lengthMm: 475, holes: [], cutCheck: 'x', painted: true, finishText: 'Painted as approved drawing / QAP', ctx: { finish: null } }, MACHINES);
  assert.deepEqual(plate.map((s) => s.key), ['RM', 'CUT', 'STAMP', 'DEBURR', 'PAINT', 'STAGE_QC', 'BUNDLE']);
  assert.equal(plate[1].stage, 'Cutting to size');
  // Holes not captured: a holing stage TO CONFIRM (never a plain bar silently); welded child: fit-up to its parent.
  const child = packStages({ mark: 'A1-KIT2', section: 'RD 20', lengthMm: 90, holes: null, welded: true, parentMark: 'P1', saRef: 'SA-01', weldText: `${DEFAULT_WELD} – default`, cutCheck: 'x', ctx: { finish: 'HDG' } }, MACHINES);
  const keys = child.map((s) => s.key);
  assert.deepEqual(keys.slice(0, 5), ['RM', 'CUT', 'HOLES', 'STAMP', 'WELD']); // marking before bending / welding (15-12-2026)
  assert.equal(child[2].warn, true);
  assert.match(child[2].instruction, /TO CONFIRM/);
  assert.equal(child[4].stage, 'Fit-up and welding to P1');
  assert.equal(child[4].warn, true);
  assert.equal(child[4].machine, 'MW1');
  // No machine of an operation in the master = TO CONFIRM, never invented.
  assert.match(machineFor('BENDING', MACHINES), /^TO CONFIRM – no bending machine in the master$/);
});

test('finish: from the item / order, never defaulted to galvanised', () => {
  assert.equal(packFinish({ galvanised: true, itemGalvSpec: 'IS 4759' }).galvanised, true);
  assert.equal(packFinish({ painted: true }).galvanised, false);
  assert.match(packFinish({ orderGalvSpec: 'IS 2629 610 g/m2 HDG' }).text, /^HDG as QAP/);
  const none = packFinish({});
  assert.equal(none.galvanised, false);
  assert.match(none.text, /TO CONFIRM/);
  assert.ok(none.toConfirm);
});

const fm = (mark: string, description: string, m: Partial<SubMarkIn> = {}): SubMarkIn => ({ mark, description, itemKey: 'I1', itemLabel: 'DTR fencing', section: 'ISA 50x50x5', lengthMm: 2400, qtyPerSet: 10, totalQty: 1000, unitWtKg: 9, assemblyPrefix: null, assembly: null, weldRecord: false, weldSizeMm: null, ...m });

test('fencing sub-assemblies: post + hinge pin, gate frame + infill, K1 / latch, belting, mesh clamp, KESCo panel; rest loose', () => {
  const marks = [
    fm('P1', 'Gate post', { qtyPerSet: 2, totalQty: 200, section: 'ISMC 100', lengthMm: 2700 }),
    fm('A1-KIT2', 'Hinge pin RD 20 x 90', { qtyPerSet: 2, totalQty: 200, section: 'RD 20', lengthMm: 90, unitWtKg: 0.22 }),
    fm('G1', 'Gate frame vertical', { qtyPerSet: 2, totalQty: 200 }),
    fm('G2', 'Gate infill bar', { qtyPerSet: 8, totalQty: 800, section: 'FLAT 25x5', lengthMm: 1500 }),
    fm('K1', 'Latch plate', { qtyPerSet: 2, totalQty: 200, section: 'FLAT 50x6', lengthMm: 300 }),
    fm('B1', 'Belting angle', { qtyPerSet: 4, totalQty: 400 }),
    fm('M1', 'Mesh clamp strip', { qtyPerSet: 6, totalQty: 600, section: 'FLAT 75x6', lengthMm: 1450 }),
    fm('X9', 'Foundation template', { qtyPerSet: 1, totalQty: 100 }),
  ];
  assert.equal(isFencingOrder(marks), true);
  assert.equal(fencingGroup({ mark: 'M2', description: null }), 'MESH_CLAMP');
  assert.equal(fencingGroup({ mark: 'K1', description: 'Plate' }), 'LATCH');
  assert.equal(fencingGroup({ mark: 'P9', description: 'KESCo panel frame' }), 'PANEL');
  const subs = groupSubAssemblies(marks, { fencing: true, prefix: 'SA' });
  assert.deepEqual(subs.map((s) => `${s.key} ${s.title} ${s.kind}`), ['SA-01 Post + hinge pin WELDED', 'SA-02 Gate frame + infill WELDED', 'SA-03 K1 / latch WELDED', 'SA-04 Belting BOLTED', 'SA-05 Mesh clamp BOLTED', 'SA-L Loose – bundle by mark LOOSE']);
  const post = subs[0];
  assert.equal(post.parent, 'P1');
  assert.equal(post.members.find((m) => m.mark === 'A1-KIT2')!.qtyPerAssy, 1);
  assert.equal(post.nos, 200);
  assert.match(post.weld.text, /6 mm fillet all round – default/);
  assert.equal(post.weld.isDefault, true);
  assert.ok(post.toConfirm.some((t) => /A1-KIT2: position on P1 TO CONFIRM/.test(t)));
  assert.ok(post.toConfirm.some((t) => /Weld: 6 mm fillet all round used as the default/.test(t)));
  assert.match(post.datum, /bottom end of P1/);
  const gate = subs[1];
  assert.equal(gate.members.find((m) => m.mark === 'G2')!.qtyPerAssy, 4);
  assert.deepEqual(subs[5].members.map((m) => m.mark), ['X9']);
  // Weld size from the approved drawing replaces the default; captured ordinates replace TO CONFIRM.
  const sized = groupSubAssemblies([fm('P1', 'Post', { qtyPerSet: 2 }), fm('A1-KIT2', 'Hinge pin', { qtyPerSet: 2, weldSizeMm: 5 })], { fencing: true });
  assert.equal(sized[0].weld.isDefault, false);
  assert.match(sized[0].weld.text, /^5 mm fillet as the approved drawing/);
  const placed = applyOrdinates(sized, mentionsFrom([{ mark: 'P1', features: [{ positionMm: 300, note: 'weld A1-KIT2 here' }, { positionMm: 2100, note: 'A1-KIT2' }] }, { mark: 'A1-KIT2', features: [] }]));
  assert.deepEqual(placed[0].members.find((m) => m.mark === 'A1-KIT2')!.ordinates, [300, 2100]);
  assert.ok(!placed[0].toConfirm.some((t) => /position on/.test(t)));
  const idx = subIndex(subs);
  assert.deepEqual(idx.get('A1-KIT2'), { key: 'SA-01', parent: 'P1', weld: post.weld.text, welded: true });
});

test('non-fencing: only marks with a weld record are shop-welded (grouped by assembly prefix), the rest loose', () => {
  const subs = groupSubAssemblies(
    [
      fm('4P-5', 'Column channel', { section: 'ISMC 200', lengthMm: 6914, qtyPerSet: 8, weldRecord: true, assemblyPrefix: '4P', itemLabel: 'Four-pole' }),
      fm('4P-1', 'Base plate', { section: 'FLAT 475x25', lengthMm: 475, qtyPerSet: 4, weldRecord: true, assemblyPrefix: '4P', itemLabel: 'Four-pole' }),
      fm('4P-40', 'Bracing', { weldRecord: false, assemblyPrefix: '4P', itemLabel: 'Four-pole' }),
    ],
    { fencing: false },
  );
  assert.deepEqual(subs.map((s) => [s.key, s.kind, s.parent]), [['SA-01', 'WELDED', '4P-5'], ['SA-L', 'LOOSE', null]]);
  // 4 base plates per 8 channels: not a whole number per assembly – TO CONFIRM.
  assert.equal(subs[0].members.find((m) => m.mark === '4P-1')!.qtyPerAssy, null);
});

test('order 29 links order 9\'s sheets (same part on the same approved drawing) – never a duplicate, qty per order', () => {
  const m9 = [
    { mark: 'P1', section: 'ISMC 100', lengthMm: 2700, approvedNo: 'RDSS/ASSAM/22', description: 'Post' },
    { mark: 'M1', section: 'FLAT 75x6', lengthMm: 1450, approvedNo: 'RDSS/ASSAM/22', description: 'Mesh clamp' },
  ];
  const m29 = [
    { mark: 'P1', section: 'ISMC  100', lengthMm: 2700, approvedNo: 'RDSS / ASSAM / 22', description: 'Post' },
    { mark: 'M1', section: 'FLAT 75x6', lengthMm: 1500, approvedNo: 'RDSS/ASSAM/22', description: 'Mesh clamp' },
    { mark: 'K1', section: 'FLAT 50x6', lengthMm: 300, approvedNo: 'RDSS/ASSAM/22', description: 'Latch' },
  ];
  const links = packLinks([
    { id: 29, poNumber: 'PO AWAITED – ADV-33SETS', client: 'Laser Power & Infra Limited', marks: m29 },
    { id: 9, poNumber: 'OZ26826-003', client: 'Laser Power & Infra Limited', marks: m9 },
  ]);
  assert.equal(links.has(9), false);
  const l29 = links.get(29)!;
  assert.deepEqual([...l29.keys()], ['P1']); // M1 length differs, K1 not on order 9 → own pages
  assert.equal(l29.get('P1')!.sourceOrderId, 9);
  assert.match(l29.get('P1')!.basis, /same part on approved drawing RDSS\/ASSAM\/22/);
  // Another client's identical mark without a drawing no. is never linked; same client + same line is.
  const other = packLinks([
    { id: 1, poNumber: 'A', client: 'KESCo', marks: [{ mark: 'P1', section: 'ISA 50x50x5', lengthMm: 2400, approvedNo: null, description: 'Post' }] },
    { id: 2, poNumber: 'B', client: 'Laser Power & Infra Limited', marks: [{ mark: 'P1', section: 'ISA 50x50x5', lengthMm: 2400, approvedNo: null, description: 'Post' }] },
    { id: 3, poNumber: 'C', client: 'KESCo', marks: [{ mark: 'P1', section: 'ISA 50x50x5', lengthMm: 2400, approvedNo: null, description: 'Post' }] },
  ]);
  assert.equal(other.has(2), false);
  assert.equal(other.get(3)!.get('P1')!.sourceOrderId, 1);
  // A chain links to the root sheet.
  const chain = packLinks([
    { id: 1, poNumber: 'A', client: 'L', marks: [{ mark: 'X', section: 'S', lengthMm: 10, approvedNo: 'D', description: null }] },
    { id: 2, poNumber: 'B', client: 'L', marks: [{ mark: 'X', section: 'S', lengthMm: 10, approvedNo: 'D', description: null }] },
    { id: 3, poNumber: 'C', client: 'L', marks: [{ mark: 'X', section: 'S', lengthMm: 10, approvedNo: 'D', description: null }] },
  ]);
  assert.equal(chain.get(3)!.get('X')!.sourceOrderId, 1);
});

test('GA reference: one sheet per structure type, joint and position from the approved drawing (reference only)', () => {
  const g = gaSheets([
    { ...mark({ mark: 'A', itemKey: 'I1', itemLabel: 'Four-pole' }), saKey: 'SA-01', saKind: 'WELDED' },
    { ...mark({ mark: 'B', itemKey: 'I1', itemLabel: 'Four-pole', approvedNo: null }), saKey: 'SA-L', saKind: 'LOOSE' },
    { ...mark({ mark: 'C', itemKey: 'I2', itemLabel: 'LA structure' }), saKey: null, saKind: null },
  ]);
  assert.deepEqual(g.map((x) => [x.key, x.title, x.rows.length]), [['GA-01', 'Four-pole', 2], ['GA-02', 'LA structure', 1]]);
  assert.equal(g[0].rows[0].joint, 'Shop weld – SA-01');
  assert.match(g[0].rows[1].position, /^TO CONFIRM/);
  assert.match(g[0].rows[0].position, /as approved drawing CV-23-2\/7-2026 sheet 2 \(reference\)/);
});

test('stored meta, gate hold and the approval request text', () => {
  assert.equal(packMetaOf({ pageMarks: ['X'] }), null);
  assert.equal(packMetaOf({ pack: { kind: 'PART', job: 'J', rev: 1, hold: 'Holes not captured' } })?.kind, 'PART');
  assert.equal(packHoldOf({ pack: { kind: 'PART', job: 'J', rev: 1, hold: ' Holes not captured ' } }), 'Holes not captured');
  assert.equal(packHoldOf({ pack: { kind: 'PART', job: 'J', rev: 1, hold: null } }), null);
  // Hold beats the validation and the gate date, an Admin override lets it through.
  const held = markGate({ applies: false, currentRef: 'DF:1', validation: { status: 'VALIDATED', drawingRef: 'DF:1' }, openQueries: [], override: false, hold: 'Holes not captured' }, 'P1');
  assert.equal(held.ok, false);
  assert.match(held.reason!, /On hold – drawing \(Holes not captured\)/);
  assert.equal(markGate({ applies: true, currentRef: 'DF:1', validation: { status: 'VALIDATED', drawingRef: 'DF:1' }, openQueries: [], override: true, hold: 'x' }, 'P1').ok, true);
  assert.equal(markGate({ applies: true, currentRef: 'DF:1', validation: { status: 'VALIDATED', drawingRef: 'DF:1' }, openQueries: [], override: false }, 'P1').ok, true);
  const p = { poNumber: 'OZ26826-003', docketNo: 'CEE-000538', rev: 1, parts: 14, sa: 6, ga: 1, openCount: 9, holdMarks: ['M1', 'K1'], advance: null };
  assert.equal(requestSummary('DRAWING_PACK', p), packRequestSummary(p));
  assert.match(packRequestSummary(p), /drawing pack r1 – 14 part page\(s\), 6 shop assembly sheet\(s\), 1 GA sheet\(s\); 9 open point\(s\) TO CONFIRM; 2 mark\(s\) on hold/);
});

test('PDFs: A4 landscape, PD = cover + validation + one page per mark, SA / GA sheets, per-mark split, status stamp', async () => {
  const header: PackHeader = { poNumber: 'PO AWAITED – ADV-33SETS', poDate: null, docket: 'CEE-000542', client: 'Laser Power & Infra Limited', projectRef: 'Assam', date: '11-12-2026', rev: 1, advance: ADVANCE_STAMP, statusText: 'DRY RUN – NOT ISSUED' };
  const c = { docket: 'CEE-000542', poNumber: header.poNumber, rev: 1, materialText: 'IS 2062', tolPct: 2, machines: MACHINES };
  const parts = [
    buildPartPage(mark({ mark: 'P1', section: 'ISMC 100', sectionKey: 'ISMC100', lengthMm: 2700, holes: [{ diaMm: 18, positionMm: 50, source: 'DRAWING' }, { diaMm: 18, positionMm: 2650, source: 'DRAWING' }], features: [{ kind: 'WELD', positionMm: 300, sizeMm: 6, lengthMm: 40, source: 'DRAWING' }] }), c, ['OZ26826-003: 2/set × 100 = 200 nos', 'ADV-33SETS: 2/set × 33 = 66 nos']),
    buildPartPage(mark({ mark: 'M1', section: 'FLAT 75x6', lengthMm: 1450, holes: null, bends: [{ positionMm: 700, angleDeg: 90 }] }), c),
    buildPartPage(mark({ mark: 'K1', section: 'FLAT 50x6', lengthMm: null, holes: [] }), c),
  ];
  const pd = await renderPdPack({ header, docNo: 'CB/CEE-000542/PD', basis: ['Order: test'], structures: [{ item: 'DTR fencing', marks: 3, pcs: 10, kg: 100 }], checks: [['Marks vs BOM', '3']], rows: parts.map((p) => ({ mark: p.mark, section: p.section, lengthMm: p.lengthMm, qty: 2, weight: p.weight, drawing: 'X', holes: 'none', toConfirm: p.open.length, status: p.hold ? 'On hold – drawing' : 'Draft' })), open: parts.flatMap((p) => p.open), boughtOut: ['BO-1'], linked: [{ mark: 'A1', to: 'CB/CEE-000538/PD/P-A1 r1 (OZ26826-003)', qty: '2/set × 33 = 66 nos' }], parts });
  const doc = await PDFDocument.load(pd.bytes);
  assert.equal(doc.getPageCount(), pd.pages);
  const { width, height } = doc.getPage(0).getSize();
  assert.ok(Math.abs(width - 841.89) < 1 && Math.abs(height - 595.28) < 1, 'A4 landscape');
  assert.equal(pd.partPage.get('P1'), pd.pages - 3);
  assert.equal(pd.partPage.get('K1'), pd.pages - 1);
  const one = await splitPages(pd.bytes, [pd.partPage.get('M1')!]);
  assert.equal((await PDFDocument.load(one[0])).getPageCount(), 1);
  const subs = groupSubAssemblies([fm('P1', 'Gate post', { qtyPerSet: 2 }), fm('A1-KIT2', 'Hinge pin', { qtyPerSet: 2 }), fm('X9', 'Template', { qtyPerSet: 1 })], { fencing: true });
  const sa = await PDFDocument.load(await renderSaPack(header, 'CB/CEE-000542/SA', subs, null, 'Also the sheets of X'));
  assert.equal(sa.getPageCount(), 1 + subs.length);
  const ga = await PDFDocument.load(await renderGaPack(header, 'CB/CEE-000542/GA', gaSheets([{ ...mark({ mark: 'P1' }), saKey: 'SA-01', saKind: 'WELDED' }])));
  assert.equal(ga.getPageCount(), 1);
  const stamped = await PDFDocument.load(await stampPackStatus(one[0], { tone: 'RELEASED', text: 'RELEASED FOR PRODUCTION', sub: '11-12-2026 · Puja' }, { outside: true }));
  assert.equal(stamped.getPageCount(), 1);
  assert.ok(TO_CONFIRM);
});
