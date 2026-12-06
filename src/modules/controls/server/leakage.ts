import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { evaluateVariance, flagOverdue, isLeakageCode, leakageSummary, pickCycleCountItems, reasonDue, type Tolerance } from '@/lib/controls/leakage';
import { loadControlSettings } from './settings';

const sql = Prisma.sql;
const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

export async function loadTolerances(): Promise<(Tolerance & { responsibleName: string | null; sampleSize: number | null; confirmed: boolean; note: string | null })[]> {
  const rows = await prisma.leakageTolerance.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }] }).catch(() => []);
  return rows.map((r) => ({ code: r.code, label: r.label, threshold: r.threshold === null ? null : Number(r.threshold), unit: r.unit, compare: r.compare, active: r.active, responsibleName: r.responsibleName, sampleSize: r.sampleSize, confirmed: r.confirmed, note: r.note }));
}

/** Admin: change a tolerance (threshold, compare, responsible, sample size, confirmed). Logged. */
export async function saveTolerance(code: string, input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change tolerances.');
  const before = await prisma.leakageTolerance.findUnique({ where: { code } });
  if (!before) throw new UserError('Unknown check.');
  const data: Record<string, unknown> = {};
  if ('threshold' in input) {
    const s = String(input.threshold ?? '').trim();
    const n = Number(s);
    if (s && (!Number.isFinite(n) || n < 0)) throw new UserError('Threshold: a number >= 0 (empty = not set).');
    data.threshold = s ? n : null;
  }
  if ('compare' in input) {
    const c = String(input.compare);
    if (!['OVER', 'UNDER', 'ABS'].includes(c)) throw new UserError('Compare: OVER / UNDER / ABS.');
    data.compare = c;
  }
  if ('responsibleName' in input) data.responsibleName = String(input.responsibleName ?? '').trim().slice(0, 120) || null;
  if ('note' in input) data.note = String(input.note ?? '').trim().slice(0, 500) || null;
  if ('sampleSize' in input) {
    const n = Number(input.sampleSize);
    data.sampleSize = Number.isInteger(n) && n > 0 ? n : null;
  }
  for (const k of ['confirmed', 'active'] as const) if (k in input) data[k] = input[k] === true || input[k] === 'on' || input[k] === 'true';
  await prisma.leakageTolerance.update({ where: { code }, data: { ...data, updatedByName: user.name, updatedAt: new Date() } });
  const b = before as unknown as Record<string, unknown>;
  const logs = Object.entries(data)
    .map(([k, v]) => [k, b[k] === null || b[k] === undefined ? null : String(b[k]), v === null ? null : String(v)] as const)
    .filter(([, o, n]) => o !== n);
  // leakage_tolerances is keyed by code: record id 0, the code goes in the field name.
  if (logs.length) await prisma.editLog.createMany({ data: logs.map(([k, o, n]) => ({ tableName: 'leakage_tolerances', recordId: 0, fieldName: `${code}.${k}`, oldValue: o, newValue: n, ...auditUser(user) })) });
}

export interface FlagInput {
  checkCode: string;
  actual: number;
  expected: number;
  refTable?: string | null;
  refId?: number | null;
  refLabel?: string | null;
  orderId?: number | null;
  partyName?: string | null;
  period?: string | null;
  detail?: string | null;
  /** Same key = same flag (not raised twice). */
  dedupeKey?: string | null;
  source?: string;
}

/**
 * Evaluate one reading against its tolerance; out of tolerance = a flag (once per dedupe key) with the
 * responsible person and the reason due date (N working days, approval_settings.leakage_reason_wd).
 */
export async function raiseIfOut(input: FlagInput, by: string, tolerances?: Awaited<ReturnType<typeof loadTolerances>>): Promise<{ flagged: boolean; id?: number; text: string }> {
  if (!isLeakageCode(input.checkCode)) throw new UserError(`Unknown check ${input.checkCode}.`);
  const tols = tolerances ?? (await loadTolerances());
  const tol = tols.find((t) => t.code === input.checkCode);
  if (!tol) return { flagged: false, text: 'Tolerance row missing (migration not applied).' };
  const v = evaluateVariance(tol, Number(input.actual), Number(input.expected));
  if (!v) throw new UserError('Actual and expected must be numbers.');
  if (!v.flagged) return { flagged: false, text: v.text };
  const s = await loadControlSettings();
  const key = input.dedupeKey ?? null;
  if (key) {
    const ex = await prisma.leakageFlag.findUnique({ where: { dedupeKey: key } });
    if (ex) return { flagged: true, id: ex.id, text: `${v.text} (already flagged #${ex.id})` };
  }
  const t = todayIst();
  const r = await prisma.leakageFlag.create({
    data: {
      dedupeKey: key,
      checkCode: input.checkCode,
      refTable: input.refTable ?? null,
      refId: input.refId ?? null,
      refLabel: input.refLabel ?? null,
      orderId: input.orderId ?? null,
      partyName: input.partyName ?? null,
      period: input.period ?? t.slice(0, 7),
      actual: input.actual,
      expected: input.expected,
      variance: v.variance,
      unit: tol.unit,
      detail: [v.text, input.detail].filter(Boolean).join(' – ').slice(0, 2000),
      responsibleName: tol.responsibleName,
      reasonDue: new Date(`${reasonDue(t, s.leakageReasonWd)}T00:00:00Z`),
      source: input.source ?? 'ENGINE',
      createdByName: by,
    },
  });
  await prisma.editLog.create({ data: { tableName: 'leakage_flags', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${input.checkCode}: ${v.text}`.slice(0, 2000), userId: null, userName: by } });
  return { flagged: true, id: r.id, text: v.text };
}

/**
 * Run the automatic checks over app data (n8n daily or the "Run checks" button):
 *  - ZINC_VS_NORM: per galvanising lot with returned trips, actual zinc % vs the lot's contract zinc %.
 *  - GALV_OUT_IN: black kg returned on linked IN trips vs black kg sent on the OUT challan (over-return).
 *  - PO_RATE_VS_LAST: ERP PO line rate vs the previous PO rate of the same item (last 60 days).
 * Readings without app data (RM yield, scrap, weighbridge, contractor bill, freight, consumables, diesel)
 * come from their modules / n8n through POST /api/n8n/leakage-reading or the manual form.
 */
export async function runLeakageChecks(by = 'Leakage engine') {
  const tols = await loadTolerances();
  const out: { check: string; checked: number; flagged: number; error?: string }[] = [];
  const run = async (check: string, fn: () => Promise<{ checked: number; flagged: number }>) => {
    try {
      out.push({ check, ...(await fn()) });
    } catch (e) {
      console.error('[leakage]', check, e);
      out.push({ check, checked: 0, flagged: 0, error: (e as Error).message.slice(0, 200) });
    }
  };
  await run('ZINC_VS_NORM', async () => {
    const rows = await prisma.$queryRaw<{ id: number; challan_no: string; order_id: number; party: string | null; norm: number | null; black: number; galv: number }[]>(sql`
      SELECT c.id, c.challan_no, c.order_id, c.job_worker AS party, c.contract_zinc_pct::float8 AS norm,
             sum(l.black_kg)::float8 AS black, sum(l.galv_kg)::float8 AS galv
      FROM galv_challans c JOIN galv_lot_links l ON l.out_challan_id = c.id
      WHERE c.direction = 'OUT' AND l.galv_kg IS NOT NULL AND c.challan_date >= current_date - 90
      GROUP BY c.id`);
    let flagged = 0;
    for (const r of rows) {
      if (r.norm === null || !(r.black > 0)) continue;
      const actual = ((r.galv - r.black) / r.black) * 100;
      const f = await raiseIfOut({ checkCode: 'ZINC_VS_NORM', actual, expected: r.norm, refTable: 'galv_challans', refId: r.id, refLabel: `Lot ${r.challan_no}`, orderId: r.order_id, partyName: r.party, dedupeKey: `ZINC:${r.id}:${Math.round(actual * 10)}` }, by, tols);
      if (f.flagged) flagged++;
    }
    return { checked: rows.length, flagged };
  });
  await run('GALV_OUT_IN', async () => {
    const rows = await prisma.$queryRaw<{ id: number; challan_no: string; order_id: number; party: string | null; sent: number | null; returned: number }[]>(sql`
      SELECT c.id, c.challan_no, c.order_id, c.job_worker AS party, c.black_wt_kg::float8 AS sent, sum(l.black_kg)::float8 AS returned
      FROM galv_challans c JOIN galv_lot_links l ON l.out_challan_id = c.id
      WHERE c.direction = 'OUT' AND c.challan_date >= current_date - 90 GROUP BY c.id`);
    let flagged = 0;
    for (const r of rows) {
      if (!(r.sent && r.sent > 0) || r.returned <= r.sent) continue; // part-returned lots are not a variance yet
      const f = await raiseIfOut({ checkCode: 'GALV_OUT_IN', actual: r.returned, expected: r.sent, refTable: 'galv_challans', refId: r.id, refLabel: `Lot ${r.challan_no}`, orderId: r.order_id, partyName: r.party, detail: 'Black kg returned more than sent', dedupeKey: `GALVIO:${r.id}:${Math.round(r.returned)}` }, by, tols);
      if (f.flagged) flagged++;
    }
    return { checked: rows.length, flagged };
  });
  await run('PO_RATE_VS_LAST', async () => {
    const rows = await prisma.$queryRaw<{ id: number; po_no: string | null; party: string | null; item: string; rate: number; prev: number | null }[]>(sql`
      SELECT x.id, x.po_no, x.party, x.item_name AS item, x.rate, x.prev FROM (
        SELECT l.id, l.po_no, l.party, l.item_name, l.rate::float8 AS rate, l.order_date,
               lag(l.rate::float8) OVER (PARTITION BY lower(l.item_name) ORDER BY l.order_date, l.id) AS prev
        FROM erp_po_lines l WHERE l.item_name IS NOT NULL AND l.rate > 0 AND l.order_date IS NOT NULL) x
      WHERE x.order_date >= current_date - 60 AND x.prev IS NOT NULL`);
    let flagged = 0;
    for (const r of rows) {
      const f = await raiseIfOut({ checkCode: 'PO_RATE_VS_LAST', actual: r.rate, expected: r.prev!, refTable: 'erp_po_lines', refId: r.id, refLabel: `${r.po_no ?? 'PO'} – ${r.item}`, partyName: r.party, dedupeKey: `PORATE:${r.id}` }, by, tols);
      if (f.flagged) flagged++;
    }
    return { checked: rows.length, flagged };
  });
  return out;
}

// ---------------------------------------------------------------- flags workflow

export async function listFlags(status = 'ACTIVE') {
  const where = status === 'ALL' ? {} : status === 'ACTIVE' ? { status: { in: ['OPEN', 'EXPLAINED', 'ESCALATED'] } } : { status };
  const rows = await prisma.leakageFlag.findMany({ where, orderBy: { id: 'desc' }, take: 500 }).catch(() => []);
  const t = todayIst();
  return rows.map((r) => ({
    ...r,
    actual: r.actual === null ? null : Number(r.actual),
    expected: r.expected === null ? null : Number(r.expected),
    variance: r.variance === null ? null : Number(r.variance),
    reasonDue: r.reasonDue ? r.reasonDue.toISOString().slice(0, 10) : null,
    createdAt: r.createdAt.toISOString(),
    overdue: flagOverdue({ status: r.status, reasonDue: r.reasonDue ? r.reasonDue.toISOString().slice(0, 10) : null, reason: r.reason }, t),
  }));
}

/** Responsible person gives the reason (status EXPLAINED). */
export async function explainFlag(id: number, reasonRaw: unknown, user: AuthUser) {
  const reason = String(reasonRaw ?? '').trim().slice(0, 2000);
  if (reason.length < 5) throw new UserError('Give the reason (5+ characters).');
  const f = await prisma.leakageFlag.findUnique({ where: { id } });
  if (!f || !['OPEN', 'ESCALATED'].includes(f.status)) throw new UserError('This flag is not open.');
  await prisma.leakageFlag.update({ where: { id }, data: { reason, reasonByName: user.name, reasonAt: new Date(), status: 'EXPLAINED' } });
  await prisma.editLog.create({ data: { tableName: 'leakage_flags', recordId: id, fieldName: 'reason', oldValue: f.reason, newValue: reason, ...auditUser(user) } });
}

/** Puja (Admin) closes or escalates a flag. Escalation goes to the matrix row LEAKAGE_ESCALATION approver. */
export async function closeOrEscalateFlag(id: number, action: 'CLOSE' | 'ESCALATE', remarkRaw: unknown, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin (Puja) closes or escalates a flag.');
  const remark = String(remarkRaw ?? '').trim().slice(0, 1000);
  const f = await prisma.leakageFlag.findUnique({ where: { id } });
  if (!f || f.status === 'CLOSED') throw new UserError('This flag is already closed.');
  if (action === 'CLOSE') {
    await prisma.leakageFlag.update({ where: { id }, data: { status: 'CLOSED', closedByName: user.name, closedAt: new Date(), closeRemark: remark || null } });
  } else {
    if (remark.length < 3) throw new UserError('Give the escalation remark.');
    const m = await prisma.approvalMatrix.findFirst({ where: { approvalType: 'LEAKAGE_ESCALATION', active: true } }).catch(() => null);
    await prisma.leakageFlag.update({ where: { id }, data: { status: 'ESCALATED', escalatedTo: m?.approverName ?? 'Management', closeRemark: remark } });
  }
  await prisma.editLog.create({ data: { tableName: 'leakage_flags', recordId: id, fieldName: 'status', oldValue: f.status, newValue: `${action === 'CLOSE' ? 'CLOSED' : 'ESCALATED'}${remark ? ` – ${remark}` : ''}`, ...auditUser(user) } });
}

/** Leakage summary for the MIS (month yyyy-mm). */
export async function leakageSummaryFor(month: string) {
  const from = new Date(`${month}-01T00:00:00+05:30`);
  const to = new Date(from.getTime());
  to.setUTCMonth(to.getUTCMonth() + 1);
  const rows = await prisma.leakageFlag.findMany({ where: { createdAt: { gte: from, lt: to } } }).catch(() => []);
  return leakageSummary(
    rows.map((r) => ({ checkCode: r.checkCode, status: r.status, partyName: r.partyName, createdAt: new Date(r.createdAt.getTime() + 5.5 * 3600000).toISOString(), reason: r.reason, reasonDue: r.reasonDue ? r.reasonDue.toISOString().slice(0, 10) : null })),
    month,
    todayIst(),
  );
}

// ---------------------------------------------------------------- monthly cycle count

/** Pick this month's random store items (tolerance CYCLE_COUNT sample size, default 10). Idempotent per month. */
export async function prepareCycleCount(month: string, user: AuthUser) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError('Month as yyyy-mm.');
  const existing = await prisma.cycleCount.count({ where: { month } });
  if (existing) return { created: 0, existing };
  const tol = (await loadTolerances()).find((t) => t.code === 'CYCLE_COUNT');
  const n = tol?.sampleSize ?? 10;
  const stock = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, select: { id: true, section: true, lengthMm: true, qty: true, location: true } });
  const pick = new Set(pickCycleCountItems(stock.map((s) => s.id), n, month));
  const rows = stock.filter((s) => pick.has(s.id));
  await prisma.cycleCount.createMany({ data: rows.map((s) => ({ month, stockId: s.id, section: s.section, lengthMm: s.lengthMm, location: s.location, systemQty: s.qty })), skipDuplicates: true });
  await prisma.editLog.create({ data: { tableName: 'cycle_counts', recordId: 0, fieldName: `prepare ${month}`, oldValue: null, newValue: `${rows.length} items: ${rows.map((r) => r.id).join(', ')}`, ...auditUser(user) } });
  return { created: rows.length, existing: 0 };
}

export async function listCycleCount(month: string) {
  return prisma.cycleCount.findMany({ where: { month }, orderBy: { id: 'asc' } }).catch(() => []);
}

/** Record a counted qty; a difference beyond the tolerance raises a CYCLE_COUNT flag. */
export async function recordCount(id: number, countedRaw: unknown, remarkRaw: unknown, user: AuthUser) {
  const counted = Number(countedRaw);
  if (!Number.isInteger(counted) || counted < 0) throw new UserError('Counted qty: a whole number.');
  const c = await prisma.cycleCount.findUnique({ where: { id } });
  if (!c) throw new UserError('Count line not found.');
  const remark = String(remarkRaw ?? '').trim().slice(0, 500) || null;
  await prisma.cycleCount.update({ where: { id }, data: { countedQty: counted, countedByName: user.name, countedAt: new Date(), remark } });
  await prisma.editLog.create({ data: { tableName: 'cycle_counts', recordId: id, fieldName: 'counted_qty', oldValue: c.countedQty === null ? null : String(c.countedQty), newValue: String(counted), ...auditUser(user) } });
  const f = await raiseIfOut({ checkCode: 'CYCLE_COUNT', actual: counted, expected: c.systemQty, refTable: 'rm_store_stock', refId: c.stockId, refLabel: `${c.section ?? ''} ${c.lengthMm ?? ''} mm @ ${c.location ?? '–'}`.trim(), period: c.month, detail: remark, dedupeKey: `CC:${c.month}:${c.stockId}:${counted}`, source: 'CYCLE_COUNT' }, user.name);
  return f;
}
