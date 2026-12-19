import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { logEdit, type Form } from './common';

// Contractor bills -> orders (Puja 19-12-2026): bills + mark-wise statement lines (Maintenance job CONTRACTOR_BILLS),
// every line mapped to its order by rules; Fix = pick one of the candidate orders (or "no order" with a reason).
const sql = Prisma.sql;

export interface CbDoc { id: number; contractor: string; billNo: string; billDate: string; from: string | null; to: string | null; kantaKg: number | null; statementKg: number | null; total: number | null; paid: number | null; paidOn: string | null; hasStatement: boolean; notes: string | null; ourKanta: number | null; lines: number; auto: number; fix: number; notInBom: number }
export interface CbMark { id: number; billNo: string; date: string | null; mark: string; type: string | null; size: string | null; lengthMm: number | null; nos: number | null; kg: number | null; rate: number | null; amount: number | null; state: string; orderId: number | null; po: string | null; rule: string | null; candidates: { orderId: number; label: string; cut: string | null }[]; by: string | null }

export async function loadContractorBills(): Promise<{ ready: boolean; docs: CbDoc[]; marks: CbMark[] }> {
  const t = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('contractor_bill_marks')::text AS t`);
  if (!t[0]?.t) return { ready: false, docs: [], marks: [] };
  const docs = await prisma.$queryRaw<CbDoc[]>(sql`
    SELECT d.id, d.contractor, d.bill_no AS "billNo", to_char(d.bill_date, 'YYYY-MM-DD') AS "billDate", to_char(d.period_from, 'YYYY-MM-DD') AS "from", to_char(d.period_to, 'YYYY-MM-DD') AS "to",
           d.kanta_kg::float AS "kantaKg", d.statement_kg::float AS "statementKg", d.total::float AS total, d.paid_amount::float AS paid, to_char(d.paid_on, 'YYYY-MM-DD') AS "paidOn", d.has_statement AS "hasStatement", d.notes,
           (SELECT sum(k.kg)::float FROM kanta_legacy_lines k WHERE k.flow = 'GALV_OUT' AND k.doc_date BETWEEN d.period_from AND d.period_to) AS "ourKanta",
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id) AS lines,
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id AND m.map_state IN ('AUTO', 'MANUAL')) AS auto,
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id AND m.map_state = 'FIX') AS fix,
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id AND m.map_state IN ('NOT_IN_BOM', 'NO_ORDER')) AS "notInBom"
      FROM contractor_bill_docs d ORDER BY d.bill_date, d.bill_no`);
  const marks = await prisma.$queryRaw<CbMark[]>(sql`
    SELECT m.id, d.bill_no AS "billNo", to_char(m.line_date, 'YYYY-MM-DD') AS date, m.mark, m.section_type AS type, m.size, m.length_mm::float AS "lengthMm", m.nos::float AS nos, m.kg::float AS kg,
           m.rate::float AS rate, m.amount::float AS amount, m.map_state AS state, m.order_id AS "orderId", o.po_number AS po, m.map_rule AS rule, m.candidates, m.mapped_by_name AS by
      FROM contractor_bill_marks m JOIN contractor_bill_docs d ON d.id = m.bill_doc_id LEFT JOIN orders o ON o.id = m.order_id
     ORDER BY d.bill_date, m.line_no`);
  return { ready: true, docs, marks };
}

/** Fix: the line goes to one of its candidate orders, or "no order" with a reason (outsourced / repair / own use). */
export async function decideContractorBillMark(f: Form, user: AuthUser): Promise<string> {
  const id = Number(f.req('id', 'Line', 20));
  const pick = f.req('order', 'Order', 20);
  const reason = f.str('reason', 300);
  const rows = await prisma.$queryRaw<{ state: string; order_id: number | null; candidates: { orderId: number }[] }[]>(sql`SELECT map_state AS state, order_id, candidates FROM contractor_bill_marks WHERE id = ${id}`);
  const r = rows[0];
  if (!r) throw new UserError('Line not found.');
  if (pick === 'NONE') {
    if (!reason) throw new UserError('Give the reason (e.g. outsourced, not our item).');
    await prisma.$executeRaw(sql`UPDATE contractor_bill_marks SET map_state = 'NO_ORDER', order_id = NULL, map_rule = ${`No order – ${reason}`}, mapped_by_name = ${user.name}, mapped_at = now() WHERE id = ${id}`);
    await logEdit('contractor_bill_marks', id, 'order_id', r.order_id, { state: 'NO_ORDER', reason }, user);
    return 'Saved – no order';
  }
  const orderId = Number(pick);
  if (!r.candidates.some((c) => c.orderId === orderId)) throw new UserError('Pick one of the candidate orders (same mark, size and length).');
  await prisma.$executeRaw(sql`UPDATE contractor_bill_marks SET map_state = 'MANUAL', order_id = ${orderId}, map_rule = ${`Picked on Fix${reason ? ` – ${reason}` : ''}`}, mapped_by_name = ${user.name}, mapped_at = now() WHERE id = ${id}`);
  await logEdit('contractor_bill_marks', id, 'order_id', r.order_id, orderId, user);
  return 'Saved – line linked to the order';
}
