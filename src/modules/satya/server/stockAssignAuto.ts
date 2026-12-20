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
  const r = await prisma.approvalRequest.findUnique({ where: { id: requestId } });
  if (!r || r.type !== 'STOCK_ASSIGN') throw new UserError('Not a stock-assign request.');
  const d = await decideStockAssignFor({ id: r.id, orderId: r.orderId, payload: r.payload, refId: r.refId }, settings);
  // Backlog 3.10 (Puja 08-12-2026): a request that splits an indent line is never auto-approved (any run, any job).
  if (Number((r.payload as Record<string, unknown> | null)?.indentLineId) > 0) {
    const why = 'Indent line split (part of the line from stock) – Puja decides, never auto-approved.';
    return { ...d, auto: false, reasons: [why, ...d.reasons], rule: `To Puja: ${why}` };
  }
  return d;
}

/**
 * Substitution approved by Puja (payload.substitutionApproved + needKeys + lines, e.g. LCC_PLATES_STOCK_0912): counted
 * only when every needed section → the bar's section is on record for the order in section_substitutions; the open
 * pieces of the named marks = BOM qty (latest BOM) − pieces cut (cards are not netted: the request's own card may exist).
 */
async function approvedSubstitution(orderId: number | null, p: Record<string, unknown>, rowKey: string | null, assumeRecorded = false): Promise<{ note: string; askedPcs: number; openPcs: number } | null> {
  if (!orderId || !rowKey || !p.substitutionApproved || !Array.isArray(p.needKeys) || !p.needKeys.length) return null;
  const ok = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT to_regclass('section_substitutions') IS NOT NULL AS ok`).then((x) => !!x[0]?.ok).catch(() => false);
  if (!ok && !assumeRecorded) return null;
  const k = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9.]/g, '');
  const subs = ok ? await prisma.$queryRawUnsafe<{ f: string; t: string }[]>(`SELECT from_key AS f, to_key AS t FROM section_substitutions WHERE order_id = $1`, orderId) : [];
  const needKeys = [...new Set((p.needKeys as unknown[]).map(k))];
  if (!assumeRecorded && !needKeys.every((n) => n === k(rowKey) || subs.some((s) => k(s.f) === n && k(s.t) === k(rowKey)))) return null;
  const lines = (Array.isArray(p.lines) ? p.lines : []) as Record<string, unknown>[];
  const asked = new Map<string, number>();
  for (const l of lines) asked.set(k(l.markNo), (asked.get(k(l.markNo)) ?? 0) + (Number(l.pcs) || 0));
  const marks = [...asked.keys()];
  if (!marks.length) return { note: String(p.substitutionApproved), askedPcs: 0, openPcs: 0 };
  const bom = await prisma.$queryRawUnsafe<{ mark: string; qty: unknown }[]>(
    `SELECT regexp_replace(upper(p.mark_no), '[^A-Z0-9.]', '', 'g') AS mark, sum(coalesce(p.total_qty, p.qty_per_set * coalesce(p.sets, 1)))::float AS qty
       FROM bom_pieces p WHERE p.upload_id = (SELECT max(id) FROM bom_uploads WHERE order_id = $1) AND NOT p.scope_removed AND NOT p.client_supply AND regexp_replace(upper(p.mark_no), '[^A-Z0-9.]', '', 'g') = ANY($2::text[]) GROUP BY 1`,
    orderId,
    marks,
  );
  const cut = await prisma.$queryRawUnsafe<{ mark: string; pcs: number }[]>(
    `SELECT regexp_replace(upper(mark_no), '[^A-Z0-9.]', '', 'g') AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') AND regexp_replace(upper(mark_no), '[^A-Z0-9.]', '', 'g') = ANY($2::text[]) GROUP BY 1`,
    orderId,
    marks,
  );
  let open = 0;
  for (const m of marks) open += Math.max(0, Math.floor(Number(bom.find((b) => b.mark === m)?.qty ?? 0)) - (cut.find((c) => c.mark === m)?.pcs ?? 0));
  return { note: String(p.substitutionApproved), askedPcs: [...asked.values()].reduce((a, n) => a + n, 0), openPcs: open };
}

/** Decision for a request (saved, or one still to be raised: id 0 – the dry run of a job). Reads only. */
export async function decideStockAssignFor(r: { id: number; orderId: number | null; payload: unknown; refId?: number | null }, settings?: StockAssignAutoSettings, opts: { assumeSubRecorded?: boolean } = {}): Promise<StockAutoDecision> {
  const st = settings ?? (await stockAssignAutoSettings());
  const p = obj(r.payload);
  const stockId = Number(p.stockId ?? r.refId);
  const row = stockId > 0 ? await prisma.rmStoreStock.findUnique({ where: { id: stockId } }) : null;
  const bars = Math.floor(Number(p.pcs) || row?.qty || 0);
  const orderId = r.orderId;
  const order = orderId ? await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, cancelStatus: true } }) : null;
  const upload = orderId ? await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } }) : null;
  const holds =
    upload && row
      ? await prisma.bomPiece.findMany({ where: { uploadId: upload.id, sectionKey: { in: [row.sectionKey, ...(Array.isArray(p.needKeys) ? (p.needKeys as unknown[]).map(String) : [])] }, supplyHold: true, supplyConfirmedAt: null }, select: { markNo: true } }).catch(() => [])
      : [];

  // Candidates (ungated open demand of validated BOMs of live orders), net of bars already reserved / asked for each order.
  let candidates: AutoCandidate[] = [];
  if (row && row.active && row.qty > 0) {
    const { assignCandidates } = await import('./assign');
    // Rule 235 (Puja 11-12-2026): the shared open need already nets the bars reserved to each order and every OTHER
    // pending stock-assign request / allocation – only this request is left out (it is the one being decided).
    const c = await assignCandidates(row.id, { excludeRequestIds: [r.id], replaceIndent: p.replaceIndent === true }).catch(() => ({ candidates: [] as Awaited<ReturnType<typeof assignCandidates>>['candidates'] }));
    const ids = c.candidates.map((x) => x.orderId);
    const prio: Map<number, { rank: number }> = ids.length ? await import('@/modules/production/server/priority').then((m) => m.orderPriorities(ids)).catch(() => new Map()) : new Map();
    candidates = c.candidates.map((x) => ({ orderId: x.orderId, poNumber: x.poNumber, scrapPct: x.scrapPct, piecesPerBar: x.piecesPerBar, openPcs: Math.max(0, x.openPcs), rank: prio.get(x.orderId)?.rank ?? null }));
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

  const subApproved = p.substitution ? await approvedSubstitution(orderId, p, row?.sectionKey ?? null, !!opts.assumeSubRecorded).catch(() => null) : null;
  const orderRank = subApproved && orderId ? ((await import('@/modules/production/server/priority').then((m) => m.orderPriorities([orderId])).catch(() => new Map())) as Map<number, { rank: number }>).get(orderId)?.rank ?? null : null;
  const d = decideStockAssign(
    {
      substitutionApproved: subApproved,
      orderRank,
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
      // FLAT50X6_SURPLUS_0912 and any other transfer proposal marked for Puja: never auto-approved.
      pujaOnly: p.pujaDecides ? String(p.pujaDecides) : null,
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
    await recordAutoReview(requestId, `${d.stock} → ${d.poNumber ?? '–'}`, d.rule);
    return { ...d, applied: true, result: 'result' in res ? (res.result ?? null) : null };
  } catch (e) {
    // The approve path failed (stock changed …): the request is back to PENDING with the error – Puja decides.
    const msg = `Auto rule passed but approve failed: ${(e as Error).message}`.slice(0, 1000);
    await prisma.approvalRequest.updateMany({ where: { id: requestId, status: 'PENDING' }, data: { result: msg } });
    return { ...d, auto: false, reasons: [msg], rule: msg, applied: false, result: msg };
  }
}

/**
 * Puja's review list (Fix list stockauto) for a request approved by the rule: "not OK" = undone (stock back). Shared by
 * the stock-assign rule and the met-from-stock rule (rule 237, STOCK_ALLOCATION). Never throws (a failure is logged).
 */
export async function recordAutoReview(requestId: number, targetLabel: string, rule: string): Promise<void> {
  // No WhatsApp check of rule-assigned stock (Puja 20-12-2026: "not reqd") – queueStockCheck is no longer called.
  try {
    const { saveFix } = await import('@/modules/fix/server/records');
    const f = await saveFix({ listKey: STOCK_AUTO_LIST, rowKey: `req:${requestId}`, action: 'LINK', ruleOk: true, ruleNote: REVIEW_NOTE, targetRef: `req:${requestId}`, targetLabel: targetLabel.slice(0, 300), reason: rule.slice(0, 500), owner: 'Puja' }, AUTO_RULE_USER);
    await prisma.$executeRaw`UPDATE fix_records SET ai_applied = true WHERE id = ${f.id}`.catch(() => null);
  } catch (e) {
    await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'auto_review', oldValue: null, newValue: `Review record not saved (${(e as Error).message})`.slice(0, 500), ...auditUser(AUTO_RULE_USER) } }).catch(() => null);
  }
}

/**
 * Check WhatsApp of stock the rule assigned (rule 255, Puja 16-12-2026) – one per request, queued in the outbox (sent by
 * the wa-outbox job in staff hours). Mobile = STOCK_CHECK_MOBILE, else Puja's notice mobile; none set = NO_NUMBER in the
 * outbox. Never throws.
 */
export async function queueStockCheck(requestId: number): Promise<void> {
  try {
    if (await prisma.waOutbox.findFirst({ where: { kind: 'STOCK_CHECK', refTable: 'approval_requests', refId: requestId }, select: { id: true } })) return;
    const r = await prisma.approvalRequest.findUnique({ where: { id: requestId }, select: { orderId: true, type: true, payload: true } });
    if (!r?.orderId) return;
    const { getSatyaSettings } = await import('./settings');
    const { stockCheckText } = await import('@/lib/rm/stockCheckMsg');
    const { worksOrderNo } = await import('@/lib/orders/worksOrder');
    const { isGalvanisedText } = await import('@/lib/rm/metFromStock');
    const allocs = r.type === 'STOCK_ALLOCATION' ? await prisma.stockAllocation.findMany({ where: { approvalRequestId: requestId }, select: { markNo: true, sectionKey: true, cutLengthMm: true, pcs: true, sourceKind: true, sourceId: true } }) : [];
    const cutIds = allocs.filter((a) => a.sourceKind === 'CUT_PIECE').map((a) => a.sourceId);
    const galv = new Set((cutIds.length ? await prisma.cutPieceStock.findMany({ where: { id: { in: cutIds } }, select: { id: true, note: true } }) : []).filter((c) => isGalvanisedText(c.note)).map((c) => c.id));
    const p = obj(r.payload);
    const lines = allocs.length
      ? allocs.map((a) => ({ markNo: a.markNo, section: a.sectionKey, lengthMm: a.cutLengthMm, pcs: a.pcs, galvanised: a.sourceKind === 'CUT_PIECE' && galv.has(a.sourceId) }))
      : [{ markNo: null, section: String(p.section ?? 'bars'), lengthMm: numOrNull(p.lengthMm), pcs: numOrNull(p.pcs) ?? 0 }];
    const s = await getSatyaSettings();
    const to = s.stockCheckMobile || s.pujaMobile || null;
    const { queueWa } = await import('@/modules/stores/server/common');
    await queueWa(prisma, { kind: 'STOCK_CHECK', to, toName: s.stockCheckMobile ? 'Stock check' : 'Puja', body: stockCheckText(worksOrderNo(r.orderId), lines, requestId), refTable: 'approval_requests', refId: requestId, autoSend: true, byName: AUTO_RULE_NAME });
  } catch (e) {
    console.error('[stock check message]', requestId, (e as Error).message);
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
  // Rule 237: stock met from stock on issue (STOCK_ALLOCATION approved by the rule) – same review, own undo.
  if (r?.type === 'STOCK_ALLOCATION') {
    const { undoAutoAllocation } = await import('@/modules/rm/server/metFromStock');
    return undoAutoAllocation(requestId, user, why);
  }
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
  // Stock first (Puja 10-12-2026): the Draft indent / plan lines reduced on the approval come back.
  const back = await import('@/modules/production/server/stockPlanReduce')
    .then((m) => m.reverseCover('approval_requests', requestId, { id: user.id, name: user.name }))
    .catch((e: Error) => `plan reduction not undone: ${e.message}`);
  text = `${text!} ${back}`;
  if (r.orderId) {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(r.orderId, user, 'INCREMENTAL').catch(() => null);
  }
  return text!;
}
