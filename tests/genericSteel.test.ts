import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryLabel, genericFamily, resolveVoucherSize, splitKg, type GenericVoucher, type SizeSource } from '../src/lib/fix/genericSteel';

test('generic steel names map to a category, sized names do not', () => {
  assert.equal(genericFamily('MS FLAT'), 'FLAT');
  assert.equal(genericFamily('M.S. Angle'), 'ISA');
  assert.equal(genericFamily('MS CHANNEL IS 2062'), 'ISMC');
  assert.equal(genericFamily('MS FLAT 50X6'), null);
  assert.equal(genericFamily('NUT BOLT'), null);
  assert.equal(categoryLabel('FLAT'), 'Steel / RM – Flat');
});

test('split keeps the voucher kg', () => {
  const s = splitKg(1000, [{ sectionKey: 'FLAT50X6', kg: 600 }, { sectionKey: 'FLAT65X8', kg: 300 }]);
  assert.equal(s.reduce((t, l) => t + l.kg, 0), 1000);
  assert.equal(s[0].sectionKey, 'FLAT50X6');
});

const v: GenericVoucher = { id: '1', date: '2026-10-10', party: 'Aanchal Steel', invoiceNo: 'AS/123', orderRef: 'CB/PO/55', family: 'FLAT', kg: 1000 };
const same = (a: string, b: string) => a.split(' ')[0] === b.split(' ')[0];
const o = { days: 15, tolPct: 1, sameParty: same };
const grn = (p: Partial<SizeSource>): SizeSource => ({ kind: 'GRN', ref: 'rc:1', label: 'GRN 1', date: '2026-10-09', party: 'Aanchal Steels', invoiceNo: 'AS-123', lines: [{ sectionKey: 'FLAT50X6', kg: 700 }, { sectionKey: 'FLAT65X8', kg: 300 }, { sectionKey: 'ISA50X50X6', kg: 500 }], ...p });

test('GRN with the same bill no. gives the sizes of the family, split by its lines', () => {
  const r = resolveVoucherSize(v, [grn({})], o);
  assert.equal(r.status, 'FOUND');
  assert.equal(r.source, 'GRN');
  assert.deepEqual(r.lines.map((l) => l.sectionKey), ['FLAT50X6', 'FLAT65X8']);
  assert.equal(r.lines.reduce((t, l) => t + l.kg, 0), 1000);
});

test('no bill no.: GRN of the same supplier with kg in tolerance, then the AD Report, then the indent', () => {
  const noBill = { ...v, invoiceNo: null };
  assert.equal(resolveVoucherSize(noBill, [grn({ invoiceNo: null, lines: [{ sectionKey: 'FLAT50X6', kg: 1005 }] })], o).source, 'GRN');
  assert.equal(resolveVoucherSize(noBill, [{ kind: 'AD_REPORT', ref: 'ad:9', label: 'AD Report row 9', date: '2026-10-11', party: 'Aanchal', lines: [{ sectionKey: 'FLAT40X5', kg: 1000 }] }], o).source, 'AD_REPORT');
  const ind = resolveVoucherSize(noBill, [{ kind: 'INDENT', ref: 'il:3', label: 'Indent', date: null, party: null, orderRef: 'CB-PO-55', lines: [{ sectionKey: 'FLAT50X6', kg: 2000 }] }], o);
  assert.equal(ind.source, 'INDENT');
  assert.deepEqual(ind.lines, [{ sectionKey: 'FLAT50X6', kg: 1000 }]);
});

test('nothing found = size pending (Stores)', () => {
  const r = resolveVoucherSize({ ...v, invoiceNo: null, orderRef: null }, [grn({ invoiceNo: null, party: 'Other Co' })], o);
  assert.equal(r.status, 'PENDING');
  assert.deepEqual(r.lines, []);
});

test('sale: packing list by drawing, else order items by weight, else one order line', async () => {
  const { saleItems } = await import('../src/lib/fix/genericSteel');
  const p = saleItems(1000, 'PO 42008150', [
    { drawingNo: 'D-1', markNo: 'A1', partNo: null, kg: 300 },
    { drawingNo: 'D-1', markNo: 'A2', partNo: null, kg: 300 },
    { drawingNo: 'D-2', markNo: 'B1', partNo: 'BO-1', kg: 400 },
  ], []);
  assert.equal(p.source, 'PACKING');
  assert.equal(p.lines.length, 2);
  assert.match(p.lines[0].label, /Dwg D-1 \(A1, A2\)/);
  assert.equal(p.lines.reduce((t, l) => t + l.kg, 0), 1000);
  const o = saleItems(500, 'PO X', [], [{ name: 'GI Structure', kg: 900 }, { name: 'Bolts', kg: 100 }]);
  assert.deepEqual(o.lines.map((l) => l.kg), [450, 50]);
  assert.equal(saleItems(10, 'PO Y', [], []).lines[0].label, 'PO Y · order items');
});
