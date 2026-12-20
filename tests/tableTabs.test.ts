import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { planTableTabs, type ElLike } from '../src/lib/ui/tableTabs';

const el = (tagName: string, parent: ElLike | null, text = '', hasTable = false): ElLike & { kids: ElLike[] } => {
  const e = { tagName, parentElement: parent, previousElementSibling: null as ElLike | null, textContent: text, kids: [] as ElLike[], querySelector: (s: string) => (hasTable && /table/.test(s) ? {} : null) };
  if (parent) {
    const p = parent as ElLike & { kids: ElLike[] };
    e.previousElementSibling = p.kids[p.kids.length - 1] ?? null;
    p.kids.push(e);
  }
  return e;
};

describe('rule 279 – two tables on a page become tabs', () => {
  it('groups each table block with the heading just before it', () => {
    const main = el('MAIN', null);
    const tiles = el('DIV', main, 'tiles', false);
    const h1 = el('H2', main, 'Receipts');
    const b1 = el('DIV', main, '', true);
    const t1 = el('TABLE', b1);
    const h2 = el('H2', main, 'Payments');
    const b2 = el('DIV', main, '', true);
    const t2 = el('TABLE', b2);
    const p = planTableTabs([t1, t2])!;
    assert.equal(p.container, main);
    assert.deepEqual(p.groups, [[h1, b1], [h2, b2]]);
    assert.ok(!p.groups.flat().includes(tiles));
  });
  it('one table = nothing to do; too many blocks = left alone', () => {
    const main = el('MAIN', null);
    const b = el('DIV', main, '', true);
    assert.equal(planTableTabs([el('TABLE', b)]), null);
    const many = Array.from({ length: 13 }, () => el('TABLE', el('DIV', main, '', true)));
    assert.equal(planTableTabs(many), null);
  });
});
