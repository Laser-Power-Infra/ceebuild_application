/**
 * Tally data mapped on arrival (rule 243, Puja 11-12-2026: after "remove any switch, keep it auto on – as soon as a TC
 * is uploaded, data is extracted" and the same for drawings: "same for the Tally data too"; "backward mapping of Tally
 * to the legacy data which was to be entered on the app is missing").
 * Every Tally load (n8n /api/n8n/tally-import, scheduler tally-sync-load, scripts/tally_import.ts, tally_from_syncdb.ts,
 * tally_from_sqlite.ts) runs right after the load, in this order, every rule-based Tally mapping – no on/off switch;
 * the daily job "tally-mapping" runs the same chain for anything missed. Linked records are never re-matched or
 * overridden (each mapping's own rule); AI ranking only where it was before (sales map, capped by SALES_MAP_AI_MAX,
 * on the n8n load only). One "Tally mapping run" line per run on Admin › Scheduler (job tally-mapping).
 * Pure: steps + the log line. The runner is src/modules/finance/server/tallyMapping.ts.
 */

export const TALLY_MAPPING_JOB = 'tally-mapping';
/** Daily catch-up (IST cron): after the 07:00 sync load and the 07:45–08:00 jobs. */
export const TALLY_MAPPING_SCHEDULE = '30 8 * * *';
export const TALLY_MAPPING_LABEL = 'Tally mapping run (after every Tally load + daily catch-up 08:30)';
export const TALLY_MAPPING_DESCRIPTION =
  'Rule 243: right after every Tally load (n8n, sync DB, scripts) and daily for anything missed – generic steel size per voucher, purchase / job-work recon links, sales -> orders, receipts -> orders, delivery notes -> orders, job-work bills (legacy match + orders), unbilled dispatch, galvanising Tally challans, legacy cycle (LEGACY indent -> Tally purchase -> sold). Always on; linked records are never re-matched.';

export type TallyMappingStepKey = 'voucherSize' | 'purchaseRecon' | 'sales' | 'receipts' | 'deliveryNotes' | 'jwLegacy' | 'jwOrders' | 'unbilled' | 'galvChallans' | 'legacyCycle';

/** The chain, in order: sizes before the cycle (purchase sections), sales before receipts / notes / unbilled / cycle. */
export const TALLY_MAPPING_STEPS: readonly { key: TallyMappingStepKey; label: string; where: string }[] = [
  { key: 'voucherSize', label: 'Steel size per voucher', where: 'src/modules/fix/server/voucherSize.ts runVoucherSizeAutoSave' },
  { key: 'purchaseRecon', label: 'Purchase / job-work recon links', where: 'src/modules/finance/server/tallyLinks.ts refreshTallyLinks' },
  { key: 'sales', label: 'Sales -> orders', where: 'src/modules/finance/server/salesOrderMap.ts runSalesOrderAutoLink' },
  { key: 'receipts', label: 'Receipts -> orders', where: 'src/modules/finance/server/receiptMap.ts runReceiptAutoLink' },
  { key: 'deliveryNotes', label: 'Delivery notes -> orders', where: 'src/modules/dispatch/server/dnOrders.ts runDnOrderAutoLink' },
  { key: 'jwLegacy', label: 'Job-work bills – legacy match', where: 'src/modules/accounts/server/billMatch.ts runJwLegacyMatch' },
  { key: 'jwOrders', label: 'Job-work bills -> orders', where: 'src/modules/accounts/server/jwOrders.ts runJwOrderAutoLink' },
  { key: 'unbilled', label: 'Unbilled dispatch', where: 'src/modules/dispatch/server/unbilled.ts runUnbilledAutoLink' },
  { key: 'galvChallans', label: 'Galvanising Tally challans', where: 'src/modules/registers/server/galvTallyLink.ts runGalvTallyChallanMatch' },
  { key: 'legacyCycle', label: 'Legacy cycle (backward mapping)', where: 'src/modules/legacy/server/legacyCycle.ts runLegacyCycle' },
];

export interface TallyMappingStepResult {
  key: TallyMappingStepKey;
  ok: boolean;
  ms: number;
  result?: unknown;
  error?: string;
}

/** Counts shown per step (in this order); zero counts are left out. */
const COUNT_LABELS: [string, string][] = [
  ['saved', 'saved'],
  ['linked', 'linked'],
  ['inserted', 'new'],
  ['extended', 'extended'],
  ['poSet', 'PO set'],
  ['restored', 'restored'],
  ['ai', 'AI'],
  ['noOrder', 'no order'],
  ['onAccount', 'on account'],
  ['flagged', 'flagged'],
  ['unclear', 'unclear'],
  ['red', 'red'],
  ['pending', 'pending'],
];

/** Short counts of one step's result ("3 linked, 2 unclear"); a text result (job-work legacy) gives its auto-linked count. */
export function stepCounts(result: unknown): string {
  if (typeof result === 'string') {
    const m = /(\d+) auto-linked/.exec(result);
    return m ? `${m[1]} linked` : result.slice(0, 80);
  }
  if (!result || typeof result !== 'object') return '–';
  const r = result as Record<string, unknown>;
  if (typeof r.error === 'string') return r.error.slice(0, 80);
  const parts = COUNT_LABELS.filter(([k]) => typeof r[k] === 'number' && (r[k] as number) > 0).map(([k, label]) => `${r[k]} ${label}`);
  const skipped = typeof r.skipped === 'string' ? ` (${r.skipped.slice(0, 60)})` : '';
  return `${parts.length ? parts.join(', ') : 'nothing new'}${skipped}`;
}

/** The "Tally mapping run" log line: trigger, then each step's counts; failed steps named with their error. */
export function mappingRunLine(trigger: string, steps: TallyMappingStepResult[]): string {
  const label = new Map(TALLY_MAPPING_STEPS.map((s) => [s.key, s.label]));
  const body = steps.map((s) => `${label.get(s.key) ?? s.key}: ${s.ok ? stepCounts(s.result) : `FAILED – ${(s.error ?? '').slice(0, 120)}`}`).join(' · ');
  return `Tally mapping run (${trigger}): ${body}`;
}

/** A queued run while one is running: one more run right after it (any trigger asking for AI keeps AI on). */
export function mergeQueued<T extends { trigger: string; ai?: boolean }>(queued: T | null, next: T): T {
  if (!queued) return next;
  const triggers = [...new Set([...queued.trigger.split(' + '), next.trigger])].join(' + ');
  return { ...queued, ...next, trigger: triggers.slice(0, 200), ai: !!(queued.ai || next.ai) };
}
