// Rule 291 (Puja 21-12-2026): offcut allocations (no approval) -> personal WhatsApp to Pandeyji, one at a time
// (src/lib/wa/offcutCut.ts). Queued WAITING_PREV; releaseOffcutQueue() lets the oldest go when the previous one got a
// reply / was marked done – called after queueing, before every outbox flush and after every WhatsApp reply.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { offcutCutText, offcutRelease, OFFCUT_WAITING, type OffcutCutItem } from '@/lib/wa/offcutCut';
import { parseRoute } from '@/lib/wa/outboxRules';
import { outboxStatusFor } from '@/lib/stores/inward';
import { textSetting } from '@/lib/orderExec/settings';

const KIND = 'OFFCUT_CUT';
const up = (s: string) => String(s ?? '').trim().toUpperCase();

export async function queueOffcutCutMessages(
  orderId: number,
  rows: { id: number; markNo: string; sectionKey: string; sourceLengthMm: number; bars: number; cutLengthMm: number; pcs: number; sourceKind: string; sourceId: number }[],
  labels: Map<string, string>,
  byName: string,
): Promise<number> {
  const offcuts = rows.filter((r) => r.sourceKind === 'OFFCUT');
  if (!offcuts.length) return 0;
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const ex = await execSettings();
  const pandey = parseRoute(textSetting(ex, 'WA_ROUTE_OFFCUT_CUT')).find((p) => p.mobile.length >= 10) ?? null;
  const tanmay = parseRoute(textSetting(ex, 'WA_ROUTE_PART_DRAWING')).find((p) => /tan/i.test(p.name)) ?? null;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  const { appBaseUrl } = await import('@/modules/production/server/dailyPlan');
  const base = appBaseUrl();
  let n = 0;
  for (const r of offcuts) {
    const mk = up(r.markNo);
    const short = mk.includes('/') ? mk.slice(mk.lastIndexOf('/') + 1) : mk;
    const holes = await prisma.drawingFeature.count({ where: { kind: { in: ['HOLE', 'SLOT'] }, markNo: { in: [mk, short, r.markNo] }, OR: [{ orderId }, { orderId: null }] } }).catch(() => 0);
    const item: OffcutCutItem = {
      allocationId: r.id,
      poNumber: order?.poNumber ?? `#${orderId}`,
      markNo: r.markNo,
      source: labels.get(`${r.sourceKind}|${r.sourceId}`) ?? `Store offcut #${r.sourceId}`,
      sectionKey: r.sectionKey,
      sourceLengthMm: r.sourceLengthMm,
      bars: r.bars,
      cutLengthMm: r.cutLengthMm,
      pcs: r.pcs,
      hasHoles: holes > 0,
      drawingLink: holes > 0 && base ? `${base}/orders/${orderId}?tab=drawings` : null,
    };
    await prisma.waOutbox.create({
      data: { kind: KIND, toNumber: pandey?.mobile ?? null, toName: pandey?.name ?? 'Pandeyji', body: offcutCutText(item, tanmay), refTable: 'stock_allocations', refId: r.id, status: pandey ? OFFCUT_WAITING : 'NO_NUMBER', error: pandey ? null : 'exec_settings WA_ROUTE_OFFCUT_CUT has no mobile', createdByName: byName },
    });
    n++;
  }
  await releaseOffcutQueue();
  return n;
}

/** Let the next waiting offcut message go when the previous one to that number is answered / done. */
export async function releaseOffcutQueue(): Promise<number> {
  const rows = await prisma.waOutbox.findMany({ where: { kind: KIND, status: { notIn: ['DONE', 'REPLIED', 'CANCELLED', 'FAILED', 'NO_NUMBER', 'BLOCKED'] } }, select: { id: true, toNumber: true, status: true } });
  const ids = offcutRelease(rows);
  for (const id of ids) {
    const r = rows.find((x) => x.id === id)!;
    await prisma.waOutbox.updateMany({ where: { id, status: OFFCUT_WAITING }, data: { status: outboxStatusFor(true, r.toNumber) } });
  }
  return ids.length;
}
