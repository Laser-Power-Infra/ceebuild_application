import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, parsePieceList, parseRemnant, splitByBalance, type OldStockLine } from '../src/lib/planning/oldStockCutLoad';

const base: OldStockLine = { stock_line: 20, section: 'ISA 50x50x6', stock_length_mm: 6000, order: 'Lanarsy', item: '', piece_length_mm: 0, bars_used: 1, pieces: 0, weight_kg: null, remnant: null, status: 'DONE' };

test('remnant: store, scrap, none', () => {
  assert.deepEqual(parseRemnant('rem ~397 mm/bar → store'), { offcutMm: 397, scrapMm: null, text: 'rem ~397 mm/bar → store' });
  assert.equal(parseRemnant('rem 100 mm = scrap').scrapMm, 100);
  assert.equal(parseRemnant('62 mm scrap').scrapMm, 62);
  assert.equal(parseRemnant('rem 21 mm').scrapMm, 21);
  assert.equal(parseRemnant('none').offcutMm, null);
  assert.equal(parseRemnant(null).scrapMm, null);
  // kg wording is not a length: left for the report
  assert.equal(parseRemnant('≈8 kg scrap, 8 kg back').scrapMm, null);
});

test('piece list with prefixes and a note in brackets', () => {
  const r = parsePieceList('AKS 2372×1, UPCL-Laser 1780×1, Lanarsy 1737×1', ['UPCL-AKS', 'UPCL-Laser', 'Lanarsy']);
  assert.deepEqual(r.groups.map((g) => [g.order, g.lengthMm, g.pieces]), [['UPCL-AKS', 2372, 1], ['UPCL-Laser', 1780, 1], ['Lanarsy', 1737, 1]]);
  const n = parsePieceList('2296×7, 1940×7, 1737×7 (+ 1737×33 from AKS/UPCL bars)', ['Lanarsy']);
  assert.deepEqual(n.groups.map((g) => g.pieces), [7, 7, 7]);
  assert.equal(n.bad.length, 0);
});

test('line: single order, numbers', () => {
  const p = parseLine({ ...base, section: 'ISMC 100x50', order: 'Lanarsy', piece_length_mm: 1300, pieces: 37, bars_used: 37 }, 0);
  assert.equal(p.problem, null);
  assert.equal(p.sectionKey?.startsWith('ISMC'), true);
  assert.deepEqual(p.groups.map((g) => [g.orders, g.lengthMm, g.pieces]), [[['Lanarsy'], 1300, 37]]);
});

test('line: two orders with one length = split later', () => {
  const p = parseLine({ ...base, section: 'ISMC 100x50', order: 'UPCL-AKS + UPCL-Laser', piece_length_mm: 2200, pieces: 12 }, 0);
  assert.deepEqual(p.groups[0].orders, ['UPCL-AKS', 'UPCL-Laser']);
});

test('line: same order and length merged', () => {
  const p = parseLine({ ...base, order: 'UPCL-AKS', piece_length_mm: '2372 / 1780', pieces: 'AKS 2372×2, AKS 1780×4' }, 0);
  assert.deepEqual(p.groups.map((g) => [g.orders[0], g.lengthMm, g.pieces]), [['UPCL-AKS', 2372, 2], ['UPCL-AKS', 1780, 4]]);
});

test('line: lengths not given is a problem, never guessed', () => {
  const p = parseLine({ ...base, section: 'ISA 75x75x6', order: 'LCC', piece_length_mm: '150–350', pieces: 120 }, 0);
  assert.match(p.problem ?? '', /not given/);
  assert.equal(p.groups.length, 0);
});

test('split by BOM balance', () => {
  assert.deepEqual(splitByBalance(12, [8, 10]), [8, 4]);
  assert.deepEqual(splitByBalance(12, [0, 5]), [0, 12]);
  assert.deepEqual(splitByBalance(5, [10, 10]), [5, 0]);
});
