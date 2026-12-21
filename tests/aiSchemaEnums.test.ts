import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { TOLERANCE_SCHEMA } from '../src/lib/planning/toleranceRead';

// Gemini refuses a whole request whose response schema has an empty enum value (400 "enum[2]: cannot be empty",
// drawing_tolerance_read 21-12-2026). No AI schema may list '' as an allowed value.
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

test('no response-schema enum in src lists an empty string', () => {
  const bad: string[] = [];
  for (const file of walk('src')) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (/enum:\s*\[[^\]]*(''|"")[^\]]*\]/.test(l)) bad.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('tolerance schema: "not stated" is NONE', () => {
  const enums: string[][] = [];
  const visit = (n: unknown) => {
    if (n && typeof n === 'object') {
      const o = n as Record<string, unknown>;
      if (Array.isArray(o.enum)) enums.push(o.enum as string[]);
      Object.values(o).forEach(visit);
    }
  };
  visit(TOLERANCE_SCHEMA);
  assert.ok(enums.length >= 5);
  for (const e of enums) {
    assert.ok(!e.includes(''), JSON.stringify(e));
    assert.ok(e.includes('NONE'), JSON.stringify(e));
  }
});
