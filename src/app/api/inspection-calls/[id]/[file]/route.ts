import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { callAnnexureXlsx, callLetterPdf } from '@/modules/inspection/server/calls';

/**
 * Inspection call downloads: /api/inspection-calls/<id>/letter.pdf (covering letter + Annexure-A)
 * and /api/inspection-calls/<id>/annexure.xlsx. GET is public like every other view (src/proxy.ts).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  const callId = Number(id);
  if (!Number.isInteger(callId) || callId <= 0) return NextResponse.json({ error: 'Invalid call id' }, { status: 400 });
  try {
    const download = new URL(req.url).searchParams.get('download') === '1';
    if (file === 'letter.pdf') {
      const { fileName, bytes } = await callLetterPdf(callId);
      return new Response(Buffer.from(bytes), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${fileName}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    }
    if (file === 'annexure.xlsx') {
      const { fileName, bytes } = await callAnnexureXlsx(callId);
      return new Response(new Uint8Array(bytes), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${fileName}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    }
    return NextResponse.json({ error: 'Unknown file' }, { status: 404 });
  } catch (err) {
    if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: 404 });
    console.error('inspection call file', err);
    return NextResponse.json({ error: 'Could not make the file' }, { status: 500 });
  }
}
