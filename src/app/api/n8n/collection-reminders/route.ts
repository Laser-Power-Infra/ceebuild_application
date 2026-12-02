import { isN8nRequest } from '@/lib/n8n';
import { generateReminders, listReminders } from '@/modules/orderExec/server/credit';

export const dynamic = 'force-dynamic';

/**
 * n8n → app (daily): creates the collection reminders due today – day 0 / 7 / 15 / 30 past due,
 * escalation to Puja at 30 and management at 60 days (Execution settings) – and returns the open
 * drafts { created, open: [{ id, client, invoiceNo, stage, escalateTo, balance, draft }] }.
 * Nothing is mailed by the app; the drafts are worked from Billing → Credit control.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const { created } = await generateReminders();
    const open = (await listReminders({ open: true })).filter((r) => r.status === 'DRAFT');
    return Response.json({ created, open: open.map((r) => ({ id: r.id, client: r.client, invoiceNo: r.invoiceNo, poNumber: r.poNumber, stage: r.stage, escalateTo: r.escalateTo, balance: r.balance, draft: r.draft })) });
  } catch (e) {
    console.error('[n8n collection-reminders]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
