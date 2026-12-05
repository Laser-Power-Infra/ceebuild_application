import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { checkReceiptFile, checkReportXlsx, importOpts, templateXlsx } from '@/modules/stores/server/receiptImport';

export const dynamic = 'force-dynamic';

const xlsx = (buf: Buffer, name: string) =>
  new Response(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' } });

/** Blank template for the stores Excel import. */
export async function GET() {
  const auth = await requireUser(rolesWith('stock.edit'));
  if (auth.error) return auth.error;
  return xlsx(await templateXlsx(), 'stores-receipts-template.xlsx');
}

/** Check file (dry run): the row-by-row report as Excel; nothing is written. */
export async function POST(req: NextRequest) {
  const auth = await requireUser(rolesWith('stock.edit'));
  if (auth.error) return auth.error;
  const fd = await req.formData();
  const file = fd.get('file');
  const input = Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string'));
  try {
    const r = await checkReceiptFile(file instanceof File ? file : null, importOpts(input, false));
    return xlsx(checkReportXlsx(r.rows), `stores-import-check-${r.fileName.replace(/\.[^.]+$/, '').replace(/[^\w.\-]+/g, '_')}.xlsx`);
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
