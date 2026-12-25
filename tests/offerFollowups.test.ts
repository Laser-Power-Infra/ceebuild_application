import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dueSteps, fillText, nextWorkingDay, salutation } from '../src/lib/offer/followups';

// Offer sent Fri 25-12-2026 10:00 IST (04:30 UTC); Sat 26 is the next working day, Mon 28 the one after (Sunday off).
const sent = new Date('2026-12-25T04:30:00Z');
const at = (ist: string) => new Date(new Date(`${ist}:00+05:30`).toISOString());

describe('offer follow-up steps (Puja 25-12-2026)', () => {
  it('next working day skips Sunday', () => {
    assert.equal(nextWorkingDay('2026-12-25'), '2026-12-26');
    assert.equal(nextWorkingDay('2026-12-26'), '2026-12-28');
  });
  it('buyer WhatsApp at once, 11:00 / 16:00 mails next working day, Arpan the day after, validity decision on the end day', () => {
    assert.deepEqual(dueSteps(sent, at('2026-12-25T10:30'), '2026-12-31', new Set()), ['BUYER_WA']);
    assert.deepEqual(dueSteps(sent, at('2026-12-26T10:59'), '2026-12-31', new Set(['BUYER_WA'])), []);
    assert.deepEqual(dueSteps(sent, at('2026-12-26T11:00'), '2026-12-31', new Set(['BUYER_WA'])), ['MAIL_11']);
    // 16:00 mail only after the 11:00 one went – never both in one run
    assert.deepEqual(dueSteps(sent, at('2026-12-26T16:30'), '2026-12-31', new Set(['BUYER_WA'])), ['MAIL_11']);
    assert.deepEqual(dueSteps(sent, at('2026-12-26T16:30'), '2026-12-31', new Set(['BUYER_WA', 'MAIL_11'])), ['MAIL_16']);
    assert.deepEqual(dueSteps(sent, at('2026-12-28T09:30'), '2026-12-31', new Set(['BUYER_WA', 'MAIL_11', 'MAIL_16'])), ['ARPAN_WA']);
    assert.deepEqual(dueSteps(sent, at('2026-12-31T09:30'), '2026-12-31', new Set(['BUYER_WA', 'MAIL_11', 'MAIL_16', 'ARPAN_WA'])), ['VALIDITY_END']);
  });
  it('texts: salutation and empty placeholders', () => {
    assert.equal(salutation(null), 'Dear Sir / Madam,');
    assert.equal(salutation('Mr. Rao'), 'Dear Mr. Rao,');
    assert.equal(fillText('A {x}\\n{deviations}', { x: 'b', deviations: '' }), 'A b');
  });
  it('wiring', async () => {
    const { readFileSync } = await import('node:fs');
    const f = readFileSync('src/modules/offer/server/followups.ts', 'utf8');
    assert.match(f, /offerAutoSendOn/);
    assert.match(f, /source: 'offerkeep'/);
    assert.match(readFileSync('src/modules/enquiry/server/autoLost.ts', 'utf8'), /sentDockets/);
    assert.match(readFileSync('src/modules/orderExec/server/setup.ts', 'utf8'), /sendOrderAck/);
  });
});
