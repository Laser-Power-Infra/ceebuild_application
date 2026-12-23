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
  // Speed 23-12-2026: Home's heavy reads are computed once now, not by the first person who opens Home.
  void import('./modules/cockpit/server/homeCache').then((m) => m.warmHomeCache()).catch((e: Error) => console.error('[cache]', e.message));
}
