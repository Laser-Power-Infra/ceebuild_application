import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { applyDriveCallback } from '@/modules/orderExec/server/drive';

export const dynamic = 'force-dynamic';

/**
 * n8n → app: order Drive folders (spec 7C, 11 fixed sub-folders). Header x-api-key: N8N_API_KEY.
 * The dashboard asks n8n (webhook "order-drive-folders", only when Execution settings
 * DRIVE_FOLDERS_ENABLED = true) with { orderId, parentName, share, folders: [{ key, name }] }.
 * n8n creates the folders (anyone-with-link EDITOR) and posts back here:
 *   { orderId, folders: [{ key: "01_PO", id: "<drive id>", url: "https://drive.google.com/…", modifiedTime?, modifiedBy? }] }
 * A periodic Drive watch posts { orderId, folders: [{ key, modifiedTime, modifiedBy }] }: a change after the
 * app's last recorded write is flagged "edited outside the app" on the order.
 * Reply: { status: "OK", updated, flagged } or { error }.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new UserError('Send one JSON object.');
    return Response.json(await applyDriveCallback(body as Record<string, unknown>));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n order-drive-folders]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
