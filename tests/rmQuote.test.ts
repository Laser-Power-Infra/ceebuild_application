import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRmQuote, enquiryIdOf, enquiryMail, lowerWins, overdueReplies, rateTag } from '../src/lib/costing/rmQuote';
import { checkFeed } from '../src/lib/costing/rateFeed';

// Steel rate enquiry replies (Puja 06-12-2026, part 8): the rm-quote checks.
const C = { lastFirm: 50, maxMovePct: 5, minQtyMt: 10, freightMt: 800 };
const ok = { size: 'ISA 50x50x5', rate: 51, gst: 'EXTRA', basis: 'FOR', tc: true, validityDays: 7, minQtyMt: 10 };

test('a clean reply within ±5 % is AUTO', () => {
  const r = checkRmQuote(ok, C);
  assert.equal(r.decision, 'AUTO');
  assert.equal(r.rate, 51);
  assert.equal(r.movePct, 2);
  assert.deepEqual(r.fails, []);
});

test('GST-included reply is divided by 1.18 and flagged', () => {
  const r = checkRmQuote({ ...ok, rate: 59.53, gst: 'Incl. GST' }, C);
  assert.equal(r.rate, 50.45);
  assert.equal(r.rawRate, 59.53);
  assert.ok(r.notes.some((n) => /GST included/.test(n)));
  assert.equal(r.decision, 'AUTO');
});

test('7 % move -> PENDING with the reason in plain words', () => {
  const r = checkRmQuote({ ...ok, rate: 53.5 }, C);
  assert.equal(r.decision, 'PENDING');
  assert.equal(r.movePct, 7);
  assert.match(r.fails.join(' '), /moves \+7 % from the last firm rate 50 \(limit ±5 %\)/);
});

test('ex-works adds FREIGHT_MT per kg; no freight = pending', () => {
  const r = checkRmQuote({ ...ok, rate: 50, basis: 'Ex-works' }, C);
  assert.equal(r.rate, 50.8);
  assert.equal(r.decision, 'AUTO');
  assert.equal(checkRmQuote({ ...ok, basis: 'EXW' }, { ...C, freightMt: null }).decision, 'PENDING');
});

test('band, TC, quantity, validity and missing last firm rate all hold the offer', () => {
  assert.match(checkRmQuote({ ...ok, rate: 51000 }, C).fails.join(' '), /outside Rs 35–90/);
  assert.match(checkRmQuote({ ...ok, tc: 'No' }, C).fails.join(' '), /No test certificate/);
  assert.match(checkRmQuote({ ...ok, tc: null }, C).fails.join(' '), /not stated/);
  assert.match(checkRmQuote({ ...ok, minQtyMt: 5 }, C).fails.join(' '), /5 MT, less than the 10 MT/);
  assert.match(checkRmQuote({ ...ok, validityDays: 2 }, C).fails.join(' '), /valid only 2 day/);
  assert.match(checkRmQuote({ ...ok, validityDays: null }, C).fails.join(' '), /Validity .* not stated/);
  assert.match(checkRmQuote({ ...ok, gst: null }, C).fails.join(' '), /GST not stated/);
  assert.match(checkRmQuote(ok, { ...C, lastFirm: null }).fails.join(' '), /No earlier firm rate/);
  assert.equal(checkRmQuote({ ...ok, rate: 'abc' }, C).rate, null);
  // Quantity not stated = the quantity asked (note only).
  const q = checkRmQuote({ ...ok, minQtyMt: null }, C);
  assert.equal(q.decision, 'AUTO');
  assert.ok(q.notes.some((n) => /Quantity not stated/.test(n)));
});

test('lower of the regulars wins', () => {
  assert.deepEqual(lowerWins(51, [{ supplier: 'Sanjay Steel', rate: 50.5 }]), { wins: false, by: { supplier: 'Sanjay Steel', rate: 50.5 } });
  assert.equal(lowerWins(50, [{ supplier: 'Sanjay Steel', rate: 50.5 }]).wins, true);
});

test('tag, mail text without names, overdue replies', () => {
  assert.equal(rateTag(12), '[CB-RATE-12]');
  assert.equal(enquiryIdOf('Re: Rate enquiry [CB-RATE-12]'), 12);
  assert.equal(enquiryIdOf(7), 7);
  const m = enquiryMail({ id: 12, supplier: 'Aanchal Ispat', families: ['ANGLE', 'FLAT'], sizes: { ANGLE: ['ISA 50x50x5'], FLAT: [] }, qtyMt: 10, date: '06-12-2026', replyDays: 3 });
  assert.match(m.subject, /\[CB-RATE-12\]$/);
  assert.match(m.body, /ISA 50x50x5/);
  assert.doesNotMatch(m.body, /Laser|UPCL|Lanarsy|thepptsolution/i);
  const od = overdueReplies(
    [
      { mailId: 1, enquiryId: 12, supplier: 'Aanchal Ispat', sentOn: '2026-12-01', replied: false },
      { mailId: 2, enquiryId: 12, supplier: 'Sanjay Steel', sentOn: '2026-12-01', replied: true },
      { mailId: 3, enquiryId: 12, supplier: 'X', sentOn: '2026-12-05', replied: false },
    ],
    '2026-12-06',
    3,
  );
  assert.deepEqual(od.map((o) => [o.mailId, o.days]), [[1, 5]]);
});

test('RM_INDEX accepted by the rate feed, band 35–90', () => {
  const a = checkFeed({ item: 'RM_INDEX ANGLE', rate: 52.4, date: '05-12-2026' }, '2026-12-06');
  assert.ok(a.ok && a.kind === 'RM_INDEX' && a.subject === 'ANGLE');
  const b = checkFeed({ kind: 'RM_INDEX', item: 'channel', rate: '51.10', date: '2026-12-05' }, '2026-12-06');
  assert.ok(b.ok && b.subject === 'CHANNEL');
  assert.equal(checkFeed({ item: 'RM_INDEX FLAT', rate: 52000, date: '05-12-2026' }, '2026-12-06').ok, false);
  assert.equal(checkFeed({ item: 'RM_INDEX PIPE', rate: 52, date: '05-12-2026' }, '2026-12-06').ok, false);
  assert.ok(checkFeed({ item: 'ZINC', rate: 390, date: '05-12-2026' }, '2026-12-06').ok);
});
