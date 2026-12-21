import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { deliveryChallanData } from '@/modules/dispatch/server/dispatchLines';
import { deliveryChallanHtml, singleDispatchDocHtml } from '@/lib/dispatch/challanHtml';

export const dynamic = 'force-dynamic';

// Dispatch documents (Puja 18/19-12-2026): /api/dispatch/challan?id=<dispatch id>[&print=1][&only=challan] – delivery challan +
// packing list (party line items) + guarantee certificate, with the Ceebuild logo. Opens as a print page.
export async function GET(req: Request) {
  const auth = await requireUser(rolesWith('registers.view'));
  if (auth.error) return auth.error;
  const sp = new URL(req.url).searchParams;
  const id = Number(sp.get('id'));
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Dispatch id missing.' }, { status: 400 });
  try {
    if (sp.get('format') === 'pdf') {
      // Same documents as one A4 PDF (Puja 20-12-2026) – the file the dispatch intimation attaches.
      const { readFile } = await import('node:fs/promises');
      const path = await import('node:path');
      const { renderDispatchDocsPdf } = await import('@/lib/dispatch/dispatchDocsPdf');
      const data = await deliveryChallanData(id);
      const logo = await readFile(path.join(process.cwd(), 'public', 'ceebuild-logo.png')).catch(() => null);
      const bytes = await renderDispatchDocsPdf(data, logo ? new Uint8Array(logo) : null);
      return new Response(Buffer.from(bytes), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Dispatch_documents_${String(data.challanNo).replace(/[^A-Za-z0-9-]+/g, '_')}.pdf"`, 'Cache-Control': 'private, no-store' } });
    }
    const only = sp.get('only');
    // Dispatch Docs tab (Puja 21-12-2026): &only=packing / &only=guarantee opens that document on its own.
    if (only === 'packing' || only === 'guarantee') {
      const html = singleDispatchDocHtml(await deliveryChallanData(id), only, { autoPrint: sp.get('print') === '1' });
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
    }
    const html = deliveryChallanHtml(await deliveryChallanData(id), { autoPrint: sp.get('print') === '1', withDocs: only !== 'challan' });
    return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
