import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { zincWithGalvaniser } from '@/lib/stores/zincNorm';

// Zinc stock (user 05-12-2026): received at the factory (zinc_receipts, migration 20261205170000 – guarded raw SQL)
// less issued to galvanisers (zinc_issues) = zinc in stock; plus the zinc lying with each galvaniser (issued −
// required on its lots, from the galvanising overview).

export async function zincStock(money: boolean): Promise<{ setUp: boolean; receivedKg: number; issuedKg: number; stockKg: number; receipts: { id: number; date: string; supplier: string | null; invoiceNo: string | null; kg: number; rate: number | null; by: string | null }[]; withGalvanisers: { party: string; lyingKg: number; dueKg: number }[] }> {
  let setUp = true;
  let receipts: { id: number; date: string; supplier: string | null; invoiceNo: string | null; kg: number; rate: number | null; by: string | null }[] = [];
  try {
    const r = await prisma.$queryRaw<{ id: number; d: Date; supplier: string | null; invoice_no: string | null; kg: number; rate: number | null; created_by: string | null }[]>(Prisma.sql`SELECT id, receipt_date AS d, supplier, invoice_no, kg::float AS kg, rate::float AS rate, created_by FROM zinc_receipts ORDER BY receipt_date DESC, id DESC LIMIT 200`);
    receipts = r.map((x) => ({ id: x.id, date: x.d.toISOString().slice(0, 10), supplier: x.supplier, invoiceNo: x.invoice_no, kg: x.kg, rate: money ? x.rate : null, by: x.created_by }));
  } catch {
    setUp = false;
  }
  const [recTot, issued, ov] = await Promise.all([
    setUp ? prisma.$queryRaw<{ kg: number }[]>(Prisma.sql`SELECT coalesce(sum(kg), 0)::float AS kg FROM zinc_receipts`).then((x) => x[0]?.kg ?? 0).catch(() => 0) : Promise.resolve(0),
    prisma.zincIssue.aggregate({ _sum: { kg: true } }).then((x) => Number(x._sum.kg ?? 0)),
    import('@/modules/registers/server/galvLots').then((m) => m.galvOverview(false)).catch(() => null),
  ]);
  // Lying = zinc issued not on any lot yet (advance), due = short on the lots – from the lot mapping (09-12-2026).
  const withGalvanisers = (ov?.balances ?? []).map((b) => ({ party: b.party || '(no galvaniser)', ...zincWithGalvaniser(b) }));
  return { setUp, receivedKg: recTot, issuedKg: issued, stockKg: Math.round((recTot - issued) * 1000) / 1000, receipts, withGalvanisers };
}

export async function addZincReceipt(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const date = String(i.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Date is needed.');
  const kg = Number(i.kg);
  if (!(kg > 0)) throw new UserError('Kg received is needed.');
  const rate = String(i.rate ?? '').trim() === '' ? null : Number(i.rate);
  const supplier = String(i.supplier ?? '').trim().slice(0, 120) || null;
  const inv = String(i.invoiceNo ?? '').trim().slice(0, 60) || null;
  // No duplicate entry (05-12-2026): the same supplier invoice is entered once.
  if (inv) {
    const { normNo, normSql, dupMessage } = await import('@/lib/dedupe');
    const d = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM zinc_receipts WHERE ${Prisma.raw(normSql('invoice_no'))} = ${normNo(inv)} AND ${Prisma.raw(normSql('supplier'))} = ${normNo(supplier)}`).catch(() => []);
    if (d.length) throw new UserError(dupMessage(`Zinc invoice ${inv}`, d[0].id));
  }
  try {
    const [r] = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`INSERT INTO zinc_receipts (receipt_date, supplier, invoice_no, kg, rate, remarks, created_by) VALUES (${date}::date, ${supplier}, ${inv}, ${kg}, ${rate}, ${String(i.remarks ?? '').trim().slice(0, 300) || null}, ${user.name}) RETURNING id`);
    await prisma.editLog.create({ data: { tableName: 'zinc_receipts', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ date, supplier, inv, kg, rate }), ...auditUser(user) } });
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('Zinc stock is not set up on the server yet (migration 20261205170000_zinc_receipts).');
  }
  return `Zinc received: ${kg} kg.`;
}
