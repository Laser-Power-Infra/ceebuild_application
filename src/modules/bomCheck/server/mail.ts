import 'server-only';
import { prisma } from '@/lib/prisma';
import { callN8n, n8nConfigured } from '@/lib/n8n';
import { MAIL_FROM } from '@/modules/inspection/server/calls';

// Mail to Puja for a failed BOM check, through the app's mail path (n8n workflow "ceebuild-send-mail",
// as inspection calls). Guarded: never sent from tests (node --test), dry runs, or when
// BOM_CHECK_MAIL=off; the run records why no mail went.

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
  const to = (ps?.bomCheckApproverEmail ?? '').split(/[;,\s]+/).filter((x) => /@/.test(x));
  if (!to.length) return { status: 'FAILED', error: 'no approver mail in plan settings' };
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: run.docketId }, select: { partyName: true } });
  const base = (process.env.NEXTAUTH_URL ?? '').replace(/\/+$/, '');
  const failed = run.results.filter((r) => r.status === 'FAIL' || r.status === 'PENDING');
  const body = [
    'Dear Madam,',
    '',
    `The automatic BOM check of docket ${run.docketNo ?? run.docketId} (${docket?.partyName ?? ''}) did not pass (run #${run.id}, ${run.createdAt.toISOString().slice(0, 16).replace('T', ' ')}; trigger: ${run.trigger}${run.triggeredByName ? ` by ${run.triggeredByName}` : ''}).`,
    run.hardFail ? 'There is a HARD FAIL (material / finish, unit, drawing match or section missing): the BOM must be corrected – it cannot be approved. The offer stays blocked.' : 'Only soft checks failed: you may approve or send it back.',
    '',
    ...failed.flatMap((r) => [`${r.checkCode} ${r.title} – ${r.status === 'PENDING' ? 'PENDING' : r.hardFail ? 'FAIL (hard)' : 'FAIL'}`, `  Rule: ${r.reason.slice(0, 800)}`, ...(r.explanation && r.explanation !== r.reason ? [`  Explanation: ${r.explanation.slice(0, 800)}`] : []), '']),
    ...(run.hardFail ? [] : [`APPROVE: ${base}${approvalPath(run.docketId, run.id, 'approve')}`]),
    `SEND BACK: ${base}${approvalPath(run.docketId, run.id, 'sendback')}`,
    `Full report: ${base}${approvalPath(run.docketId, run.id)}`,
    '',
    '(Sign in to the Ceebuild app; your approval to send the offer is unchanged.)',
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
