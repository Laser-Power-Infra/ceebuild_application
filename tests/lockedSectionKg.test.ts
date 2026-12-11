import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IS1239_PT1_KGM, itemStandardKgm, pieceWeights } from '../src/lib/bom/itemStdWeight';
import { DTR_KG_PER_M } from '../src/lib/drawingCapture/dtrFencing';
import { lockedKgDecision, reweighLine, type LockedKgInput } from '../src/lib/masters/lockedKg';

// Puja 11-12-2026: CB-0444 A2 KIT Ø20 NB pipe (Class B, IS 1239 medium) 60 mm = 0.095 kg/pc (1.58 kg/m), not 1.56.

test('IS 1239 Pt 1 20 NB: medium 1.58 (Puja 11-12-2026); light 1.38 / heavy 1.87 unchanged', () => {
  assert.deepEqual(IS1239_PT1_KGM[20], { LIGHT: 1.38, MEDIUM: 1.58, HEAVY: 1.87 });
  const b = itemStandardKgm('PIPE20NB', ['Pipe 20 NB (B)']);
  assert.equal(b.kgPerM, 1.58);
  assert.equal(b.pipeClass, 'MEDIUM');
  assert.equal(itemStandardKgm(null, ['Ø20 NB pipe', 'class B']).kgPerM, 1.58);
  assert.equal(DTR_KG_PER_M['Pipe 20 NB (B)'], 1.58, 'DTR fencing template');
  // A2 KIT: 60 mm = 0.095 kg / pc; 33 sets × 1 = 3.135 kg.
  assert.deepEqual(pieceWeights(1.58, 60, 33), { unitWtKg: 0.095, totalWtKg: 3.135 });
});

const base: LockedKgInput = { path: 'CHANGE_STANDARD', label: 'GI pipe 20 NB', locked: true, currentKgPerM: 1.56, newKgPerM: 1.58, role: 'Admin', reason: 'Puja confirmed 1.58 on 11-12-2026', standardRef: 'IS 1239 Pt 1 medium 20 NB' };

test('lock rule: Admin with a reason and the standard reference may change a locked kg/m', () => {
  const d = lockedKgDecision(base);
  assert.equal(d.ok, true);
  assert.deepEqual(d.ok && { reason: d.reason, standardRef: d.standardRef, changed: d.changed }, { reason: 'Puja confirmed 1.58 on 11-12-2026', standardRef: 'IS 1239 Pt 1 medium 20 NB', changed: true });
  // Management holds every Admin right (Puja's login).
  assert.equal(lockedKgDecision({ ...base, role: 'Management' }).ok, true);
  assert.equal(lockedKgDecision({ ...base, role: 'Management+Accounts' }).ok, true);
});

test('lock rule: everyone else is refused, and the Admin needs reason + standard reference', () => {
  for (const role of ['User', 'Viewer', 'Production', 'QC', 'Purchase', 'Accounts', 'User+Purchase', 'Execution', null]) {
    const d = lockedKgDecision({ ...base, role });
    assert.equal(d.ok, false, String(role));
    assert.match(!d.ok ? d.error : '', /only an Admin/);
  }
  const noReason = lockedKgDecision({ ...base, reason: '  ' });
  assert.match(!noReason.ok ? noReason.error : '', /reason/);
  const noRef = lockedKgDecision({ ...base, standardRef: '' });
  assert.match(!noRef.ok ? noRef.error : '', /standard reference/);
  const same = lockedKgDecision({ ...base, newKgPerM: 1.56 });
  assert.match(!same.ok ? same.error : '', /already 1\.56/);
  const unlocked = lockedKgDecision({ ...base, locked: false });
  assert.match(!unlocked.ok ? unlocked.error : '', /not locked/);
  assert.equal(lockedKgDecision({ ...base, newKgPerM: 0 }).ok, false);
  assert.equal(lockedKgDecision({ ...base, newKgPerM: Number.NaN }).ok, false);
});

test('lock rule: a typed kg/m (table, Add section, import) never overwrites a locked standard – not even for an Admin', () => {
  const typed: LockedKgInput = { path: 'TYPED', label: 'GI pipe 20 NB', locked: true, currentKgPerM: 1.56, newKgPerM: 1.58, role: 'Admin' };
  const a = lockedKgDecision(typed);
  assert.equal(a.ok, false);
  assert.match(!a.ok ? a.error : '', /cannot be typed over.*Change locked standard/);
  const u = lockedKgDecision({ ...typed, role: 'User' });
  assert.match(!u.ok ? u.error : '', /cannot be typed over.*only an Admin/);
  assert.equal(lockedKgDecision({ ...typed, newKgPerM: 1.56 }).ok, true, 'same value is not a change');
  assert.equal(lockedKgDecision({ ...typed, locked: false, role: 'User' }).ok, true, 'unlocked kg/m stays editable');
});

const line = { bomStatus: 'DRAFT', kgPerM: 1.56 as number | null, unitWtKg: 0.094 as number | null, lengthMm: 60 as number | null, totalQty: 33 as number | null, texts: ['Pipe 20 NB (B)', 'Latch hole pipe'] as (string | null)[] };

test('re-weigh: a draft line with the old standard follows the new one (kg/m, kg / pc, total)', () => {
  const r = reweighLine(line, 'PIPE20NB', 1.56, 1.58);
  assert.equal(r.action, 'REWEIGH');
  assert.deepEqual([r.kgPerM, r.unitWtKg, r.totalWtKg], [1.58, 0.095, 3.135]);
  // kg/m blank, unit weight given: 0.0936 kg over 60 mm = 1.56 -> re-weighed.
  assert.equal(reweighLine({ ...line, kgPerM: null, unitWtKg: 0.0936 }, 'PIPE20NB', 1.56, 1.58).action, 'REWEIGH');
});

test('re-weigh: a validated BOM is never changed (listed); other kg/m, other class, no weight are kept', () => {
  const v = reweighLine({ ...line, bomStatus: 'CORRECT' }, 'PIPE20NB', 1.56, 1.58);
  assert.equal(v.action, 'VALIDATED');
  assert.match(v.note, /reopen/);
  assert.equal(reweighLine({ ...line, kgPerM: 1.58 }, 'PIPE20NB', 1.56, 1.58).action, 'ALREADY');
  assert.equal(reweighLine({ ...line, kgPerM: 1.38, texts: ['GI pipe 20 NB light'] }, 'PIPE20NB', 1.56, 1.58).action, 'OTHER_KG', 'light pipe under the same key');
  assert.equal(reweighLine({ ...line, texts: ['Pipe 20 NB (A)'] }, 'PIPE20NB', 1.56, 1.58).action, 'CLASS_DIFFERS');
  assert.equal(reweighLine({ ...line, kgPerM: null, unitWtKg: null }, 'PIPE20NB', 1.56, 1.58).action, 'NO_WEIGHT');
  // Not a pipe: no class check.
  assert.equal(reweighLine({ ...line, kgPerM: 2.355, texts: ['Flat 50x6 (A)'] }, 'FLAT50X6', 2.355, 2.36).action, 'REWEIGH');
});
