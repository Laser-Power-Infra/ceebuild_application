import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDemoUser, userDuplicateFlags, type DupUser } from '../src/lib/admin/userDupes';

const u = (id: number, name: string, email: string | null, extra: Partial<DupUser> = {}): DupUser => ({ id, name, username: email ?? `u${id}`, email, mobile: null, isActive: true, lastLoginAt: null, ...extra });

test('duplicate and demo logins are flagged; the latest active login is kept', () => {
  const users = [
    u(1, 'Asmita Das', 'asmita@ceebuild.com', { lastLoginAt: '2026-12-05T10:00:00Z' }),
    u(2, 'Asmita', 'asmita.das@gmail.com'),
    u(3, 'Tanmoy Ghosh', 'tanmoy@ceebuild.com'),
    u(4, 'T. Ghosh', 'tanmoy@ceebuild.com '.trim().toUpperCase(), { lastLoginAt: '2026-12-06T09:00:00Z' }),
    u(5, 'Satya', 'satya@ceebuild.com', { lastLoginAt: '2026-12-06T08:00:00Z' }),
    u(6, 'Satya (demo)', 'satya.demo@ceebuild.com'),
    u(7, 'Puja Agarwal', 'puja@ceebuild.com'),
    u(8, 'Minmoy', 'minmoy@x.com', { mobile: '+91 98300 12345' }),
    u(9, 'Mrinmoy Roy', 'mroy@x.com', { mobile: '9830012345' }),
    u(10, 'Deepak Goel', 'dg@x.com'),
    u(11, 'Devesh Goel', 'dvg@x.com'),
  ];
  const f = userDuplicateFlags(users);
  assert.ok(f.get(1)!.keep && !f.get(2)!.keep && f.get(2)!.sameAs.includes(1));
  assert.ok(f.get(4)!.keep && !f.get(3)!.keep);
  assert.deepEqual(f.get(3)!.why, ['same e-mail']);
  assert.ok(f.get(6)!.demo && !f.get(6)!.keep && f.get(5)!.keep);
  assert.ok(!f.get(8)!.keep || !f.get(9)!.keep);
  assert.ok(f.get(9)!.why.includes('same mobile'));
  assert.equal(f.has(7), false);
  assert.equal(f.has(10), false);
  assert.equal(f.has(11), false);
  assert.equal(isDemoUser({ name: 'Test login', username: 'x', email: null }), true);
});
