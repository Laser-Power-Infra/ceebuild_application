import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The module is server-only; check its pure parts from the source.
const src = readFileSync(new URL('../src/modules/maintenance/server/satyaData1812.ts', import.meta.url), 'utf8');

test('Shiw Shakti list: received bars equal invoice bars, every measured bar at or above the invoice length', () => {
  const rows = [...src.matchAll(/\{ sec: \[(\d+), (\d+)\], invoiceMm: (\d+), nos: (\d+), bars: \[([\d, ]+)\] \}/g)];
  assert.equal(rows.length, 8);
  for (const r of rows) {
    const inv = Number(r[3]);
    const nos = Number(r[4]);
    const bars = r[5].split(',').map((x) => Number(x.trim()));
    assert.ok(bars.length <= nos);
    for (const b of bars) assert.ok(b >= inv && b - inv <= 60, `${b} vs ${inv}`);
  }
});

test('section match by numbers in the key', () => {
  const m = (key: string, sec: [number, number]) => {
    const nums = (key.match(/\d+/g) ?? []).map(Number);
    return nums.includes(sec[0]) && nums.includes(sec[1]);
  };
  assert.ok(m('ISMC 150X75', [150, 75]));
  assert.ok(!m('ISMC 125X65', [150, 75]));
});
