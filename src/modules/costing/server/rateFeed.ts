import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { checkFeed, feedDecision } from '@/lib/costing/rateFeed';

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const FEED_USER = 'n8n – UIC RM RATE sheet';

/**
 * Item 26: one row of the Google Sheet "UIC RM RATE" (owner Samrat) posted by n8n. A new sheet date or a
 * changed zinc rate becomes a new dated Costing Master version (rate type ACTUAL, owner Samrat), logged in edit_logs;
 * the same row posted again changes nothing (idempotent).
 */
export async function versionRateFromFeed(body: Record<string, unknown>) {
  const c = checkFeed(body, ymd(new Date()));
  if (!c.ok) throw new UserError(c.error);
  const index = c.kind === 'RM_INDEX';
  const user = index ? 'n8n – steel index feed' : FEED_USER;
  return prisma.$transaction(async (tx) => {
    // Serialise concurrent posts of the same item.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`feed:${c.kind}:${c.subject}`}))`;
    const rows = await tx.costRate.findMany({ where: { kind: c.kind, subject: c.subject, withdrawnAt: null }, select: { id: true, value: true, effectiveFrom: true } });
    const d = feedDecision(
      rows.map((r) => ({ id: r.id, value: r.value.toNumber(), effectiveFrom: ymd(r.effectiveFrom) })),
      c.value,
      c.date,
    );
    if (d.action !== 'CREATE') return { status: d.action, id: d.id, kind: c.kind, value: c.value, date: c.date };
    const prev = rows
      .filter((r) => ymd(r.effectiveFrom) <= c.date)
      .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime() || b.id - a.id)[0];
    const row = await tx.costRate.create({
      data: {
        kind: c.kind,
        subject: c.subject,
        value: c.value,
        unit: c.unit,
        effectiveFrom: new Date(`${c.date}T00:00:00Z`),
        // RM_INDEX (Puja 06-12-2026): steel market index per family – moves an old firm steel rate (provisional).
        source: (index ? `Steel market index, ${c.source}` : `ACTUAL – UIC zinc purchase rate, ${c.source}`).slice(0, 300),
        rateType: index ? 'ESTIMATE' : 'ACTUAL',
        owner: index ? 'Purchase – Baptu (BigMint / JPC)' : 'Samrat (UIC RM RATE sheet)',
        createdByName: user,
      },
    });
    await tx.editLog.create({
      data: {
        tableName: 'cost_rates',
        recordId: row.id,
        fieldName: `${c.kind} ${c.subject}`,
        oldValue: prev ? `${prev.value.toString()} ${c.unit} from ${ymd(prev.effectiveFrom)}` : 'NONE (New Record)',
        newValue: `${c.value} ${c.unit} from ${c.date} [${index ? 'INDEX' : 'ACTUAL'}] (${c.source})`,
        userName: user,
      },
    });
    return { status: 'CREATED' as const, id: row.id, kind: c.kind, value: c.value, date: c.date };
  });
}
