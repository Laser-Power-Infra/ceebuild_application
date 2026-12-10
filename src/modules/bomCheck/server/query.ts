import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { approveBlocker, offerGate, type OfferGate } from '@/lib/bomCheck/gate';
import { RUN_STATUS_LABEL, type RunStatus } from '@/lib/bomCheck/types';
import { currentFingerprint } from './load';
import { confirmBoms, runBomCheck } from './run';
import { checkQueued } from './trigger';
import { mailGuard } from './mail';

export interface BomCheckRunView {
  id: number;
  docketId: number;
  docketNo: string | null;
  status: string;
  statusLabel: string;
  hardFail: boolean;
  trigger: string;
  triggerDetail: string | null;
  triggeredBy: string | null;
  counts: { pass: number; fail: number; na: number; pending: number };
  aiCalls: number;
  aiModel: string | null;
  explanationSource: string | null;
  mailStatus: string | null;
  mailError: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionRemarks: string | null;
  superseded: boolean;
  stale: boolean;
  createdAt: string;
  approveBlocker: string | null;
  /** Hard fail is the only blocker: an Admin may approve it as a manual override (remarks required). */
  canOverride: boolean;
  results: { code: string; title: string; status: string; hardFail: boolean; reason: string; explanation: string | null; details: unknown; sourceRefs: unknown }[];
}

type RunRow = NonNullable<Awaited<ReturnType<typeof prisma.bomCheckRun.findUnique>>> & { results?: { checkCode: string; title: string; status: string; hardFail: boolean; reason: string; explanation: string | null; details: unknown; sourceRefs: unknown }[] };

/**
 * Hard fail of a stored run with today's rules: C3 (unit) is soft since 10-12-2026 (Minmoy), so a run stored as hard only
 * because of C3 can be approved by Puja without the manual override.
 */
function stillHard(hardFail: boolean, results: { checkCode: string; status: string; hardFail: boolean }[] | undefined): boolean {
  if (!hardFail || !results) return hardFail;
  return results.some((x) => x.status === 'FAIL' && x.hardFail && x.checkCode !== 'C3');
}

function view(r: RunRow, fp: string | null): BomCheckRunView {
  const hard = stillHard(r.hardFail, r.results);
  const stale = fp !== null && r.fingerprint !== fp;
  const superseded = r.supersededById !== null;
  return {
    id: r.id,
    docketId: r.docketId,
    docketNo: r.docketNo,
    status: r.status,
    statusLabel: RUN_STATUS_LABEL[r.status as RunStatus] ?? r.status,
    hardFail: hard,
    trigger: r.trigger,
    triggerDetail: r.triggerDetail,
    triggeredBy: r.triggeredByName,
    counts: { pass: r.passCount, fail: r.failCount, na: r.naCount, pending: r.pendingCount },
    aiCalls: r.aiCalls,
    aiModel: r.aiModel,
    explanationSource: r.explanationSource,
    mailStatus: r.mailStatus,
    mailError: r.mailError,
    decidedBy: r.decidedByName,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionRemarks: r.decisionRemarks,
    superseded,
    stale,
    createdAt: r.createdAt.toISOString(),
    approveBlocker: approveBlocker({ status: r.status, hardFail: hard, stale, superseded }),
    canOverride: hard && !approveBlocker({ status: r.status, hardFail: false, stale, superseded }),
    results: (r.results ?? []).map((x) => ({ code: x.checkCode, title: x.title, status: x.status, hardFail: x.hardFail, reason: x.reason, explanation: x.explanation, details: x.details, sourceRefs: x.sourceRefs })),
  };
}

/** Offer gate of a docket: latest check of the current BOM version. */
export async function docketBomGate(docketId: number): Promise<OfferGate & { queued: boolean }> {
  const latest = await prisma.bomCheckRun.findFirst({ where: { docketId }, orderBy: { id: 'desc' }, select: { id: true, status: true, hardFail: true, fingerprint: true } });
  const fp = latest ? await currentFingerprint(docketId) : null;
  const queued = checkQueued(docketId);
  // The BOM changed after the last check but no check is queued (the debounced trigger lives in memory and
  // is lost when the server restarts): run the missing check now instead of blocking the offer forever.
  if (latest && fp !== null && latest.fingerprint !== fp && !queued) {
    try {
      await runBomCheck(docketId, { trigger: 'BOM_CHANGED', triggerDetail: 'Catch-up: BOM changed, no check queued (opened offer)', byName: 'BOM check (auto – catch-up)', skipOffer: true });
      const again = await prisma.bomCheckRun.findFirst({ where: { docketId }, orderBy: { id: 'desc' }, select: { id: true, status: true, hardFail: true, fingerprint: true } });
      return { ...offerGate(again, await currentFingerprint(docketId)), queued: checkQueued(docketId) };
    } catch (e) {
      console.error('[bom check catch-up]', docketId, e);
    }
  }
  return { ...offerGate(latest, fp), queued };
}

/** Throws when the offer may not be generated (freeze / PDF). */
export async function assertOfferAllowed(docketId: number) {
  const g = await docketBomGate(docketId);
  if (!g.ok) throw new UserError(`BOM check: ${g.label}. ${g.reason ?? ''} The offer cannot be generated until the BOM is "Approved – auto" or "Approved – Puja".`.trim());
}

/** Docket page: latest run (with results) and the history of runs. */
export async function docketBomCheck(docketId: number) {
  const runs = await prisma.bomCheckRun.findMany({ where: { docketId }, orderBy: { id: 'desc' }, take: 30 });
  const fp = runs.length ? await currentFingerprint(docketId) : null;
  const latest = runs[0] ? await prisma.bomCheckRun.findUnique({ where: { id: runs[0].id }, include: { results: { orderBy: { id: 'asc' } } } }) : null;
  return {
    gate: { ...offerGate(runs[0] ?? null, fp), queued: checkQueued(docketId) },
    latest: latest ? view(latest, fp) : null,
    history: runs.map((r) => view(r, fp)),
    mailGuard: mailGuard(),
  };
}

export async function bomCheckRun(runId: number) {
  const r = await prisma.bomCheckRun.findUnique({ where: { id: runId }, include: { results: { orderBy: { id: 'asc' } } } });
  if (!r) throw new UserError('BOM check run not found.');
  return view(r, await currentFingerprint(r.docketId));
}

/** "Run check now" (also re-reads the drawing when the AI is back). */
export async function runCheckNow(docketId: number, user: AuthUser) {
  const s = await runBomCheck(docketId, { trigger: 'MANUAL', triggerDetail: 'Run check now', byName: user.name, force: true });
  return { runId: s.runId, status: s.status };
}

/**
 * Puja's decision on a failed check: Approve (soft fails only) = "Approved – Puja"; Send back = "Sent back"
 * (offer blocked until the BOM is corrected and passes). Admin only; who / when / remarks logged.
 */
export async function decideBomCheck(runId: number, decision: 'APPROVE' | 'SEND_BACK', remarks: string, user: AuthUser, opts: { override?: boolean } = {}) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin (Puja / Minmoy) can decide a BOM check.');
  // Minmoy 07-12-2026: an Admin may approve a HARD-fail check by hand (manual override) – remarks required, logged.
  const override = decision === 'APPROVE' && !!opts.override;
  if (override && !remarks.trim()) throw new UserError('Give the reason for approving the hard fail by hand (manual override).');
  const rem = `${override ? 'MANUAL OVERRIDE (hard fail): ' : ''}${remarks.trim()}`.slice(0, 1000);
  if (decision === 'SEND_BACK' && !rem) throw new UserError('Give the remarks for sending the BOM back.');
  const fp = await (async () => {
    const r = await prisma.bomCheckRun.findUnique({ where: { id: runId }, select: { docketId: true } });
    if (!r) throw new UserError('BOM check run not found.');
    return currentFingerprint(r.docketId);
  })();
  const decided = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM bom_check_runs WHERE id = ${runId} FOR UPDATE`;
    const r = (await tx.bomCheckRun.findUnique({ where: { id: runId }, include: { results: { select: { checkCode: true, status: true, hardFail: true } } } }))!;
    const block = approveBlocker({ status: r.status, hardFail: decision === 'APPROVE' && !override ? stillHard(r.hardFail, r.results) : false, stale: fp !== null && fp !== r.fingerprint, superseded: r.supersededById !== null });
    if (block) throw new UserError(block);
    const status: RunStatus = decision === 'APPROVE' ? 'APPROVED_PUJA' : 'SENT_BACK';
    await tx.bomCheckRun.update({ where: { id: runId }, data: { status, decidedByName: user.name, decidedAt: new Date(), decisionRemarks: rem || null } });
    await tx.editLog.create({ data: { tableName: 'bom_check_runs', recordId: runId, fieldName: 'status', oldValue: r.status, newValue: `${status}${rem ? ` – ${rem}` : ''}`, ...auditUser(user) } });
    if (status === 'APPROVED_PUJA') await confirmBoms(tx, (r.bomIds as number[]) ?? [], `${user.name} (BOM check)`, runId);
    return { id: runId, status, docketId: r.docketId };
  });
  // Puja 01-12: her Approve generates the offer and sends it to the party (OFFER_AUTO_SEND decides the mail).
  let offer: string | null = null;
  if (decided.status === 'APPROVED_PUJA') {
    const { processOffer } = await import('@/modules/offer/server/send');
    offer = await processOffer(decided.docketId, runId, 'PUJA_APPROVED', user.name)
      .then((x) => (x.skipped ? `offer: ${x.skipped}` : `offer ${x.decision.action === 'SEND' ? 'sent' : x.decision.action === 'WOULD_SEND' ? 'generated – would send (auto-send OFF)' : 'held'}: ${x.decision.reason}`))
      .catch((e: Error) => `offer not generated: ${e.message.slice(0, 200)}`);
  }
  return { id: decided.id, status: decided.status, offer };
}
