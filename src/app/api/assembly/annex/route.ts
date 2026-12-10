import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { buildAnnexPdf } from '@/modules/assembly/server/annex';

export const dynamic = 'force-dynamic';

/**
 * Assembly & part drawing annexure of an order (rule 217, Puja 10-12-2026) as ONE PDF, built on request from the
 * latest revisions: cover, AD-00, every assembly drawing (status stamped), and with &parts=1 every per-mark part
 * drawing in mark order.  ?order=<order id>[&parts=1][&download=1]
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser(rolesWith('drawings.file'));
  if (auth.error) return auth.error;
  const orderId = Number(req.nextUrl.searchParams.get('order'));
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'order=<id> is required' }, { status: 400 });
  const parts = /^(1|true|yes)$/i.test(req.nextUrl.searchParams.get('parts') ?? '');
  const download = /^(1|true|yes)$/i.test(req.nextUrl.searchParams.get('download') ?? '');
  try {
    const r = await buildAnnexPdf(orderId, { parts });
    return new Response(Buffer.from(r.bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${r.fileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (e) {
    const msg = e instanceof UserError ? e.message : `Could not build the annexure: ${(e as Error)?.message ?? 'unknown error'}`;
    if (!(e instanceof UserError)) console.error('assembly/annex:', e);
    const esc = msg.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    return new NextResponse(`<!doctype html><meta charset="utf-8"><title>Assembly drawing annexure</title><body style="font:14px system-ui;margin:40px"><h3 style="color:#b45309">Assembly drawing annexure</h3><p>${esc}</p></body>`, {
      status: e instanceof UserError ? 404 : 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
}
