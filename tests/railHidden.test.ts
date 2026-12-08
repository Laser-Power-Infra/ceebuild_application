import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SUB_NAV, PAGE_TABS } from '../src/lib/ui/hubNav';
import { hiddenModules, isHrefHidden } from '../src/lib/moduleVisibility';

// Backlog 3.2 (09-12-2026): Traceability and Audit trail are left-panel links and must not answer 404.
// Other left-panel links still on the spec-only HIDE list are listed here so a new one is noticed.
const KNOWN_HIDDEN_RAIL_LINKS = ['/admin/legacy', '/finance/tally-coverage', '/growth/pricing', '/growth/tenders'];

test('left-panel links: Traceability and Audit trail open (not hidden by the spec-only view)', () => {
  const rules = hiddenModules({});
  const hrefs: string[] = [];
  for (const nodes of Object.values(SUB_NAV)) {
    for (const n of nodes ?? []) {
      if (n.href) hrefs.push(n.href);
      for (const k of [...(n.kids ?? []), ...(n.tabs ?? [])]) if (k.href) hrefs.push(k.href);
    }
  }
  for (const tabs of Object.values(PAGE_TABS)) for (const t of tabs) if (t.href) hrefs.push(t.href);
  assert.ok(hrefs.includes('/stores/traceability'));
  assert.ok(hrefs.includes('/admin/audit'));
  assert.equal(isHrefHidden('/stores/traceability', rules), false);
  assert.equal(isHrefHidden('/stores/traceability?tab=take', rules), false);
  assert.equal(isHrefHidden('/admin/audit?view=locks', rules), false);
  const hidden = [...new Set(hrefs.filter((h) => isHrefHidden(h, rules)).map((h) => h.split(/[?#]/)[0]))].sort();
  assert.deepEqual(hidden, KNOWN_HIDDEN_RAIL_LINKS);
});
