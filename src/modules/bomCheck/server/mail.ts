import 'server-only';
import { prisma } from '@/lib/prisma';
import { callN8n, n8nConfigured } from '@/lib/n8n';
import { MAIL_FROM } from '@/modules/inspection/server/calls';

// Mail for a failed BOM check – to plan_settings.bom_check_alert_email (Satya, Puja 09-12-2026; migration
// 20261214170000), else the approver mail as before – through the app's mail path (n8n workflow "ceebuild-send-mail",
// as inspection calls). Guarded: never sent from tests (node --test), dry runs, or when
// BOM_CHECK_MAIL=off; the run records why no mail went.

const MONEY_CHECKS = new Set(['C10', 'C12']);

export function mailGuard(): string | null {
  if (process.env.NODE_TEST_CONTEXT) return 'test run – mail blocked';
  if (String(process.env.BOM_CHECK_MAIL ?? '').toLowerCase() === 'off') return 'BOM_CHECK_MAIL=off – mail blocked';
  if (!n8nConfigured()) return 'n8n mail not set up on this server';
  return null;
}

export const approvalPath = (docketId: number, runId: number, action?: 'approve' | 'sendback') => `/costing/docket/${docketId}/bom-check/${runId}${action ? `?action=${action}` : ''}`;

export async function mailPuja(runId: number): Promise<{ status: string; error?: string }> {
  const run = await prisma.bomCheckRun.findUnique({ where: { id: runId }, include: { results: { orderBy: { id: 'asc' } } } });
  if (!run) return { status: 'FAILED', error: 'run not found' };
  const guard = mailGuard();
  if (guard) return { status: 'SKIPPED', error: guard };
  const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { bomCheckApproverEmail: true } });
  const alert = await bomCheckAlertEmail();
  const to = (alert ?? ps?.bomCheckApproverEmail ?? '').split(/[;,\s]+/).filter((x) => /@/.test(x));
  if (!to.length) return { status: 'FAILED', error: 'no BOM check mail in plan settings' };
  const toPuja = !alert;
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: run.docketId }, select: { partyName: true } });
  const base = (process.env.NEXTAUTH_URL ?? '').replace(/\/+$/, '');
  const failed = run.results.filter((r) => r.status === 'FAIL' || r.status === 'PENDING');
  const body = [
    toPuja ? 'Dear Madam,' : 'Dear Sir,',
    '',
    `The automatic BOM check of docket ${run.docketNo ?? run.docketId} (${docket?.partyName ?? ''}) did not pass (run #${run.id}, ${run.createdAt.toISOString().slice(0, 16).replace('T', ' ')}; trigger: ${run.trigger}${run.triggeredByName ? ` by ${run.triggeredByName}` : ''}).`,
    run.hardFail
      ? 'There is a HARD FAIL (material / finish, unit, drawing match or section missing): the BOM must be corrected – it cannot be approved. The offer stays blocked.'
      : toPuja
        ? 'Only soft checks failed: you may approve or send it back.'
        : 'Only soft checks failed: please check the BOM and correct it, or ask Puja to approve it in the app.',
    '',
    ...failed.flatMap((r) => {
      const head = `${r.checkCode} ${r.title} – ${r.status === 'PENDING' ? 'PENDING' : r.hardFail ? 'FAIL (hard)' : 'FAIL'}`;
      // Satya has no money view: the price checks (C10 history, C12 costing) are named only.
      if (!toPuja && MONEY_CHECKS.has(r.checkCode)) return [head, '  Price check – Puja reviews it in the app.', ''];
      return [head, `  Rule: ${r.reason.slice(0, 800)}`, ...(r.explanation && r.explanation !== r.reason ? [`  Explanation: ${r.explanation.slice(0, 800)}`] : []), ''];
    }),
    ...(run.hardFail || !toPuja ? [] : [`APPROVE: ${base}${approvalPath(run.docketId, run.id, 'approve')}`]),
    ...(toPuja ? [`SEND BACK: ${base}${approvalPath(run.docketId, run.id, 'sendback')}`] : []),
    `Full report: ${base}${approvalPath(run.docketId, run.id)}`,
    '',
    toPuja ? '(Sign in to the Ceebuild app; your approval to send the offer is unchanged.)' : '(Sign in to the Ceebuild app. No prices in this mail; approval stays with Puja.)',
  ].join('\n');
  const res = await callN8n<{ ok?: boolean; messageId?: string; error?: string }>(
    'ceebuild-send-mail',
    {
      from: MAIL_FROM,
      to,
      cc: [],
      subject: `CEEBUILD : BOM check ${run.hardFail ? 'HARD FAIL' : 'needs approval'} – ${run.docketNo ?? run.docketId} – ${failed.map((r) => r.checkCode).join(', ')}`,
      body,
      attachments: [],
      ref: { kind: 'BOM_CHECK', runId: run.id, docketId: run.docketId },
    },
    AbortSignal.timeout(60_000),
  );
  if (!res || res.ok === false) return { status: 'FAILED', error: res?.error ?? 'n8n refused' };
  await prisma.editLog.create({ data: { tableName: 'bom_check_runs', recordId: run.id, fieldName: 'mail', oldValue: null, newValue: `mailed to ${to.join(', ')}${res.messageId ? ` (${res.messageId})` : ''}`, userName: 'BOM check (auto)' } });
  return { status: 'SENT' };
}

/** plan_settings.bom_check_alert_email (migration 20261214170000); null = column missing or empty -> approver mail. */
export async function bomCheckAlertEmail(): Promise<string | null> {
  try {
    const has = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT 1 AS n FROM information_schema.columns WHERE table_name = 'plan_settings' AND column_name = 'bom_check_alert_email' LIMIT 1`);
    if (!has.length) return null;
    const r = await prisma.$queryRawUnsafe<{ v: string | null }[]>(`SELECT bom_check_alert_email AS v FROM plan_settings WHERE id = 1`);
    const v = (r[0]?.v ?? '').trim();
    return v && /@/.test(v) ? v : null;
  } catch {
    return null;
  }
}
