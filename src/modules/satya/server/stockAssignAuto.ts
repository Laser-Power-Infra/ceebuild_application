import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { decideStockAssign, fitPieces, STOCK_ASSIGN_AUTO_DEFAULTS, type AutoCandidate, type StockAssignAutoOut, type StockAssignAutoSettings } from '@/lib/satya/stockAssignAuto';

// Stock assign requests auto-approved on rules (Puja 09-12-2026). Every new STOCK_ASSIGN request (Stock › Assign
// "Ask Puja", STOCK_TO_INDENTS_0912, any other proposal – all go through createApprovalRequest) is decided here once:
// clear = approved through the same path as Puja's Approve button (decideApprovalRequest -> applyStockAssign), by
// "Auto (rule)", logged, and kept in Puja's review list (Fix list "stockauto": not OK = the bars go back to free);
// anything unclear stays PENDING with the reasons on the request. Rules only – no AI.

export const STOCK_AUTO_LIST = 'stockauto';
export const AUTO_RULE_NAME = 'Auto (rule)';
export const AUTO_RULE_USER: AuthUser = { id: 0, username: 'auto-rule', name: AUTO_RULE_NAME, role: 'Admin' } as AuthUser;
const REVIEW_NOTE = "Auto (rule) – for Puja's review (not OK = bars back to free)";

const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** plan_settings.stock_assign_auto_max_scrap_pct / stock_assign_tie_pct; defaults 5 / 1 while the migration is not applied. */
export async function stockAssignAutoSettings(): Promise<StockAssignAutoSettings> {
  try {
    const cols = await prisma.$queryRawUnsafe<{ c: string }[]>(
      `SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'plan_settings' AND column_name IN ('stock_assign_auto_max_scrap_pct', 'stock_assign_tie_pct')`,
    );
    if (cols.length < 2) return STOCK_ASSIGN_AUTO_DEFAULTS;
    const r = (await prisma.$queryRawUnsafe<{ m: unknown; t: unknown }[]>(`SELECT stock_assign_auto_max_scrap_pct AS m, stock_assign_tie_pct AS t FROM plan_settings WHERE id = 1`))[0];
    const m = numOrNull(r?.m === null || r?.m === undefined ? null : String(r.m));
    const t = numOrNull(r?.t === null || r?.t === undefined ? null : String(r.t));
    return { maxScrapPct: m ?? STOCK_ASSIGN_AUTO_DEFAULTS.maxScrapPct, tiePct: t ?? STOCK_ASSIGN_AUTO_DEFAULTS.tiePct };
  } catch {
    return STOCK_ASSIGN_AUTO_DEFAULTS;
  }
}

export interface StockAutoDecision extends StockAssignAutoOut {
  requestId: number;
  poNumber: string | null;
  stock: string;
}

/** Decision for one request (reads only). */
export async function decideStockAssignRequest(requestId: number, settings?: StockAssignAutoSettings): Promise<StockAutoDecision> {
  const st = settings ?? (await stockAssignAutoSettings());
  const r = await prisma.approvalRequest.findUnique({ where: { id: requestId } });
  if (!r || r.type !== 'STOCK_ASSIGN') throw new UserError('Not a stock-assign request.');
  const p = obj(r.payload);
  const stockId = Number(p.stockId ?? r.refId);
  const row = stockId > 0 ? await prisma.rmStoreStock.findUnique({ where: { id: stockId } }) : null;
  const bars = Math.floor(Number(p.pcs) || row?.qty || 0);
  const orderId = r.orderId;
  const order = orderId ? await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, cancelStatus: true } }) : null;
  const upload = orderId ? await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } }) : null;
  const holds =
    upload && row
      ? await prisma.bomPiece.findMany({ where: { uploadId: upload.id, sectionKey: row.sectionKey, supplyHold: true, supplyConfirmedAt: null }, select: { markNo: true } }).catch(() => [])
      : [];

  // Candidates (ungated open demand of validated BOMs of live orders), net of bars already reserved / asked for each order.
  let candidates: AutoCandidate[] = [];
  if (row && row.active && row.qty > 0) {
    const { assignCandidates } = await import('./assign');
    const { getPlanSettings } = await import('@/modules/settings/server');
    const ps = await getPlanSettings();
    const c = await assignCandidates(row.id).catch(() => ({ candidates: [] as Awaited<ReturnType<typeof assignCandidates>>['candidates'] }));
    const ids = c.candidates.map((x) => x.orderId);
    const [reserved, pending, prio] = await Promise.all([
      ids.length ? prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, sectionKey: row.sectionKey, reservedIndentNo: { in: ids.map((i) => `IND-${i}-STOCK`) } }, select: { reservedIndentNo: true, lengthMm: true, qty: true } }) : Promise.resolve([]),
      ids.length ? prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', status: { in: ['PENDING', 'APPLYING'] }, orderId: { in: ids }, id: { not: r.id } }, select: { orderId: true, refId: true, payload: true } }) : Promise.resolve([]),
      ids.length ? import('@/modules/production/server/priority').then((m) => m.orderPriorities(ids)).catch(() => new Map()) : Promise.resolve(new Map()),
    ]);
    const pendingRows = new Set(pending.map((x) => x.refId).filter((x): x is number => !!x));
    const pendingStock = pendingRows.size ? await prisma.rmStoreStock.findMany({ where: { id: { in: [...pendingRows] } }, select: { id: true, sectionKey: true } }) : [];
    const sameSection = new Set(pendingStock.filter((s) => s.sectionKey === row.sectionKey).map((s) => s.id));
    candidates = c.candidates.map((x) => {
      // Pieces already on bars reserved to the order (same length = its pieces per bar, else longest pieces first).
      let taken = 0;
      for (const s of reserved.filter((y) => y.reservedIndentNo === `IND-${x.orderId}-STOCK`)) {
        const per = s.lengthMm === row.lengthMm ? x.piecesPerBar : fitPieces(s.lengthMm - ps.endAllowanceMm, x.lengths.map((l) => ({ lengthMm: l, open: 1e6 })), ps.kerfMm).pcs;
        taken += s.qty * per;
      }
      for (const q of pending.filter((y) => y.orderId === x.orderId && y.refId && sameSection.has(y.refId))) {
        const qp = obj(q.payload);
        taken += (Number(qp.pcs) || 0) * (Number(qp.piecesPerBar) || x.piecesPerBar);
      }
      return { orderId: x.orderId, poNumber: x.poNumber, scrapPct: x.scrapPct, piecesPerBar: x.piecesPerBar, openPcs: Math.max(0, x.openPcs - taken), rank: (prio as Map<number, { rank: number }>).get(x.orderId)?.rank ?? null };
    });
  }

  const others = row
    ? await prisma.approvalRequest.findMany({ where: { id: { not: r.id }, type: { in: ['STOCK_ASSIGN', 'ENTRY_DELETE'] }, status: { in: ['PENDING', 'APPLYING'] }, refTable: 'rm_store_stock', refId: row.id }, select: { id: true } })
    : [];

  // Kept rows (STOCK_TO_INDENTS_0912 keep list): Flat 75x6 6000 kept for OZ26826-003.
  let kept: string | null = null;
  if (row) {
    const { KEEP } = await import('@/modules/maintenance/server/jobStockToIndents');
    const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
    const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
    const idx = await loadSectionMasterIndex().catch(() => null);
    const norm = (k: string) => (idx ? (sectionKeyWithMaster(k, idx, { storedKey: true }) ?? k.toUpperCase()) : k.toUpperCase().replace(/\s+/g, ''));
    if (row.lengthMm === KEEP.lengthMm && norm(row.sectionKey) === norm(KEEP.sectionText)) kept = KEEP.note;
  }

  const d = decideStockAssign(
    {
      requestId: r.id,
      orderId,
      bars,
      scrapPct: numOrNull(p.scrapPct),
      substitution: p.substitution ? String(p.substitution) : null,
      row: row ? { active: row.active, qty: row.qty, reservedIndentNo: row.reservedIndentNo, notToCut: row.notToCut } : null,
      fromIndent: (p.fromIndent as string | null) ?? null,
      order: { exists: !!order, cancelStatus: order?.cancelStatus ?? null, bomStatus: upload?.status ?? null, supplyHoldMarks: [...new Set(holds.map((h) => h.markNo ?? '').filter(Boolean))] },
      candidates,
      otherPendingIds: others.map((o) => o.id),
      kept,
    },
    st,
  );
  return { ...d, requestId: r.id, poNumber: order?.poNumber ?? (p.poNumber as string) ?? null, stock: row ? `#${row.id} ${row.section} ${row.lengthMm} mm × ${bars}` : `#${stockId}` };
}

/**
 * Decide a PENDING stock-assign request and act: clear = auto-approved (same approve path), recorded for Puja's review;
 * else the reasons are written on the request (it stays pending for Puja). apply = false: decision only.
 */
export async function autoDecideStockAssign(requestId: number, opts: { apply: boolean } = { apply: true }): Promise<StockAutoDecision & { applied: boolean; result: string | null }> {
  const d = await decideStockAssignRequest(requestId);
  if (!opts.apply) return { ...d, applied: false, result: null };
  const r = await prisma.approvalRequest.findUnique({ where: { id: requestId }, select: { status: true, result: true } });
  if (r?.status !== 'PENDING') return { ...d, applied: false, result: r?.result ?? null };
  if (!d.auto) {
    await prisma.approvalRequest.update({ where: { id: requestId }, data: { result: d.rule.slice(0, 1000) } });
    await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'auto_decision', oldValue: null, newValue: d.rule.slice(0, 1000), ...auditUser(AUTO_RULE_USER) } });
    return { ...d, applied: false, result: d.rule };
  }
  const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
  try {
    const res = await decideApprovalRequest(requestId, true, d.rule.slice(0, 1000), AUTO_RULE_USER);
    await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'auto_decision', oldValue: 'PENDING', newValue: `AUTO-APPROVED: ${d.rule}`.slice(0, 1000), ...auditUser(AUTO_RULE_USER) } });
    // Puja's review list (Fix list stockauto): not OK = undone (bars back to free).
    try {
      const { saveFix } = await import('@/modules/fix/server/records');
      const f = await saveFix({ listKey: STOCK_AUTO_LIST, rowKey: `req:${requestId}`, action: 'LINK', ruleOk: true, ruleNote: REVIEW_NOTE, targetRef: `req:${requestId}`, targetLabel: `${d.stock} → ${d.poNumber ?? '–'}`, reason: d.rule.slice(0, 500), owner: 'Puja' }, AUTO_RULE_USER);
      await prisma.$executeRaw`UPDATE fix_records SET ai_applied = true WHERE id = ${f.id}`.catch(() => null);
    } catch (e) {
      await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'auto_review', oldValue: null, newValue: `Review record not saved (${(e as Error).message})`.slice(0, 500), ...auditUser(AUTO_RULE_USER) } });
    }
    return { ...d, applied: true, result: 'result' in res ? (res.result ?? null) : null };
  } catch (e) {
    // The approve path failed (stock changed …): the request is back to PENDING with the error – Puja decides.
    const msg = `Auto rule passed but approve failed: ${(e as Error).message}`.slice(0, 1000);
    await prisma.approvalRequest.updateMany({ where: { id: requestId, status: 'PENDING' }, data: { result: msg } });
    return { ...d, auto: false, reasons: [msg], rule: msg, applied: false, result: msg };
  }
}

/** Was the request auto-approved by the rule? */
export const isAutoApproved = (r: { status: string; decidedByName: string | null }) => r.status === 'APPROVED' && r.decidedByName === AUTO_RULE_NAME;

/**
 * Puja's review "not OK" (or Admin undo) of an auto-approved request: the bars go back to free (or to the indent they
 * came from), the request is marked REJECTED with the remark, edit_logs, the order's plan refreshed.
 */
export async function undoStockAutoAssign(requestId: number, user: AuthUser, why: string | null): Promise<string> {
  const r = await prisma.approvalRequest.findUnique({ where: { id: requestId } });
  if (!r || r.type !== 'STOCK_ASSIGN') throw new UserError('Stock-assign request not found.');
  if (!isAutoApproved(r)) return `Request #${requestId} is ${r.status.toLowerCase()} (not auto-approved) – nothing undone.`;
  const p = obj(r.payload);
  const ind = `IND-${r.orderId}-STOCK`;
  const from = (p.fromIndent as string | null) ?? null;
  const stockId = Number(p.stockId ?? r.refId);
  const orig = await prisma.rmStoreStock.findUnique({ where: { id: stockId } });
  const since = new Date((r.decidedAt ?? r.requestedAt).getTime() - 120_000);
  const split = await prisma.rmStoreStock.findFirst({ where: { active: true, reservedIndentNo: ind, note: `Assigned from stock row #${stockId}`, createdByName: AUTO_RULE_NAME, createdAt: { gte: since } }, orderBy: { id: 'asc' } });
  const tag = `Auto-assign #${requestId} undone by ${user.name}${why ? `: ${why}` : ''}`.slice(0, 500);
  let text: string;
  await prisma.$transaction(async (tx) => {
    if (split) {
      if (orig && orig.active && (orig.reservedIndentNo ?? null) === from && orig.lengthMm === split.lengthMm && orig.sectionKey === split.sectionKey) {
        await tx.rmStoreStock.update({ where: { id: orig.id }, data: { qty: orig.qty + split.qty, updatedByName: user.name } });
        await tx.rmStoreStock.update({ where: { id: split.id }, data: { active: false, qty: 0, updatedByName: user.name } });
        await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: orig.id, fieldName: 'qty', oldValue: String(orig.qty), newValue: `${orig.qty + split.qty} (${split.qty} bar(s) back from row #${split.id}; ${tag})`, ...auditUser(user) } });
        await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: split.id, fieldName: 'active', oldValue: `true (${ind}, ${split.qty})`, newValue: `false – merged back into #${orig.id} (${tag})`, ...auditUser(user) } });
        text = `${split.qty} bar(s) back to row #${orig.id}${from ? ` (${from})` : ' (free)'}.`;
      } else {
        await tx.rmStoreStock.update({ where: { id: split.id }, data: { reservedIndentNo: from, updatedByName: user.name } });
        await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: split.id, fieldName: 'reserved_indent_no', oldValue: ind, newValue: `${from ?? 'NULL (free)'} – ${tag}`, ...auditUser(user) } });
        text = `${split.qty} bar(s) on row #${split.id} released${from ? ` to ${from}` : ' (free)'}.`;
      }
    } else if (orig && orig.active && orig.reservedIndentNo === ind) {
      await tx.rmStoreStock.update({ where: { id: orig.id }, data: { reservedIndentNo: from, updatedByName: user.name } });
      await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: orig.id, fieldName: 'reserved_indent_no', oldValue: ind, newValue: `${from ?? 'NULL (free)'} – ${tag}`, ...auditUser(user) } });
      text = `${orig.qty} bar(s) on row #${orig.id} released${from ? ` to ${from}` : ' (free)'}${orig.qty < (Number(p.pcs) || orig.qty) ? ` – ${(Number(p.pcs) || 0) - orig.qty} already used` : ''}.`;
    } else {
      throw new UserError(`The bars of auto-assign #${requestId} are no longer reserved to the order (used / moved) – nothing released; correct the stock by hand.`);
    }
    await tx.approvalRequest.update({ where: { id: requestId }, data: { status: 'REJECTED', remark: tag, result: `${r.result ?? ''} · UNDONE: ${text!}`.slice(0, 1000) } });
    await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'status', oldValue: 'APPROVED (auto)', newValue: `REJECTED – ${tag}`.slice(0, 500), ...auditUser(user) } });
  });
  if (r.orderId) {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(r.orderId, user, 'INCREMENTAL').catch(() => null);
  }
  return text!;
}
