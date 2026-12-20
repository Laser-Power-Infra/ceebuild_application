import 'server-only';
import { prisma } from '@/lib/prisma';
import { waQueue } from '@/lib/wa/outbox';
import { inspectionNotice, isLccOrder, noticeText } from '@/lib/satya/inspection';
import { markBuckets } from '@/lib/satya/stock';
import { orderQaFlags } from '@/modules/qa/server/service';
import { loadOrderFacts } from './facts';
import { getSatyaSettings, vehicleLoads } from './settings';

const inspectionContactMobile = async () =>
  ((await prisma.inspectionSettings.findUnique({ where: { id: 1 }, select: { contactMobile: true } }).catch(() => null))?.contactMobile ?? '').trim();

/**
 * Inspection trigger (spec 7A): for every vehicle load ready and not yet offered, a notice to Arpan
 * (LCC orders: Puja only) to arrange the inspection, logged in the order's execution plan
 * (`exec_plan_log` kind INSPECTION_NOTICE, one row per load). Held while a TO BE ARRANGED flag is open;
 * a held notice is released on a later run once the flags are closed. Auto-send OFF (default) =
 * logged "would send", nothing leaves the app. Idempotent: run from the Summary page and n8n.
 */
export async function runInspectionTriggers(by: string | null = null): Promise<{ checked: number; created: number; released: number; held: number }> {
  const [s, orders] = await Promise.all([getSatyaSettings(), loadOrderFacts()]);
  const loads = await vehicleLoads(orders.map((o) => o.orderId), s.vehicleMt);
  const notices = await prisma.execPlanLog.findMany({ where: { kind: 'INSPECTION_NOTICE', orderId: { in: orders.map((o) => o.orderId) } } });
  let created = 0;
  let released = 0;
  let held = 0;
  for (const o of orders) {
    let readyCum = 0;
    let offeredKg = 0;
    for (const m of o.marks) {
      readyCum += markBuckets(m, s.readyDefinition).ready * (m.unitWtKg ?? 0);
      offeredKg += m.offered * (m.unitWtKg ?? 0);
    }
    const readyNotOffered = Math.max(0, readyCum - Math.max(offeredKg, o.dispatchedKg));
    const mine = notices.filter((n) => n.orderId === o.orderId);
    const lastNoticed = Math.max(0, ...mine.filter((n) => n.status !== 'HELD').map((n) => n.loadNo ?? 0));
    const vehicleMt = loads.get(o.orderId)!.mt;
    // Cheap check first: the QA flags are read only when a notice could be due.
    const pre = inspectionNotice({ readyKgCumulative: readyCum, readyNotOfferedKg: readyNotOffered, vehicleMt, lastNoticedLoad: lastNoticed, openFlags: 0, isLcc: false, settings: { ...s, holdOnTba: false } });
    if (!pre.due) continue;
    const flags = s.holdOnTba ? (await orderQaFlags(prisma, o.orderId).catch(() => ({ flags: [] as unknown[] }))).flags.length : 0;
    const lcc = isLccOrder(o, s.lccMatch);
    const d = inspectionNotice({ readyKgCumulative: readyCum, readyNotOfferedKg: readyNotOffered, vehicleMt, lastNoticedLoad: lastNoticed, openFlags: flags, isLcc: lcc, settings: s });
    if (!d.due) continue;
    const text = noticeText(o, d.loadNo, readyNotOffered, vehicleMt);
    let status: string = d.status;
    let reason = d.reason;
    if (status === 'SENT') {
      // Arpan's notice mobile falls back to the inspection contact mobile (Planning settings › Inspection calls).
      const mobile = d.recipient === 'Puja' ? s.pujaMobile : s.noticeMobile || (await inspectionContactMobile());
      if (!mobile) {
        status = 'WOULD_SEND';
        reason = `${d.recipient}'s mobile not set (pending input) – logged only`;
      } else {
        const r = await waQueue([mobile], text, { kind: 'FACTORY_TRIGGER', toName: d.recipient }).catch((e: Error) => [{ ok: false, error: e.message }]);
        if (!r.every((x) => x.ok)) {
          status = 'FAILED';
          reason = r.map((x) => ('error' in x ? x.error : '')).join('; ').slice(0, 500);
        }
      }
    }
    const existing = mine.find((n) => n.loadNo === d.loadNo);
    if (existing && existing.status === status) continue;
    if (existing) {
      await prisma.execPlanLog.update({ where: { id: existing.id }, data: { status, reason, recipient: d.recipient, readyKg: readyNotOffered, message: text, updatedAt: new Date() } });
      await prisma.editLog.create({ data: { tableName: 'exec_plan_log', recordId: existing.id, fieldName: 'status', oldValue: existing.status, newValue: `${status}: ${reason}`, userName: by ?? 'system (inspection trigger)' } });
      if (existing.status === 'HELD' && status !== 'HELD') released++;
    } else {
      const row = await prisma.execPlanLog.create({ data: { orderId: o.orderId, kind: 'INSPECTION_NOTICE', loadNo: d.loadNo, readyKg: readyNotOffered, recipient: d.recipient, status, reason, message: text, createdByName: by ?? 'system' } });
      await prisma.editLog.create({ data: { tableName: 'exec_plan_log', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId: o.orderId, loadNo: d.loadNo, status, recipient: d.recipient }), userName: by ?? 'system (inspection trigger)' } });
      created++;
    }
    if (status === 'HELD') held++;
  }
  return { checked: orders.length, created, released, held };
}
