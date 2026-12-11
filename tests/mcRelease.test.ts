import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  decideIndent,
  familyQty,
  indentStep,
  indentTaskText,
  mcEntryKey,
  mcLabel,
  mcPieceCap,
  mcReleaseLines,
  mcScope,
  mcTaskMarker,
  newMcEntries,
  parseState,
  partIndentNote,
  prodOutcome,
  prodTaskText,
  qtyFamily,
  recordedMcKeys,
  releaseDone,
  runProdStep,
  sameOutcome,
  shouldRun,
  stateJson,
  type IndentFacts,
  type McReleaseState,
  type ProdStep,
} from '../src/lib/orders/mcRelease';
import type { McEntry } from '../src/lib/orders/mfgClearance';

const entry = (x: Partial<McEntry>): McEntry => ({
  id: null,
  orderId: 7,
  mcNo: null,
  mcDate: null,
  dateBasis: null,
  lot: null,
  qty: null,
  qtyUnit: null,
  status: 'RECORDED',
  source: 'MANUAL',
  sourceKey: 'X',
  sourceRef: null,
  link: null,
  recordedBy: null,
  note: null,
  ...x,
});

// ------------------------------------------------------------------ which MCs are new

test('new MC = recorded after the write and not before; same MC no. from another source, MCs to confirm and an unread snapshot are never new', () => {
  const old = entry({ id: 1, mcNo: 'RC26Y-009', sourceKey: 'MC:RC26Y009', source: 'REGISTER' });
  const before = recordedMcKeys([old, entry({ mcNo: null, sourceKey: 'DOC:5', status: 'TO_CONFIRM' })]);
  assert.deepEqual([...before], ['MC:RC26Y009']);
  const fromMail = entry({ mcNo: 'RC26Y-018', sourceKey: 'MC:RC26Y018', source: 'MAIL_CHECK' });
  const sameNoOtherSource = entry({ mcNo: 'rc26y 009', sourceKey: 'MC:RC26Y009', source: 'MAIL_THREAD' });
  const toConfirm = entry({ sourceKey: 'THREAD:abc', status: 'TO_CONFIRM' });
  const fresh = newMcEntries(before, [old, sameNoOtherSource, fromMail, toConfirm]);
  assert.deepEqual(fresh.map((e) => e.mcNo), ['RC26Y-018']);
  // The same new MC from two sources in one write = one MC.
  assert.equal(newMcEntries(before, [fromMail, { ...fromMail, source: 'DOCUMENT' }]).length, 1);
  // Date-only MC (no no.): keyed by its source item.
  assert.equal(mcEntryKey(entry({ sourceKey: 'MANUAL:2026-12-11' })), 'MANUAL:2026-12-11');
  assert.equal(newMcEntries(before, [entry({ sourceKey: 'MANUAL:2026-12-11', mcDate: '2026-12-11' })]).length, 1);
  // Snapshot not read = nothing is new (an old MC is never released by mistake).
  assert.deepEqual(newMcEntries(null, [fromMail]), []);
  // A brand-new order (nothing before): the MC that came with the PO is new.
  assert.equal(newMcEntries(new Set(), [fromMail]).length, 1);
});

// ------------------------------------------------------------------ MC quantity -> scope

test('MC scope: no qty / unknown unit / unknown order qty = whole order; MT vs BOM kg; cumulative with earlier MCs', () => {
  const order = { kg: 34740, sets: 100, nos: null };
  assert.equal(mcScope({ id: 1, qty: null, qtyUnit: null }, [], order).whole, true);
  assert.match(mcScope({ id: 1, qty: null, qtyUnit: null }, [], order).text, /whole order/);
  assert.equal(mcScope({ id: 1, qty: 5, qtyUnit: 'LOTS' }, [], order).whole, true);
  assert.equal(mcScope({ id: 1, qty: 5, qtyUnit: 'NOS' }, [], order).whole, true); // order nos not known
  // A126Y-033 … Bongaigaon-17.37 MT on a 34.74 MT order = half.
  const half = mcScope({ id: 1, qty: 17.37, qtyUnit: 'MT' }, [{ id: 1, qty: 17.37, qtyUnit: 'MT' }], order);
  assert.equal(half.whole, false);
  assert.ok(Math.abs((half.fraction ?? 0) - 0.5) < 1e-9);
  assert.match(half.text, /17\.37 MT.*17370 of 34740 kg \(50 %\)/);
  // Second lot: cumulative.
  const second = mcScope({ id: 2, qty: 33, qtyUnit: 'sets' }, [{ id: 1, qty: 33, qtyUnit: 'SETS' }, { id: 2, qty: 33, qtyUnit: 'sets' }], order);
  assert.ok(Math.abs((second.fraction ?? 0) - 0.66) < 1e-9);
  assert.equal(second.whole, false);
  // Covering the whole order (≥ 99.5 %).
  assert.equal(mcScope({ id: 3, qty: 34, qtyUnit: 'SETS' }, [{ id: 1, qty: 33, qtyUnit: 'SETS' }, { id: 2, qty: 33, qtyUnit: 'SETS' }, { id: 3, qty: 34, qtyUnit: 'SETS' }], order).whole, true);
  // An earlier MC without a quantity cleared the whole order.
  assert.equal(mcScope({ id: 2, qty: 10, qtyUnit: 'SETS' }, [{ id: 1, qty: null, qtyUnit: null }, { id: 2, qty: 10, qtyUnit: 'SETS' }], order).whole, true);
  assert.equal(qtyFamily('M.T.'), 'KG');
  assert.equal(qtyFamily('Nos.'), 'NOS');
  assert.equal(qtyFamily('Set'), 'SETS');
  assert.equal(familyQty(2.5, 'MT'), 2500);
  assert.equal(familyQty(2.5, 'KG'), 2.5);
  assert.equal(partIndentNote(half)!.includes('no lot-wise indent'), true);
  assert.equal(partIndentNote(mcScope({ id: 1, qty: null, qtyUnit: null }, [], order)), null);
});

test('production plan cap: BOM qty × MC share less pieces cut / on cards, never above the open qty; whole order = open', () => {
  const half = { whole: false, fraction: 0.5, text: '' };
  assert.equal(mcPieceCap({ open: 100, bomQty: 100, cut: 0, onCards: 0 }, half), 50);
  assert.equal(mcPieceCap({ open: 70, bomQty: 100, cut: 30, onCards: 0 }, half), 20);
  assert.equal(mcPieceCap({ open: 40, bomQty: 100, cut: 40, onCards: 20 }, half), 0);
  assert.equal(mcPieceCap({ open: 5, bomQty: 7, cut: 0, onCards: 0 }, half), 4); // rounded up: 3.5 -> 4
  // First-off sample of a forming item (open 1) is still allowed while the MC share is not reached.
  assert.equal(mcPieceCap({ open: 1, bomQty: 100, cut: 0, onCards: 0 }, half), 1);
  assert.equal(mcPieceCap({ open: 60, bomQty: 100 }, { whole: true, fraction: null, text: '' }), 60);
  assert.equal(mcPieceCap({ open: 60 }, half), 60); // no BOM qty on the line = not capped
});

// ------------------------------------------------------------------ indent step

const facts = (x: Partial<IndentFacts>): IndentFacts => ({ cancelStatus: null, hold: null, issued: null, bom: { status: 'CORRECT' }, draft: { id: 9, indentNo: 'IND-7-2' }, ...x });

test('indent step: already issued / not live / hold / BOM gaps decided; no draft = Generate; a draft goes through the issue gate', () => {
  assert.deepEqual(decideIndent(facts({ cancelStatus: 'CANCELLED' })), { do: 'DONE', step: indentStep('SKIPPED', { reasons: ['order not live (cancelled)'] }) });
  const issued = decideIndent(facts({ issued: { indentNo: 'IND-7-1', issuedAt: '2026-12-01' } }));
  assert.equal(issued.do === 'DONE' && issued.step.status, 'ALREADY_ISSUED');
  const hold = decideIndent(facts({ hold: 'drawing awaiting client confirmation' }));
  assert.equal(hold.do === 'DONE' && hold.step.status, 'WAITING');
  assert.equal(hold.do === 'DONE' && hold.step.reasons[0], 'order on hold: drawing awaiting client confirmation');
  const noBom = decideIndent(facts({ bom: null, draft: null }));
  assert.equal(noBom.do === 'DONE' && noBom.step.reasons[0], 'no BOM on the order yet');
  const draftBom = decideIndent(facts({ bom: { status: 'DRAFT' } }));
  assert.equal(draftBom.do === 'DONE' && draftBom.step.status, 'WAITING');
  assert.deepEqual(decideIndent(facts({ draft: null })), { do: 'GENERATE' });
  assert.deepEqual(decideIndent(facts({})), { do: 'GATE', indentId: 9, indentNo: 'IND-7-2' });
});

// ------------------------------------------------------------------ production step

test('production outcome: all released / held Draft with reasons / Draft BOM / marks held for drawing validation / nothing to cut / not live', () => {
  assert.deepEqual(prodOutcome({ cards: [{ card: 'PC-261212-1', status: 'Released', reasons: '' }], heldMarks: [], provisional: false, notes: [] }).status, 'RELEASED');
  const held = prodOutcome({ cards: [{ card: 'PC-261212-1', status: 'Released', reasons: '' }, { card: 'PC-261212-2', status: 'Draft – held', reasons: 'not validated by Satya' }], heldMarks: [], provisional: false, notes: [] });
  assert.equal(held.status, 'WAITING');
  assert.deepEqual(held.cards, ['PC-261212-1']);
  assert.deepEqual(held.reasons, ['PC-261212-2: not validated by Satya']);
  assert.equal(prodOutcome({ cards: [], heldMarks: [], provisional: true, notes: [] }).status, 'WAITING');
  assert.match(prodOutcome({ cards: [], heldMarks: ['A1', 'B2'], provisional: false, notes: [] }).reasons[0], /drawing not validated – marks left off the cards: A1, B2/);
  const none = prodOutcome({ cards: [], heldMarks: [], provisional: false, notes: ['No bars allocated to this order …'] });
  assert.equal(none.status, 'NO_STOCK');
  assert.match(none.note!, /RM receipt/);
  assert.equal(prodOutcome({ cards: [], heldMarks: [], provisional: false, notes: ['Order not live (CANCELLED) – nothing planned'] }).status, 'SKIPPED');
});

// ------------------------------------------------------------------ once per MC, re-try when the blocker clears

const prod = (status: ProdStep['status'], x: Partial<ProdStep> = {}): ProdStep => ({ status, cards: [], held: [], reasons: [], note: null, ...x });
const state = (x: Partial<McReleaseState>): McReleaseState => ({
  mcId: 11,
  orderId: 7,
  mc: 'RC26Y-009',
  po: 'NC26Y-00008',
  scope: { whole: true, fraction: null, text: 'the MC names no quantity – the whole order' },
  indent: indentStep('WAITING', { indentNo: 'IND-7-2', reasons: ['IND-7-2: Unvalidated: production has confirmed 3 of 10 BOM lines.'] }),
  prod: prod('NO_STOCK'),
  done: false,
  by: 'Puja',
  why: 'MC entered on the order',
  attempts: 1,
  firstAt: '2026-12-11T05:00:00.000Z',
  lastAt: '2026-12-11T05:00:00.000Z',
  ...x,
});

test('idempotent: a new MC runs once; a re-save of a released MC never releases twice; re-try only for a started, unreleased MC', () => {
  assert.equal(shouldRun(null, 'NEW').run, true);
  const done = state({ indent: indentStep('ISSUED', { indentNo: 'IND-7-2', at: '2026-12-11' }), prod: prod('RELEASED', { cards: ['PC-1'] }), done: true });
  assert.equal(shouldRun(done, 'NEW').run, false);
  assert.equal(shouldRun(done, 'RETRY').run, false);
  // Old MC (MC_BACKFILL_1012 / legacy): never started by the rule, so never re-tried.
  assert.equal(shouldRun(null, 'RETRY').run, false);
  assert.equal(shouldRun(state({}), 'RETRY').run, true);
  // Done only when both steps are done.
  assert.equal(releaseDone(indentStep('ISSUED'), prod('WAITING', { reasons: ['x'] })), false);
  assert.equal(releaseDone(indentStep('WAITING'), prod('RELEASED')), false);
  assert.equal(releaseDone(indentStep('ALREADY_ISSUED'), prod('NO_STOCK')), true);
  assert.equal(releaseDone(indentStep('NOT_NEEDED'), prod('RELEASED')), true);
  assert.equal(releaseDone(indentStep('SKIPPED'), prod('SKIPPED')), true);
});

test('re-try when the blocker clears: indent kept once issued, production planned again only after the issue or while it waits', () => {
  const waiting = state({});
  // First run: production always planned.
  assert.equal(runProdStep(null, false), true);
  // Re-try, lines still not approved, production had nothing to cut: not planned again.
  assert.equal(runProdStep(waiting, false), false);
  // Re-try, the gate passed and the indent was issued now: the bars allocated on issue are planned.
  assert.equal(runProdStep(waiting, true), true);
  // Production waiting (cards held): planned / released again on every re-try.
  assert.equal(runProdStep(state({ prod: prod('WAITING', { reasons: ['PC-1: not validated by Satya'] }) }), false), true);
  // A re-try that changed nothing is not logged again; a change is.
  assert.equal(sameOutcome(waiting, { ...waiting, attempts: 2, lastAt: '2026-12-11T06:00:00.000Z' }), true);
  assert.equal(sameOutcome(waiting, { ...waiting, indent: indentStep('ISSUED', { indentNo: 'IND-7-2', at: '2026-12-11' }) }), false);
  assert.equal(sameOutcome(null, waiting), false);
});

// ------------------------------------------------------------------ texts + stored state

test('order page / task texts: released with indent no. and date, waiting with the reasons; tasks carry the MC marker', () => {
  const ok = mcReleaseLines(state({ indent: indentStep('ISSUED', { indentNo: 'IND-7-2', at: '2026-12-11' }), prod: prod('RELEASED', { cards: ['PC-261212-1', 'PC-261212-2'] }), done: true }));
  assert.equal(ok.indent, 'Indent released IND-7-2 on 11-12-2026');
  assert.equal(ok.prod, 'Production order released (cards PC-261212-1, PC-261212-2)');
  assert.equal(ok.tone, 'ok');
  const wait = mcReleaseLines(state({ prod: prod('WAITING', { reasons: ['PC-261212-3: not validated by Satya'] }) }));
  assert.equal(wait.indent, 'Indent waiting: IND-7-2: Unvalidated: production has confirmed 3 of 10 BOM lines.');
  assert.equal(wait.prod, 'Production order waiting: PC-261212-3: not validated by Satya');
  assert.equal(wait.tone, 'wait');
  const t = indentTaskText(state({}));
  assert.match(t.title, /^MC RC26Y-009 received for NC26Y-00008 – indent not released: IND-7-2: Unvalidated/);
  assert.ok(t.title.length <= 200);
  assert.ok(t.details.includes(mcTaskMarker(11)));
  const p = prodTaskText(state({ prod: prod('WAITING', { reasons: ['PC-1: not validated by Satya'] }) }));
  assert.equal(p.title, 'Validate / release cards of NC26Y-00008 (MC RC26Y-009)');
  assert.ok(p.details.includes('never overridden'));
  assert.equal(mcLabel({ mcNo: null, mcDate: '2026-05-16' }), 'dt 16-05-2026');
  assert.equal(mcLabel({ id: 4, mcNo: null, mcDate: null }), '#4');
});

test('stored state: valid JSON under 4000 characters even with long reasons; read back', () => {
  const long = Array.from({ length: 40 }, (_, i) => `PC-2612${i}: ${'x'.repeat(400)}`);
  const s = state({ prod: prod('WAITING', { reasons: long, held: long, cards: long.map((_, i) => `PC-${i}`) }), indent: indentStep('WAITING', { reasons: long }) });
  const j = stateJson(s);
  assert.ok(j.length < 4000, String(j.length));
  const back = parseState(j)!;
  assert.equal(back.mcId, 11);
  assert.equal(back.prod.status, 'WAITING');
  assert.equal(parseState('not json'), null);
  assert.equal(parseState(null), null);
});

// ------------------------------------------------------------------ wiring: every MC writer calls onMcReceived

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
const body = (file: string, fn: string) => {
  const s = src(file);
  const start = s.search(new RegExp(`(export )?(async )?function ${fn}\\(`));
  assert.ok(start >= 0, `${fn} in ${file}`);
  const next = s.slice(start + 10).search(/\n(export )?(async )?function |\nexport const /);
  return s.slice(start, next < 0 ? undefined : start + 10 + next);
};

test('wiring: each path that records a new MC calls the MC release (mcReceivedLater / mcArrivedLater → onMcReceived)', () => {
  const writers: [string, string, RegExp][] = [
    ['src/modules/orders/server/mfgClearance.ts', 'addOrderMc', /mcReceivedLater\(orderId, ins\[0\]\.id/],
    ['src/modules/orders/server/mfgClearance.ts', 'decideOrderMc', /e\.status === 'TO_CONFIRM'\) \(await import\('\.\/mcRelease'\)\)\.mcReceivedLater\(/],
    ['src/modules/orders/server/mailCheck.ts', 'saveOrderMailStatus', /mcSnapshot\(orderId\)[\s\S]*mcArrivedLater\(orderId, mcBefore/],
    ['src/modules/orderMails/server/files.ts', 'fileThreadAttachments', /recordedMcKeys\(mcNow\)[\s\S]*mcArrivedLater\(orderId, mcBefore/],
    ['src/modules/orderMails/server/index.ts', 'upsertOne', /mcSnapshot\(orderId\)[\s\S]*mcArrivedLater\(orderId, mcBefore/],
    ['src/modules/orders/server/awaitedRevision.ts', 'applyFreshPo', /mcSnapshot\(order\.id\)[\s\S]*mcArrivedLater\(order\.id, mcBefore/],
    ['src/modules/poIntake/server/intake.ts', 'confirmIntake', /mcArrivedLater\(orderId, new Set\(\)/],
    ['src/modules/poIntake/server/intake.ts', 'attachN8nFile', /mcSnapshot\(orderId\)[\s\S]*mcArrivedLater\(orderId, mcBefore/],
    ['src/modules/assistant/server/chat.ts', 'storeAttachment', /mcSnapshot\(order\.id\)[\s\S]*mcArrivedLater\(order\.id, mcBefore/],
  ];
  for (const [file, fn, re] of writers) assert.match(body(file, fn), re, `${fn} (${file})`);
  // Both entry points end in onMcReceived (once per MC); the snapshot is taken before the write.
  const m = 'src/modules/orders/server/mcRelease.ts';
  assert.match(body(m, 'mcArrivedLater'), /saveNewMcs\(orderId, before, by\)\) await onMcReceived\(orderId, id, by/);
  assert.match(body(m, 'mcReceivedLater'), /onMcReceived\(orderId, mcId, by/);
  assert.match(body(m, 'onMcReceived'), /shouldRun\(prev, mode\)/);
  // The issue and the release go through the existing gates only – never an override.
  const ind = body(m, 'indentStepRun');
  assert.match(ind, /gateBlockers\(orderId, target\.id\)/);
  assert.match(ind, /checkIndentGate\(target\.id, '', MC_RULE_USER\)/);
  assert.match(ind, /issueIndent\(target\.id, MC_RULE_USER, \{ skipPlan: true \}\)/);
  assert.match(ind, /generateIndentStockFirst\(/);
  assert.doesNotMatch(ind, /override: ['"`][^'"`]/);
  assert.match(body(m, 'prodStepRun'), /planMetFromStock\(/);
  // The old MCs of the backfill never start it.
  assert.doesNotMatch(src('src/modules/maintenance/server/jobMcBackfill.ts'), /mcRelease|onMcReceived/);
});

test('wiring: re-tried when a blocker clears (lines approved, BOM ✓ Correct, Generate, card validated, hourly job)', () => {
  assert.match(body('src/modules/drawingmap/server/validation.ts', 'acceptLines'), /retryMcReleaseLater\(\{ orderIds: \[orderId\]/);
  assert.match(body('src/app/actions/bom.ts', 'confirmBomAction'), /retryMcReleaseLater\(\{ bomUploadId: r\.id/);
  assert.match(body('src/app/actions/rm.ts', 'generateIndentAction'), /retryMcReleaseLater\(\{ orderIds: \[id\]/);
  assert.match(body('src/app/actions/dailyPlan.ts', 'validateCardAction'), /retryMcReleaseLater\(\{ cardId: id/);
  assert.match(src('src/modules/scheduler/server/jobs.ts'), /'indent-auto-approve': async \(\) => \{[\s\S]*retryMcRelease\(/);
  assert.match(body('src/modules/orders/server/mcRelease.ts', 'retryMcRelease'), /mode: 'RETRY'/);
});
