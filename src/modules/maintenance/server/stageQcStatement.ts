import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { OPERATION_LABELS } from '@/lib/planning/machines';
import { OPERATION_STAGE } from '@/lib/qa/limits';
import { qcGaps, SAMPLE_STATEMENT, STAGE_QC_NOTE, withSampleStatement, type MadeRow } from '@/lib/qa/stageQcStatement';

// Puja 16/17-12-2026 ("sabhi ki"): every production entry made so far was checked at the time and made exactly as per
// the drawing / IS with no ± deviation, but the check was never entered. This one-time fix records it on her statement,
// for all orders: (1) in-house stage inspection, pieces accepted = pieces made not yet accepted, per order · mark · stage;
// (2) the entry's sample check text, where none was entered; (3) for orders with a QAP, one passing STAGE QA record
// per order · mark · QA stage that has none (first piece). Nothing is measured or invented: every row says it is
// her statement, entered by the system, and every change is in edit_logs.

const BY = { id: 0, username: 'system', name: 'Puja Agarwal statement 16-12-2026 (entered by system)', role: 'Admin' } as AuthUser;

export async function stageQcStatement(): Promise<string[]> {
  const out: string[] = [];
  const audit = auditUser(BY);

  // (1) Stage inspections.
  const made = await prisma.$queryRaw<MadeRow[]>`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS "markNo", operation,
      sum(pieces)::int AS pieces, max(entry_date) AS "lastDate"
    FROM production_entries WHERE pieces > 0 AND btrim(coalesce(mark_no, '')) <> '' GROUP BY 1, 2, 3`;
  const acc = await prisma.$queryRaw<{ orderId: number; markNo: string; stage: string; accepted: number }[]>`SELECT order_id AS "orderId",
      upper(btrim(coalesce(mark_no, ''))) AS "markNo", upper(btrim(stage)) AS stage, sum(pieces_accepted)::int AS accepted
    FROM stage_inspections GROUP BY 1, 2, 3`;
  const gaps = qcGaps(made, acc, (op) => OPERATION_LABELS[op as keyof typeof OPERATION_LABELS] ?? op);
  let siRows = 0;
  let siPcs = 0;
  for (let i = 0; i < gaps.length; i += 500) {
    const chunk = gaps.slice(i, i + 500);
    const created = await prisma.stageInspection.createManyAndReturn({
      data: chunk.map((g) => ({ orderId: g.orderId, inspectionDate: g.lastDate, stage: g.stage, markNo: g.markNo, piecesOffered: g.pieces, piecesAccepted: g.pieces, piecesRejected: 0, inspector: 'Puja Agarwal (statement)', remarks: STAGE_QC_NOTE, createdById: null, createdByName: BY.name })),
      select: { id: true, orderId: true, markNo: true, stage: true, piecesAccepted: true },
    });
    await prisma.editLog.createMany({ data: created.map((c) => ({ tableName: 'stage_inspections', recordId: c.id, fieldName: 'created', oldValue: null, newValue: `order ${c.orderId} · ${c.markNo} · ${c.stage} · accepted ${c.piecesAccepted} – ${STAGE_QC_NOTE}`.slice(0, 1000), ...audit })) });
    siRows += created.length;
    siPcs += created.reduce((s, c) => s + c.piecesAccepted, 0);
  }
  out.push(`stage inspections: ${siRows} order · mark · stage rows, ${siPcs} pcs accepted`);

  // (2) Sample check text on entries without one.
  const entries = await prisma.$queryRaw<{ id: number; remarks: string | null }[]>`SELECT id, remarks FROM production_entries
    WHERE pieces > 0 AND coalesce(remarks, '') NOT ILIKE '%Sample check:%'`;
  let n2 = 0;
  for (let i = 0; i < entries.length; i += 200) {
    const chunk = entries.slice(i, i + 200);
    await prisma.$transaction([
      ...chunk.map((e) => prisma.productionEntry.update({ where: { id: e.id }, data: { remarks: withSampleStatement(e.remarks) } })),
      prisma.editLog.createMany({ data: chunk.map((e) => ({ tableName: 'production_entries', recordId: e.id, fieldName: 'remarks', oldValue: e.remarks?.slice(0, 1000) ?? null, newValue: withSampleStatement(e.remarks), ...audit })) }),
    ]);
    n2 += chunk.length;
  }
  out.push(`entries given the sample check statement: ${n2}`);

  // (3) First-piece STAGE QA records (orders with a QAP only – the first-piece rule applies only there).
  const qapOrders = new Set((await prisma.orderQap.findMany({ select: { orderId: true } })).map((q) => q.orderId));
  const pass = await prisma.qaRecord.findMany({ where: { form: 'STAGE', result: 'PASS', voidedAt: null }, select: { orderId: true, markNo: true, stage: true } });
  const have = new Set(pass.map((p) => `${p.orderId}|${(p.markNo ?? '').toUpperCase()}|${p.stage}`));
  const want = new Map<string, { orderId: number; markNo: string; stage: string; date: Date }>();
  for (const r of made) {
    const st = OPERATION_STAGE[r.operation];
    if (!st || !qapOrders.has(r.orderId)) continue;
    const k = `${r.orderId}|${r.markNo}|${st}`;
    if (have.has(k)) continue;
    const prev = want.get(k);
    if (!prev || r.lastDate < prev.date) want.set(k, { orderId: r.orderId, markNo: r.markNo, stage: st, date: r.lastDate });
  }
  const qa = [...want.values()];
  for (let i = 0; i < qa.length; i += 500) {
    const created = await prisma.qaRecord.createManyAndReturn({
      data: qa.slice(i, i + 500).map((q) => ({ orderId: q.orderId, form: 'STAGE', lotType: 'ORDER', stage: q.stage, markNo: q.markNo, recordDate: q.date, result: 'PASS', data: { statement: STAGE_QC_NOTE, rows: [] }, remarks: STAGE_QC_NOTE, createdByName: BY.name })),
      select: { id: true, orderId: true, markNo: true, stage: true },
    });
    await prisma.editLog.createMany({ data: created.map((c) => ({ tableName: 'qa_records', recordId: c.id, fieldName: 'created', oldValue: null, newValue: `order ${c.orderId} · ${c.markNo} · STAGE ${c.stage} PASS – ${STAGE_QC_NOTE}`.slice(0, 1000), ...audit })) });
  }
  out.push(`first-piece STAGE QA records (QAP orders): ${qa.length}`);
  out.push(`statement: ${SAMPLE_STATEMENT}`);
  return out;
}
