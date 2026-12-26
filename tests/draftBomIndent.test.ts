import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRAFT_BOM_INDENT_NOTE, DRAFT_BOM_INDENT_REFUSAL, draftBomRemarks, isDraftBomIndent, remakeOnValidation, type RemakeDraft } from '../src/lib/drawingCapture/autoRead';
import { decideIndentAllOpen, GENERATING_ACTIONS, indentNowText, type IndentAllOpenOrderIn } from '../src/lib/rm/indentAllOpen';
import { CLOSED_STATUSES } from '../src/modules/orders/columns';

// Puja 11-12-2026 "Draft indent from draft BOM": the draft indent is also made from a DRAFT BOM – marked, never issued,
// made again from the BOM once it is ✓ Correct (rule 224 note, rule 242 guard / hook).

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const dr = (o: Partial<RemakeDraft> & { id: number }): RemakeDraft => ({ indentNo: `IND-7-${o.id}`, bomUploadId: 30, strategy: 'MIXED', bomDraft: true, autoRead: false, ...o });

describe('the flag: planned on a draft BOM', () => {
  it('keyed on the BOM the draft was planned on (bomDraft) – also BOM_BACKFILL_0612 drafts; never a ✓ Correct one', () => {
    assert.ok(isDraftBomIndent({ bomDraft: true }));
    assert.ok(isDraftBomIndent({ backfill: true, job: 'BOM_BACKFILL_0612', bomStatus: 'Draft – not validated (backward mapping)' }));
    assert.ok(!isDraftBomIndent({ confirmed: true, autoRead: true }));
    assert.ok(!isDraftBomIndent({ bomStatus: 'CORRECT' }));
    assert.ok(!isDraftBomIndent(null) && !isDraftBomIndent('bomDraft'));
  });
  it('note in the remarks once, before the caller’s remarks; refusal names the indent', () => {
    assert.equal(DRAFT_BOM_INDENT_NOTE, 'BOM not validated – draft indent from the draft BOM, not issuable');
    assert.equal(draftBomRemarks('INDENT_ALL_OPEN_1112 run', true), `${DRAFT_BOM_INDENT_NOTE} · INDENT_ALL_OPEN_1112 run`);
    assert.equal(draftBomRemarks('', true), DRAFT_BOM_INDENT_NOTE);
    assert.equal(draftBomRemarks(`${DRAFT_BOM_INDENT_NOTE} · x`, true), `${DRAFT_BOM_INDENT_NOTE} · x`);
    assert.equal(draftBomRemarks('hand remark', false), 'hand remark');
    assert.equal(draftBomRemarks('  ', false), null);
    assert.match(DRAFT_BOM_INDENT_REFUSAL('IND-7-2'), /IND-7-2 was planned on a DRAFT BOM.*never issued.*made again/);
  });
});

describe('re-made on validation (remakeOnValidation)', () => {
  const base = { bomStatus: 'CORRECT', uploadId: 30, issuedPrimary: null as string | null };
  it('BOM ✓ Correct + draft planned on the draft BOM → made again, the old draft(s) cancelled, its plan kept', () => {
    const d = remakeOnValidation({ ...base, drafts: [dr({ id: 2, strategy: 'STANDARD', autoRead: true }), dr({ id: 1, bomUploadId: 29 })] });
    assert.equal(d.action, 'REMAKE');
    assert.deepEqual(d.stale.map((s) => s.indentNo), ['IND-7-2', 'IND-7-1']);
    assert.ok(d.action === 'REMAKE' && d.strategy === 'STANDARD' && d.autoRead);
  });
  it('fires for drafts made by INDENT_ALL_OPEN_1112 / the RM Indent tab (not only the read on arrival)', () => {
    const d = remakeOnValidation({ ...base, drafts: [dr({ id: 4, autoRead: false })] });
    assert.ok(d.action === 'REMAKE' && !d.autoRead);
  });
  it('a draft already made from the ✓ Correct BOM → the stale ones are only cancelled', () => {
    const d = remakeOnValidation({ ...base, drafts: [dr({ id: 5, bomDraft: false }), dr({ id: 3 })] });
    assert.equal(d.action, 'CANCEL_ONLY');
    assert.ok(d.action === 'CANCEL_ONLY' && d.by === 'IND-7-5');
    assert.deepEqual(d.stale.map((s) => s.id), [3]);
  });
  it('BOM still a draft, an issued primary, or no draft-BOM draft → nothing changes', () => {
    assert.equal(remakeOnValidation({ ...base, bomStatus: 'DRAFT', drafts: [dr({ id: 2 })] }).action, 'SKIP');
    const issued = remakeOnValidation({ ...base, issuedPrimary: 'IND-7-1', drafts: [dr({ id: 2 })] });
    assert.equal(issued.action, 'SKIP');
    assert.match(issued.why, /IND-7-1 is issued – never changed/);
    assert.equal(remakeOnValidation({ ...base, drafts: [dr({ id: 2, bomDraft: false })] }).action, 'SKIP');
    // A hand-made draft from an older ✓ Correct BOM is not "fresh": the stale draft is made again.
    assert.equal(remakeOnValidation({ ...base, drafts: [dr({ id: 6 }), dr({ id: 5, bomDraft: false, bomUploadId: 20 })] }).action, 'REMAKE');
  });
});

describe('INDENT_ALL_OPEN_1112 selection', () => {
  const order = (o: Partial<IndentAllOpenOrderIn> = {}): IndentAllOpenOrderIn => ({ id: 7, poNumber: 'OZ26D08-001', cancelStatus: null, status: 'BOM correct', replacedByPo: null, bomState: 'DRAFT', primaries: [], ...o });
  const decide = (o: IndentAllOpenOrderIn, refresh = false) => decideIndentAllOpen(o, { refresh, draftEdits: [] }, CLOSED_STATUSES);
  it('draft BOM, no primary indent → "Generate (draft BOM)" (was "Would not generate")', () => {
    const d = decide(order());
    assert.equal(d.action, 'GENERATE_DRAFT_BOM');
    assert.match(d.why, /BOM not validated – draft indent from the draft BOM, not issuable/);
    assert.ok(GENERATING_ACTIONS.includes(d.action));
    assert.equal(decide(order({ bomState: 'CORRECT' })).action, 'GENERATE');
  });
  it('draft planned on the draft BOM, BOM ✓ Correct now → made again, refresh or not', () => {
    const p = [{ id: 3, indentNo: 'IND-7-3', status: 'DRAFT', lines: 5, bomDraft: true }];
    for (const refresh of [false, true]) {
      const d = decide(order({ bomState: 'CORRECT', primaries: p }), refresh);
      assert.equal(d.action, 'REMAKE_VALIDATED');
      assert.equal(d.indent?.indentNo, 'IND-7-3');
    }
    assert.ok(GENERATING_ACTIONS.includes('REMAKE_VALIDATED'));
  });
  it('draft planned on the draft BOM, BOM still a draft → listed "not issuable"; refresh plans on the draft BOM', () => {
    const p = [{ id: 3, indentNo: 'IND-7-3', status: 'DRAFT', lines: 5, bomDraft: true }];
    const k = decide(order({ primaries: p }));
    assert.equal(k.action, 'KEEP_DRAFT');
    assert.match(k.why, /planned on the draft BOM, not issuable/);
    assert.match(decide(order({ primaries: p }), true).why, /from the draft BOM \(not issuable\)/);
    assert.equal(indentNowText(p), 'Draft IND-7-3 (5 lines, draft BOM – not issuable)');
  });
  it('an issued primary is never touched', () => {
    assert.equal(decide(order({ bomState: 'CORRECT', primaries: [{ id: 1, indentNo: 'IND-7-1', status: 'ISSUED', lines: 9 }, { id: 3, indentNo: 'IND-7-3', status: 'DRAFT', lines: 5, bomDraft: true }] })).action, 'KEEP_ISSUED');
  });
});

describe('wiring: one flag, one guard, one re-make', () => {
  it('the flag comes from the BOM the draft is planned on, not from the caller', () => {
    assert.match(src('src/modules/rm/server/common.ts'), /bomDraft: upload\.status !== 'CORRECT'/);
    const ind = src('src/modules/rm/server/indents.ts');
    assert.match(ind, /input\.bomDraft \? \{ bomDraft: true \}/);
    assert.doesNotMatch(ind, /opts\.draftBom \? \{ bomDraft: true \}/);
    assert.match(ind, /draftBomRemarks\(String\(remarks \?\? ''\), !!input\.bomDraft\)/);
  });
  it('Issue refuses it (existing rule-242 guard, before any stock moves)', () => {
    const ind = src('src/modules/rm/server/indents.ts');
    const g = ind.indexOf('if (isDraftBomIndent(pre.settings)) throw new UserError(DRAFT_BOM_INDENT_REFUSAL(pre.indentNo))');
    assert.ok(g > 0 && g < ind.indexOf('allocateOnIssue(id, user)'));
  });
  it('RM Indent tab Generate + its preview are refused on a draft BOM (Puja 26-12-2026: no draft indent)', () => {
    const a = src('src/app/actions/rm.ts');
    assert.match(a, /generateIndentStockFirst\(id, strategy, remarks, user\)/);
    assert.match(a, /stockFirstPreview\(toId\(orderId, 'order'\), strategy, await getSessionUser\(\)\)/);
    assert.match(src('src/modules/drawingCapture/server/autoRead.ts'), /if \(latest\.status !== 'CORRECT'\) return \{ indentNo: null/);
    const ui = src('src/modules/rm/ui/IndentTab.tsx');
    assert.match(ui, /preview\?\.bomDraft/);
    assert.match(ui, /ind\.plannedOnDraftBom/);
    assert.match(src('src/modules/rm/server/stockFirst.ts'), /bomDraft: onDraft && !!opts\.draftBom/);
  });
  it('✓ Correct BOM → afterBomValidated makes the draft again (before the stock re-match); the PO indent job opts out', () => {
    const m = src('src/modules/bom/server/mutations.ts');
    assert.match(m, /afterBomValidated\(done\.orderId, done\.id, user, \{ remakeDraftIndent: opts\.remakeDraftIndent !== false \}\)/);
    const v = src('src/modules/satya/server/bomValidatedRematch.ts');
    const remake = v.indexOf('remakeDraftBomIndents(orderId, user');
    assert.ok(remake > 0 && remake < v.indexOf('runStockToIndents('));
    const job = src('src/modules/poIntake/server/job.ts');
    assert.match(job, /confirmBom\(latest\.id, '', user, \{ remakeDraftIndent: false \}\)/);
    assert.match(job, /cancelReplacedDrafts\(stale, ind\.indentNo/);
    assert.match(src('src/modules/drawingCapture/server/autoRead.ts'), /cancelReplacedDrafts\(\[draft\], x\.indent\.indentNo/);
  });
  it('INDENT_ALL_OPEN_1112 generates from the draft BOM and re-makes with the hook’s function', () => {
    const j = src('src/modules/maintenance/server/jobIndentAllOpen1112.ts');
    assert.match(j, /draftBom: bomState === 'DRAFT' && \(dec\.action === 'GENERATE_DRAFT_BOM' \|\| dec\.action === 'REFRESH_DRAFT'\)/);
    assert.match(j, /stockFirstDryRun\(orderId, strategy, au, how\.draftBom \? \{ draftBom: true \} : \{\}\)/);
    assert.match(j, /remakeDraftBomIndents\(orderId, au, \{ why: L\.INDENT_ALL_OPEN_JOB, afterGenerate: false \}\)/);
    assert.match(j, /n\('GENERATE_DRAFT_BOM'\)/);
    assert.match(j, /drafts the run cancelled/);
  });
  it('rule book 224 note', () => {
    assert.match(src('src/lib/ui/rules.ts'), /Draft indent also from a draft BOM, not issuable – Puja 11-12-2026/);
  });
});
