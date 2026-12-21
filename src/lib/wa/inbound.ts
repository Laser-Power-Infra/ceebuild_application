// WhatsApp message record (Puja 21-12-2026: "sabhi incoming and outgoing messages record honge"). Pure part
// (tests/waInbound.test.ts): reads an Evolution "messages.upsert" webhook item into one record.

export interface WaMsg {
  messageId: string;
  chatJid: string;
  fromMe: boolean;
  sender: string | null;
  senderName: string | null;
  body: string | null;
  kind: string;
  quotedId: string | null;
  sentAt: Date | null;
}

type Any = Record<string, unknown>;
const o = (v: unknown): Any => (v && typeof v === 'object' ? (v as Any) : {});

export function parseEvolutionMessage(item: unknown): WaMsg | null {
  const d = o(item);
  const key = o(d.key);
  const id = String(key.id ?? '');
  const chat = String(key.remoteJid ?? '');
  if (!id || !chat || chat === 'status@broadcast') return null;
  const m = o(d.message);
  const ext = o(m.extendedTextMessage);
  const ctx = o(ext.contextInfo ?? o(m.imageMessage).contextInfo ?? o(m.documentMessage).contextInfo);
  const kinds: [string, string | null][] = [
    ['text', (m.conversation as string) ?? null],
    ['text', (ext.text as string) ?? null],
    ['image', (o(m.imageMessage).caption as string) ?? (m.imageMessage ? '[image]' : null)],
    ['document', (o(m.documentMessage).caption as string) ?? (m.documentMessage ? `[document] ${o(m.documentMessage).fileName ?? ''}`.trim() : null)],
    ['document', m.documentWithCaptionMessage ? String(o(o(o(m.documentWithCaptionMessage).message).documentMessage).caption ?? '[document]') : null],
    ['audio', m.audioMessage ? '[voice / audio]' : null],
    ['video', (o(m.videoMessage).caption as string) ?? (m.videoMessage ? '[video]' : null)],
    ['reaction', m.reactionMessage ? `[reaction ${o(m.reactionMessage).text ?? ''}]` : null],
    ['deleted', m.protocolMessage ? '[message deleted / edited]' : null],
  ];
  const hit = kinds.find(([, t]) => t !== null && t !== undefined);
  const participant = String(key.participant ?? d.participant ?? '') || (chat.endsWith('@g.us') ? '' : chat);
  const ts = Number(d.messageTimestamp ?? 0);
  return {
    messageId: id,
    chatJid: chat,
    fromMe: key.fromMe === true,
    sender: participant ? participant.replace(/@.*$/, '') : null,
    senderName: (d.pushName as string) ?? null,
    body: hit ? String(hit[1]).slice(0, 4000) : null,
    kind: hit ? hit[0] : 'other',
    quotedId: (ctx.stanzaId as string) ?? null,
    sentAt: ts ? new Date(ts * 1000) : null,
  };
}

/** Webhook body: { event, data } with data one item or an array (Evolution v1 / v2). */
export function webhookItems(body: unknown): unknown[] {
  const b = o(body);
  const ev = String(b.event ?? '').toLowerCase();
  if (ev && !/messages[._]upsert|messages[._]set|send[._]message/.test(ev)) return [];
  const d = b.data;
  if (Array.isArray(d)) return d;
  const dd = o(d);
  if (Array.isArray(dd.messages)) return dd.messages as unknown[];
  return d ? [d] : [];
}
