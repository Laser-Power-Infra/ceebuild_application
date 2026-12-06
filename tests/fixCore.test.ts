import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkRules, rowStates } from '../src/lib/fix/core';
import { sameAsDecided } from '../src/lib/finance/partyMap';

test('fix records: AUTO closes the row and the rows it also closes; waiting / rejected / undone states', () => {
  const base = { listKey: 'steel', targetLabel: 'Tally V1', reason: null, ruleNote: null, fixedByName: 'Accounts A' };
  const s = rowStates([
    { id: 1, rowKey: 'a|R1', alsoCloses: ['b|V1'], action: 'LINK', status: 'AUTO', fixedAt: '2026-12-06T10:00:00Z', ...base },
    { id: 2, rowKey: 'd|I9', alsoCloses: [], action: 'LINK', status: 'PENDING_ADMIN', fixedAt: '2026-12-06T10:01:00Z', ...base, ruleNote: 'dates 9 days apart' },
    { id: 3, rowKey: 'e|S1', alsoCloses: [], action: 'NOT_APPLICABLE', status: 'AUTO', fixedAt: '2026-12-06T10:02:00Z', ...base },
    { id: 4, rowKey: 'e|S1', alsoCloses: [], action: 'NOT_APPLICABLE', status: 'UNDONE', fixedAt: '2026-12-06T10:03:00Z', ...base },
  ]);
  assert.equal(s.get('a|R1')?.state, 'CLOSED');
  assert.equal(s.get('b|V1')?.state, 'CLOSED');
  assert.match(s.get('a|R1')!.text, /Auto – within Puja rules/);
  assert.equal(s.get('d|I9')?.state, 'WAITING_ADMIN');
  assert.equal(s.has('e|S1'), false, 'undone = open again');
});

test('link rules: party, ±days, ±qty %', () => {
  const same = (a: string, b: string) => a === b;
  assert.equal(linkRules({ dateA: '2026-11-10', dateB: '2026-11-12', qtyA: 1000, qtyB: 1005, partyA: 'X', partyB: 'X', days: 3, pct: 1, sameParty: same }).ok, true);
  const r = linkRules({ dateA: '2026-11-10', dateB: '2026-11-20', qtyA: 1000, qtyB: 1100, partyA: 'X', partyB: 'Y', days: 3, pct: 1, sameParty: same });
  assert.equal(r.ok, false);
  assert.equal(r.breaks.length, 3);
});

test('party fixed once by Accounts applies to the same normalised name / GSTIN, never to loose look-alikes', () => {
  const d = [{ tallyName: 'M/s Sinha Galvanisers Pvt Ltd', tallyGstin: '19AAAAA0000A1Z5', status: 'CONFIRMED' as const, partyId: 7, appName: 'Sinha Galvanisers', by: 'Accounts A' }];
  assert.equal(sameAsDecided({ name: 'SINHA GALVANISERS PRIVATE LIMITED', gstin: null }, d)?.partyId, 7);
  assert.equal(sameAsDecided({ name: 'Sinha Galv (Howrah)', gstin: '19AAAAA0000A1Z5' }, d)?.partyId, 7);
  assert.equal(sameAsDecided({ name: 'Sinha Enterprises', gstin: null }, d), null);
});
