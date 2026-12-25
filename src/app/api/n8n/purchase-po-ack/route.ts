import { isN8nRequest, N8N_USER } from '@/lib/n8n';
import { markAck } from '@/modules/purchase/server/appPo';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { poRefKey } from '@/lib/purchase/appPo';

export const dynamic = 'force-dynamic';

/**
 * Supplier acknowledgement of our purchase PO (rule 372): n8n posts { poNo, promisedDate? (yyyy-mm-dd) } when the
 * supplier replies on the PO thread. Header x-api-key: N8N_API_KEY.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const b = (await req.json().catch(() => ({}))) as { poNo?: string; promisedDate?: string | null };
    const key = poRefKey(b.poNo);
    if (!key) return Response.json({ error: 'poNo missing' }, { status: 400 });
    const rows = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM purchase_pos WHERE regexp_replace(upper(po_no), '[^A-Z0-9]', '', 'g') = ${key}`);
    if (rows.length !== 1) return Response.json({ error: `PO ${b.poNo} not found` }, { status: 404 });
    return Response.json({ ok: true, result: await markAck(rows[0].id, b.promisedDate ?? null, N8N_USER) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
