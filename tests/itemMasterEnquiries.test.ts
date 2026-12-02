import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bomSignature,
  compareBoms,
  enquiryOptions,
  findLikelyMatches,
  isBlocking,
  mandatoryRule,
  nameKey,
  nameSimilarity,
  nextItemCode,
  revisionRefusal,
  roughCostPerSet,
  setWeight,
  type MasterBomLine,
  type OptionDrawing,
  type UtilityRule,
} from '../src/lib/itemMaster/rules';
import { enquiryGroup, inPeriod, mailDomain, parseList, pipeStage, stageCounts, summaryByGroup, summaryByState, type SummaryRow } from '../src/lib/enquiry/summary';
import { LASER_GROUP } from '../src/lib/growth/pipeline';
import { createPayload, decideCreate, decideMove, enquiryFolderName, movePayload, parseCallback, runDrive, ENQUIRY_DRIVE_WEBHOOK } from '../src/lib/enquiry/driveFolder';

// ---------------------------------------------------------------- WP1 item master

const L = (markNo: string | null, sectionKey: string, lengthMm: number, qtyPerSet: number, category = 'STRUCTURE'): MasterBomLine => ({ markNo, section: sectionKey, sectionKey, lengthMm, qtyPerSet, category });
const gtp = new Map([
  ['ISA50X50X5', 3.8],
  ['ISMC100', 9.56],
]);

test('name key and similarity ignore order and filler words', () => {
  assert.equal(nameKey('V Cross Arm 11kV, set of'), nameKey('11KV v-cross arm'));
  assert.ok(nameSimilarity('V Cross Arm 11 kV', 'V Cross Arm 33 kV') >= 60);
  assert.ok(nameSimilarity('Danger plate', 'Stay set') < 30);
});

test('item code: prefix + next running number', () => {
  assert.equal(nextItemCode('ITM', 5, []), 'ITM-00001');
  assert.equal(nextItemCode('ITM', 5, ['ITM-00007', 'ITM-00002', 'X-00099']), 'ITM-00008');
});

test('duplicates are blocked, likely matches shown', () => {
  const lines = [L('A1', 'ISA50X50X5', 1200, 2), L('C1', 'ISMC100', 2000, 1)];
  const sig = bomSignature(lines);
  const master = [
    { id: 1, itemCode: 'ITM-00001', name: 'V Cross Arm 11kV', nameKey: nameKey('V Cross Arm 11kV'), itemType: 'V CROSS ARM', utility: 'SBPDCL', bomSig: 'other', setWtKg: 28.24 },
    { id: 2, itemCode: 'ITM-00002', name: 'DTR fencing', nameKey: nameKey('DTR fencing'), itemType: 'FENCING', utility: 'KESCo', bomSig: sig, setWtKg: 500 },
  ];
  const s = { likelyMatchPct: 60, likelyWtPct: 3 };
  const exact = findLikelyMatches({ name: '11kV V cross arm', itemType: 'V Cross Arm', utility: 'SBPDCL', bomSig: null, setWtKg: null }, master, s);
  assert.equal(exact[0].why, 'EXACT_NAME');
  assert.ok(isBlocking(exact[0]));
  const sameBom = findLikelyMatches({ name: 'Something else', itemType: 'X', utility: null, bomSig: sig, setWtKg: null }, master, s);
  assert.equal(sameBom[0].item.itemCode, 'ITM-00002');
  assert.ok(isBlocking(sameBom[0]));
  const similar = findLikelyMatches({ name: 'V Cross Arm 33kV', itemType: 'V CROSS ARM', utility: 'NBPDCL', bomSig: null, setWtKg: null }, master, s);
  assert.equal(similar[0].why, 'SIMILAR_NAME');
  assert.ok(!isBlocking(similar[0]));
  const weight = findLikelyMatches({ name: 'Arm type B', itemType: 'V CROSS ARM', utility: null, bomSig: null, setWtKg: 28.5 }, master, s);
  assert.equal(weight[0].why, 'SIMILAR_WEIGHT');
  assert.equal(findLikelyMatches({ name: 'Earthing pipe', itemType: 'EARTHING', utility: null, bomSig: null, setWtKg: 3 }, master, s).length, 0);
});

test('revisions only from an approved drawing or an approved revision with its ref', () => {
  assert.equal(revisionRefusal({ source: 'APPROVED_DRAWING', drawingStatus: 'APPROVED' }), null);
  assert.ok(revisionRefusal({ source: 'APPROVED_DRAWING', drawingStatus: 'PENDING' }));
  assert.ok(revisionRefusal({ source: 'APPROVED_REVISION', approvalRef: ' ' }));
  assert.equal(revisionRefusal({ source: 'APPROVED_REVISION', approvalRef: 'SBPDCL letter 2333' }), null);
  assert.ok(revisionRefusal({ source: 'FACTORY_CHANGE' }));
});

test('change comparison and set weight', () => {
  const a = [L('A1', 'ISA50X50X5', 1200, 2), L('C1', 'ISMC100', 2000, 1)];
  const b = [L('A1', 'ISA50X50X5', 1250, 2), L('B1', 'ISA50X50X5', 500, 4)];
  const wa = setWeight(a, gtp);
  const wb = setWeight(b, gtp);
  assert.equal(wa, Math.round((2 * 1.2 * 3.8 + 2 * 9.56) * 1000) / 1000);
  const c = compareBoms(a, b, wa, wb);
  assert.deepEqual(c.changes.map((x) => x.kind).sort(), ['ADDED', 'CHANGED', 'REMOVED']);
  assert.equal(c.wtDeltaKg, Math.round((wb - wa) * 1000) / 1000);
});

const rules: UtilityRule[] = [
  { utility: 'SBPDCL', stateName: 'Bihar', mandatory: true, active: true },
  { utility: 'KESCo', stateName: 'Uttar Pradesh', mandatory: true, active: true },
];
const D = (id: number, utility: string, state: string | null, extra: Partial<OptionDrawing> = {}): OptionDrawing => ({
  id,
  utility,
  state,
  itemType: 'V CROSS ARM',
  status: 'APPROVED',
  drawingNo: `D-${id}`,
  revision: '0',
  approvalLetterNo: null,
  approvalDate: '2026-01-01',
  setWtKg: 30,
  marks: 3,
  ordersSupplied: 1,
  complaints: 0,
  estCostPerSet: 2000,
  ...extra,
});

test('state-specific mandatory utility', () => {
  assert.equal(mandatoryRule(rules, 'South Bihar Power Distribution Co. Ltd (SBPDCL)', ['Bihar'])?.utility, 'SBPDCL');
  assert.equal(mandatoryRule(rules, 'SBPDCL', ['West Bengal']), null);
  assert.equal(mandatoryRule(rules, 'WBSEDCL', ['West Bengal']), null);
  assert.equal(mandatoryRule([{ ...rules[0], active: false }], 'SBPDCL', ['Bihar']), null);
});

test('enquiry options: ranked, mandatory filters to own drawings, none = flag', () => {
  const drawings = [D(1, 'NBPDCL', 'Bihar'), D(2, 'SBPDCL', 'Bihar', { setWtKg: 40 }), D(3, 'WBSEDCL', 'West Bengal'), D(4, 'SBPDCL', 'Bihar', { status: 'SUPERSEDED' })];
  const want = { itemType: 'V Cross Arm', name: 'V cross arm', utility: 'SBPDCL', states: ['Bihar'], enquiryWtKg: 30 };
  const r = enquiryOptions(drawings, want, rules, 5);
  assert.ok(r.mandatory);
  assert.deepEqual(r.options.map((o) => o.drawing.id), [2]);
  assert.match(r.options[0].differences.join(' '), /Set weight 40 kg vs enquiry 30 kg/);
  // Not mandatory: utility match first, then state, then any.
  const open = enquiryOptions(drawings, { ...want, utility: 'BSPHCL' }, rules, 5);
  assert.equal(open.mandatory, null);
  assert.deepEqual(open.options.map((o) => o.drawing.id), [2, 1, 3]);
  assert.match(open.options[2].differences.join(' '), /reference only/);
  // Mandatory utility without a drawing -> subject to approval / regret.
  const none = enquiryOptions([D(1, 'NBPDCL', 'Bihar')], want, rules, 5);
  assert.equal(none.options.length, 0);
  assert.equal(none.flag, 'SUBJECT_TO_APPROVAL_OR_REGRET');
});

test('rough cost per set at today rates (galvanised adds GI cost; missing RM rate = null)', () => {
  const lines = [L('A1', 'ISA50X50X5', 1000, 2)];
  const rate = (id: number, kind: string, subject: string, value: number, unit = 'Rs/kg') => ({ id, kind, subject, value, unit, effectiveFrom: '2026-01-01' });
  const rates = [rate(1, 'RM_RATE', 'ANGLE', 50), rate(2, 'FAB_RATE', 'DEFAULT', 5), rate(3, 'GALV_RATE', 'DEFAULT', 4), rate(4, 'ZINC_PCT', 'DEFAULT', 4, '%'), rate(5, 'ZINC_RATE', 'DEFAULT', 250), rate(6, 'GALV_TRANSPORT', 'DEFAULT', 0.5)];
  assert.equal(roughCostPerSet(lines, gtp, rates, '2026-12-02', false), Math.round(7.6 * 55 * 100) / 100);
  assert.equal(roughCostPerSet(lines, gtp, rates, '2026-12-02', true), Math.round(7.6 * (55 + 4 + 10 + 0.5) * 100) / 100);
  assert.equal(roughCostPerSet([L('C1', 'ISMC100', 1000, 1)], gtp, rates, '2026-12-02', false), null);
});

// ---------------------------------------------------------------- WP2 enquiries page

const st = { outcome: null, ordered: false, sentOn: null, docketId: 1, items: 2, bomReady: 2, costed: 2, followups: 0, sentAgeDays: null, firstFollowupDay: 3 };

test('pipeline stage tiles', () => {
  assert.equal(pipeStage({ ...st, docketId: null }), 'RECEIVED');
  assert.equal(pipeStage({ ...st, bomReady: 1 }), 'BOM');
  assert.equal(pipeStage({ ...st, costed: 1 }), 'COSTING');
  assert.equal(pipeStage(st), 'APPROVAL');
  assert.equal(pipeStage({ ...st, sentOn: '2026-12-01', sentAgeDays: 1 }), 'OFFER_SENT');
  assert.equal(pipeStage({ ...st, sentOn: '2026-11-25', sentAgeDays: 7 }), 'FOLLOW_UP');
  assert.equal(pipeStage({ ...st, sentOn: '2026-12-01', sentAgeDays: 1, followups: 1 }), 'FOLLOW_UP');
  assert.equal(pipeStage({ ...st, ordered: true }), 'WON');
  assert.equal(pipeStage({ ...st, outcome: 'REGRET' }), 'LOST');
  assert.deepEqual(Object.values(stageCounts([{ stage: 'WON' }, { stage: 'WON' }, { stage: 'BOM' }])).reduce((a, b) => a + b, 0), 3);
});

test('period filter', () => {
  assert.ok(inPeriod('2026-11-15T10:00:00Z', '2026-11-01', '2026-11-30'));
  assert.ok(!inPeriod('2026-12-01', '2026-11-01', '2026-11-30'));
  assert.ok(inPeriod(null, null, null));
  assert.ok(!inPeriod(null, '2026-11-01', null));
});

test('Laser group by party group, name pattern or mail domain', () => {
  const r = { laserPatterns: ['laser power'], laserDomains: parseList('laserpowerinfra.com, @lpil.in'), laserGroupName: 'Laser' };
  assert.equal(mailDomain('Soumitra <techsupport@LaserPowerInfra.com>'), 'laserpowerinfra.com');
  assert.equal(enquiryGroup({ party: 'ABC Infra', partyGroup: 'Laser', sender: null }, r), LASER_GROUP);
  assert.equal(enquiryGroup({ party: 'Laser Power & Infra Limited', partyGroup: null, sender: null }, r), LASER_GROUP);
  assert.equal(enquiryGroup({ party: 'Unknown Co', partyGroup: null, sender: 'x@lpil.in' }, r), LASER_GROUP);
  assert.equal(enquiryGroup({ party: 'Polycab', partyGroup: 'Polycab', sender: null }, r), 'Polycab (group)');
  assert.equal(enquiryGroup({ party: '  Lanarsy   Infra ', partyGroup: null, sender: 'a@gmail.com' }, r), 'Lanarsy Infra');
});

test('party-wise summary: conversion, avg VA, main lost reason; state-wise view', () => {
  const row = (id: number, group: string, stage: SummaryRow['stage'], extra: Partial<SummaryRow> = {}): SummaryRow => ({ id, group, state: 'Bihar', stage, quoted: stage !== 'RECEIVED', qtyMt: 10, value: 100, vaPct: 12, lostReason: null, ...extra });
  const rows = [
    row(1, 'Lanarsy', 'WON'),
    row(2, 'Lanarsy', 'LOST', { lostReason: 'PRICE', vaPct: 8 }),
    row(3, 'Lanarsy', 'LOST', { lostReason: 'PRICE', state: 'Uttar Pradesh' }),
    row(4, LASER_GROUP, 'OFFER_SENT', { state: null, vaPct: null }),
  ];
  const s = summaryByGroup(rows);
  assert.equal(s[0].party, LASER_GROUP);
  const l = s.find((x) => x.party === 'Lanarsy')!;
  assert.equal(l.enquiries, 3);
  assert.equal(l.won, 1);
  assert.equal(l.convPctNo, 33.3);
  assert.equal(l.qtyEnquired, 30);
  assert.equal(l.qtyConverted, 10);
  assert.equal(l.avgVaPct, 10.7);
  assert.equal(l.mainLostReason, 'PRICE');
  const byState = summaryByState(rows);
  assert.equal(byState.find((x) => x.state === 'Bihar')!.enquiries, 2);
  assert.ok(byState.some((x) => x.state === 'State missing'));
});

test('Drive folder per enquiry: create / move decisions with a mocked n8n call', async () => {
  const calls: { path: string; payload: unknown }[] = [];
  const mock = async (path: string, payload: unknown) => {
    calls.push({ path, payload });
    return { ok: true };
  };
  const e = { intakeId: 12, docketNo: 'CEE-000540', enquiryNo: 'E/45', party: 'Lanarsy: Infra' };
  assert.equal(enquiryFolderName(e), 'CEE-000540 – Enq E-45 – Lanarsy- Infra');
  // Switched off (default) -> nothing sent.
  let d = await runDrive(decideCreate({ enabled: false, n8n: true, status: 'NONE' }), createPayload(e, 'Ceebuild Enquiries'), mock);
  assert.equal(d.send, false);
  assert.equal(calls.length, 0);
  d = await runDrive(decideCreate({ enabled: true, n8n: true, status: 'NONE' }), createPayload(e, 'Ceebuild Enquiries'), mock);
  assert.equal(d.status, 'REQUESTED');
  assert.equal(calls[0].path, ENQUIRY_DRIVE_WEBHOOK);
  assert.deepEqual((calls[0].payload as { share: unknown }).share, { type: 'anyone', role: 'writer' });
  assert.equal(decideCreate({ enabled: true, n8n: true, status: 'CREATED' }).send, false);
  // Move only when won and the order folders exist.
  assert.equal(decideMove({ enabled: true, n8n: true, status: 'CREATED', folderId: 'f1', orderSubFolderId: null }).send, false);
  d = await runDrive(decideMove({ enabled: true, n8n: true, status: 'CREATED', folderId: 'f1', orderSubFolderId: 's1' }), movePayload({ intakeId: 12, folderId: 'f1', orderId: 3, orderSubFolderId: 's1', orderParentName: 'CEE-000540 – PO 77' }), mock);
  assert.equal(d.status, 'MOVE_REQUESTED');
  assert.equal((calls[1].payload as { targetParentOf: string }).targetParentOf, 's1');
  assert.equal(decideMove({ enabled: true, n8n: true, status: 'MOVED', folderId: 'f1', orderSubFolderId: 's1' }).send, false);
  // Callback parsing.
  assert.deepEqual(parseCallback({ intakeId: 12, action: 'create', id: 'abc', url: 'https://drive.google.com/drive/folders/abc' }), { intakeId: 12, status: 'CREATED', folderId: 'abc', url: 'https://drive.google.com/drive/folders/abc', error: null });
  assert.equal(parseCallback({ intakeId: 12, action: 'move', id: 'abc' }).status, 'MOVED');
  assert.equal(parseCallback({ intakeId: 12, action: 'move', error: 'no access' }).status, 'CREATED');
  assert.throws(() => parseCallback({ intakeId: 12, url: 'https://evil.example/x' }));
  assert.throws(() => parseCallback({}));
});
