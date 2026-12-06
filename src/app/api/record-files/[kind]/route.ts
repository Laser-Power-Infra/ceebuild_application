import { NextResponse, type NextRequest } from 'next/server';
import { randomBytes } from 'crypto';
import { requireUser } from '@/lib/auth/server';
import { rolesWith, type Capability } from '@/lib/auth/permissions';
import { prisma } from '@/lib/prisma';
import { cleanFileName, getObject, putObject, s3Configured } from '@/lib/s3';
import { driveRedirect } from '@/lib/fileLink';

export const dynamic = 'force-dynamic';

// Files of the round-3 purchase / vendor / inspection records (02-12-2026):
//   bill        small cash / emergency purchase bill photo   (purchase_cash_buys)
//   ack         vendor PO acknowledgement copy               (purchase_vendor_acks)
//   gst         GST portal screenshot / print                 (vendor_gst_checks)
//   nomination  inspection nomination letter                  (inspection_nominations)
// POST form-data { file } -> { key, name }; GET ?id=<row id> opens the stored file.

const KINDS: Record<string, { prefix: string; upload: Capability; view: Capability }> = {
  bill: { prefix: 'purchase-bills/', upload: 'purchase.propose', view: 'po.view' },
  ack: { prefix: 'purchase-acks/', upload: 'purchase.propose', view: 'po.view' },
  gst: { prefix: 'vendor-compliance/', upload: 'vendors.edit', view: 'vendors.view' },
  nomination: { prefix: 'inspection-nominations/', upload: 'inspectionCall.raise', view: 'registers.view' },
};
const MAX = 15 * 1024 * 1024;
const OK_TYPES = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

export async function POST(req: NextRequest, ctx: { params: Promise<{ kind: string }> }) {
  const k = KINDS[(await ctx.params).kind];
  if (!k) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const auth = await requireUser(rolesWith(k.upload));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'No file provided' }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: 'File is larger than 15 MB' }, { status: 413 });
  if (!OK_TYPES.test(file.type)) return NextResponse.json({ error: 'Only photos (JPG / PNG / WEBP / HEIC) or PDF' }, { status: 415 });
  const key = `${k.prefix}${randomBytes(8).toString('hex')}_${Date.now().toString(36)}_${cleanFileName(file.name)}`;
  await putObject(key, Buffer.from(await file.arrayBuffer()), file.type);
  return NextResponse.json({ key, name: file.name });
}

async function lookup(kind: string, id: number): Promise<{ key: string | null; name: string | null } | null> {
  if (kind === 'bill') return prisma.purchaseCashBuy.findUnique({ where: { id }, select: { billFileKey: true, billFileName: true } }).then((r) => r && { key: r.billFileKey, name: r.billFileName });
  if (kind === 'ack') return prisma.purchaseVendorAck.findUnique({ where: { id }, select: { fileKey: true, fileName: true } }).then((r) => r && { key: r.fileKey, name: r.fileName });
  if (kind === 'gst') return prisma.vendorGstCheck.findUnique({ where: { id }, select: { fileKey: true, fileName: true } }).then((r) => r && { key: r.fileKey, name: r.fileName });
  if (kind === 'nomination') return prisma.inspectionNomination.findUnique({ where: { id }, select: { fileKey: true, fileName: true } }).then((r) => r && { key: r.fileKey, name: r.fileName });
  return null;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ kind: string }> }) {
  const kind = (await ctx.params).kind;
  const k = KINDS[kind];
  if (!k) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const auth = await requireUser(rolesWith(k.view));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const id = Number(req.nextUrl.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const row = await lookup(kind, id);
  const key = row?.key ?? '';
  if (!key.startsWith(k.prefix) || key.includes('..')) return NextResponse.json({ error: 'No file on this record' }, { status: 404 });
  // Drive store: open the Drive link directly (anyone with the link), the app only checks access.
  const toDrive = await driveRedirect(key, req);
  if (toDrive) return toDrive;
  const object = await getObject(key);
  if (!object) return NextResponse.json({ error: 'File not found' }, { status: 404 });
  const name = (row?.name || key.split('/').pop()!).replace(/[^a-zA-Z0-9._-]/g, '_');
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
