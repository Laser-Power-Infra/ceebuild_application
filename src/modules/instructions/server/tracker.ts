import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Puja 25-12-2026: every instruction she gives is listed with its status; pending ones are re-checked against their
// evidence and she gets one WhatsApp summary a day. Table puja_instructions (migration 20261225240000).

export interface Instruction {
  id: number; given_on: Date; text: string; area: string | null; owner: string | null; status: string;
  blocked_on: string | null; evidence_kind: string | null; evidence_ref: string | null; done_on: Date | null; note: string | null;
}

export async function listInstructions(): Promise<Instruction[]> {
  return prisma.$queryRaw<Instruction[]>(Prisma.sql`SELECT * FROM puja_instructions ORDER BY CASE status WHEN 'BLOCKED' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'PENDING' THEN 2 ELSE 3 END, given_on DESC, id`).catch(() => []);
}

export async function addInstruction(text: string, o: { area?: string; owner?: string; evidenceKind?: string; evidenceRef?: string } = {}) {
  await prisma.$executeRaw(Prisma.sql`INSERT INTO puja_instructions (text, area, owner, evidence_kind, evidence_ref) VALUES (${text}, ${o.area ?? null}, ${o.owner ?? 'Claude'}, ${o.evidenceKind ?? 'MANUAL'}, ${o.evidenceRef ?? null})`);
}

export async function setInstructionStatus(id: number, status: string, note: string | null, by: string) {
  await prisma.$executeRaw(Prisma.sql`UPDATE puja_instructions SET status = ${status}, note = COALESCE(${note}, note), done_on = CASE WHEN ${status} = 'DONE' THEN now() ELSE done_on END, updated_at = now() WHERE id = ${id}`);
  await prisma.editLog.create({ data: { tableName: 'puja_instructions', recordId: id, fieldName: 'status', oldValue: null, newValue: `${status}${note ? ` – ${note}` : ''}`, userName: by } });
}

/** Evidence present? ONCE_JOB = the one-time job ran; SETTING = exec setting set (true / non-empty) or a Costing Master rate kind exists; EDIT_LOG = a change logged with that field name. */
async function evidenceFound(i: Instruction): Promise<boolean> {
  const ref = i.evidence_ref;
  if (!ref) return false;
  if (i.evidence_kind === 'ONCE_JOB') {
    const r = await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM app_maintenance_migrations WHERE name = ${ref}`).catch(() => [{ n: 0 }]);
    return (r[0]?.n ?? 0) > 0;
  }
  if (i.evidence_kind === 'SETTING') {
    const rate = await prisma.costRate.count({ where: { kind: ref, withdrawnAt: null } }).catch(() => 0);
    if (rate > 0) return true;
    const { execSettings } = await import('@/modules/orderExec/server/common');
    const ex = (await execSettings().catch(() => ({}))) as Record<string, string>;
    const v = String(ex[ref] ?? '').trim().toLowerCase();
    return v !== '' && v !== 'false' && v !== 'off' && v !== '0';
  }
  if (i.evidence_kind === 'EDIT_LOG') return (await prisma.editLog.count({ where: { fieldName: ref } }).catch(() => 0)) > 0;
  return false;
}

/** Job `puja-instructions`: mark found evidence Done; after 19:00 IST one summary a day to Puja. */
export async function runInstructionTracker() {
  const all = await listInstructions();
  let done = 0;
  for (const i of all) {
    if (i.status === 'DONE') continue;
    if (await evidenceFound(i)) { await setInstructionStatus(i.id, 'DONE', 'evidence found by the app', 'system: puja-instructions'); done++; }
  }
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  const today = ist.toISOString().slice(0, 10);
  let summary = 'not due';
  if (ist.getUTCHours() >= 19) {
    const sent = await prisma.editLog.count({ where: { tableName: 'puja_instructions', fieldName: 'daily_summary', newValue: { startsWith: today } } }).catch(() => 1);
    if (!sent) {
      const fresh = await listInstructions();
      const doneToday = fresh.filter((x) => x.done_on && new Date(x.done_on.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) === today);
      const blocked = fresh.filter((x) => x.status === 'BLOCKED');
      const pending = fresh.filter((x) => x.status === 'PENDING' || x.status === 'IN_PROGRESS');
      const line = (x: Instruction) => `• ${x.text.slice(0, 90)}${x.blocked_on ? ` – needs: ${x.blocked_on}` : ''}`;
      const text = [`Ceebuild – aapke instructions (${today})`, `Ho gaye aaj: ${doneToday.length}`, ...doneToday.slice(0, 10).map(line), `Ruke hue: ${blocked.length}`, ...blocked.map(line), `Pending: ${pending.length}`, ...pending.slice(0, 12).map(line)].join('\n');
      const { getSatyaSettings } = await import('@/modules/satya/server/settings');
      const mobile = (await getSatyaSettings().catch(() => null))?.pujaMobile?.trim();
      if (mobile) {
        const { waQueue } = await import('@/lib/wa/outbox');
        await waQueue([mobile], text, { kind: 'PUJA_INSTRUCTIONS', toName: 'Puja' });
        summary = 'sent';
      } else summary = 'Puja mobile not set';
      await prisma.editLog.create({ data: { tableName: 'puja_instructions', recordId: 0, fieldName: 'daily_summary', oldValue: null, newValue: `${today} ${summary}`, userName: 'system: puja-instructions' } });
    }
  }
  return { checked: all.length, done, summary };
}
