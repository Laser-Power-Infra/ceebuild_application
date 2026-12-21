import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Prints carry only the Ceebuild logo (rule book R23, Puja): the app has one logo
// file, and every page / PDF that shows a logo uses it – never a client's or a group company's logo.
const root = join(__dirname, '..');
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []; });

test('the only logo in the app is the Ceebuild logo', () => {
  assert.deepEqual(readdirSync(join(root, 'public')).filter((f) => /logo/i.test(f)), ['ceebuild-logo.png']);
  const used = new Set(files(join(root, 'src')).flatMap((p) => readFileSync(p, 'utf8').match(/[\w-]*logo[\w-]*\.(png|svg|jpe?g|webp)/gi) ?? []));
  assert.deepEqual([...used], ['ceebuild-logo.png']);
});
