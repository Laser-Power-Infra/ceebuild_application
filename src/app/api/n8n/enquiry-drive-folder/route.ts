import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { applyEnquiryDriveCallback } from '@/modules/enquiry/server/meta';

export const dynamic = 'force-dynamic';

/**
 * n8n → app: Drive folder per enquiry (Puja 01-12-2026 §1). Header x-api-key: N8N_API_KEY.
 * The dashboard asks n8n (webhook "enquiry-drive-folder", only when enquiry_item_settings.enquiry_drive_enabled)
 * with { action: "create", intakeId, rootName, folderName, share: anyone/writer } or, when the enquiry is won,
 * { action: "move", intakeId, folderId, orderId, targetParentOf: <an order sub-folder id>, targetName }.
 * n8n posts back { intakeId, action, id?, url?, error? }. Reply { status: "OK", driveStatus } or { error }.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new UserError('Send one JSON object.');
    return Response.json(await applyEnquiryDriveCallback(body as Record<string, unknown>));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n enquiry-drive-folder]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
