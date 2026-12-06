import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQapScope, qapNotRequiredBy } from '../src/lib/qa/qapScope';

const rules = parseQapScope('STATE:Bihar; STATE:Assam; PARTY:KESCO; PARTY:Kanpur Electricity');
const o = (state: string | null, client: string | null, endClient: string | null = null, project: string | null = null) => ({ state, client, endClient, project });

test('qap scope: Bihar / Assam by state, KESCo by party word', () => {
  assert.equal(qapNotRequiredBy(o('BIHAR', 'Laser Power & Infra Limited'), rules)?.value, 'Bihar');
  assert.equal(qapNotRequiredBy(o('Assam', null), rules)?.value, 'Assam');
  assert.equal(qapNotRequiredBy(o('Uttar Pradesh', 'Laser Power & Infra Limited', null, 'KESCo enclosure'), rules)?.value, 'KESCO');
  assert.equal(qapNotRequiredBy(o('Uttar Pradesh', 'Kanpur Electricity Supply Co.'), rules)?.value, 'Kanpur Electricity');
});

test('qap scope: other orders keep the QAP; empty setting = QAP everywhere', () => {
  assert.equal(qapNotRequiredBy(o('Uttarakhand', 'UPCL'), rules), null);
  assert.equal(qapNotRequiredBy(o('West Bengal', 'Kescon Ltd'), rules), null);
  assert.equal(qapNotRequiredBy(o('Bihar', 'x'), parseQapScope('')), null);
});
