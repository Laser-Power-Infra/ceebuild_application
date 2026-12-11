import { after } from 'next/server';
import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { importTallyRows } from '@/modules/finance/server/tallyImport';

export const dynamic = 'force-dynamic';
// The Tally mapping run continues after the response (Next `after()`), within the route's max duration.
export const maxDuration = 3600;

/**
 * Daily Tally auto-sync (Puja 01-12-2026). n8n posts the rows of one or more Tally reports (as exported,
 * JSON objects with the Tally column names):
 *   { report: "T01", rows: [ { GUID, ALTERID, DATE, VOUCHERNUMBER, ... }, ... ] }
 *   { report: "T10", asOnDate: "2026-12-01", rows: [...] }          (outstanding snapshots need the report date)
 *   { reports: [ { report, asOnDate?, rows }, ... ] }                (several at once)
 *   add dryRun: true for a reconciliation without writing.
 * Allowed reports: every code in TALLY_REPORTS (T01-T18 + T02O / T08O; see /finance/tally-coverage). Append by GUID, never deleted; rows before
 * 01-04-2025 are skipped. Reply per report: { report, table, runId, rowsIn, inserted, updated, unchanged,
 * skippedBeforeFrom, rejected, errors[] }. The app never connects to Tally itself.
 * Rule 243 (Puja 11-12-2026, "same for the Tally data too"): after every real load the whole Tally mapping chain runs in
 * the background (src/modules/finance/server/tallyMapping.ts) – every rule-based mapping, whatever report came, no
 * switch; its "Tally mapping run" line is on Admin › Scheduler. The reply does not wait for it (mapping: "started").
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const list = (Array.isArray(body?.reports) ? body.reports : [body]) as Record<string, unknown>[];
    if (!list.length || list.length > 20) throw new UserError('Send 1 to 20 reports.');
    const results = [];
    for (const r of list) {
      try {
        results.push(
          await importTallyRows(String(r?.report ?? ''), (r?.rows ?? []) as Record<string, unknown>[], {
            source: 'N8N',
            fileName: typeof r?.fileName === 'string' ? r.fileName : null,
            asOnDate: typeof r?.asOnDate === 'string' ? r.asOnDate : null,
            dryRun: r?.dryRun === true || body?.dryRun === true,
            byName: 'n8n (automatic)',
          }),
        );
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        results.push({ report: r?.report ?? null, error: e.message });
      }
    }
    const failed = results.filter((x) => 'error' in x).length;
    // Rule 243: a real load (not a dry run) starts the Tally mapping run right after the response – sales, receipts,
    // delivery notes, job-work bills, purchase recon, steel sizes, unbilled dispatch, galvanising challans, legacy cycle.
    const loaded = results.filter((x): x is Awaited<ReturnType<typeof importTallyRows>> => !('error' in x) && !x.dryRun).map((x) => x.report);
    const mapping = loaded.length ? 'started' : 'not run (nothing loaded)';
    if (loaded.length)
      after(async () => {
        const { runTallyMapping } = await import('@/modules/finance/server/tallyMapping');
        await runTallyMapping({ trigger: `n8n tally-import ${[...new Set(loaded)].join(', ')}`.slice(0, 200), ai: true }).catch((e) => console.error('[n8n tally-import] mapping', e));
      });
    const reply = Array.isArray(body?.reports) ? { results, mapping } : { ...results[0], mapping };
    return Response.json(reply, { status: failed === results.length ? 400 : 200 });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n tally-import]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
