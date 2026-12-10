import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { JOB_KEYS, applyMigration, markMigrationApplied, saveMaintFile, startJob, undoRun, type JobKey } from '@/modules/maintenance/server/maintenance';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Back to the page with a relative Location (user 06-12-2026 "upload / dry run not working"): an absolute URL built
// from req.url can carry the container's bind address (HOSTNAME=0.0.0.0) or the wrong host behind a tunnel, and the
// browser then lands nowhere after the click. A relative 303 always returns to the page the user is on.
const back = (_req: Request, msg: string, err = false) => {
  const q = new URLSearchParams({ [err ? 'err' : 'msg']: msg.slice(0, 900) });
  return new NextResponse(null, { status: 303, headers: { Location: `/admin/maintenance?${q}` } });
};

/** Admin maintenance actions (forms on /admin/maintenance): migrate, mark, upload, run, undo. */
export async function POST(req: Request) {
  const auth = await requireUser(['Admin']);
  // Shown on the page in red instead of a bare JSON screen (session expired, password change due, role).
  if (auth.error) return back(req, `Not done: ${((await auth.error.json().catch(() => ({}))) as { error?: string }).error ?? 'sign in again as Admin / Management'}`, true);
  const user = auth.user;
  try {
    const fd = await req.formData();
    const op = String(fd.get('op') ?? '');
    if (op === 'migrate') return back(req, await applyMigration(String(fd.get('name') ?? ''), user));
    if (op === 'mark') return back(req, await markMigrationApplied(String(fd.get('name') ?? ''), user));
    if (op === 'upload') {
      const out: string[] = [];
      // One box per expected file ("slot:<name>" – any file name) plus the common box (names matched).
      for (const [k, v] of fd.entries()) {
        if (typeof v === 'string' || !v.size) continue;
        const slot = k.startsWith('slot:') ? k.slice(5) : null;
        if (!slot && k !== 'files') continue;
        out.push(await saveMaintFile(v.name, Buffer.from(await v.arrayBuffer()), user, slot));
      }
      return back(req, out.length ? out.join(' ') : 'No file chosen.', !out.length);
    }
    if (op === 'run') {
      const job = String(fd.get('job') ?? '') as JobKey;
      if (!JOB_KEYS.includes(job)) throw new UserError('Unknown job.');
      const mode = fd.get('mode') === 'APPLY' ? 'APPLY' : 'DRY';
      if (mode === 'APPLY' && fd.get('confirm') !== 'yes') throw new UserError('Tick "I have checked the dry-run report" to apply.');
      const from = String(fd.get('from') ?? '').trim() || null;
      const input = String(fd.get('input') ?? '').trim() || null;
      return back(req, await startJob(job, mode, user, from, input));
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
