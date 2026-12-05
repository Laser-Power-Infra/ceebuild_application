import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRepository, folderForOrderDocKind, markSuperseded, type RepoDoc } from '../src/lib/orders/docRepository';

const doc = (o: Partial<RepoDoc>): RepoDoc => ({ src: 'drg', id: 1, folder: '03_APPROVED_DRG', path: [], title: 't', fileName: null, date: '2026-12-01', rev: null, status: null, href: '#', ...o });

test('all 11 tiles, nested sub-folders, newest revision first', () => {
  const f = buildRepository([
    doc({ id: 1, path: ['Approved drawings', '1234-A', 'Rev 1'], rev: '1', status: 'SUPERSEDED' }),
    doc({ id: 2, path: ['Approved drawings', '1234-A', 'Rev 2'], rev: '2' }),
    doc({ id: 3, path: ['Approved drawings', '1234-A', 'Rev 10'], rev: '10' }),
    doc({ id: 4, folder: '01_PO', path: ['PO & amendments'] }),
  ]);
  assert.equal(f.length, 11);
  const drg = f.find((x) => x.key === '03_APPROVED_DRG')!;
  assert.equal(drg.count, 3);
  const revs = drg.root.children[0].children[0].children.map((c) => c.name);
  assert.deepEqual(revs, ['Rev 10', 'Rev 2', 'Rev 1']);
  assert.equal(f.find((x) => x.key === '01_PO')!.count, 1);
});

test('folders a role may not open are left out', () => {
  const f = buildRepository([doc({ folder: '10_BILLING' })], (k) => k !== '10_BILLING');
  assert.equal(f.length, 10);
  assert.ok(!f.some((x) => x.key === '10_BILLING'));
});

test('older revisions of the same document are superseded; kinds map to folders', () => {
  const out = markSuperseded([doc({ id: 1, rev: '0', path: ['A', 'QAP-1'] }), doc({ id: 2, rev: '1', path: ['A', 'QAP-1'] })], (d) => d.path[1]);
  assert.deepEqual(out.map((d) => d.status), ['SUPERSEDED', null]);
  assert.equal(folderForOrderDocKind('PO'), '01_PO');
  assert.equal(folderForOrderDocKind('drawing'), '03_APPROVED_DRG');
  assert.equal(folderForOrderDocKind('INVOICE'), '10_BILLING');
  assert.equal(folderForOrderDocKind('MISC'), '11_CORRESPONDENCE');
});
