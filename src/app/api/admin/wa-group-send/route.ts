import { requireUser, auditUser } from '@/lib/auth/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Admin: send a message (optionally with one PDF / document) to a WhatsApp group from the app's number (AI Team) –
 * Puja 23-12-2026 ("AI Team wale no se bhejo"), used for client documents such as MOMs / drawings.
 * POST multipart: group (exact WhatsApp group name, the app number must be a member), text, file (optional, ≤ 15 MB).
 * Sent at once (an Admin's explicit send, not a staff reminder, so the staff-hours hold does not apply).
 * The file is kept in S3 and the send is recorded in wa_outbox (kind CLIENT_DOCUMENT) + wa_outbox_events + edit_logs.
 */
export async function POST(req: Request) {
  const auth = await requireUser(['Admin']);
  if (auth.error) return auth.error;
  const user = auth.user;
  try {
    const fd = await req.formData();
    const group = String(fd.get('group') ?? '').trim();
    const text = String(fd.get('text') ?? '').trim().slice(0, 3800);
    const file = fd.get('file');
    if (!group) return Response.json({ error: 'group is required' }, { status: 400 });
    if (!text && !(file instanceof File)) return Response.json({ error: 'text or file is required' }, { status: 400 });
    const { groupJid } = await import('@/modules/factory/server/stagePlanWa');
    const jid = await groupJid(group);
    if (!jid) return Response.json({ error: `group "${group}" not found on the app's WhatsApp number` }, { status: 404 });

    let key: string | null = null;
    let name: string | null = null;
    let b64: string | null = null;
    let mime = 'application/pdf';
    if (file instanceof File && file.size > 0) {
      if (file.size > 15 * 1024 * 1024) return Response.json({ error: 'file larger than 15 MB' }, { status: 400 });
      const buf = Buffer.from(await file.arrayBuffer());
      name = file.name.replace(/[^\w .()-]/g, '_').slice(0, 150) || 'document.pdf';
      mime = file.type || 'application/pdf';
      key = `wa-client-docs/${Date.now()}-${name}`;
      await (await import('@/lib/s3')).putObject(key, buf, mime);
      b64 = buf.toString('base64');
    }
    const row = await prisma.waOutbox.create({
      data: { kind: 'CLIENT_DOCUMENT', toNumber: null, toName: group, body: text || name || '', groupName: group, attachmentKey: key, attachmentName: name, status: 'SENDING', createdByName: user.name },
    });
    const wa = await import('@/lib/whatsapp');
    const res = b64 ? await wa.sendWhatsAppDocument(jid, { base64: b64, fileName: name!, mimetype: mime }, text, []) : (await wa.sendWhatsAppMention(jid, text, []));
    await prisma.waOutbox.update({
      where: { id: row.id },
      data: res.ok ? { status: 'SENT', sentAt: new Date(), providerId: res.id ?? null, error: `in group ${group}` } : { status: 'FAILED', error: (res.error ?? 'not sent').slice(0, 500) },
    });
    await (await import('@/lib/wa/events')).waEvent([row.id], res.ok ? 'SENT' : 'FAILED', { detail: name ?? 'text', sentTo: group, by: user.name }).catch(() => undefined);
    await prisma.editLog
      .create({ data: { tableName: 'wa_outbox', recordId: row.id, fieldName: 'client_document', oldValue: null, newValue: `${res.ok ? 'Sent' : 'Failed'} to ${group}: ${name ?? ''} ${text.slice(0, 200)}`, ...auditUser(user) } })
      .catch(() => undefined);
    return Response.json(res.ok ? { ok: true, outbox: row.id } : { ok: false, outbox: row.id, error: res.error }, { status: res.ok ? 200 : 502 });
  } catch (e) {
    console.error('[admin wa-group-send]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
