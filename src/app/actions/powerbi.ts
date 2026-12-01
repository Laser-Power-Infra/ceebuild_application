'use server';

import { after } from 'next/server';
import { write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { finishWithAlert, safeExecute, startRun } from '@/modules/powerbi/server/run';

/** "Run now" on Legacy data > S11 Power BI (Admin): starts the run on the server and returns its id. */
export async function runPowerBiNowAction(mode: unknown) {
  return write(
    async (user) => {
      const kind = mode === 'DISCOVER' ? 'DISCOVER' : 'EXTRACT';
      const id = await startRun(kind, user.name);
      after(async () => {
        await finishWithAlert(await safeExecute(id, kind));
      });
      return { runId: id };
    },
    { roles: ADMIN_ROLES, fallback: 'Power BI run could not start' },
  );
}
