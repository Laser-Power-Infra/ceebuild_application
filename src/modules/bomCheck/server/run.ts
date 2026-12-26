import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { claudeJson, claudeRunSettings } from '@/lib/ai/claudeRead';
import { RunBudget } from '@/lib/ai/runBudget';
import { runChecks } from '@/lib/bomCheck/rules';
import { EXPLAIN_PROMPT, EXPLAIN_SCHEMA, explanationItems, fallbackExplanations, mergeExplanations, runOutcome } from '@/lib/bomCheck/gate';
import { type CheckResult, type RunStatus } from '@/lib/bomCheck/types';
import { loadDocket } from './load';

// One BOM check run of a docket (Puja 01-12-2026). Rules decide; AI only explains (one lite-model call
// per failed run, all differences batched). Dry run: nothing written, no mail.

export interface RunOptions {
  trigger: string;
  triggerDetail?: string | null;
  byName?: string | null;
  /** Compute only: no run row, no status change, no mail, no new AI reading / explanation. */
  dryRun?: boolean;
  /** Run even when this BOM version already has a run. */
  force?: boolean;
  /** Dry run: still allow AI (reading / explanation). */
  allowAi?: boolean;
  /** Do not start the offer auto-send after the run (scripts). */
  skipOffer?: boolean;
}

export interface RunSummary {
  docketId: number;
  docketNo: string | null;
  runId: number | null;
  skipped: boolean;
  status: RunStatus;
  hardFail: boolean;
  results: (CheckResult & { explanation: string | null })[];
  aiCalls: number;
  aiDown: string | null;
  fingerprint: string;
  mail: string | null;
}

const AUTO = 'BOM check (auto)';

export async function runBomCheck(docketId: number, o: RunOptions): Promise<RunSummary> {
  const dry = !!o.dryRun;
  const allowAi = dry ? !!o.allowAi : true;
  const by = o.byName || 'system';
  const loaded = await loadDocket(docketId, { allowAi, by });
  const { input, fingerprint } = loaded;
  // Sale items clubbed in the structure BOM (Puja 09-12-2026): one mail per docket to the approver (claimed in
  // sale_item_notices, never repeated; blocked in tests / when n8n mail is off). Never blocks the check.
  if (!dry && loaded.saleLines.length) {
    const { notifySaleItems } = await import('@/modules/bom/server/saleItems');
    void notifySaleItems({ refKey: `DOCKET:${docketId}`, refLabel: `docket ${input.docketNo ?? docketId}`, docketId, by }, loaded.saleLines);
  }
  if (!dry && !o.force) {
    const last = await prisma.bomCheckRun.findFirst({ where: { docketId }, orderBy: { id: 'desc' } });
    if (last && last.fingerprint === fingerprint) {
      const rs = await prisma.bomCheckResult.findMany({ where: { runId: last.id }, orderBy: { id: 'asc' } });
      return {
        docketId,
        docketNo: input.docketNo,
        runId: last.id,
        skipped: true,
        status: last.status as RunStatus,
        hardFail: last.hardFail,
        results: rs.map((r) => ({ code: r.checkCode as CheckResult['code'], title: r.title, status: r.status as CheckResult['status'], hardFail: r.hardFail, reason: r.reason, diffs: [], details: r.details as Record<string, unknown>, sourceRefs: r.sourceRefs as unknown as CheckResult['sourceRefs'], explanation: r.explanation })),
        aiCalls: 0,
        aiDown: null,
        fingerprint,
        mail: null,
      };
    }
  }
  const results = runChecks(input);
  const outcome = runOutcome(results);
  let aiCalls = loaded.aiCalls;
  let aiModel = loaded.aiModel;
  let explanations = fallbackExplanations(results);
  let explanationSource: 'AI' | 'RULE' | null = outcome.status === 'APPROVED_AUTO' ? null : 'RULE';
  if (outcome.status !== 'APPROVED_AUTO' && allowAi && !loaded.aiDown) {
    const items = explanationItems(results);
    try {
      // Claude (Minmoy 11-12-2026: no Gemini / n8n for the BOM), low effort, inside the per-run cap.
      const st = await claudeRunSettings();
      const { data, model } = await claudeJson<unknown>({
        files: [],
        system: 'You explain BOM check results for a steel fabrication company. Answer with ONE JSON object only, no other text.',
        prompt: `${EXPLAIN_PROMPT}\n\nDocket ${input.docketNo ?? docketId}. Differences found by the rules (key = check code . number):\n${items.map((x) => `${x.key}: ${x.text}`).join('\n')}\n\nAnswer one explanation per check code (${[...new Set(items.map((x) => x.code))].join(', ')}), as one JSON object following this schema:\n${JSON.stringify(EXPLAIN_SCHEMA)}`,
        budget: new RunBudget(st.capUsd),
        model: st.model,
        effort: 'low',
        purpose: 'bom_check_explain',
        refTable: 'docker-party-name',
        refId: docketId,
        userName: by,
      });
      aiCalls++;
      aiModel = model;
      explanations = mergeExplanations(explanations, data);
      explanationSource = 'AI';
    } catch {
      aiCalls++;
      // AI down: the plain rule reasons stay as the explanation.
    }
  }
  const withExpl = results.map((r) => ({ ...r, explanation: explanations[r.code] ?? null }));
  if (dry)
    return { docketId, docketNo: input.docketNo, runId: null, skipped: false, status: outcome.status, hardFail: outcome.hardFail, results: withExpl, aiCalls, aiDown: loaded.aiDown, fingerprint, mail: 'dry run – no mail' };

  const run = await prisma.$transaction(async (tx) => {
    const prev = await tx.bomCheckRun.findMany({ where: { docketId, supersededById: null }, select: { id: true } });
    const r = await tx.bomCheckRun.create({
      data: {
        docketId,
        docketNo: input.docketNo,
        fingerprint,
        bomIds: loaded.bomIds as unknown as Prisma.InputJsonValue,
        trigger: o.trigger.slice(0, 100),
        triggerDetail: o.triggerDetail?.slice(0, 2000) ?? null,
        triggeredByName: by,
        status: outcome.status,
        hardFail: outcome.hardFail,
        passCount: outcome.counts.pass,
        failCount: outcome.counts.fail,
        naCount: outcome.counts.na,
        pendingCount: outcome.counts.pending,
        aiCalls,
        aiModel,
        explanationSource,
        mailStatus: outcome.status === 'APPROVED_AUTO' ? 'NOT_NEEDED' : 'QUEUED',
        results: {
          create: withExpl.map((x) => ({
            checkCode: x.code,
            title: x.title,
            status: x.status,
            hardFail: x.hardFail,
            reason: x.reason.slice(0, 4000),
            explanation: x.explanation?.slice(0, 2000) ?? null,
            details: { ...x.details, diffs: x.diffs } as Prisma.InputJsonValue,
            sourceRefs: x.sourceRefs as unknown as Prisma.InputJsonValue,
          })),
        },
      },
    });
    if (prev.length) await tx.bomCheckRun.updateMany({ where: { id: { in: prev.map((p) => p.id) } }, data: { supersededById: r.id } });
    await tx.editLog.create({
      data: {
        tableName: 'bom_check_runs',
        recordId: r.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ docketId, docketNo: input.docketNo, trigger: o.trigger, detail: o.triggerDetail ?? null, status: outcome.status, hardFail: outcome.hardFail, counts: outcome.counts, aiCalls, boms: loaded.bomIds }).slice(0, 4000),
        userName: `${AUTO} – trigger by ${by}`,
      },
    });
    // All pass: the BOM confirmation is automatic (the manual "Confirm BOM" step is replaced).
    if (outcome.status === 'APPROVED_AUTO') await confirmBoms(tx, loaded.bomIds, AUTO, r.id);
    return r;
  });

  let mail: string | null = null;
  // Minmoy 08-12-2026: no mail for a HARD-fail check (the BOM must be corrected / approved by hand on the page).
  if (outcome.status === 'PENDING_PUJA' && outcome.hardFail) {
    mail = 'OFF_HARD_FAIL';
    await prisma.bomCheckRun.update({ where: { id: run.id }, data: { mailStatus: 'NOT_NEEDED', mailError: 'Hard fail – mail off' } });
  } else if (outcome.status === 'PENDING_PUJA') {
    // Rule 369 (Puja 25-12-2026): no Approve / Send back mail straight to Puja – the run is in the approval queue
    // (source bomcheck) and the Arpan relay sends it one by one; the decision is recorded in Puja's name.
    mail = 'VIA_ARPAN';
    await prisma.bomCheckRun.update({ where: { id: run.id }, data: { mailStatus: 'VIA_ARPAN', mailError: null } });
  }
  // Puja 01-12 (amended point 1): all pass = the offer is generated and sent to the party automatically
  // (OFFER_AUTO_SEND, holds and offer problems decide – src/lib/offer/autoSend.ts); a failed run logs the
  // offer as held for Puja. Never blocks or fails the check.
  if (!o.skipOffer) {
    const { queueOffer } = await import('@/modules/offer/server/send');
    // Puja 25-12-2026: an offer already out + a BOM change from OUR side = the offer stays, the change is re-costed and
    // reviewed (offerRules.ts); a party-asked change (quantity too) = revised offer through the usual rules.
    const { offerChangeGate } = await import('@/modules/offer/server/offerRules');
    if (await offerChangeGate(docketId, run.id, o.trigger, o.triggerDetail ?? null, by)) queueOffer(docketId, run.id, 'AUTO', by);
    // Puja 25-12-2026: a run that is not passed – the app fixes what the records settle (finish from the
    // enquiry, BOM from an earlier BOM / the IS basis) and re-runs; the rest becomes My tasks (autoFix.ts).
    if (outcome.status === 'PENDING_PUJA') {
      const runId = run.id;
      void Promise.all([import('./autoFix'), import('@/lib/n8n')]).then(([m, n]) => m.autoFixBomCheck(runId, { ...n.N8N_USER, username: 'auto-fix', name: 'BOM check auto fix' })).catch((e) => console.error('BOM check auto fix failed', e));
    }
  }
  return { docketId, docketNo: input.docketNo, runId: run.id, skipped: false, status: outcome.status, hardFail: outcome.hardFail, results: withExpl, aiCalls, aiDown: loaded.aiDown, fingerprint, mail };
}

/** Mark the checked item BOMs confirmed (edit lock + costing apply), logged per BOM. */
export async function confirmBoms(tx: Prisma.TransactionClient, bomIds: number[], byName: string, runId: number) {
  if (!bomIds.length) return;
  const drafts = await tx.itemBom.findMany({ where: { id: { in: bomIds }, status: 'DRAFT' }, select: { id: true } });
  for (const b of drafts) {
    await tx.itemBom.update({ where: { id: b.id }, data: { status: 'CONFIRMED', confirmedByName: byName, confirmedAt: new Date() } });
    await tx.editLog.create({ data: { tableName: 'item_boms', recordId: b.id, fieldName: 'status', oldValue: 'DRAFT', newValue: `CONFIRMED (${byName}, BOM check run #${runId})`, userName: byName } });
  }
}
