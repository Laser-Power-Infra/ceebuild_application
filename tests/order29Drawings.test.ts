import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardedLoad } from '../src/lib/ui/loadGuard';
import { itemStandardKgm, pieceWeights, pipeClassOf, stdSectionKey } from '../src/lib/bom/itemStdWeight';
import { can, rolesWith } from '../src/lib/auth/permissions';

// ---- 4: a tab load never spins forever
test('guardedLoad: success passes the data through', async () => {
  const r = await guardedLoad(async () => ({ success: true as const, data: { rows: 3 } }));
  assert.deepEqual(r, { ok: true, data: { rows: 3 } });
});

test('guardedLoad: a thrown server action (deploy / restart / unreadable answer) becomes a message', async () => {
  const r = await guardedLoad(async () => {
    throw new Error('Failed to find Server Action "abc"');
  }, { what: 'the item mapping' });
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.error : '', /item mapping.*Failed to find Server Action/);
});

test('guardedLoad: { success: false } keeps the server message; empty message gets a default', async () => {
  const a = await guardedLoad(async () => ({ success: false as const, error: 'Order not found' }));
  assert.deepEqual(a, { ok: false, error: 'Order not found' });
  const b = await guardedLoad(async () => ({ success: false as const, error: '' }), { what: 'the BOM' });
  assert.deepEqual(b, { ok: false, error: 'Could not load the BOM.' });
});

test('guardedLoad: undefined answer and time-out are errors, not an endless spinner', async () => {
  const u = await guardedLoad(async () => undefined);
  assert.equal(u.ok, false);
  const t = await guardedLoad(() => new Promise(() => undefined), { timeoutMs: 20, what: 'the item mapping' });
  assert.equal(t.ok, false);
  assert.match(!t.ok ? t.error : '', /did not answer/);
});

// ---- 5: who sees "✓ Correct BOM"
test('bom.validate: Satya (Production), Office, combined logins and Admin; not Viewer / Purchase alone', () => {
  for (const r of ['Admin', 'Management', 'User', 'Execution', 'Production', 'User+Purchase', 'Production+QC']) assert.equal(can(r, 'bom.validate'), true, r);
  for (const r of ['Viewer', 'Purchase', 'Accounts', 'QC', null]) assert.equal(can(r, 'bom.validate'), false, String(r));
  assert.deepEqual(rolesWith('bom.validate').sort(), ['Admin', 'Execution', 'Production', 'User']);
  // bom.edit by capability: a combined "User+Purchase" login edits the BOM (was hidden by role === 'User').
  assert.equal(can('User+Purchase', 'bom.edit'), true);
});

// ---- 3: standard kg/m of the "To verify" items
test('flat 50x6 = 2.355 kg/m, round 16 = d² x 0.00617', () => {
  const f = itemStandardKgm('FLAT50X6', ['Flat 50x6']);
  assert.equal(f.kgPerM, 2.355);
  assert.equal(f.flag, null);
  const r = itemStandardKgm(null, ['Ø16', 'MS ROUND']);
  assert.equal(r.key, 'RB16');
  assert.equal(r.kgPerM, 1.58);
});

test('pipe 20 NB: class from "(B)" = medium 1.58 (IS 1239 Pt 1 – Puja 11-12-2026); no class = class to confirm, no value', () => {
  assert.equal(stdSectionKey(null, 'Ø20 NB pipe'), 'PIPE20NB');
  assert.equal(pipeClassOf('Pipe 20 NB (B)'), 'MEDIUM');
  assert.equal(pipeClassOf('GI PIPE-LIGHT', '20NB'), 'LIGHT');
  assert.equal(pipeClassOf('20 NB medium', 'class C'), null, 'two classes = not decided');
  const b = itemStandardKgm('PIPE20NB', ['Pipe 20 NB (B)']);
  assert.equal(b.kgPerM, 1.58);
  assert.equal(b.pipeClass, 'MEDIUM');
  const n = itemStandardKgm('PIPE20NB', ['Ø20 NB pipe', 'A2 KIT latch']);
  assert.equal(n.kgPerM, null);
  assert.match(n.flag ?? '', /class to confirm/);
  const x = itemStandardKgm('PIPE40NB', ['Pipe 40 NB (B)']);
  assert.equal(x.kgPerM, null, 'bore not in the table = no value');
});

test('piece weights from kg/m', () => {
  assert.deepEqual(pieceWeights(2.355, 150, 66), { unitWtKg: 0.353, totalWtKg: 23.298 });
  assert.deepEqual(pieceWeights(1.58, 450, 33), { unitWtKg: 0.711, totalWtKg: 23.463 });
  assert.deepEqual(pieceWeights(1.56, null, 33), { unitWtKg: null, totalWtKg: null });
});

// ---- 1: the approved sheet found by name only when the name carries RDSS/ASSAM/22 (never a guessed file)
test('pickDrawingFile: name must carry RDSS/ASSAM/22, stored file needed, PDF / drawing tables first', async () => {
  const { pickDrawingFile } = await import('../src/modules/maintenance/server/jobOrder29Drawings');
  const f = (table: string, file_name: string, s3_key: string | null = 'k') => ({ table, file_name, text: file_name, s3_key });
  assert.equal(pickDrawingFile([f('order_documents', 'ASSAM fencing GTP.pdf'), f('bom_uploads', 'RDSS ASSAM 22 BOM.xlsx')]), null);
  assert.equal(pickDrawingFile([f('order_documents', 'RDSS-ASSAM-22.pdf', null)]), null);
  const p = pickDrawingFile([f('drawing_captures', 'RDSS_ASSAM_22.jpg'), f('order_documents', 'RDSS ASSAM 22 Rev 0.pdf')]);
  assert.equal(p?.table, 'order_documents');
});
