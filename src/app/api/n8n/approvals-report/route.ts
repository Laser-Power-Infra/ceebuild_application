import { isN8nRequest } from '@/lib/n8n';
import { approvalsReport } from '@/modules/controls/server/approvalQueue';

export const dynamic = 'force-dynamic';

/**
 * n8n monthly (1st): approvals report of a month per approval type – approved / rejected / escalated,
 * decided by WhatsApp link, average hours, by approver. POST { month?: "yyyy-mm" } (default last month).
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { month?: string };
    const d = new Date(Date.now() + 5.5 * 3600000);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - 1);
    const month = body.month ?? d.toISOString().slice(0, 7);
    return Response.json({ month, rows: await approvalsReport(month) });
  } catch (e) {
    console.error('[n8n approvals-report]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
