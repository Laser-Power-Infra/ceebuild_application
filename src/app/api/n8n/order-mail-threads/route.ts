import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { poPhrases, projectPhrase } from '@/lib/orders/mailThreads';
import { watchFromThreadTexts } from '@/modules/orders/server/statusWatch';
import { mapThreads, openOrderKeys, type ArchiveThreadInput } from '@/modules/orderMails/server';
import { recordMailJobRun } from '@/modules/orderMails/server/sync';
import { orderMcEntries } from '@/modules/orders/server/mfgClearance';
import type { McEntry } from '@/lib/orders/mfgClearance';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Order -> Mail threads, for the n8n mail reader. Header x-api-key: N8N_API_KEY.
 *
 * GET  /api/n8n/order-mail-threads
 *   The open orders' match keys, so n8n can search the archive: { orders: [{ orderId, poNumber,
 *   searchTerms: [PO no., last part, docket no., project words, MC nos.], domains }] }.
 *
 * POST /api/n8n/order-mail-threads
 *   { threads: [{ threadId, subject, sender, to, cc, date, firstDate?, msgCount, text? }], orderId? }
 *   (archive columns: thread_id, subject, sender, to_details, cc_details, date, msg_count, body +
 *   attach_names as text). Without orderId each thread is scored against the open orders (rule 230,
 *   src/modules/orderMails/server/sync.ts): one clear order with its PO / MC / docket no. = linked (logged), several
 *   orders or words only = "Mails to confirm"; with orderId all go to that order. Threads removed by hand stay
 *   removed. Answer: the counts. Every call is recorded as the run time of job "order-mail-threads".
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const keys = await openOrderKeys();
    // Rule 230: MC nos. (order MC register) are search terms too – an MC mail often names no PO no. (KESCo R826Y-063).
    const mcs = await orderMcEntries(keys.map((k) => k.orderId)).catch(() => new Map<number, McEntry[]>());
    const mcOf = (id: number) => (mcs.get(id) ?? []).filter((e) => e.mcNo && e.status !== 'DISMISSED').map((e) => String(e.mcNo).trim()).filter((m) => m.replace(/[^0-9A-Za-z]/g, '').length >= 5);
    await recordMailJobRun('order-mail-threads', `GET: search terms of ${keys.length} open order(s)`);
    return Response.json({
      orders: keys.map((k) => ({
        orderId: k.orderId,
        poNumber: k.poNumber,
        searchTerms: [...new Set([...poPhrases(k.poNumber).map((p) => p.trim()), k.docketNo ?? '', projectPhrase(k.project)?.trim() ?? '', ...mcOf(k.orderId)].filter(Boolean))],
        domains: k.domains,
      })),
    });
  } catch (e) {
    console.error('[n8n order-mail-threads GET]', e);
    await recordMailJobRun('order-mail-threads', `GET failed: ${(e as Error).message}`, 'ERROR');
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
        // Attachment names (comma / semicolon / | separated in the archive column) – weak words of a file name count.
        fileNames: (s('attachNames', 'attach_names') ?? '').split(/\s*[|;,\n]\s*/).map((x) => x.trim()).filter(Boolean).slice(0, 50),
      };
    });
    const orderId = body.orderId == null || body.orderId === '' ? undefined : Number(body.orderId);
    if (orderId !== undefined && !(Number.isInteger(orderId) && orderId > 0)) throw new UserError('orderId is not valid.');
    const mapped = await mapThreads(threads, { source: 'N8N', orderId, by: 'n8n' });
    // PO rejected / cancelled mails raise a check for Puja (Puja 06-12-2026); never blocks the mapping.
    const poChecks = await watchFromThreadTexts(threads).catch(() => 0);
    await recordMailJobRun('order-mail-threads', `POST: ${JSON.stringify(mapped)}`.slice(0, 2000));
    return Response.json({ ...mapped, poChecks });
  } catch (e) {
    // n8n ran (an empty / bad call is still a run); only a server failure marks the run ERROR.
    await recordMailJobRun('order-mail-threads', `POST: ${(e as Error).message}`, e instanceof UserError ? 'OK' : 'ERROR');
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n order-mail-threads POST]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
