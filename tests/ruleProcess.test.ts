import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES, RULE_PAGES } from '../src/lib/ui/rules';
import { PROCESSES, PROCESS_OF, RULE_LINKS, receives } from '../src/lib/ui/ruleProcess';

// Rule book by process (Puja 23-12-2026).
test('every rule page belongs to exactly one process, so every rule is on the process page', () => {
  const named = PROCESSES.flatMap((p) => p.pages);
  assert.deepEqual(named.filter((x, i) => named.indexOf(x) !== i), [], 'page in two processes');
  assert.deepEqual(RULE_PAGES.map((g) => g[1]).filter((t) => !named.includes(t)), [], 'rule page without a process – add it in ruleProcess.ts');
  assert.deepEqual(named.filter((t) => !RULE_PAGES.some((g) => g[1] === t)), [], 'process names a page that is not in RULE_PAGES');
  for (const [n] of RULES) assert.ok(PROCESS_OF.has(n), `rule ${n} has no process`);
});

test('processes are interlinked: every hand-over goes to a process, none stands alone', () => {
  const ids = new Set(PROCESSES.map((p) => p.id));
  for (const p of PROCESSES) {
    assert.ok(p.gives.length, `${p.id} hands nothing over`);
    for (const g of p.gives) assert.ok(ids.has(g.to) && g.to !== p.id, `${p.id} -> ${g.to}`);
    if (!['enquiry', 'masters'].includes(p.id)) assert.ok(receives(p.id).length, `${p.id} receives nothing`);
  }
});

test('rule links work both ways and only name listed rules', () => {
  assert.ok(RULE_LINKS.size > 20);
  for (const [n, ks] of RULE_LINKS) for (const k of ks) {
    assert.ok(RULES.some((r) => r[0] === k), `R${n} links R${k}, not listed`);
    assert.ok(RULE_LINKS.get(k)!.includes(n), `R${k} does not link back to R${n}`);
  }
});
