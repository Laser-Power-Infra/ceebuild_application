import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { REPORT_FIELDS, RESULT_KEYS, type ReportData } from '@/lib/inspection/reportFormat';

/** The report an order is on: its own row, else the row of the order it is inspected together with. */
export async function reportDetails(orderId: number): Promise<{ orderIds: number[]; data: ReportData }> {
  const rows = await prisma.$queryRaw<{ order_id: number; also_order_ids: number[]; data: ReportData }[]>`
    SELECT order_id, also_order_ids, data FROM inspection_report_details
    WHERE order_id = ${orderId} OR ${orderId} = ANY(also_order_ids) ORDER BY (order_id = ${orderId}) DESC LIMIT 1`.catch(() => []);
  const r = rows[0];
  return r ? { orderIds: [r.order_id, ...r.also_order_ids], data: r.data } : { orderIds: [orderId], data: {} };
}

export async function saveReportDetails(orderIds: number[], data: ReportData, by: { id: number | null; name: string }): Promise<void> {
  const [id, ...also] = orderIds;
  if (!id || !(await prisma.order.findUnique({ where: { id }, select: { id: true } }))) throw new UserError('Order not found.');
  const before = await reportDetails(id);
  await prisma.$transaction([
    prisma.$executeRaw`INSERT INTO inspection_report_details (order_id, also_order_ids, data, updated_by) VALUES (${id}, ${also}::int[], ${JSON.stringify(data)}::jsonb, ${by.name})
      ON CONFLICT (order_id) DO UPDATE SET also_order_ids = EXCLUDED.also_order_ids, data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    prisma.editLog.create({ data: { tableName: 'inspection_report_details', recordId: id, fieldName: 'data', oldValue: JSON.stringify(before.data), newValue: JSON.stringify(data), userId: by.id || null, userName: by.name } }),
  ]);
}

/** Form of the report page: only the fields sent; accepted qty per material by its number. */
export function mergeForm(old: ReportData, fd: FormData): ReportData {
  const d: ReportData = { ...old };
  for (const [k] of REPORT_FIELDS) if (fd.has(k)) d[k] = String(fd.get(k) ?? '').trim().slice(0, 600);
  d.results = {};
  for (const k of RESULT_KEYS) if (fd.get(`r_${k}`) === 'OK') d.results[k] = 'OK';
  d.materials = (old.materials ?? []).map((m, i) => {
    const t = String(fd.get(`acc_${i}`) ?? '').trim();
    const n = Number(t);
    if (t && (!Number.isFinite(n) || n < 0)) throw new UserError(`Accepted qty of "${m.name}" is not a number.`);
    return { ...m, accepted: t ? n : null };
  });
  return d;
}
