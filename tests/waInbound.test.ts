import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEvolutionMessage, webhookItems } from '@/lib/wa/inbound';

test('group reply quoting an app message', () => {
  const body = { event: 'messages.upsert', data: { key: { remoteJid: '120363@g.us', fromMe: false, id: 'ABC', participant: '919836465917@s.whatsapp.net' }, pushName: 'Souren', message: { extendedTextMessage: { text: 'done', contextInfo: { stanzaId: '3EB0X' } } }, messageTimestamp: 1797800000 } };
  const [it] = webhookItems(body);
  const m = parseEvolutionMessage(it)!;
  assert.equal(m.sender, '919836465917');
  assert.equal(m.body, 'done');
  assert.equal(m.quotedId, '3EB0X');
  assert.equal(m.fromMe, false);
});
test('own text in a personal chat; other events ignored', () => {
  const m = parseEvolutionMessage({ key: { remoteJid: '918820044755@s.whatsapp.net', fromMe: true, id: 'Z' }, message: { conversation: 'hi' } })!;
  assert.equal(m.fromMe, true);
  assert.equal(m.sender, '918820044755');
  assert.deepEqual(webhookItems({ event: 'connection.update', data: {} }), []);
});
