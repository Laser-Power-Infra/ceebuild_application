import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  itemBomSaleItems,
  libraryTerm,
  matchSaleItem,
  phraseIn,
  saleItemMail,
  saleItemOfRaw,
  saleItemsInBom,
  tagSalePieces,
  SALE_ITEM_RAW_KEY,
  SALE_ITEM_WT_KEY,
  type SaleItemRules,
} from '../src/lib/bom/saleItems';
import { checkPieces, isBoughtOut, isNotFabricated } from '../src/lib/bom/checks';
import { c1Scope } from '../src/lib/bomCheck/rules';
import type { BomIn, BomLineIn, DocketCheckInput, ItemIn } from '../src/lib/bomCheck/types';

// Rules as seeded by migration 20261214180000 + the four flagged library rows (Puja 09-12-2026).
const rules: SaleItemRules = {
  categories: [
    { code: 'GI_PIPE', label: 'GI pipe', terms: ['GI PIPE'], unit: 'NOS' },
    { code: 'STAY_SET', label: 'Stay set', terms: ['STAY SET'], unit: 'SET' },
    { code: 'DANGER_BOARD', label: 'Danger board / plate', terms: ['DANGER BOARD', 'DANGER PLATE'], unit: 'NOS' },
    { code: 'EARTHING_COIL', label: 'Earthing coil', terms: ['EARTHING COIL', 'COIL EARTH'], unit: 'NOS' },
  ],
  library: [
    { drawingNo: 'CCPL/ES/01', itemType: 'Stay Set', unit: 'SET' },
    { drawingNo: 'CB/2025/COIL-ER-24', itemType: 'Earthing Coil', unit: 'NOS' },
    { drawingNo: 'CCPL/EP/01', itemType: 'GI Pipe Earthing', unit: 'NOS' },
    { drawingNo: 'CB/2025/GI-PIP-ER-40x3M-24', itemType: 'GI Pipe Earthing', unit: 'NOS' },
  ],
  maxLenMm: 6000,
};
const none: SaleItemRules = { categories: [], library: [], maxLenMm: null };

test('phrase match: words in order, "G.I." = GI, plurals and longer forms, no partial short words', () => {
  assert.equal(phraseIn('G.I. Pipe 40 mm dia x 3 m', 'GI PIPE'), true);
  assert.equal(phraseIn('GI-PIPE earthing', 'GI PIPE'), true);
  assert.equal(phraseIn('Danger plates (enamel)', 'DANGER PLATE'), true);
  assert.equal(phraseIn('Coil earthing 8 SWG', 'COIL EARTH'), true);
  assert.equal(phraseIn('Girder pipe', 'GI PIPE'), false);
  assert.equal(phraseIn('Pipe GI', 'GI PIPE'), false);
  assert.equal(phraseIn('Stay clamp', 'STAY SET'), false);
  assert.equal(phraseIn('Stay rod set', 'STAY SET'), true); // one word between is allowed
});

test('library item type gives its match phrase (no fixed keyword list)', () => {
  assert.equal(libraryTerm('GI Pipe Earthing 40 mm x 3 m'), 'GI PIPE EARTHING');
  assert.equal(libraryTerm('Stay set for LT line'), 'STAY SET LT');
  assert.equal(libraryTerm('123'), null);
});

test('matcher: library drawing no. (normalised) > category term > library item type > length', () => {
  assert.equal(matchSaleItem({ drawingNo: 'ccpl es 01', description: 'Assembly' }, rules)?.code, 'LIBRARY');
  assert.equal(matchSaleItem({ drawingNo: 'ccpl es 01', description: 'Assembly' }, rules)?.unit, 'SET');
  assert.equal(matchSaleItem({ description: 'Danger board 200x150' }, rules)?.code, 'DANGER_BOARD');
  assert.equal(matchSaleItem({ description: 'Earthing coil 115 turns' }, rules)?.code, 'EARTHING_COIL');
  assert.equal(matchSaleItem({ description: 'Pole', lengthMm: 9000, quoteUnit: 'Nos' }, rules)?.code, 'LENGTH');
  // Length rule only for items quoted per nos / set (Puja 09-12-2026): a long member of a kg / MT structure stays in.
  assert.equal(matchSaleItem({ description: 'Pole', lengthMm: 9000, quoteUnit: 'MT' }, rules), null);
  assert.equal(matchSaleItem({ description: 'Pole', lengthMm: 9000 }, rules), null);
  assert.equal(matchSaleItem({ description: 'Pole', lengthMm: 6000 }, rules), null);
  assert.equal(matchSaleItem({ description: 'Pole', lengthMm: 9000 }, { ...rules, maxLenMm: null }), null);
  assert.equal(matchSaleItem({ description: 'Cross arm ISMC 100' }, rules), null);
  // Only from the library when there are no categories.
  assert.equal(matchSaleItem({ description: 'GI pipe earthing 40 mm' }, { ...rules, categories: [] })?.code, 'LIBRARY');
});

test('a BOM that is only the sale item is left alone; clubbed in a structure BOM it is taken out', () => {
  const only = [{ description: 'GI pipe 40 mm' }, { description: 'GI pipe socket' }];
  assert.equal(saleItemsInBom(only, (l) => l, rules).size, 0);
  const mixed = [{ description: 'Post ISA 50' }, { description: 'Stay set 16 mm' }];
  const hits = saleItemsInBom(mixed, (l) => l, rules);
  assert.deepEqual([...hits.keys()], [1]);
  assert.equal(saleItemsInBom(mixed, (l) => l, none).size, 0);
});

test('order BOM rows: badge in raw, structure weight 0 (kept in raw), others unchanged', () => {
  const pieces = [
    { rowNo: 1, markNo: 'P1', description: 'Post', lengthMm: 2500, totalQty: 10, totalWtKg: 112.5, raw: { Category: 'Fab' } },
    { rowNo: 2, markNo: 'E1', description: 'Earthing coil 8 SWG', lengthMm: null, totalQty: 4, totalWtKg: 8, raw: null },
    { rowNo: 3, markNo: 'X1', description: 'Assembly', lengthMm: 1000, totalQty: 2, totalWtKg: 5, raw: { 'Drawing no': 'CCPL/EP/01' } },
  ];
  const { pieces: out, lines } = tagSalePieces(pieces, rules);
  assert.equal(out[0], pieces[0]);
  assert.equal(out[1].totalWtKg, 0);
  assert.match(String((out[1].raw as Record<string, unknown>)[SALE_ITEM_RAW_KEY]), /Sale item – not part of fabricated structure \(per nos\)/);
  assert.equal((out[1].raw as Record<string, unknown>)[SALE_ITEM_WT_KEY], 8);
  assert.match(String(saleItemOfRaw(out[2].raw)), /CCPL\/EP\/01/);
  assert.deepEqual(lines.map((l) => l.markNo), ['E1', 'X1']);
  // Central filter: not fabricated, never flagged for its section; a bought-out stays a bought-out.
  assert.equal(isNotFabricated(out[1].raw), true);
  assert.equal(isBoughtOut(out[1].raw), false);
  assert.equal(isNotFabricated(out[0].raw), false);
  const flags = checkPieces([{ markNo: 'E1', sectionKey: null, lengthMm: null, qtyPerSet: 4, sets: 1, totalQty: 4, kgPerM: null, unitWtKg: 2, raw: out[1].raw }], new Map([['ISA50X50X6', { kgPerM: 4.5, approved: true }]]));
  assert.equal(flags[0].flagSection, false);
});

test('item BOM: structure drawing no. of the group or description decides', () => {
  const hits = itemBomSaleItems(
    {
      drawingRef: 'DRG-1',
      groups: [{ id: 1, drawingNo: 'DRG-1' }, { id: 2, drawingNo: 'CCPL/ES/01' }],
      lines: [
        { description: 'Post', lengthMm: 2500, groupId: 1 },
        { description: 'Rod', lengthMm: 1800, groupId: 2 },
        { description: null, rateKey: 'DANGER PLATE', lengthMm: null, groupId: 1 },
      ],
    },
    rules,
  );
  assert.deepEqual([...hits.keys()], [1, 2]);
  assert.equal(hits.get(1)?.unit, 'SET');
});

test('C1 scope notes the sale items (soft, never a fail)', () => {
  const line = (o: Partial<BomLineIn>): BomLineIn => ({ id: 1, rowNo: 1, markNo: null, description: null, section: null, sectionKey: null, lengthMm: null, qtyPerSet: 1, kgPerM: null, unitWtKg: null, category: 'STRUCTURE', scope: 'IN_SCOPE', rateKey: null, groupId: 1, ...o });
  const bom: BomIn = {
    id: 5, itemId: 1, source: 'MANUAL', drawingRef: null, fileName: null, galvanised: false, painted: false, billingBasis: 'BLACK', status: 'DRAFT',
    groups: [{ id: 1, name: 'S', sets: 1, siteSets: null }],
    lines: [line({ markNo: 'P1' }), line({ id: 2, rowNo: 2, markNo: 'SS1', description: 'Stay set', scope: 'NOT_IN_SCOPE', saleItem: 'Sale item – not part of fabricated structure (per set)' })],
  };
  const item = { id: 1, label: 'Item 1', structure: true, bom } as unknown as ItemIn;
  const r = c1Scope({ docketId: 1, docketNo: 'X', items: [item], orphanBoms: [], sections: {}, tol: {} } as unknown as DocketCheckInput);
  assert.equal(r.status, 'PASS');
  assert.match(r.reason, /1 sale item line\(s\) – not part of fabricated structure/);
  assert.match(r.reason, /SS1 Stay set/);
});

test('mail text goes to the approver: lines, excluded, quote per set / nos', () => {
  const m = saleItemMail('PO 112', [{ rowNo: 2, markNo: 'E1', description: 'Earthing coil', qty: 4, unit: 'NOS', reason: 'x' }]);
  assert.equal(m.subject, 'CEEBUILD : PO 112 – sale item(s) in the structure BOM – not part of fabricated structure');
  assert.match(m.body, /Mark E1 – Earthing coil – qty 4 nos/);
  assert.match(m.body, /quote \/ supply them separately per set \/ nos/);
});
