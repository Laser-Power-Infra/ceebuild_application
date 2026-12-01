import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { legacyFilesWorkbook } from '@/modules/legacyFiles/server/query';

export const dynamic = 'force-dynamic';

// Excel of the legacy downloads with the page's filters (type, status, project, mark, q); the
// failure log is ?status=FAILED.
export async function GET(req: Request) {
  const auth = await requireUser(rolesWith('drawings.view'));
  if (auth.error) return auth.error;
  const sp = new URL(req.url).searchParams;
  const f = { type: sp.get('type') ?? '', status: sp.get('status') ?? '', project: sp.get('project') ?? '', mark: sp.get('mark') ?? '', q: sp.get('q') ?? '' };
  const buf = await legacyFilesWorkbook(f);
  const name = `Legacy_files${f.status === 'FAILED' ? '_failures' : ''}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
