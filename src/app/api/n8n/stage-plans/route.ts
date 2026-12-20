import { isN8nRequest } from '@/lib/n8n';
import { runDailyStagePlans, runHourlyCutQuestion } from '@/modules/factory/server/stagePlanWa';

export const dynamic = 'force-dynamic';

/**
 * Daily stage plans / hourly cutting question (Puja 20-12-2026). The in-app scheduler runs them; this route is for a
 * manual run or preview. POST { kind?: 'daily' | 'hourly', dryRun?: boolean }  header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const b = (await req.json().catch(() => ({}))) as { kind?: unknown; dryRun?: unknown };
    const dryRun = b.dryRun !== false;
    return Response.json(b.kind === 'hourly' ? await runHourlyCutQuestion({ dryRun }) : await runDailyStagePlans({ dryRun }));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
