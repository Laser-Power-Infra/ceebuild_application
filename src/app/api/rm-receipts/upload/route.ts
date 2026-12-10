import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { TC_UPLOAD_CAP } from '@/lib/stores/tc';
import { storeStagedUpload } from '@/modules/factory/server/photos';

export const dynamic = 'force-dynamic';

/**
 * RM receipt files (Puja 01-12-2026): photos of the material, the mill test certificate and (purchase entry) the invoice /
 * e-way bill. Stored under rm-receipts/ (the receipt only accepts keys from here). Store / Production (Factory) may upload.
 * Puja 10-12-2026 ("TC not added"): PDF or photo up to 20 MB, type by extension when the phone sends none, one file per
 * request, every failure a plain sentence for the box (src/lib/factory/uploadFile.ts).
 * POST form-data { file } -> { key, name }
 */
export async function POST(req: Request) {
  const auth = await requireUser(rolesWith(TC_UPLOAD_CAP));
  if (auth.error) return auth.error;
  const r = await storeStagedUpload(await req.formData().catch(() => null), 'rm-receipts');
  return NextResponse.json(r.body, { status: r.status });
}
