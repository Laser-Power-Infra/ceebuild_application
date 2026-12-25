import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { micronRange, type ReportData } from '@/lib/inspection/reportFormat';

// Puja 25-12-2026 ("format ready rakho, entry hote hi update ho jaye"): the inspection report takes its readings and results
// from where they are entered – galvanising sample (DFT), F-07 galvanising record, dimension check, final inspection and the
// inspection call. Nothing is assumed: no entry = blank. A failed sample is never on the report, it is named on the screen.
export interface LiveReport {
  data: ReportData;
  /** Accepted pieces per "<order>|<MARK>" once the call's result is recorded. */
  accepted: Map<string, number> | null;
  failed: string[];
}
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const dmy = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('.') : undefined);

export async function liveReport(orderIds: number[]): Promise<LiveReport> {
  const failed: string[] = [];
  const readings: number[] = [];
  const dates: Date[] = [];
  let uniformity: string | undefined;
  const samples = await prisma.$queryRaw<{ id: number; result: string; readings: unknown; at: Date }[]>(Prisma.sql`
    SELECT s.in_challan_id AS id, s.result, s.readings, s.updated_at AS at FROM galv_samples s JOIN galv_challans c ON c.id = s.in_challan_id
     WHERE c.order_id IN (${Prisma.join(orderIds)})`);
  for (const s of samples) {
    if (s.result === 'FAIL') failed.push(`galvanising sample of challan #${s.id}`);
    if (s.result !== 'PASS') continue;
    for (const r of Array.isArray(s.readings) ? (s.readings as { dftUm?: number[] }[]) : []) readings.push(...(r.dftUm ?? []));
    dates.push(s.at);
  }
  const recs = await prisma.qaRecord.findMany({ where: { orderId: { in: orderIds }, form: { in: ['GALVANIZING', 'FINAL'] }, voidedAt: null }, orderBy: { recordDate: 'asc' }, select: { id: true, form: true, result: true, data: true, recordDate: true } });
  for (const r of recs) {
    if (r.result === 'FAIL') failed.push(`${r.form === 'FINAL' ? 'final inspection' : 'galvanising'} record #${r.id}`);
    if (r.result !== 'PASS') continue;
    dates.push(r.recordDate);
    if (r.form !== 'GALVANIZING') continue;
    const d = (r.data ?? {}) as Record<string, unknown>;
    const head = ((d.header as Record<string, unknown> | undefined) ?? d) as Record<string, unknown>;
    for (const row of Array.isArray(d.rows) ? (d.rows as Record<string, unknown>[]) : []) for (const k of ['r1', 'r2', 'r3', 'r4', 'r5']) readings.push(Number(row[k]));
    const u = [head.preeceDips ? `${head.preeceDips} dips` : '', head.preeceResult ?? ''].filter(Boolean).join(', ');
    if (u) uniformity = u;
  }
  const dims = await prisma.dimensionCheck.findMany({ where: { orderId: { in: orderIds }, deletedAt: null }, select: { id: true, markNo: true, result: true, checkDate: true } });
  for (const x of dims) {
    if (x.result === 'NOT_OK') failed.push(`dimension check #${x.id}${x.markNo ? ` (${x.markNo})` : ''}`);
    else if (x.result === 'OK') dates.push(x.checkDate);
  }

  const calls = await prisma.inspectionCall.findMany({ where: { orderId: { in: orderIds }, status: { not: 'CANCELLED' } }, orderBy: { id: 'desc' }, include: { lines: true } });
  const call = calls.find((c) => c.orderId === orderIds[0]) ?? calls[0];
  const done = (s: string) => ['ACCEPTED', 'MICC_RECEIVED'].includes(s);
  // The latest call of every order on the report must be accepted before a result is worded.
  const latest = orderIds.map((id) => calls.find((c) => c.orderId === id));
  const allDone = latest.every((c) => c && done(c.status));
  const accepted = allDone ? new Map<string, number>() : null;
  if (accepted) for (const c of latest) for (const l of c!.lines) accepted.set(`${c!.orderId}|${up(l.markNo)}`, (accepted.get(`${c!.orderId}|${up(l.markNo)}`) ?? 0) + (l.acceptedQty ?? l.inspQty));
  const lab = await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM lab_test_samples WHERE result = 'PASS' AND order_id IN (${Prisma.join(orderIds)})`);
  const range = micronRange(readings);
  return {
    failed,
    accepted,
    data: {
      inspectionRef: call?.callNo ? `${call.callNo}${call.callDate ? ` dated ${dmy(call.callDate)}` : ''}` : undefined,
      inspectionDate: dmy(call?.inspectedDate ?? call?.scheduledDate),
      officer: call?.inspector ?? undefined,
      officerOrg: call?.agency ?? undefined,
      offerDate: dmy(call?.callDate),
      routineDate: dates.length ? dmy(new Date(Math.max(...dates.map((x) => x.getTime())))) : undefined,
      zincMicron: range ?? undefined,
      zincUniformity: uniformity,
      // Mechanical / chemical is worded only when a passed lab or mill TC result is on record.
      results: allDone ? { visual: 'OK', dimension: 'OK', weight: 'OK', ...(lab[0]?.n ? { mechanical: 'OK' as const } : {}) } : undefined,
    },
  };
}
