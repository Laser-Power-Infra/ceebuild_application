import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { mailsForN8n, markMailFromN8n } from '@/modules/costing/server/rmEnquiry';

export const dynamic = 'force-dynamic';

/**
 * Steel rate enquiries (Puja 06-12-2026). The app never sends mail itself: n8n (Gmail node on Puja's Laser mailbox,
 * never info@thepptsolution.com) polls GET for QUEUED mails – { mailbox, mails: [{ mailId, enquiryId, supplier, to,
 * subject, body }] } – sends each and confirms with POST { mailId, status: "SENT", messageId, threadId } or
 * { mailId, status: "FAILED", error }. Confirming twice changes nothing.
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await mailsForN8n());
  } catch (e) {
    console.error('[n8n rm-enquiries GET]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json();
    const rows: Record<string, unknown>[] = Array.isArray(body) ? body : [body];
    if (!rows.length || rows.length > 50) throw new UserError('Send 1 to 50 rows.');
    const results: Record<string, unknown>[] = [];
    for (const r of rows) {
      try {
        results.push(await markMailFromN8n(r ?? {}));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        results.push({ error: e.message, mailId: r?.mailId ?? null });
      }
    }
    return Response.json(Array.isArray(body) ? { results } : results[0], { status: results.every((r) => 'error' in r) ? 400 : 200 });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n rm-enquiries POST]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
