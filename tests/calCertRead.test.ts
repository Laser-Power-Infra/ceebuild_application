import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calCertPrefill, certDate, normaliseCalCert } from '../src/lib/factory/calCertRead';

test('certificate dates, day first', () => {
  assert.equal(certDate('28.02.2026'), '2026-02-28');
  assert.equal(certDate('27/02/27'), '2027-02-27');
  assert.equal(certDate('2026-06-10'), '2026-06-10');
  assert.equal(certDate('10 Jun 2026'), '2026-06-10');
  assert.equal(certDate('31.02.2026'), null);
  assert.equal(certDate('next year'), null);
});

test('read -> form pre-fill (NABL lab, certificate no. as a note)', () => {
  const r = normaliseCalCert({ certificateNo: '260610/37-01', calibrationDate: '10.06.2026', dueDate: '09.06.2027', lab: 'TMSCC Technologies LLP', nablAccredited: 'yes', range: '0-1250 µm', leastCount: '0.1 µm', result: 'Within limits' });
  const f = calCertPrefill(r);
  assert.equal(f.calibrationDate, '2026-06-10');
  assert.equal(f.dueDate, '2027-06-09');
  assert.equal(f.agency, 'TMSCC Technologies LLP (NABL)');
  assert.equal(f.rangeText, '0-1250 µm');
  assert.match(f.certNote, /260610\/37-01/);
});

test('empty read fills nothing', () => {
  assert.deepEqual(calCertPrefill(normaliseCalCert({})), {});
});
