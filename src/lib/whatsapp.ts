import 'server-only';
import { waNumber, waText, mentionTags } from './whatsappText';
import { botSender, pickSender, pujaSender } from './wa/sender';

export { waNumber, waText };

/**
 * WhatsApp alerts (Rev 2 §2 escalations) through the office Evolution API (notification-service
 * repo, instance "reminder-bot", LAN :6026). The instance key comes from EVOLUTION_API_KEY on the
 * server, or from the n8n request that asks for the alert (n8n keeps it in the workflow).
 */
const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
const baseUrl = () => (clean(process.env.EVOLUTION_URL) || 'http://192.168.1.190:6026').replace(/\/+$/, '');
/** Number a message goes from: Puja's own when it is set up, else the app's (src/lib/wa/sender.ts). */
const from = (to: string, key?: string | null) => {
  const s = pickSender(to, process.env, key);
  if (!s) throw new Error('WhatsApp is not set up: EVOLUTION_API_KEY missing.');
  return s;
};

/** Before every text: not the same message twice to a chat (src/lib/wa/preSend.ts). */
const duplicate = async (chat: string, text: string) => (await import('./wa/preSend')).duplicateInChat(chat, waText(text)).catch(() => null);
/** Every text the app sends is kept in the message record at once – the next duplicate check reads it. */
const record = async (chat: string, text: string, id: string | undefined) => {
  if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) return;
  await (await import('@/modules/stores/server/waLog')).recordOwnSend({ messageId: id, chatJid: chat.includes('@') ? chat : `${chat}@s.whatsapp.net`, body: waText(text) }).catch(() => null);
};

/** True when the office Evolution API key is on the server (WhatsApp for alerts and vendor notices). */
export const evolutionConfigured = () => !!(botSender(process.env) || pujaSender(process.env));

export async function sendWhatsApp(to: string[], text: string, key?: string | null): Promise<{ to: string; ok: boolean; id?: string; error?: string }[]> {
  const out = [];
  for (const raw of to) {
    const number = waNumber(raw);
    if (!number) {
      out.push({ to: raw, ok: false, error: 'not a mobile number' });
      continue;
    }
    const by = from(number, key);
    const dup = await duplicate(number, text);
    if (dup) {
      out.push({ to: number, ok: false, error: dup });
      continue;
    }
    try {
      const res = await fetch(`${baseUrl()}/message/sendText/${encodeURIComponent(by.instance)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: by.key },
        body: JSON.stringify({ number, text: waText(text) }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = (await res.json().catch(() => ({}))) as { key?: { id?: string }; message?: unknown };
      if (res.ok) await record(number, text, body.key?.id);
      out.push(res.ok ? { to: number, ok: true, id: body.key?.id } : { to: number, ok: false, error: `${res.status} ${JSON.stringify(body).slice(0, 200)}` });
    } catch (e) {
      out.push({ to: number, ok: false, error: (e as Error).message });
    }
  }
  return out;
}

/**
 * Text to a WhatsApp group with people tagged (Puja 20-12-2026: one message per item, tagged, in the group). The text
 * carries "@91xxxxxxxxxx" for each tagged number; Evolution v2 reads `mentioned`, v1 `options.mentions`.
 */
export async function sendWhatsAppMention(groupJid: string, text: string, mention: string[], key?: string | null): Promise<{ to: string; ok: boolean; id?: string; error?: string }> {
  const by = from(groupJid, key);
  const nums = mention.map((m) => waNumber(m)).filter((x): x is string => !!x && !x.endsWith('@g.us'));
  const dup = await duplicate(groupJid, text);
  if (dup) return { to: groupJid, ok: false, error: dup };
  try {
    const res = await fetch(`${baseUrl()}/message/sendText/${encodeURIComponent(by.instance)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: by.key },
      body: JSON.stringify({ number: groupJid, text: waText(text), ...mentionTags(nums) }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { key?: { id?: string } };
    if (res.ok) await record(groupJid, text, body.key?.id);
    return res.ok ? { to: groupJid, ok: true, id: body.key?.id } : { to: groupJid, ok: false, error: `${res.status} ${JSON.stringify(body).slice(0, 200)}` };
  } catch (e) {
    return { to: groupJid, ok: false, error: (e as Error).message };
  }
}

/**
 * A document (PDF) with a caption, to a group (people tagged) or a number (Puja 20-12-2026: DI -> Accounts group with
 * the draft tax invoice attached). Evolution v2 /message/sendMedia with base64 media.
 */
export async function sendWhatsAppDocument(to: string, file: { base64: string; fileName: string; mimetype: string }, caption: string, mention: string[] = [], key?: string | null): Promise<{ to: string; ok: boolean; id?: string; error?: string }> {
  const by = from(to, key);
  const number = to.endsWith('@g.us') ? to : waNumber(to);
  if (!number) return { to, ok: false, error: 'not a mobile number' };
  const nums = mention.map((m) => waNumber(m)).filter((x): x is string => !!x && !x.endsWith('@g.us'));
  try {
    const res = await fetch(`${baseUrl()}/message/sendMedia/${encodeURIComponent(by.instance)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: by.key },
      body: JSON.stringify({ number, mediatype: 'document', mimetype: file.mimetype, media: file.base64, fileName: file.fileName, caption: waText(caption), ...mentionTags(nums) }),
      signal: AbortSignal.timeout(60_000 + Math.ceil(file.base64.length / 1e6) * 5_000),
    });
    const body = (await res.json().catch(() => ({}))) as { key?: { id?: string } };
    return res.ok ? { to: number, ok: true, id: body.key?.id } : { to: number, ok: false, error: `${res.status} ${JSON.stringify(body).slice(0, 200)}` };
  } catch (e) {
    return { to: number, ok: false, error: (e as Error).message };
  }
}

/** Delete a message the app sent, for everyone (Evolution; WhatsApp allows it for about 2 days after sending). */
export async function deleteWhatsAppForEveryone(remoteJid: string, id: string, key?: string | null): Promise<{ ok: boolean; error?: string }> {
  // The message may have gone from either number (before / after Puja's number was set up): both are tried.
  const tries = [pickSender(remoteJid, process.env, key), botSender(process.env, key)].filter((x, i, l): x is NonNullable<typeof x> => !!x && l.findIndex((y) => y?.instance === x.instance) === i);
  if (!tries.length) return { ok: false, error: 'EVOLUTION_API_KEY missing' };
  let error = '';
  for (const by of tries) {
    try {
      const res = await fetch(`${baseUrl()}/chat/deleteMessageForEveryone/${encodeURIComponent(by.instance)}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', apikey: by.key },
        body: JSON.stringify({ id, remoteJid, fromMe: true }),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return { ok: true };
      error = `${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  return { ok: false, error };
}

/** Reply in a chat quoting an earlier message the app sent, people tagged (Puja 21-12-2026: "validated – not pending"). */
export async function sendWhatsAppReply(remoteJid: string, text: string, quotedId: string, mention: string[], key?: string | null): Promise<{ to: string; ok: boolean; id?: string; error?: string }> {
  const by = from(remoteJid, key);
  const nums = mention.map((m) => waNumber(m)).filter((x): x is string => !!x && !x.endsWith('@g.us'));
  try {
    const res = await fetch(`${baseUrl()}/message/sendText/${encodeURIComponent(by.instance)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: by.key },
      body: JSON.stringify({ number: remoteJid, text: waText(text), ...(nums.length ? { mentioned: nums } : {}), quoted: { key: { id: quotedId, remoteJid, fromMe: true }, message: { conversation: '' } }, options: { ...(nums.length ? { mentions: { mentioned: nums } } : {}), quoted: { key: { id: quotedId, remoteJid, fromMe: true } } } }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { key?: { id?: string } };
    return res.ok ? { to: remoteJid, ok: true, id: body.key?.id } : { to: remoteJid, ok: false, error: `${res.status} ${JSON.stringify(body).slice(0, 200)}` };
  } catch (e) {
    return { to: remoteJid, ok: false, error: (e as Error).message };
  }
}
