import test from 'node:test';
import assert from 'node:assert/strict';
import { botSender, pickSender, pujaSender } from '../src/lib/wa/sender';

const bot = { EVOLUTION_API_KEY: 'k1' };
const both = { ...bot, EVOLUTION_SEND_INSTANCE: '"puja"', EVOLUTION_SEND_KEY: 'k2' };

test('not set up = the app number, as before', () => {
  assert.deepEqual(pickSender('919876543210', bot), { instance: 'reminder-bot', key: 'k1', own: false });
  assert.equal(pickSender('919876543210', { EVOLUTION_SEND_INSTANCE: 'puja' }), null);
  assert.equal(pujaSender({ ...bot, EVOLUTION_SEND_INSTANCE: 'puja' }), null);
  assert.equal(botSender({}, 'fromN8n')?.key, 'fromN8n');
});

test('set up = people and groups from Puja\'s number', () => {
  assert.deepEqual(pickSender('919876543210', both), { instance: 'puja', key: 'k2', own: true });
  assert.equal(pickSender('120363041942137931@g.us', both)?.instance, 'puja');
});

test('to Puja herself = the app number, in every spelling', () => {
  for (const n of ['918820044755', '8820044755', '+91 88200 44755', '918820044755@s.whatsapp.net']) assert.equal(pickSender(n, both)?.instance, 'reminder-bot');
  assert.equal(pickSender('919674755238', both)?.instance, 'puja');
  assert.equal(pickSender('919674755238', { ...both, EVOLUTION_SEND_NUMBER: '96747 55238' })?.instance, 'reminder-bot');
});
