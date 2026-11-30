import 'server-only';
import { prisma } from '@/lib/prisma';
import { aiServiceStatus, type ReadAttempt } from '@/lib/ai/serviceStatus';

/** Mail-reading attempts (PO + enquiry) of the last 14 days → is the AI service down? */
export async function readAiServiceStatus() {
  const from = new Date(Date.now() - 14 * 86400_000);
  const [po, enq] = await Promise.all([
    prisma.poIntake.findMany({ where: { createdAt: { gte: from }, source: 'N8N_MAIL' }, select: { createdAt: true, status: true, error: true } }),
    prisma.enquiryIntake.findMany({ where: { createdAt: { gte: from } }, select: { createdAt: true, status: true, error: true } }),
  ]);
  const attempts: ReadAttempt[] = [
    ...po.map((r) => ({ at: r.createdAt, status: r.status, error: r.error, kind: 'PO' as const })),
    ...enq.map((r) => ({ at: r.createdAt, status: r.status, error: r.error, kind: 'ENQUIRY' as const })),
  ];
  return aiServiceStatus(attempts);
}
