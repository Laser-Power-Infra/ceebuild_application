import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { JOB_KEYS, applyMigration, markMigrationApplied, saveMaintFile, startJob, undoRun, type JobKey } from '@/modules/maintenance/server/maintenance';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const back = (req: Request, msg: string, err = false) => {
  const u = new URL('/admin/maintenance', req.url);
  u.searchParams.set(err ? 'err' : 'msg', msg.slice(0, 900));
  return NextResponse.redirect(u, 303);
};

/** Admin maintenance actions (forms on /admin/maintenance): migrate, mark, upload, run, undo. */
export async function POST(req: Request) {
  const auth = await requireUser(['Admin']);
  if (auth.error) return auth.error;
  const user = auth.user;
  try {
    const fd = await req.formData();
    const op = String(fd.get('op') ?? '');
    if (op === 'migrate') return back(req, await applyMigration(String(fd.get('name') ?? ''), user));
    if (op === 'mark') return back(req, await markMigrationApplied(String(fd.get('name') ?? ''), user));
    if (op === 'upload') {
      const out: string[] = [];
      for (const v of fd.getAll('files')) {
        if (typeof v === 'string' || !v.size) continue;
        out.push(await saveMaintFile(v.name, Buffer.from(await v.arrayBuffer()), user));
      }
      return back(req, out.length ? out.join(' ') : 'No file chosen.', !out.length);
    }
    if (op === 'run') {
      const job = String(fd.get('job') ?? '') as JobKey;
      if (!JOB_KEYS.includes(job)) throw new UserError('Unknown job.');
      const mode = fd.get('mode') === 'APPLY' ? 'APPLY' : 'DRY';
      if (mode === 'APPLY' && fd.get('confirm') !== 'yes') throw new UserError('Tick "I have checked the dry-run report" to apply.');
      const from = String(fd.get('from') ?? '').trim() || null;
      return back(req, await startJob(job, mode, user, from));
    }
    if (op === 'undo') {
      if (fd.get('confirm') !== 'yes') throw new UserError('Tick the confirmation to undo.');
      return back(req, await undoRun(Number(fd.get('id')), user));
    }
    throw new UserError('Unknown action.');
  } catch (e) {
    if (!(e instanceof UserError)) console.error('[maintenance]', e);
    return back(req, (e as Error).message ?? 'Failed', true);
  }
}
