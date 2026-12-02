import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { pendingItems, settingProblem, type PendingItem } from '@/lib/orderExec/settings';
import { packagesCheck, dispatchInvoiceProblem } from '@/lib/orderExec/logistics';
import { ORDER_DRIVE_FOLDERS } from '@/lib/orderExec/driveFolders';
import { execSettings, istToday, logEdit, num, ymd } from './common';
import { orderForecasts } from './forecast';
import { orderLd } from './credit';

const sql = Prisma.sql;

/** Order → Overview → Pending: every open point of the order, in process order. */
export async function orderPending(orderId: number, money: boolean): Promise<PendingItem[]> {
  const today = istToday();
  const [setup, folders, qap, approvals, indents, bom, vis, disp, tracking, overdue, holds, ld] = await Promise.all([
    prisma.orderSetup.findUnique({ where: { orderId } }),
    prisma.orderDriveFolder.findMany({ where: { orderId } }),
    prisma.orderQap.findUnique({ where: { orderId }, select: { status: true } }),
    prisma.approvalRegister.count({ where: { orderId, status: { in: ['Sent', 'Rejected'] } } }).catch(() => 0),
    prisma.rmIndent.count({ where: { orderId, status: 'ISSUED' } }),
    prisma.bomPiece.count({ where: { orderId } }),
    prisma.vehicleIndent.count({ where: { orderId, deletedAt: null, status: { notIn: ['DONE', 'CANCELLED'] } } }),
    prisma.dispatch.findMany({ where: { orderId }, include: { _count: { select: { invoices: true } } } }),
    prisma.dispatchTracking.findMany({ where: { orderId } }),
    prisma.$queryRaw<{ n: number }[]>(sql`
      SELECT count(*)::int AS n FROM invoices i WHERE i.order_id = ${orderId} AND coalesce(i.due_date, i.invoice_date + 45) < ${new Date(`${today}T00:00:00Z`)}
        AND i.total_amount > coalesce((SELECT sum(c.amount) FROM collections c WHERE c.invoice_id = i.id), 0)`),
    prisma.creditCheck.count({ where: { orderId, status: 'OPEN' } }),
    orderLd(orderId).catch(() => null),
  ]);
  const missing: string[] = [];
  if (setup?.drawingsNeedClientApproval == null) missing.push('Our drawings need client approval');
  if (setup?.qapRequired == null) missing.push('QAP required');
  if (setup?.inspectionLoadMt == null) missing.push('Inspection load MT');
  return pendingItems({
    reviewStatus: setup?.reviewStatus ?? null,
    kickoff: !!setup?.kickoffAt,
    setupMissing: missing,
    driveMissing: ORDER_DRIVE_FOLDERS.length - folders.filter((f) => f.status === 'CREATED').length,
    outsideEdits: folders.filter((f) => f.outsideEdit).length,
    qapRequired: setup?.qapRequired ?? null,
    qapApproved: qap?.status === 'APPROVED',
    approvalsPending: approvals,
    indentsIssued: indents,
    bomPieces: bom,
    openVehicleIndents: vis,
    dispatchesWithoutInvoice: disp.filter((d) => dispatchInvoiceProblem({ invoiceNo: d.invoiceNo, linkedInvoices: d._count.invoices })).length,
    packageMismatches: tracking.filter((t) => [t.packagesInvoice, t.packagesChallan, t.packagesLr, t.packagesEway].some((x) => x !== null) && !packagesCheck({ invoice: t.packagesInvoice, challan: t.packagesChallan, lr: t.packagesLr, eway: t.packagesEway }).ok).length,
    unpaidOverdue: overdue[0]?.n ?? 0,
    creditHolds: holds,
    delay: ld?.exposure.status ?? null,
    delayDays: ld?.exposure.delayDays ?? 0,
    money,
  });
}

/** Order → Production & Quality → Execution plan: priority, forecast stage by stage, balances. */
export async function orderExecutionPlan(orderId: number) {
  const [fcs, setup, prio, m] = await Promise.all([
    orderForecasts(),
    prisma.orderSetup.findUnique({ where: { orderId } }),
    prisma.productionPriority.findUnique({ where: { orderId } }),
    prisma.$queryRaw<{ bom: number | null; cut: number | null; galv_out: number | null; galv_in: number | null; disp: number | null; cards: number }[]>(sql`
      SELECT (SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.order_id = ${orderId})::float AS bom,
        (SELECT sum(pe.pieces * (SELECT sum(p.total_wt_kg) / nullif(sum(p.total_qty), 0) FROM bom_pieces p WHERE p.order_id = pe.order_id AND upper(p.mark_no) = upper(pe.mark_no)))
           FROM production_entries pe WHERE pe.order_id = ${orderId} AND pe.operation IN ('CROPPING', 'SHEARING'))::float AS cut,
        (SELECT sum(g.black_wt_kg) FROM galv_challans g WHERE g.order_id = ${orderId} AND g.direction = 'OUT')::float AS galv_out,
        (SELECT sum(g.galv_wt_kg) FROM galv_challans g WHERE g.order_id = ${orderId} AND g.direction = 'IN')::float AS galv_in,
        (SELECT sum(d.wt_kg) FROM dispatches d WHERE d.order_id = ${orderId})::float AS disp,
        (SELECT count(*) FROM production_jobs j WHERE j.order_id = ${orderId})::int AS cards`),
  ]);
  const f = fcs.get(orderId) ?? null;
  const k = m[0];
  return {
    rank: setup?.planRank ?? null,
    priority: prio?.priority ?? null,
    priorityBy: prio?.setBy ?? null,
    forecast: f,
    kg: { bom: k?.bom ?? null, cut: k?.cut ?? null, galvOut: k?.galv_out ?? null, galvIn: k?.galv_in ?? null, dispatched: k?.disp ?? null },
    cards: k?.cards ?? 0,
  };
}

/** Order → Production & Quality → Inspection plan: QAP required, inspection load MT, calls planned vs raised. */
export async function orderInspectionPlan(orderId: number) {
  const [setup, qap, calls, bom, disp, fcs] = await Promise.all([
    prisma.orderSetup.findUnique({ where: { orderId } }),
    prisma.orderQap.findUnique({ where: { orderId }, select: { qapNo: true, status: true, rev: true } }),
    prisma.inspectionCall.findMany({ where: { orderId }, orderBy: { id: 'asc' }, select: { id: true, callNo: true, callDate: true, status: true, proposedDate: true } }),
    prisma.bomPiece.aggregate({ where: { orderId }, _sum: { totalWtKg: true } }),
    prisma.dispatch.aggregate({ where: { orderId }, _sum: { wtKg: true } }),
    orderForecasts(),
  ]);
  const bomMt = (num(bom._sum.totalWtKg) ?? 0) / 1000;
  const loadMt = num(setup?.inspectionLoadMt);
  const plannedCalls = loadMt && loadMt > 0 && bomMt > 0 ? Math.ceil(bomMt / loadMt) : null;
  const insp = fcs.get(orderId)?.steps.find((s) => s.stage === 'Inspection') ?? null;
  return {
    qapRequired: setup?.qapRequired ?? null,
    drawingsNeedClientApproval: setup?.drawingsNeedClientApproval ?? null,
    inspectionLoadMt: loadMt,
    bomMt: Math.round(bomMt * 1000) / 1000,
    dispatchedMt: Math.round(((num(disp._sum.wtKg) ?? 0) / 1000) * 1000) / 1000,
    plannedCalls,
    qap: qap ? { qapNo: qap.qapNo, status: qap.status, rev: qap.rev } : null,
    calls: calls.map((c) => ({ id: c.id, callNo: c.callNo, callDate: ymd(c.callDate), proposedDate: ymd(c.proposedDate), status: c.status })),
    forecastInspection: insp ? { end: insp.end, days: insp.days, note: insp.note } : null,
  };
}

// ------------------------------------------------------------------ settings admin
export async function settingsAdmin() {
  const [settings, standards, checklist, vtypes] = await Promise.all([
    prisma.execSetting.findMany({ orderBy: [{ grp: 'asc' }, { key: 'asc' }] }),
    prisma.contractStandard.findMany({ orderBy: [{ sort: 'asc' }] }),
    prisma.purchaseChecklistItem.findMany({ orderBy: [{ itemType: 'asc' }, { seq: 'asc' }] }),
    prisma.vehicleType.findMany({ orderBy: [{ sort: 'asc' }] }),
  ]);
  return {
    settings: settings.map((s) => ({ key: s.key, value: s.value, label: s.label, grp: s.grp, pendingInput: s.pendingInput, updatedByName: s.updatedByName, updatedAt: s.updatedAt.toISOString() })),
    standards: standards.map((s) => ({ paramKey: s.paramKey, label: s.label, standardText: s.standardText, rule: s.rule, sort: s.sort, active: s.active })),
    checklist: checklist.map((c) => ({ id: c.id, itemType: c.itemType, seq: c.seq, checkText: c.checkText, active: c.active })),
    vehicleTypes: vtypes.map((v) => ({ id: v.id, code: v.code, label: v.label, maxMt: v.maxMt.toNumber(), maxLengthM: v.maxLengthM.toNumber(), ownVehicle: v.ownVehicle, active: v.active, pendingInput: v.pendingInput, sort: v.sort })),
  };
}

export async function updateExecSetting(key: string, value: string, user: AuthUser) {
  const cur = await prisma.execSetting.findUnique({ where: { key } });
  if (!cur) throw new UserError('Unknown setting.');
  const v = value.trim();
  const p = settingProblem(key, v);
  if (p) throw new UserError(p);
  await prisma.execSetting.update({ where: { key }, data: { value: v, pendingInput: false, updatedByName: user.name, updatedAt: new Date() } });
  await logEdit(user, 'exec_settings', 0, key, cur.value, v);
}

export async function updateContractStandard(paramKey: string, input: Record<string, unknown>, user: AuthUser) {
  const cur = await prisma.contractStandard.findUnique({ where: { paramKey } });
  if (!cur) throw new UserError('Unknown parameter.');
  const standardText = String(input.standardText ?? cur.standardText).trim();
  const rule = String(input.rule ?? cur.rule).trim().toUpperCase();
  if (!standardText) throw new UserError('Standard text required.');
  if (!/^(TEXT|DATE_FORECAST|MAX:\d+(\.\d+)?|LD:\d+(\.\d+)?:\d+(\.\d+)?)$/.test(rule)) throw new UserError('Rule must be TEXT, DATE_FORECAST, MAX:<n> or LD:<rate>:<max>.');
  const active = input.active === undefined ? cur.active : input.active === true;
  await prisma.contractStandard.update({ where: { paramKey }, data: { standardText, rule, active, updatedByName: user.name, updatedAt: new Date() } });
  await logEdit(user, 'contract_standards', 0, `${paramKey}`, `${cur.standardText} [${cur.rule}]${cur.active ? '' : ' (off)'}`, `${standardText} [${rule}]${active ? '' : ' (off)'}`);
}

export async function addChecklistItem(input: Record<string, unknown>, user: AuthUser) {
  const itemType = String(input.itemType ?? '').trim().toUpperCase();
  const checkText = String(input.checkText ?? '').trim();
  if (!itemType || !checkText) throw new UserError('Item type and check text required.');
  const seq = (await prisma.purchaseChecklistItem.count({ where: { itemType } })) + 1;
  const r = await prisma.purchaseChecklistItem.upsert({ where: { itemType_checkText: { itemType, checkText } }, create: { itemType, checkText, seq }, update: { active: true } });
  await logEdit(user, 'purchase_checklist_items', r.id, 'created', null, `${itemType}: ${checkText}`);
}

export async function setChecklistItemActive(id: number, active: boolean, user: AuthUser) {
  const r = await prisma.purchaseChecklistItem.update({ where: { id }, data: { active } });
  await logEdit(user, 'purchase_checklist_items', r.id, 'active', !active, active);
}

/** Today's settings snapshot for pages (non-Admin readers). */
export async function execSettingsView() {
  return execSettings();
}
