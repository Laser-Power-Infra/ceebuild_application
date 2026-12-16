import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { audit } from '@/modules/rm/server/common';
import { GALV_RELEASE_CHECKPOINT } from '@/lib/qap/rules';
import { checkOutsideCut, type CutCheckLine } from '@/lib/qa/outsideCutCheck';

// Outside-cut receipt check for hold point 4.1 (Puja 08-12-2026 brief PART F, backlog 3.10): see
// src/lib/qa/outsideCutCheck.ts. Pieces cut outside (fabrication job work back IN, or an inward of cut pieces) pass 4.1
// by a receipt check – mark, pcs, kg, dimension sample as per the QAP check line "Cut length vs drawing" (CUT_LEN) –
// and become ready for galvanising OUT. Raw SQL: the table comes with the migration below, not in the generated client.

export const OUTSIDE_CUT_MIGRATION = '20261217150000_outside_cut_receipt_checks';
const sql = Prisma.sql;
type Db = Prisma.TransactionClient | typeof prisma;

export async function outsideCutReady(db: Db = prisma): Promise<boolean> {
  const r = await db.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('public.outside_cut_receipt_checks')::text AS t`).catch(() => [{ t: null }]);
  return !!r[0]?.t;
}

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const num = (v: unknown): number | null => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** QA check line for cut length (sampling + tolerance), null when not active. */
async function cutLenLine(db: Db): Promise<CutCheckLine | null> {
  const r = await db
    .$queryRaw<{ sampling: string; sample_n: number | null; sample_m: number | null; tol_minus: string | null; tol_plus: string | null }[]>(
      sql`SELECT sampling, sample_n, sample_m, tol_minus::text, tol_plus::text FROM qa_check_lines WHERE code = 'CUT_LEN' AND active LIMIT 1`,
    )
    .catch(() => []);
  const l = r[0];
  return l ? { sampling: l.sampling, sampleN: l.sample_n, sampleM: l.sample_m, tolMinus: l.tol_minus == null ? null : Number(l.tol_minus), tolPlus: l.tol_plus == null ? null : Number(l.tol_plus) } : null;
}

/** Hold point 4.1 of the order's QAP: applies = QAP with a 4.1 checkpoint; orderReleased = the whole order released. */
async function qap41(db: Db, orderId: number) {
  const q = await db.orderQap.findUnique({ where: { orderId }, select: { qapNo: true, checkpoints: { where: { sl: GALV_RELEASE_CHECKPOINT }, select: { releasedDate: true } } } });
  return { qapNo: q?.qapNo ?? null, applies: !!q?.checkpoints.length, orderReleased: !!q?.checkpoints[0]?.releasedDate };
}

export interface OutsideCutTotals {
  /** Pieces that passed the receipt check (not voided). */
  passed: number;
  /** Job-work IN pieces of the mark without a receipt check yet. */
  pending: number;
}

/** Passed / pending outside-cut pieces per `${orderId}|${MARK}` (galvanising OUT pick list, order page). */
export async function outsideCutTotals(orderIds: number[]): Promise<Map<string, OutsideCutTotals>> {
  const out = new Map<string, OutsideCutTotals>();
  if (!orderIds.length || !(await outsideCutReady())) return out;
  const ids = Prisma.join(orderIds);
  const [passed, pending] = await Promise.all([
    prisma.$queryRaw<{ order_id: number; mark: string; pcs: number }[]>(sql`SELECT order_id, upper(btrim(mark_no)) AS mark, sum(pcs)::int AS pcs
      FROM outside_cut_receipt_checks WHERE order_id IN (${ids}) AND passed AND voided_at IS NULL GROUP BY 1, 2`),
    pendingJobWorkIn(prisma, orderIds),
  ]);
  const get = (k: string) => out.get(k) ?? out.set(k, { passed: 0, pending: 0 }).get(k)!;
  for (const p of passed) get(`${p.order_id}|${p.mark}`).passed += Number(p.pcs);
  for (const p of pending) get(`${p.orderId}|${up(p.markNo)}`).pending += p.open;
  return out;
}

interface PendingIn {
  lineId: number;
  orderId: number;
  markNo: string;
  challanNo: string;
  challanDate: string | null;
  partyName: string;
  process: string;
  qtyIn: number;
  checked: number;
  open: number;
}

/** Outside job-work IN lines of the orders (pieces back) less the pieces already receipt-checked against each line. */
async function pendingJobWorkIn(db: Db, orderIds: number[]): Promise<PendingIn[]> {
  if (!orderIds.length) return [];
  const rows = await db
    .$queryRaw<{ line_id: number; order_id: number; mark_no: string; challan_no: string; challan_date: Date | null; party_name: string; process: string; qty_in: number; checked: number }[]>(
      sql`SELECT l.id AS line_id, j.order_id, j.mark_no, c.challan_no, c.challan_date, c.party_name, j.process,
          (l.qty - coalesce(l.qty_rejected, 0))::int AS qty_in,
          coalesce((SELECT sum(k.pcs) FROM outside_cut_receipt_checks k WHERE k.outside_challan_line_id = l.id AND k.voided_at IS NULL), 0)::int AS checked
        FROM outside_challan_lines l JOIN outside_challans c ON c.id = l.challan_id JOIN outside_job_cards j ON j.id = l.card_id
        WHERE c.direction = 'IN' AND c.kind = 'JOB_WORK' AND j.order_id IN (${Prisma.join(orderIds)}) AND j.status <> 'CANCELLED'
        ORDER BY c.challan_date, l.id`,
    )
    .catch(() => []);
  return rows
    .map((r) => ({ lineId: Number(r.line_id), orderId: Number(r.order_id), markNo: r.mark_no, challanNo: r.challan_no, challanDate: ymd(r.challan_date), partyName: r.party_name, process: r.process, qtyIn: Number(r.qty_in), checked: Number(r.checked), open: Math.max(0, Number(r.qty_in) - Number(r.checked)) }))
    .filter((r) => r.open > 0);
}

/** BOM marks of the order's latest BOM: qty, piece kg; pieces made in-house at the last stage; sent OUT for galvanising. */
async function markFacts(orderId: number) {
  const [bom, sent] = await Promise.all([
    prisma.$queryRaw<{ mark: string; qty: number; wt: number | null }[]>(sql`SELECT upper(btrim(p.mark_no)) AS mark, coalesce(sum(p.total_qty), 0)::float AS qty, max(p.unit_wt_kg)::float AS wt
      FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = ${orderId}) AND btrim(coalesce(p.mark_no, '')) <> '' AND NOT p.scope_removed AND NOT p.client_supply GROUP BY 1`),
    prisma.$queryRaw<{ mark: string; pcs: number }[]>(sql`SELECT upper(btrim(l.mark_no)) AS mark, sum(l.pieces)::int AS pcs
      FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.order_id = ${orderId} AND c.direction = 'OUT' GROUP BY 1`),
  ]);
  const { orderMarkStages } = await import('@/modules/production/server/dailyPlan');
  const stages = await orderMarkStages(orderId, { forGalv: true }).catch(() => []);
  const made = new Map(stages.map((m) => [up(m.markNo), m.finishedNos ?? m.stages[m.stages.length - 1]?.doneNos ?? 0]));
  const sentBy = new Map(sent.map((s) => [s.mark, Number(s.pcs)]));
  return bom.map((b) => ({ markNo: b.mark, bomQty: Math.floor(Number(b.qty)), unitWtKg: b.wt == null ? null : Number(b.wt), madeInHouse: made.get(b.mark) ?? 0, sentOut: sentBy.get(b.mark) ?? 0 }));
}

export interface OutsideCutCheckRow {
  id: number;
  markNo: string;
  pcs: number;
  kg: number;
  stdKg: number | null;
  samplePcs: number;
  requiredSample: number;
  minDevMm: number | null;
  maxDevMm: number | null;
  dimensionOk: boolean;
  passed: boolean;
  note: string | null;
  sourceKind: string;
  sourceRef: string | null;
  releaseNo: string | null;
  checkedByName: string | null;
  checkedAt: string;
  voided: boolean;
  voidReason: string | null;
}

export async function getOutsideCutView(orderId: number) {
  if (!(await outsideCutReady())) return { ready: false as const, migration: OUTSIDE_CUT_MIGRATION };
  const [line, q, marks, pending, totals, wtTolPct, rows] = await Promise.all([
    cutLenLine(prisma),
    qap41(prisma, orderId),
    markFacts(orderId),
    pendingJobWorkIn(prisma, [orderId]),
    outsideCutTotals([orderId]),
    import('@/modules/rm/server/receiptWeight').then((m) => m.receiptWtLimitPct()).catch(() => null),
    prisma.$queryRaw<
      { id: number; mark_no: string; pcs: number; kg: string; std_kg: string | null; sample_pcs: number; required_sample: number; min_dev_mm: string | null; max_dev_mm: string | null; dimension_ok: boolean; passed: boolean; note: string | null; source_kind: string; source_ref: string | null; release_no: string | null; checked_by_name: string | null; checked_at: Date; voided_at: Date | null; void_reason: string | null }[]
    >(sql`SELECT k.*, r.release_no FROM outside_cut_receipt_checks k LEFT JOIN qa_fab_lot_releases r ON r.id = k.fab_release_id WHERE k.order_id = ${orderId} ORDER BY k.id DESC`),
  ]);
  const toN = (v: string | null) => (v == null ? null : Number(v));
  return {
    ready: true as const,
    migration: OUTSIDE_CUT_MIGRATION,
    cutLine: line,
    wtTolPct,
    qap41: q,
    marks: marks.map((m) => {
      const t = totals.get(`${orderId}|${m.markNo}`);
      // Pieces that can still come in as outside-cut: BOM less made in-house less already passed, never negative.
      return { ...m, passedOutside: t?.passed ?? 0, pendingOutside: t?.pending ?? 0, bomOpen: Math.max(0, m.bomQty - m.madeInHouse - (t?.passed ?? 0)) };
    }),
    pending,
    checks: rows.map(
      (r): OutsideCutCheckRow => ({
        id: Number(r.id),
        markNo: r.mark_no,
        pcs: Number(r.pcs),
        kg: Number(r.kg),
        stdKg: toN(r.std_kg),
        samplePcs: Number(r.sample_pcs),
        requiredSample: Number(r.required_sample),
        minDevMm: toN(r.min_dev_mm),
        maxDevMm: toN(r.max_dev_mm),
        dimensionOk: r.dimension_ok,
        passed: r.passed,
        note: r.note,
        sourceKind: r.source_kind,
        sourceRef: r.source_ref,
        releaseNo: r.release_no,
        checkedByName: r.checked_by_name,
        checkedAt: r.checked_at.toISOString(),
        voided: !!r.voided_at,
        voidReason: r.void_reason,
      }),
    ),
  };
}
export type OutsideCutView = Awaited<ReturnType<typeof getOutsideCutView>>;

/**
 * Save a receipt check. Refused (nothing saved) on a missing figure, a sample short of the QAP or more pieces than the
 * BOM balance; a dimension not OK is saved as not passed (releases nothing). Passed + the order's QAP has 4.1 (no
 * order-level release) = a 4.1 release for those pieces (qa_fab_lot_releases), linked on the check. Logged.
 */
export async function addOutsideCutCheck(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  if (!(await outsideCutReady())) throw new UserError(`Apply migration ${OUTSIDE_CUT_MIGRATION} first (set up by the app on its next start).`);
  const markNo = up(String(input.markNo ?? '')).slice(0, 100);
  const pcs = Number(input.pcs);
  const kg = num(input.kg) ?? 0;
  const samplePcs = Number(input.samplePcs);
  const dimensionOk = input.dimensionOk === true || input.dimensionOk === 'true' || input.dimensionOk === 'on' || input.dimensionOk === 'OK';
  const minDevMm = num(input.minDevMm);
  const maxDevMm = num(input.maxDevMm);
  const lineId = Number(input.outsideChallanLineId) || null;
  const sourceKind = lineId ? 'JOB_WORK_IN' : 'CUT_PIECES_INWARD';
  const sourceRef = String(input.sourceRef ?? '').trim().slice(0, 200) || null;
  const note = String(input.note ?? '').trim().slice(0, 1000) || null;
  if (!lineId && !sourceRef) throw new UserError('Give the supplier challan / GRN no. of the cut pieces received (or pick the job-work IN line).');

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
      const [line, q, marks] = await Promise.all([cutLenLine(tx), qap41(tx, orderId), markFacts(orderId)]);
      const m = marks.find((x) => x.markNo === markNo);
      if (!m) throw new UserError(`Mark ${markNo || '–'} is not on the order's current BOM.`);
      const [{ p }] = await tx.$queryRaw<{ p: number }[]>(sql`SELECT coalesce(sum(pcs), 0)::int AS p FROM outside_cut_receipt_checks WHERE order_id = ${orderId} AND upper(btrim(mark_no)) = ${markNo} AND passed AND voided_at IS NULL`);
      let src = sourceRef;
      if (lineId) {
        const pend = (await pendingJobWorkIn(tx, [orderId])).find((x) => x.lineId === lineId);
        if (!pend) throw new UserError('That job-work IN line is not open on this order (already checked or not found).');
        if (up(pend.markNo) !== markNo) throw new UserError(`That job-work IN line is mark ${pend.markNo}, not ${markNo}.`);
        if (pcs > pend.open) throw new UserError(`Only ${pend.open} pc(s) of that IN line are left to check.`);
        src = `${pend.partyName} IN ${pend.challanNo}${pend.challanDate ? ` dt ${pend.challanDate.split('-').reverse().join('-')}` : ''}${sourceRef ? ` · ${sourceRef}` : ''}`;
      }
      const wtTolPct = await import('@/modules/rm/server/receiptWeight').then((x) => x.receiptWtLimitPct()).catch(() => null);
      const res = checkOutsideCut({ markNo, pcs, kg, samplePcs, dimensionOk, minDevMm, maxDevMm, line, bomOpen: Math.max(0, m.bomQty - m.madeInHouse - Number(p)), unitWtKg: m.unitWtKg, wtTolPct });
      if (res.problems.length) throw new UserError(res.problems.join(' '));
      const fullNote = [note, ...res.fails, ...res.flags].filter(Boolean).join(' | ').slice(0, 2000) || null;
      const [row] = await tx.$queryRaw<{ id: number }[]>(sql`INSERT INTO outside_cut_receipt_checks
          (order_id, mark_no, pcs, kg, std_kg, sample_pcs, required_sample, min_dev_mm, max_dev_mm, dimension_ok, passed, note, source_kind, source_ref, outside_challan_line_id, checked_by_name)
        VALUES (${orderId}, ${markNo}, ${pcs}, ${kg}, ${res.stdKg}, ${samplePcs}, ${res.requiredSample}, ${minDevMm}, ${maxDevMm}, ${dimensionOk}, ${res.pass}, ${fullNote}, ${sourceKind}, ${src}, ${lineId}, ${user.name})
        RETURNING id`);
      const id = Number(row.id);
      await audit(tx, user, 'outside_cut_receipt_checks', id, 'ALL_FIELDS', 'NONE (New Record)', { markNo, pcs, kg, samplePcs, requiredSample: res.requiredSample, dimensionOk, passed: res.pass, source: src, fails: res.fails, flags: res.flags });
      let releaseNo: string | null = null;
      if (res.pass && q.applies && !q.orderReleased && q.qapNo) {
        const [{ c }] = await tx.$queryRaw<{ c: number }[]>(sql`SELECT count(*)::int AS c FROM qa_fab_lot_releases WHERE order_id = ${orderId}`);
        releaseNo = `${q.qapNo}/4.1/L${String(Number(c) + 1).padStart(2, '0')}`;
        const rel = await tx.qaFabLotRelease.create({
          data: {
            orderId,
            releaseNo,
            releasedDate: new Date(`${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`),
            lines: [{ markNo, pieces: pcs }] as unknown as Prisma.InputJsonValue,
            recordsNote: `Outside-cut receipt check #${id}: ${pcs} pcs, ${kg} kg, ${samplePcs} measured (QAP sample ${res.requiredSample}), dimension OK – ${src ?? ''}`.slice(0, 1000),
            releasedByName: user.name,
          },
        });
        await tx.$executeRaw(sql`UPDATE outside_cut_receipt_checks SET fab_release_id = ${rel.id} WHERE id = ${id}`);
        await audit(tx, user, 'qa_fab_lot_releases', rel.id, 'ALL_FIELDS', 'NONE (New Record)', { releaseNo, lines: [{ markNo, pieces: pcs }], via: `outside-cut receipt check #${id}` });
      }
      const head = res.pass
        ? `Receipt check passed: ${pcs} pcs ${markNo} ready for galvanising OUT${releaseNo ? ` – 4.1 released (${releaseNo})` : q.applies && q.orderReleased ? ' (4.1 released for the whole order)' : ''}.`
        : `Receipt check saved NOT passed: ${res.fails.join(' ')}`;
      return { id, passed: res.pass, releaseNo, message: [head, ...res.flags].join(' ') };
    },
    { timeout: 60_000, maxWait: 15_000 },
  );
}

/** Admin voids a check with a reason; its 4.1 release is voided too (pieces already sent stay sent). Never deleted. */
export async function voidOutsideCutCheck(id: number, reason: unknown, user: AuthUser) {
  if (!(await outsideCutReady())) throw new UserError(`Apply migration ${OUTSIDE_CUT_MIGRATION} first (set up by the app on its next start).`);
  const why = String(reason ?? '').trim().slice(0, 500);
  if (why.length < 3) throw new UserError('Give a reason.');
  return prisma.$transaction(async (tx) => {
    const [r] = await tx.$queryRaw<{ id: number; fab_release_id: number | null; voided_at: Date | null; mark_no: string; pcs: number }[]>(sql`SELECT id, fab_release_id, voided_at, mark_no, pcs FROM outside_cut_receipt_checks WHERE id = ${id} FOR UPDATE`);
    if (!r || r.voided_at) throw new UserError('Check not found.');
    await tx.$executeRaw(sql`UPDATE outside_cut_receipt_checks SET voided_at = now(), voided_by_name = ${user.name}, void_reason = ${why} WHERE id = ${id}`);
    await audit(tx, user, 'outside_cut_receipt_checks', id, 'voided', null, why);
    if (r.fab_release_id) {
      await tx.qaFabLotRelease.updateMany({ where: { id: r.fab_release_id, voidedAt: null }, data: { voidedAt: new Date(), voidReason: `Outside-cut receipt check #${id} voided: ${why}`.slice(0, 500) } });
      await audit(tx, user, 'qa_fab_lot_releases', r.fab_release_id, 'voided', null, `with outside-cut receipt check #${id}: ${why}`);
    }
    return { id };
  });
}
