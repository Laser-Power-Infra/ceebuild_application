import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { checkFoundFile, foundReportXlsx, foundTemplateXlsx } from '@/modules/stores/server/foundImport';

export const dynamic = 'force-dynamic';

const xlsx = (buf: Buffer, name: string) =>
  new Response(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' } });

/** Template for the found-stock bulk upload (Section / Stage dropdowns). */
export async function GET() {
  const auth = await requireUser(rolesWith('stock.edit'));
  if (auth.error) return auth.error;
  return xlsx(await foundTemplateXlsx(), 'found-stock-template.xlsx');
}

/** Check file (dry run): row report as Excel, nothing saved. */
export async function POST(req: NextRequest) {
  const auth = await requireUser(rolesWith('stock.edit'));
  if (auth.error) return auth.error;
  const file = (await req.formData()).get('file');
  try {
    const r = await checkFoundFile(file instanceof File ? file : null);
    return xlsx(foundReportXlsx(r.rows), `found-stock-check-${r.fileName.replace(/\.[^.]+$/, '').replace(/[^\w.\-]+/g, '_')}.xlsx`);
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
