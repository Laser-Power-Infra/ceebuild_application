/**
 * Next.js instrumentation hook: runs once when the server starts. Starts the in-app scheduler
 * (src/modules/scheduler/server/runner.ts) on the nodejs runtime only, and only when the server's
 * env has SCHEDULER_ENABLED=1 (local dev and tests never fire jobs).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.SCHEDULER_ENABLED !== '1' || process.env.NODE_ENV === 'test') return;
  await (await import('./modules/maintenance/server/maintenance')).applyPendingMigrations().catch((e: Error) => console.error('[migrations]', e.message));
  void import('./modules/maintenance/server/onceFixes').then((m) => m.runOnceFixes()).catch((e: Error) => console.error('[once]', e.message));
  const { startScheduler } = await import('./modules/scheduler/server/runner');
  startScheduler();
  // Puja 25-12-2026 "upay nikalo": a Tally mapping run cut by this restart (deploy) runs again (after the once-fixes start).
  setTimeout(() => void import('./modules/finance/server/tallyMapping').then((m) => m.resumeCutTallyMapping()).then((r) => console.log('[tally mapping resume]', r)).catch((e: Error) => console.error('[tally mapping resume]', e.message)), 90_000);
  // Speed 23-12-2026: Home's heavy reads are computed once now, not by the first person who opens Home.
  void import('./modules/cockpit/server/homeCache').then((m) => m.warmHomeCache()).catch((e: Error) => console.error('[cache]', e.message));
}

/**
 * Server errors of pages / actions put on record (Puja 25-12-2026, error after each stage entry): edit_logs table
 * app_errors with the path, route and the real message (the browser only gets a reference).
 */
export async function onRequestError(err: unknown, request: { path?: string; method?: string }, context: { routePath?: string; routeType?: string; renderSource?: string }) {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const e = err as Error & { digest?: string };
    const { prisma } = await import('./lib/prisma');
    await prisma.editLog.create({
      data: {
        tableName: 'app_errors',
        recordId: 0,
        fieldName: `${request?.method ?? ''} ${request?.path ?? ''}`.slice(0, 300),
        oldValue: `server ${context?.routeType ?? ''} ${context?.routePath ?? ''} ${context?.renderSource ?? ''} ref ${e?.digest ?? ''}`.slice(0, 300),
        newValue: `${String(e?.message ?? err).slice(0, 1500)}\n${String(e?.stack ?? '').slice(0, 2500)}`,
        userName: 'server',
      },
    });
  } catch {
    // never fail the request on logging
  }
}
