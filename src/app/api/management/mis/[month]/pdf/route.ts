import { requireUser } from '@/lib/auth/server';
import { isN8nRequest } from '@/lib/n8n';
import { renderMis } from '@/modules/management/server/mis';

export const dynamic = 'force-dynamic';

/** Monthly MIS PDF (admin users, or n8n with its API key for the mail on the 5th). */
export async function GET(req: Request, { params }: { params: Promise<{ month: string }> }) {
  if (!isN8nRequest(req)) {
    const auth = await requireUser(['Admin']);
    if (auth.error) return auth.error;
  }
  const { month } = await params;
  if (!/^\d{4}-\d{2}$/.test(month)) return Response.json({ error: 'Month as yyyy-mm' }, { status: 400 });
  try {
    const bytes = await renderMis(month);
    return new Response(Buffer.from(bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Ceebuild-MIS-${month}.pdf"` } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 404 });
  }
}
