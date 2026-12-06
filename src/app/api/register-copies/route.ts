import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { registerEditCap, rolesWith, type Capability } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { getObject, s3Configured } from '@/lib/s3';
import { driveRedirect } from '@/lib/fileLink';
import { attachToEntry, copyFile, isCopyRegister, uploadCopy, type CopyRegister } from '@/modules/registers/server/dispatchDocs';

export const dynamic = 'force-dynamic';

// Invoice / dispatch / galvanising challan / annealing (outside job-work) challan copies (user 05-12-2026).
// POST form-data { register, docType, file, orderId?, entryId? } -> OCR proposal (+ linked when entryId is given).
// GET ?id=<order_documents id> opens the stored copy.

const EDIT_CAP: Partial<Record<CopyRegister, Capability>> = { outside: 'production.edit', packing: 'packing.edit', tsale: 'accounts.edit', tscrap: 'accounts.edit', scrap: 'stock.edit' };
const editCap = (r: CopyRegister): Capability => EDIT_CAP[r] ?? registerEditCap(r);
// Invoice copies carry prices: billing.view (never Production). Others: registers.view. Decided by the stored key's folder.
const viewCap = (key: string): Capability => (key.startsWith('dispatch-docs/invoice/') || key.startsWith('dispatch-docs/dispatch/') || key.startsWith('dispatch-docs/legacy/') || /^dispatch-docs\/(tsale|tscrap|scrap)\//.test(key) ? 'billing.view' : 'registers.view');

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const register = String(form?.get('register') ?? '');
  if (!isCopyRegister(register)) return NextResponse.json({ error: 'Unknown register.' }, { status: 400 });
  const auth = await requireUser(rolesWith(editCap(register)));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const file = form?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'No file provided' }, { status: 400 });
  const docType = String(form?.get('docType') ?? 'INVOICE_COPY');
  const entryId = Number(form?.get('entryId') ?? 0);
  const orderId = Number(form?.get('orderId') ?? 0);
  try {
    const r = entryId > 0 ? await attachToEntry(register, entryId, docType, file, auth.user) : await uploadCopy({ orderId: orderId > 0 ? orderId : null, register, docType, file }, auth.user);
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error('[register-copies]', e);
    return NextResponse.json({ error: 'Could not store the copy.' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const f = await copyFile(id);
  if (!f || f.key.includes('..')) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const auth = await requireUser(rolesWith(viewCap(f.key)));
  if (auth.error) return auth.error;
  // Drive store: open the Drive link directly (anyone with the link), the app only checks access.
  const toDrive = await driveRedirect(f.key, req);
  if (toDrive) return toDrive;
  const object = await getObject(f.key);
  if (!object) return NextResponse.json({ error: 'File not found' }, { status: 404 });
  const name = f.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const inline = /^(application\/pdf|image\/)/.test(object.contentType);
  return new Response(Buffer.from(object.body), {
    headers: {
      'Content-Type': inline ? object.contentType : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
