import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { poPhrases, projectPhrase } from '@/lib/orders/mailThreads';
import { watchFromThreadTexts } from '@/modules/orders/server/statusWatch';
import { mapThreads, openOrderKeys, type ArchiveThreadInput } from '@/modules/orderMails/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Order -> Mail threads, for the n8n mail reader. Header x-api-key: N8N_API_KEY.
 *
 * GET  /api/n8n/order-mail-threads
 *   The open orders' match keys, so n8n can search the archive: { orders: [{ orderId, poNumber,
 *   searchTerms: [PO no., last part, docket no., project words], domains }] }.
 *
 * POST /api/n8n/order-mail-threads
 *   { threads: [{ threadId, subject, sender, to, cc, date, firstDate?, msgCount, text? }], orderId? }
 *   (archive columns: thread_id, subject, sender, to_details, cc_details, date, msg_count, body +
 *   attach_names as text). Without orderId the server matcher maps each thread to the open orders by
 *   PO no., docket no., project (subject) and client domain; with orderId all go to that order.
 *   Upserts the mappings (threads removed by hand stay removed). Answer: the counts.
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const keys = await openOrderKeys();
    return Response.json({
      orders: keys.map((k) => ({
        orderId: k.orderId,
        poNumber: k.poNumber,
        searchTerms: [...new Set([...poPhrases(k.poNumber).map((p) => p.trim()), k.docketNo ?? '', projectPhrase(k.project)?.trim() ?? ''].filter(Boolean))],
        domains: k.domains,
      })),
    });
  } catch (e) {
    console.error('[n8n order-mail-threads GET]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json()) as { threads?: unknown; orderId?: unknown };
    const list = Array.isArray(body.threads) ? body.threads : [];
    if (!list.length) throw new UserError('threads[] is missing.');
    if (list.length > 500) throw new UserError('At most 500 threads per call.');
    const threads: ArchiveThreadInput[] = list.map((x) => {
      const t = (x ?? {}) as Record<string, unknown>;
      const s = (k: string, ...alt: string[]) => {
        for (const key of [k, ...alt]) if (t[key] != null) return String(t[key]);
        return null;
      };
      return {
        threadId: s('threadId', 'thread_id') ?? '',
        subject: s('subject'),
        sender: s('sender'),
        to: s('to', 'to_details'),
        cc: s('cc', 'cc_details'),
        date: s('date', 'lastDate'),
        firstDate: s('firstDate'),
        msgCount: t.msgCount != null ? Number(t.msgCount) : t.msg_count != null ? Number(t.msg_count) : null,
        text: [s('text', 'body'), s('attachNames', 'attach_names')].filter(Boolean).join('\n').slice(0, 200_000),
      };
    });
    const orderId = body.orderId == null || body.orderId === '' ? undefined : Number(body.orderId);
    if (orderId !== undefined && !(Number.isInteger(orderId) && orderId > 0)) throw new UserError('orderId is not valid.');
    const mapped = await mapThreads(threads, { source: 'N8N', orderId, by: 'n8n' });
    // PO rejected / cancelled mails raise a check for Puja (Puja 06-12-2026); never blocks the mapping.
    const poChecks = await watchFromThreadTexts(threads).catch(() => 0);
    return Response.json({ ...mapped, poChecks });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n order-mail-threads POST]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
