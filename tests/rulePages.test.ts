import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RULES, RULE_PAGES } from '../src/lib/ui/rules';
import { RAIL_SECTIONS } from '../src/lib/ui/hubNav';

// Rule book by page (21-12-2026): every rule is tagged to exactly one page of an existing menu head, and every page
// link is an approved page.

test('every rule sits on exactly one page', () => {
  const tagged = RULE_PAGES.flatMap((g) => g[3]);
  assert.deepEqual(tagged.filter((n, i) => tagged.indexOf(n) !== i), [], 'rule tagged twice');
  assert.deepEqual(RULES.map((r) => r[0]).filter((n) => !tagged.includes(n)), [], 'rule without a page – add it to RULE_PAGES');
  assert.deepEqual(tagged.filter((n) => !RULES.some((r) => r[0] === n)), [], 'RULE_PAGES names a rule that is not in the rule book');
});

test('rule pages use the menu heads and approved pages', () => {
  const heads = new Set(['all', ...RAIL_SECTIONS.map((s) => s.key)]);
  const approved = new Set(readFileSync(join(__dirname, 'fixtures', 'approved-pages.txt'), 'utf8').split('\n').map((l) => '/' + l.trim().split('/').filter((s) => !s.startsWith('(')).join('/')));
  for (const [head, page, href] of RULE_PAGES) {
    assert.ok(heads.has(head), `${page}: unknown head ${head}`);
    if (href) assert.ok(approved.has(href.split(/[?#]/)[0]), `${page}: ${href} is not a page`);
  }
});

// Main rules only (21-12-2026): the Rule book lists the main rules; built screens, one-time jobs and case detail are
// RULE_IN_CODE. Guards so that no link and no pending work is lost.
import { readdirSync, statSync } from 'node:fs';
import { MERGED_INTO, RULE_IN_CODE } from '../src/lib/ui/rules';

test('"in code" rules are built, and a detail points to a main rule', () => {
  for (const [k, why] of Object.entries(RULE_IN_CODE)) {
    const r = RULES.find((x) => x[0] === +k);
    assert.ok(r, `RULE_IN_CODE names rule ${k}, not in the rule book`);
    assert.ok(r[2] === 'Done' || r[2] === 'Built', `rule ${k} is ${r[2]} – still work to do, keep it a main rule`);
    if (typeof why === 'number') assert.ok(RULES.some((x) => x[0] === why) && !(why in RULE_IN_CODE), `rule ${k}: detail of R${why}, which is not a main rule`);
  }
});

test('a merged number points to a rule that is listed, never to another merged number', () => {
  for (const [old, to] of Object.entries(MERGED_INTO)) {
    assert.ok(!RULES.some((r) => r[0] === +old), `merged rule ${old} is still listed`);
    assert.ok(RULES.some((r) => r[0] === to), `rule ${old} merged into ${to}, which is not listed`);
  }
});

test('every R-tag on a screen opens a main rule', () => {
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []; });
  const tags = new Set(files(join(__dirname, '..', 'src')).flatMap((p) => [...readFileSync(p, 'utf8').matchAll(/RuleTag n=\{(\d+)\}/g)].map((m) => +m[1])));
  assert.ok(tags.size > 0);
  for (const n of tags) {
    const to = MERGED_INTO[n] ?? n;
    assert.ok(RULES.some((r) => r[0] === to) && !(to in RULE_IN_CODE), `R${n} is tagged on a screen but is not a main rule`);
  }
});
