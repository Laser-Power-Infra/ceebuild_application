import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { after } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import {
  decideIndent,
  familyQty,
  indentDone,
  indentStep,
  indentTaskText,
  MC_RELEASE_FIELD,
  MC_RELEASE_INDENT_FIELD,
  MC_RELEASE_PROD_FIELD,
  MC_RELEASE_RULE,
  MC_TASK_INDENT,
  MC_TASK_PROD,
  mcLabel,
  mcPieceCap,
  mcReleaseLines,
  mcScope,
  mcTaskMarker,
  newMcEntries,
  parseState,
  partIndentNote,
  prodOutcome,
  prodTaskText,
  qtyFamily,
  recordedMcKeys,
  releaseDone,
  runProdStep,
  sameOutcome,
  shouldRun,
  stateJson,
  type IndentStep,
  type McReleaseState,
  type McScope,
  type OrderQty,
  type ProdStep,
  type RunMode,
} from '@/lib/orders/mcRelease';

// Rule 244 (Puja 11-12-2026: "Whenever a new MC is received, release the indent and the production order against the
// same."). Every path that records a new MC on an order calls onMcReceived right after the save, in the background
// (mcReceivedLater / mcArrivedLater: Next `after`, or a plain background run outside a request):
//  1. Indent – the order's DRAFT primary indent of the current BOM (made first with Generate – stock first, already cut –
//     when there is none) is ISSUED through the issue gate (issueBlockers / checkIndentGate, then issueIndent incl. R96
//     and the met-from-stock allocation) – never overridden. The app has no lot-wise indent: an MC covering part of the
//     order issues the primary indent for the whole order and says so. Gate fails = nothing issued, a task on Satya's My
//     tasks + a cockpit action; re-tried by itself when a blocker clears (BOM lines approved, BOM ✓ Correct, Generate,
//     card validated, hourly with the indent auto-approve job).
//  2. Production order – issued or not: planMetFromStock (rule 237: cutting jobs + order-wise cards on the bars allocated
//     to the order, priority, next working day), capped to the MC quantity, released only through releasePlan's gates
//     (Satya's validation, machine, approved drawing, drawing validation); held = cards stay Draft with the reasons and a
//     "Validate / release cards" task for Satya.
// Once per MC: the state is an edit_logs row (order_mfg_clearances / MC_RELEASE, JSON) per change; a re-save never
// releases twice; old MCs (MC_BACKFILL_1012, legacy registers) never start. No mail / WhatsApp to anyone outside.

const sql = Prisma.sql;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const msg = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 400);

/** The rule's actor (issued by / created by on the indent and plans). Admin role, never an override. */
export const MC_RULE_USER: AuthUser = { id: 0, username: 'auto-mc', name: 'Auto (MC received – rule 244)', role: 'Admin' } as AuthUser;

// ------------------------------------------------------------------ background + one run per order at a time

const chains = new Map<number, Promise<unknown>>();
/** Runs of the same order one after another (two writers bringing the same MC never plan twice). */
function serial<T>(orderId: number, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(orderId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  chains.set(orderId, next);
  void next.catch(() => undefined).finally(() => {
    if (chains.get(orderId) === next) chains.delete(orderId);
  });
  return next;
}

function background(label: string, fn: () => Promise<unknown>): void {
  const run = () => fn().catch((e) => console.error('[mc release]', label, e));
  try {
    after(run);
  } catch {
    // Outside a request (scheduler, scripts): in the background.
    void run();
  }
}

// ------------------------------------------------------------------ new MCs after a write

/** Keys of the order's recorded MCs before a write that may bring an MC (null = could not be read – nothing new then). */
export async function mcSnapshot(orderId: number): Promise<Set<string> | null> {
  try {
    const { orderMcEntries } = await import('./mfgClearance');
    return recordedMcKeys((await orderMcEntries([orderId])).get(orderId) ?? []);
  } catch (e) {
    console.error('[mc release] snapshot', orderId, e);
    return null;
  }
}

/** MCs on the order now that were not before: saved in the register with their source (edit_logs) – their row ids. */
export async function saveNewMcs(orderId: number, before: Set<string> | null, by: string): Promise<number[]> {
  const { orderMcEntries, mcTableReady } = await import('./mfgClearance');
  if (!before || !(await mcTableReady())) return [];
  const fresh = newMcEntries(before, (await orderMcEntries([orderId])).get(orderId) ?? []);
  const ids: number[] = [];
  for (const e of fresh) {
    if (e.id !== null) {
      ids.push(e.id);
      continue;
    }
    const ins = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO order_mfg_clearances (order_id, mc_no, mc_date, date_basis, lot, qty, qty_unit, status, source, source_key, source_ref, source_link, note, recorded_by, created_by_name)
      VALUES (${orderId}, ${e.mcNo}, ${e.mcDate}::date, ${e.mcDate ? e.dateBasis : null}, ${e.lot}, ${e.qty}, ${e.qtyUnit}, 'RECORDED', ${e.source}, ${e.sourceKey}, ${e.sourceRef}, ${e.link}, ${e.note}, ${e.recordedBy}, ${by})
      ON CONFLICT (order_id, source_key) DO NOTHING RETURNING id`);
    if (ins[0]) {
      await prisma.editLog.create({
        data: { tableName: 'order_mfg_clearances', recordId: ins[0].id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ how: `new MC received – saved by ${MC_RELEASE_RULE}`, mcNo: e.mcNo, mcDate: e.mcDate, lot: e.lot, qty: e.qty, qtyUnit: e.qtyUnit, source: e.source, sourceRef: e.sourceRef, by }).slice(0, 4000), userId: null, userName: by },
      });
      ids.push(ins[0].id);
      continue;
    }
    const ex = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM order_mfg_clearances WHERE order_id = ${orderId} AND source_key = ${e.sourceKey} AND status = 'RECORDED'`);
    if (ex[0]) ids.push(ex[0].id);
  }
  return ids;
}

/** After a write that may have brought an MC (mail check, mail attachment, mail thread, fresh PO …): the new ones are released. */
export function mcArrivedLater(orderId: number, before: Set<string> | null, by: string, why: string): void {
  if (!before) return;
  background(`order ${orderId} (${why})`, async () => {
    for (const id of await saveNewMcs(orderId, before, by)) await onMcReceived(orderId, id, by, { why });
  });
}

/** An MC row saved by hand (order page entry / Puja's confirmation): released in the background. */
export function mcReceivedLater(orderId: number, mcId: number, by: string, why: string): void {
  background(`order ${orderId} MC #${mcId} (${why})`, () => onMcReceived(orderId, mcId, by, { why }));
}

/** A blocker may have cleared (BOM lines approved, BOM ✓ Correct, indent generated, card validated): re-try in the background. */
export function retryMcReleaseLater(opts: { orderIds?: number[]; cardId?: number; bomUploadId?: number; why: string }): void {
  background(`re-try (${opts.why})`, () => retryMcRelease(opts));
}

// ------------------------------------------------------------------ state

async function latestStates(mcIds: number[]): Promise<Map<number, McReleaseState>> {
  const out = new Map<number, McReleaseState>();
  if (!mcIds.length) return out;
  const logs = await prisma.editLog.findMany({ where: { tableName: 'order_mfg_clearances', fieldName: MC_RELEASE_FIELD, recordId: { in: mcIds } }, orderBy: { id: 'desc' }, select: { recordId: true, newValue: true } });
  for (const l of logs) {
    if (out.has(l.recordId)) continue;
    const s = parseState(l.newValue);
    if (s) out.set(l.recordId, s);
  }
  return out;
}

/** Release state per MC row of the order (order page). */
export async function mcReleaseStates(orderId: number): Promise<Map<number, McReleaseState>> {
  const rows = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM order_mfg_clearances WHERE order_id = ${orderId}`).catch(() => []);
  return latestStates(rows.map((r) => r.id)).catch(() => new Map());
}

/** The order's quantity per family: BOM weight (kg, else PO MT / kg), PO sets (else BOM sets), PO nos. */
async function orderQty(orderId: number): Promise<OrderQty> {
  const latest = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const [agg, po] = await Promise.all([
    latest ? prisma.bomPiece.aggregate({ where: { uploadId: latest.id, scopeRemoved: false, clientSupply: false }, _sum: { totalWtKg: true }, _max: { sets: true } }) : Promise.resolve(null),
    prisma.orderPoLine.findMany({ where: { orderId }, select: { unit: true, qty: true } }),
  ]);
  const sum = (fam: 'KG' | 'SETS' | 'NOS') => po.filter((l) => qtyFamily(l.unit) === fam).reduce((a, l) => a + (familyQty(l.qty === null ? null : Number(l.qty), l.unit) ?? 0), 0);
  const bomKg = agg?._sum.totalWtKg ? Number(agg._sum.totalWtKg) : 0;
  const bomSets = agg?._max.sets ? Number(agg._max.sets) : 0;
  return { kg: bomKg || sum('KG') || null, sets: sum('SETS') || bomSets || null, nos: sum('NOS') || null };
}

// ------------------------------------------------------------------ 1. indent

/** Why the draft cannot be issued (the issue gate as on the screen, no override). */
async function gateBlockers(orderId: number, indentId: number): Promise<string[]> {
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { issueBlockers } = await import('@/lib/drawingmap/mapping');
  const m = await loadMapping(orderId, { indentId, sync: false });
  if (!m.indent) return ['indent not found'];
  const { drawingApprovalBlockers } = await import('@/modules/drawingmap/server/validation');
  return [...issueBlockers(m.rows, m.indent.validation, false), ...(await drawingApprovalBlockers(orderId, m.rows, false))];
}

async function indentStepRun(orderId: number, mc: string, scope: McScope): Promise<{ step: IndentStep; issuedNow: boolean }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { cancelStatus: true, onHold: true, holdReason: true } });
  const [issued, bom] = await Promise.all([
    prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'ISSUED' }, orderBy: { id: 'desc' }, select: { indentNo: true, issuedAt: true } }),
    prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } }),
  ]);
  const draft = bom ? await prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'DRAFT', bomUploadId: bom.id }, orderBy: { id: 'desc' }, select: { id: true, indentNo: true } }) : null;
  const note = partIndentNote(scope);
  const plan = decideIndent({
    cancelStatus: order ? order.cancelStatus : 'NOT FOUND',
    hold: order?.onHold ? order.holdReason?.trim() || 'BOM / drawing awaiting client confirmation' : null,
    issued: issued ? { indentNo: issued.indentNo, issuedAt: issued.issuedAt ? issued.issuedAt.toISOString().slice(0, 10) : null } : null,
    bom,
    draft,
  });
  if (plan.do === 'DONE') return { step: plan.step, issuedNow: false };
  let target: { id: number; indentNo: string };
  if (plan.do === 'GENERATE') {
    try {
      // The existing Generate: stock first (rule 224 / 237: proposed on the draft, allocated on issue), already cut (233).
      const { generateIndentStockFirst } = await import('@/modules/rm/server/stockFirst');
      const r = await generateIndentStockFirst(orderId, 'MIXED', `Made on receipt of MC ${mc} (${MC_RELEASE_RULE})`, MC_RULE_USER);
      if (!r.indent) return { step: indentStep('NOT_NEEDED', { note: r.message }), issuedNow: false };
      // Indent auto-approve, as after a Generate by hand: lines passing the rules are accepted at once.
      await (await import('@/modules/drawingmap/server/autoApprove')).runIndentAutoApprove({ orderIds: [orderId] }).catch(() => null);
      target = r.indent;
    } catch (e) {
      return { step: indentStep('WAITING', { reasons: [`indent not generated: ${msg(e)}`] }), issuedNow: false };
    }
  } else target = { id: plan.indentId, indentNo: plan.indentNo };

  const blockers = await gateBlockers(orderId, target.id).catch((e) => [`issue gate not checked: ${msg(e)}`]);
  if (blockers.length) return { step: indentStep('WAITING', { indentNo: target.indentNo, reasons: blockers.map((b) => `${target.indentNo}: ${b}`), note }), issuedNow: false };
  try {
    const { checkIndentGate } = await import('@/modules/drawingmap/server/validation');
    const gate = await checkIndentGate(target.id, '', MC_RULE_USER);
    const { issueIndent } = await import('@/modules/rm/server/indents');
    const r = await issueIndent(target.id, MC_RULE_USER, { skipPlan: true });
    await gate.log();
    return { step: indentStep('ISSUED', { indentNo: target.indentNo, at: istToday(), note: [note, r.metFromStock].filter(Boolean).join(' · ') || null }), issuedNow: true };
  } catch (e) {
    return { step: indentStep('WAITING', { indentNo: target.indentNo, reasons: [msg(e)], note }), issuedNow: false };
  }
}

// ------------------------------------------------------------------ 2. production order

async function prodStepRun(orderId: number, scope: McScope): Promise<ProdStep> {
  try {
    const { planMetFromStock } = await import('@/modules/production/server/metFromStock');
    const rep = await planMetFromStock(
      orderId,
      MC_RULE_USER,
      scope.whole ? {} : { cap: (d) => mcPieceCap(d, scope), capNote: `MC scope: ${scope.text} – pieces capped to the MC quantity (${MC_RELEASE_RULE})` },
    );
    const s = prodOutcome(rep);
    return { ...s, note: [s.note, scope.whole ? null : `for the MC quantity – ${scope.text}`].filter(Boolean).join(' · ') || null };
  } catch (e) {
    return { status: 'WAITING', cards: [], held: [], reasons: [`production planning not run: ${msg(e)}`], note: null };
  }
}

// ------------------------------------------------------------------ tasks (My tasks + cockpit)

async function upsertTask(source: string, s: McReleaseState, text: { title: string; details: string }) {
  const marker = mcTaskMarker(s.mcId);
  const open = await prisma.adminTask.findFirst({ where: { status: 'OPEN', source, refTable: 'orders', refId: s.orderId, details: { contains: marker } }, select: { id: true, title: true, details: true } });
  if (open) {
    if (open.title === text.title && open.details === text.details) return;
    await prisma.$transaction([
      prisma.adminTask.update({ where: { id: open.id }, data: { title: text.title, details: text.details } }),
      prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: open.id, fieldName: 'details', oldValue: open.details?.slice(0, 4000) ?? null, newValue: text.details.slice(0, 4000), userId: null, userName: MC_RULE_USER.name } }),
    ]);
    return;
  }
  const { bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
  const owner = await bomOwnerUser().catch(() => null);
  const t = await prisma.adminTask.create({
    data: { title: text.title, details: text.details, assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${istToday()}T00:00:00Z`), source, refTable: 'orders', refId: s.orderId, createdByName: MC_RULE_USER.name },
  });
  await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ title: text.title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: s.po, mc: s.mc, rule: MC_RELEASE_RULE }).slice(0, 4000), userId: null, userName: MC_RULE_USER.name } });
}

async function closeTasks(source: string, s: McReleaseState, why: string) {
  const open = await prisma.adminTask.findMany({ where: { status: 'OPEN', source, refTable: 'orders', refId: s.orderId, details: { contains: mcTaskMarker(s.mcId) } }, select: { id: true } });
  for (const t of open) {
    await prisma.$transaction([
      prisma.adminTask.update({ where: { id: t.id }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: MC_RULE_USER.name } }),
      prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'status', oldValue: 'OPEN', newValue: `CLOSED – ${why}`.slice(0, 1000), userId: null, userName: MC_RULE_USER.name } }),
    ]);
  }
}

async function syncTasks(s: McReleaseState) {
  const lines = mcReleaseLines(s);
  if (s.indent.status === 'WAITING') await upsertTask(MC_TASK_INDENT, s, indentTaskText(s));
  else await closeTasks(MC_TASK_INDENT, s, lines.indent);
  if (s.prod.status === 'WAITING') await upsertTask(MC_TASK_PROD, s, prodTaskText(s));
  else await closeTasks(MC_TASK_PROD, s, lines.prod);
}

// ------------------------------------------------------------------ the run

/**
 * New MC on the order (row id of order_mfg_clearances): indent + production order through the gates, once per MC.
 * mode RETRY = only an MC this rule started and not done yet. Never throws for a gate – the reasons are in the state.
 */
export async function onMcReceived(orderId: number, mcId: number, by: string, opts: { mode?: RunMode; why?: string } = {}): Promise<McReleaseState | null> {
  const mode = opts.mode ?? 'NEW';
  return serial(orderId, async () => {
    const rows = await prisma.$queryRaw<{ id: number; mc_no: string | null; mc_date: string | null; qty: number | null; qty_unit: string | null }[]>(
      sql`SELECT id, mc_no, mc_date::text AS mc_date, qty::float AS qty, qty_unit FROM order_mfg_clearances WHERE order_id = ${orderId} AND status = 'RECORDED' ORDER BY id`,
    );
    const mc = rows.find((r) => r.id === mcId);
    if (!mc) return null;
    const prev = (await latestStates([mcId])).get(mcId) ?? null;
    if (!shouldRun(prev, mode).run) return prev;
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
    const label = mcLabel({ id: mc.id, mcNo: mc.mc_no, mcDate: mc.mc_date });
    const scope = mcScope(
      { id: mc.id, qty: mc.qty, qtyUnit: mc.qty_unit },
      rows.map((r) => ({ id: r.id, qty: r.qty, qtyUnit: r.qty_unit })),
      await orderQty(orderId),
    );
    // 1. Indent (kept when an earlier run issued it / found it issued).
    const ind = prev && indentDone(prev.indent) ? { step: prev.indent, issuedNow: false } : await indentStepRun(orderId, label, scope);
    // 2. Production order – after the indent step, issued or not (production can start from stock).
    const prod = runProdStep(prev, ind.issuedNow) ? await prodStepRun(orderId, scope) : prev!.prod;
    const now = new Date().toISOString();
    const state: McReleaseState = {
      mcId,
      orderId,
      mc: label,
      po: order?.poNumber ?? `#${orderId}`,
      scope,
      indent: ind.step,
      prod,
      done: releaseDone(ind.step, prod),
      by: prev?.by ?? by,
      why: prev?.why ?? opts.why ?? null,
      attempts: (prev?.attempts ?? 0) + 1,
      firstAt: prev?.firstAt ?? now,
      lastAt: now,
    };
    if (!sameOutcome(prev, state)) {
      const was = prev ? mcReleaseLines(prev) : null;
      const is = mcReleaseLines(state);
      await prisma.editLog.createMany({
        data: [
          { tableName: 'order_mfg_clearances', recordId: mcId, fieldName: MC_RELEASE_FIELD, oldValue: prev ? `${was!.indent} | ${was!.prod}`.slice(0, 4000) : 'NONE (New Record)', newValue: stateJson(state), userId: null, userName: MC_RULE_USER.name },
          ...(was?.indent !== is.indent ? [{ tableName: 'order_mfg_clearances', recordId: mcId, fieldName: MC_RELEASE_INDENT_FIELD, oldValue: was?.indent.slice(0, 4000) ?? null, newValue: `MC ${label} (${state.po}): ${is.indent}`.slice(0, 4000), userId: null, userName: MC_RULE_USER.name }] : []),
          ...(was?.prod !== is.prod ? [{ tableName: 'order_mfg_clearances', recordId: mcId, fieldName: MC_RELEASE_PROD_FIELD, oldValue: was?.prod.slice(0, 4000) ?? null, newValue: `MC ${label} (${state.po}): ${is.prod}`.slice(0, 4000), userId: null, userName: MC_RULE_USER.name }] : []),
        ],
      });
    }
    await syncTasks(state).catch((e) => console.error('[mc release] tasks', orderId, mcId, e));
    return state;
  });
}

/** Re-try every MC this rule started and not done yet (of these orders / the orders on a card; none = all). */
export async function retryMcRelease(opts: { orderIds?: number[]; cardId?: number; bomUploadId?: number; why?: string } = {}): Promise<{ tried: number; done: number; waiting: number }> {
  const out = { tried: 0, done: 0, waiting: 0 };
  const { mcTableReady } = await import('./mfgClearance');
  if (!(await mcTableReady())) return out;
  let orderIds = opts.orderIds;
  if (opts.cardId) orderIds = [...new Set((await prisma.planCardLine.findMany({ where: { cardId: opts.cardId }, select: { orderId: true } })).map((l) => l.orderId))];
  if (opts.bomUploadId) orderIds = [...new Set((await prisma.bomUpload.findMany({ where: { id: opts.bomUploadId }, select: { orderId: true } })).map((u) => u.orderId))];
  if (orderIds && !orderIds.length) return out;
  const mcs = await prisma.$queryRaw<{ id: number; order_id: number }[]>(
    sql`SELECT id, order_id FROM order_mfg_clearances WHERE status = 'RECORDED' ${orderIds ? sql`AND order_id IN (${Prisma.join(orderIds)})` : sql``} ORDER BY id`,
  );
  // Only MCs this rule started (a state row) and not done yet; old MCs have no state and are never re-tried.
  const states = await latestStates(mcs.map((m) => m.id));
  for (const m of mcs) {
    const s = states.get(m.id);
    if (!s || s.done) continue;
    out.tried++;
    const r = await onMcReceived(m.order_id, m.id, MC_RULE_USER.name, { mode: 'RETRY', why: opts.why }).catch((e) => {
      console.error('[mc release] re-try', m.order_id, m.id, e);
      return null;
    });
    if (r?.done) out.done++;
    else out.waiting++;
  }
  return out;
}
