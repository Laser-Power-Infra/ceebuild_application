import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { accessSections, checkRequest, createdVia, effectiveLevel, isDeveloperEmail, pageKeyOf, restrictionsFor, roleLevel, signInMethod } from '../src/lib/auth/pageAccess';

describe('page access (Puja 24-12-2026, /dev/access)', () => {
  const keys = accessSections().flatMap((s) => s.pages.map((p) => p.key));

  it('lists the menu pages once each, never the access pages themselves', () => {
    assert.ok(keys.length > 30);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(!keys.includes('/dev/access'));
    assert.ok(!keys.includes('/admin/users'));
  });

  it('no setting = the role\'s own access (everybody keeps today\'s access)', () => {
    for (const k of keys) assert.equal(effectiveLevel('Admin', k, {}), 'write');
    assert.deepEqual(restrictionsFor('Admin', {}), {});
    assert.equal(roleLevel('Pending', keys[0]), 'none');
    assert.notEqual(roleLevel('Viewer', '/my-tasks'), 'write');
  });

  it('a setting narrows the role, never widens it', () => {
    const k = keys[0];
    assert.equal(effectiveLevel('Admin', k, { [k]: 'read' }), 'read');
    assert.deepEqual(restrictionsFor('Admin', { [k]: 'none' }), { [k]: 'n' });
    const closed = keys.find((x) => roleLevel('Purchase', x) === 'none')!;
    assert.equal(effectiveLevel('Purchase', closed, { [closed]: 'write' }), 'none');
    assert.deepEqual(restrictionsFor('Purchase', { [closed]: 'write' }), {});
  });

  it('the proxy hides a Band page and refuses saves on a Read page, sub-pages included', () => {
    const k = keys.find((x) => x.split('/').length === 3)!;
    assert.equal(pageKeyOf(`${k}/123`), k);
    assert.equal(checkRequest({ [k]: 'n' }, `${k}/123`, false), 'hide');
    assert.equal(checkRequest({ [k]: 'r' }, k, false), 'ok');
    assert.equal(checkRequest({ [k]: 'r' }, k, true), 'readonly');
    assert.equal(checkRequest({}, k, true), 'ok');
  });

  it('shows how a person signs in and how the account was made', () => {
    assert.equal(signInMethod('Google sign-in'), 'Google');
    assert.equal(signInMethod('Desktop · Windows · Chrome'), 'Password');
    assert.equal(signInMethod(null), null);
    assert.equal(createdVia('Cloudflare Access (Google) sign-in'), 'Google (office link)');
    assert.equal(createdVia('self sign-up'), 'Password sign-up');
    assert.equal(isDeveloperEmail('Minmoy.Dholey@laserpowerinfra.com'), true);
  });
});
