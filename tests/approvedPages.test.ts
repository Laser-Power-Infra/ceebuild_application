import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Puja 21-12-2026: "koi duplicate page mere approval k bina ni bnana"; a page with several tables shows them as
 * sub-tabs inside the page – no new page and no new table screen. Every page.tsx must be on the approved list
 * (tests/fixtures/approved-pages.txt). A new page is added to the list ONLY with Puja's written approval (note it in
 * CHANGELOG.md); otherwise put it as a sub-tab (?tab=) of the existing page.
 */
const root = join(__dirname, '..', 'src', 'app');
const pages = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return pages(p);
    return f === 'page.tsx' ? [relative(root, dir).split('\\').join('/')] : [];
  });

test('no new page without Puja\'s approval – use a sub-tab inside the existing page', () => {
  const approved = new Set(readFileSync(join(__dirname, 'fixtures', 'approved-pages.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l, i, a) => l !== '' || i === 0 && a.length > 0));
  const extra = pages(root).filter((p) => !approved.has(p));
  assert.deepEqual(extra, [], `New page(s) not approved by Puja: ${extra.join(', ')} – make it a sub-tab of the existing page, or get her approval first`);
});
