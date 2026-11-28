import { NextResponse } from 'next/server';
import { getQapPdf } from '@/modules/qap/server/service';

/** Stored QAP PDF of an order: latest revision, or ?rev=N. Read access like every other GET. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isSafeInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'Invalid order id' }, { status: 400 });
  const revParam = new URL(req.url).searchParams.get('rev');
  const rev = revParam === null || revParam === '' ? undefined : Number(revParam);
  if (rev !== undefined && (!Number.isSafeInteger(rev) || rev < 0)) return NextResponse.json({ error: 'Invalid revision' }, { status: 400 });
  try {
    const f = await getQapPdf(orderId, rev);
    if (!f) return NextResponse.json({ error: 'QAP not found' }, { status: 404 });
    const download = new URL(req.url).searchParams.get('download') === '1';
    return new Response(Buffer.from(f.pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${f.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('QAP PDF failed', err);
    return NextResponse.json({ error: 'Failed to load the QAP PDF' }, { status: 500 });
  }
}
