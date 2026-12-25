import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth/server';

// Audit trail for the dashboard's Logs tab. proxy.ts lets every GET through without a login,
// and the log holds full snapshots of deleted records and user emails, so a login is required here.
export async function GET(req: Request) {
  const auth = await requireUser();
  if (auth.error) return auth.error;
  try {
    const { searchParams } = new URL(req.url);
    const tableName = searchParams.get('tableName');
    const search = searchParams.get('search')?.trim();
    const contains = { contains: search, mode: 'insensitive' as const };

    const logs = await prisma.editLog.findMany({
      where: {
        ...(tableName ? { tableName } : {}),
        ...(search
          ? {
              OR: [
                { fieldName: contains },
                { oldValue: contains },
                { newValue: contains },
                { userName: contains },
                ...(/^\d{1,9}$/.test(search) ? [{ recordId: Number(search) }] : []),
              ],
            }
          : {}),
      },
      orderBy: { id: 'desc' },
      // shortcut: newest 500 only, add paging if the Logs tab needs older history
      take: 500,
    });

    return NextResponse.json({ logs });
  } catch (error) {
    console.error('Error fetching logs:', error);
    return NextResponse.json({ error: 'Failed to fetch logs' }, { status: 500 });
  }
}

// Page errors seen in the browser (Puja 25-12-2026: "har entry ke baad ye issue"): the error screen posts the error so it is
// on record (edit_logs table app_errors, path + message + reference) – the server hides its own error text otherwise.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.error) return auth.error;
  try {
    const b = (await req.json().catch(() => ({}))) as { path?: string; message?: string; digest?: string; stack?: string };
    await prisma.editLog.create({
      data: {
        tableName: 'app_errors',
        recordId: 0,
        fieldName: String(b.path ?? '').slice(0, 300),
        oldValue: b.digest ? `ref ${String(b.digest).slice(0, 60)}` : 'client',
        newValue: `${String(b.message ?? '').slice(0, 1500)}\n${String(b.stack ?? '').slice(0, 2000)}`,
        userName: auth.user.name,
      },
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
