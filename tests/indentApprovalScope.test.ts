import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canApproveLine, draftToApprove, isLineToApprove, type ScopeIndent } from '../src/lib/drawingmap/approvalScope';

// Puja 11-12-2026 (rule 230): drafts (indents not issued) must not appear in "Indent lines to approve". The issue needs
// every line approved, so a draft's lines are approved on its order's RM Indent tab; the approve page lists issued
// indents only, where nothing is left to approve (an issued indent is never changed).

const ind = (id: number, kind: string, status: string, bomUploadId: number | null = 10): ScopeIndent & { indentNo: string } => ({ id, kind, status, bomUploadId, indentNo: `IND-1-${id}` });

test('order tab: the latest draft primary indent is the one approved', () => {
  const list = [ind(1, 'PRIMARY', 'CANCELLED'), ind(2, 'PRIMARY', 'DRAFT'), ind(3, 'PRIMARY', 'DRAFT'), ind(4, 'SUPPLEMENTARY', 'DRAFT')];
  assert.equal(draftToApprove(list)?.indentNo, 'IND-1-3');
});

test('order tab: supplementary / cancelled / legacy indents are never approved line by line', () => {
  assert.equal(draftToApprove([ind(4, 'SUPPLEMENTARY', 'DRAFT')]), null);
  assert.equal(draftToApprove([ind(1, 'PRIMARY', 'CANCELLED'), ind(2, 'PRIMARY', 'LEGACY')]), null);
  assert.equal(draftToApprove([]), null);
});

test('order tab: no lines when a primary is already issued on the same BOM, or the order is cancelled', () => {
  assert.equal(draftToApprove([ind(1, 'PRIMARY', 'ISSUED', 10), ind(2, 'PRIMARY', 'DRAFT', 10)]), null);
  // A new BOM after the issue: the new draft (on the new BOM) is approved.
  assert.equal(draftToApprove([ind(1, 'PRIMARY', 'ISSUED', 10), ind(2, 'PRIMARY', 'DRAFT', 11)])?.id, 2);
  assert.equal(draftToApprove([ind(2, 'PRIMARY', 'DRAFT')], { cancelled: true }), null);
});

test('a line is approved only on a draft primary while pending / re-check – never on an issued indent', () => {
  const draft = { kind: 'PRIMARY', status: 'DRAFT' };
  assert.ok(canApproveLine(draft, 'PENDING'));
  assert.ok(canApproveLine(draft, 'RECHECK'));
  assert.ok(!canApproveLine(draft, 'ACCEPTED'));
  assert.ok(!canApproveLine(draft, 'CORRECTED'));
  // "Indent lines to approve" = issued indents only: an issued indent is never changed, so it has no line to approve.
  for (const s of ['PENDING', 'RECHECK']) {
    assert.ok(!canApproveLine({ kind: 'PRIMARY', status: 'ISSUED' }, s));
    assert.ok(!canApproveLine({ kind: 'PRIMARY', status: 'LEGACY' }, s));
    assert.ok(!canApproveLine({ kind: 'SUPPLEMENTARY', status: 'DRAFT' }, s));
  }
  assert.ok(isLineToApprove('PENDING') && isLineToApprove('RECHECK') && !isLineToApprove('ACCEPTED'));
});

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

test('wiring: no draft on the approve pages; drafts approved on the order RM Indent tab', () => {
  // The approve page and the Factory "Approve" tab no longer read the cross-order draft queue.
  for (const p of ['src/app/(ops)/planning/indent/approve/page.tsx', 'src/app/(ops)/receive/page.tsx']) {
    const s = src(p);
    assert.ok(!/approvalQueue\(|<ApprovalQueue\b/.test(s), `${p} still lists draft lines`);
    assert.ok(s.includes('ApprovePageNote'), p);
  }
  const v = src('src/modules/drawingmap/server/validation.ts');
  assert.ok(!/export async function approvalQueue\(/.test(v), 'cross-order draft queue removed');
  assert.ok(/export async function orderApprovalLines\(orderId: number\)/.test(v));
  assert.ok(v.includes('draftToApprove(') && v.includes('canApproveLine('));
  // The tab: "Validate lines" opens the tab's own Lines to approve (same Accept / Fix line / auto-approve).
  const tab = src('src/modules/rm/ui/IndentTab.tsx');
  assert.ok(!tab.includes('/planning/indent/approve'));
  assert.ok(tab.includes('<DraftLinesToApprove') && tab.includes('VALIDATE_LINES_ID'));
  const card = src('src/modules/drawingmap/ui/DraftLinesToApprove.tsx');
  assert.ok(card.includes("can(role, 'indent.approve')") && card.includes('<ApprovalQueue') && card.includes('orderApprovalLinesAction'));
  const actions = src('src/app/actions/drawingmap.ts');
  const acc = actions.slice(actions.indexOf('export async function acceptQueueLinesAction('));
  assert.ok(/roles: rolesWith\('indent\.approve'\)/.test(acc.slice(0, acc.indexOf('\n}\n'))), 'accept keeps indent.approve');
  // Links that sent drafts to the old queue now open the order's tab.
  for (const p of ['src/app/(ops)/plan/page.tsx', 'src/app/(ops)/my-tasks/page.tsx']) assert.ok(!src(p).includes("'/receive?home=indent'") && !src(p).includes('"/receive?home=indent"'), p);
  assert.ok(src('src/modules/satya/server/access.ts').includes('?tab=indent#validate-lines'));
});
