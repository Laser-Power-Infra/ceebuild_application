import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import {
  MFS_RULE,
  autoRuleText,
  decideMetFromStock,
  goneText,
  isGalvanisedText,
  linesSummary,
  notYetAllocated,
  pujaReasons,
  sourceKey,
  unitsOf,
  upclEarmark,
  waitText,
  type MfsFacts,
  type ProposedLine,
} from '@/lib/rm/metFromStock';

// Met from stock – allocation on ISSUE of the RM indent (rule 237, Puja 11-12-2026). Pure rules: src/lib/rm/metFromStock.ts.
//  - The draft carries the stock the order would get (plan.proposed, netted off what to buy, never allocated). On Issue
//    every proposed line not yet allocated is decided by rule – the same auto path as the stock-assign rule: clear lines
//    = one Start-from-stock request (STOCK_ALLOCATION, payload metFromStock ISSUE + indentId + indentNetted) approved
//    through decideApprovalRequest by "Auto (rule)" (applyAllocation: bars reserved IND-<order>-STOCK / cut pieces booked
//    as cut, edit_logs, execution plan log, uncut plan reduced – the draft already netted them, so its lines are not
//    reduced again) and kept in Puja's review (Fix list stockauto – not OK = undoAutoAllocation); unclear lines = a
//    request pending for Puja with the reasons and the issue waits; stock no longer free = nothing moves, "generate the
//    indent again". Re-issue is idempotent (lines already allocated for this indent are skipped).
//  - Then issueIndent plans the pieces for production (src/modules/production/server/metFromStock.ts).

const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
type Line = ProposedLine;

/** Facts of the rule for an order's lines. `ownPending` = units / pcs already held by the request being decided (added back). */
async function factsFor(orderId: number, lines: Line[], ownPending: { units: Map<string, number>; pcs: Map<number, number> } = { units: new Map(), pcs: new Map() }): Promise<MfsFacts> {
  const { openStockInputs } = await import('@/modules/satya/server/openStock');
  const { stockAssignAutoSettings } = await import('@/modules/satya/server/stockAssignAuto');
  const [{ sources, needs }, st, order, upload] = await Promise.all([
    openStockInputs(),
    stockAssignAutoSettings(),
    prisma.order.findUnique({ where: { id: orderId }, select: { cancelStatus: true } }),
    prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } }),
  ]);
  const freeNow = new Map<string, number>();
  for (const s of sources) freeNow.set(sourceKey(s.kind, s.id), (freeNow.get(sourceKey(s.kind, s.id)) ?? 0) + s.nos);
  for (const [k, n] of ownPending.units) freeNow.set(k, (freeNow.get(k) ?? 0) + n);
  const openNow = new Map<number, number>();
  for (const n of needs) if (n.orderId === orderId) openNow.set(n.bomPieceId, (openNow.get(n.bomPieceId) ?? 0) + n.openPcs);
  for (const [id, n] of ownPending.pcs) openNow.set(id, (openNow.get(id) ?? 0) + n);
  const holds = upload ? await prisma.bomPiece.findMany({ where: { uploadId: upload.id, supplyHold: true, supplyConfirmedAt: null }, select: { markNo: true } }).catch(() => []) : [];

  // Earmarks: UPCL named on the row (note / location / mark), the kept row (Flat 75x6 6000 for OZ26826-003); galvanised parts.
  const storeIds = [...new Set(lines.filter((l) => l.sourceKind !== 'CUT_PIECE').map((l) => l.sourceId))];
  const cutIds = [...new Set(lines.filter((l) => l.sourceKind === 'CUT_PIECE').map((l) => l.sourceId))];
  const [store, cut] = await Promise.all([
    storeIds.length ? prisma.rmStoreStock.findMany({ where: { id: { in: storeIds } }, select: { id: true, sectionKey: true, lengthMm: true, note: true, location: true } }) : [],
    cutIds.length ? prisma.cutPieceStock.findMany({ where: { id: { in: cutIds } }, select: { id: true, note: true, location: true, markNo: true } }) : [],
  ]);
  const earmark = new Map<string, string>();
  const galvanised = new Set<string>();
  let kept: ((sk: string, len: number) => string | null) | null = null;
  if (store.length) {
    const { KEEP } = await import('@/modules/maintenance/server/jobStockToIndents');
    const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
    const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
    const idx = await loadSectionMasterIndex().catch(() => null);
    const norm = (k: string) => (idx ? (sectionKeyWithMaster(k, idx, { storedKey: true }) ?? k.toUpperCase()) : k.toUpperCase().replace(/\s+/g, ''));
    const keepKey = norm(KEEP.sectionText);
    kept = (sk, len) => (len === KEEP.lengthMm && norm(sk) === keepKey ? KEEP.note : null);
  }
  for (const s of store) {
    const k = sourceKey('FREE_BAR', s.id);
    const why = upclEarmark(`${s.note ?? ''} ${s.location ?? ''}`) ?? kept?.(s.sectionKey, s.lengthMm) ?? null;
    if (why) earmark.set(k, why);
  }
  for (const c of cut) {
    const k = sourceKey('CUT_PIECE', c.id);
    const why = upclEarmark(`${c.note ?? ''} ${c.location ?? ''}`);
    if (why) earmark.set(k, why);
    if (isGalvanisedText(c.note)) galvanised.add(k);
  }
  return {
    freeNow,
    openNow,
    order: { live: !!order && !order.cancelStatus, bomStatus: upload?.status ?? null, supplyHoldMarks: [...new Set(holds.map((h) => h.markNo ?? '').filter(Boolean))] },
    maxScrapPct: st.maxScrapPct,
    earmark,
    galvanised,
  };
}

const withLabel = (l: Line) => ({ ...l, sourceLabel: l.sourceLabel ?? `#${l.sourceId}` });

/** Approve a just-raised request by the rule (same path as Puja's Approve) and keep it in her review. */
async function approveByRule(requestId: number, rule: string, label: string): Promise<string> {
  const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
  const { AUTO_RULE_USER, recordAutoReview } = await import('@/modules/satya/server/stockAssignAuto');
  let result = '';
  try {
    const d = await decideApprovalRequest(requestId, true, rule.slice(0, 1000), AUTO_RULE_USER);
    result = 'result' in d ? String(d.result ?? '') : '';
  } catch (e) {
    const msg = `Rule passed but approve failed: ${(e as Error).message}`.slice(0, 1000);
    await prisma.approvalRequest.updateMany({ where: { id: requestId, status: 'PENDING' }, data: { result: msg } });
    throw new UserError(`Stock request #${requestId} could not be approved (${(e as Error).message}) – it waits on Approvals; issue the indent after it is decided.`);
  }
  await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'auto_decision', oldValue: 'PENDING', newValue: `AUTO-APPROVED: ${rule}`.slice(0, 1000), ...auditUser(AUTO_RULE_USER) } });
  await recordAutoReview(requestId, label, rule);
  return result;
}

/** Reasons written on a request left for Puja (result + edit_logs, by the rule). */
async function markForPuja(requestId: number, reasons: string) {
  const { AUTO_RULE_USER } = await import('@/modules/satya/server/stockAssignAuto');
  const text = `To Puja: ${reasons}`.slice(0, 1000);
  await prisma.approvalRequest.updateMany({ where: { id: requestId, status: 'PENDING' }, data: { result: text } });
  await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'auto_decision', oldValue: null, newValue: text, ...auditUser(AUTO_RULE_USER) } });
}

/**
 * On Issue (before the R96 check): the draft's proposed stock allocated by rule. null = nothing proposed on this draft.
 * Throws (issue refused) when lines wait for Puja, Puja rejected them, or the stock is no longer free.
 */
export async function allocateOnIssue(indentId: number, user: AuthUser): Promise<string | null> {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, select: { id: true, orderId: true, indentNo: true, status: true, kind: true, plan: true, order: { select: { poNumber: true } } } });
  if (!ind || ind.status !== 'DRAFT' || ind.kind !== 'PRIMARY') return null;
  const proposed = ((obj(ind.plan).proposed ?? []) as Line[]).filter((l) => l && l.pcs > 0 && l.sourceId > 0);
  if (!proposed.length) return null;

  // Requests of earlier issue attempts of this draft.
  const reqs = (await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ALLOCATION', orderId: ind.orderId }, select: { id: true, status: true, result: true, payload: true }, orderBy: { id: 'asc' } })).filter((r) => Number(obj(r.payload).indentId) === indentId);
  const pend = reqs.filter((r) => r.status === 'PENDING' || r.status === 'APPLYING');
  if (pend.length) {
    const ls = await prisma.stockAllocation.findMany({ where: { approvalRequestId: { in: pend.map((r) => r.id) } }, select: { markNo: true, pcs: true } });
    throw new UserError(waitText(ind.indentNo, pend.map((r) => r.id), linesSummary(ls).text, pend.map((r) => String(r.result ?? '').replace(/^To Puja: /, '')).filter(Boolean).join('; ')));
  }
  const okIds = reqs.filter((r) => r.status === 'APPROVED').map((r) => r.id);
  const approved = okIds.length ? await prisma.stockAllocation.findMany({ where: { approvalRequestId: { in: okIds }, status: 'APPROVED' }, select: { sourceKind: true, sourceId: true, markNo: true, cutLengthMm: true, pcs: true } }) : [];
  const todo = notYetAllocated(proposed, approved);
  if (!todo.length) return `${ind.indentNo}: stock met from stock already allocated (request ${okIds.map((i) => `#${i}`).join(', ')}).`;
  const rejected = reqs.filter((r) => r.status === 'REJECTED');
  if (rejected.length) throw new UserError(`${ind.indentNo}: the stock of request ${rejected.map((r) => `#${r.id}`).join(', ')} was not approved (rejected / undone) – this draft still counts it. Generate the indent again (that stock is not offered again).`);

  const facts = await factsFor(ind.orderId, todo);
  const ds = decideMetFromStock(todo, facts);
  const gone = ds.filter((d) => d.verdict === 'GONE');
  if (gone.length) throw new UserError(goneText(ind.indentNo, [...new Set(gone.flatMap((d) => d.reasons))]));
  const auto = ds.filter((d) => d.verdict === 'AUTO').map((d) => d.line);
  const puja = ds.filter((d) => d.verdict === 'PUJA');
  const { raiseAllocationRequest } = await import('@/modules/satya/server/openStock');
  const base = { metFromStock: 'ISSUE', indentId, indentNo: ind.indentNo, indentNetted: true };
  const parts: string[] = [];
  if (auto.length) {
    const s = linesSummary(auto);
    const req = await raiseAllocationRequest(ind.orderId, auto.map(withLabel), `${MFS_RULE}: ${s.text} met from stock on ${ind.indentNo}`, user, base);
    await approveByRule(req.requestId, autoRuleText(facts.maxScrapPct), `${s.text} from stock → ${ind.order.poNumber} (${ind.indentNo})`);
    parts.push(`${s.text} allocated from stock by rule (request #${req.requestId}, in Puja's review – not OK = stock back).`);
  }
  if (puja.length) {
    const s = linesSummary(puja.map((d) => d.line));
    const why = pujaReasons(puja);
    const req = await raiseAllocationRequest(ind.orderId, puja.map((d) => withLabel(d.line)), `${MFS_RULE}: ${s.text} met from stock on ${ind.indentNo} – Puja decides (${why})`.slice(0, 1000), user, { ...base, pujaDecides: why });
    await markForPuja(req.requestId, why);
    throw new UserError(`${parts.join(' ')} ${waitText(ind.indentNo, [req.requestId], s.text, why)}`.trim());
  }
  return parts.join(' ') || null;
}

// ------------------------------------------------------------------ pending requests (Maintenance MET_FROM_STOCK_1112)

export interface PendingDecision {
  requestId: number;
  orderId: number;
  poNumber: string;
  what: string;
  decision: 'AUTO' | 'PUJA' | 'GONE';
  reasons: string;
  applied: boolean;
  result: string | null;
}

/**
 * A pending Start-from-stock request of indent creation (rule 224, payload.stockFirst INDENT – sent to Puja wholesale
 * before rule 237) decided by the same rule: every line clear = approved by "Auto (rule)" (in Puja's review); else the
 * reasons are written on it and it stays pending. apply = false: decision only.
 */
export async function decidePendingAllocation(requestId: number, opts: { apply: boolean }): Promise<PendingDecision> {
  const r = await prisma.approvalRequest.findUnique({ where: { id: requestId }, select: { id: true, status: true, orderId: true, payload: true } });
  if (!r || !r.orderId) throw new UserError('Request not found.');
  const order = await prisma.order.findUnique({ where: { id: r.orderId }, select: { poNumber: true } });
  const ls = await prisma.stockAllocation.findMany({ where: { approvalRequestId: requestId, status: 'PENDING' } });
  const lines: Line[] = ls.map((a) => ({
    orderId: a.orderId,
    poNumber: order?.poNumber ?? '',
    // A line without its BOM piece has no open qty (0) – it goes to Puja ("Not open").
    bomPieceId: a.bomPieceId ?? 0,
    markNo: a.markNo,
    partCode: a.partCode,
    cutLengthMm: a.cutLengthMm,
    sourceKind: a.sourceKind as Line['sourceKind'],
    sourceId: a.sourceId,
    sourceLengthMm: a.sourceLengthMm,
    sectionKey: a.sectionKey,
    bars: a.bars,
    pcs: a.pcs,
    kg: a.kg?.toNumber() ?? null,
    // Not stored on the allocation: the trim of a cut piece, the unused length of a bar at its pieces per bar.
    leftoverMm: Math.max(0, a.sourceKind === 'CUT_PIECE' ? a.sourceLengthMm - a.cutLengthMm : a.sourceLengthMm - Math.ceil(a.pcs / Math.max(1, a.bars)) * a.cutLengthMm),
    grade: a.grade,
    heatNo: a.heatNo,
    nablOpen: a.nablOpen,
    verificationPending: a.physicalVerificationPending,
    sourceLabel: `${a.sourceKind === 'CUT_PIECE' ? 'Cut piece' : 'Store row'} #${a.sourceId} ${a.sectionKey} ${a.sourceLengthMm} mm`,
  }));
  const s = linesSummary(lines);
  const head = { requestId, orderId: r.orderId, poNumber: order?.poNumber ?? `#${r.orderId}`, what: `${s.text} from stock` };
  if (r.status !== 'PENDING' || !lines.length) return { ...head, decision: 'PUJA', reasons: `request is ${r.status.toLowerCase()} / has no pending line`, applied: false, result: null };
  // The request's own pending lines hold their stock / open pieces: added back before the check.
  const units = new Map<string, number>();
  const pcs = new Map<number, number>();
  for (const l of lines) {
    units.set(sourceKey(l.sourceKind, l.sourceId), (units.get(sourceKey(l.sourceKind, l.sourceId)) ?? 0) + unitsOf(l));
    pcs.set(l.bomPieceId, (pcs.get(l.bomPieceId) ?? 0) + l.pcs);
  }
  const facts = await factsFor(r.orderId, lines, { units, pcs });
  const ds = decideMetFromStock(lines, facts);
  const verdict: PendingDecision['decision'] = ds.some((d) => d.verdict === 'GONE') ? 'GONE' : ds.some((d) => d.verdict === 'PUJA') ? 'PUJA' : 'AUTO';
  const reasons = verdict === 'AUTO' ? '' : pujaReasons(ds.filter((d) => d.verdict !== 'AUTO'));
  if (!opts.apply) return { ...head, decision: verdict, reasons, applied: false, result: null };
  if (verdict !== 'AUTO') {
    await markForPuja(requestId, verdict === 'GONE' ? `stock no longer free – ${reasons}` : reasons);
    return { ...head, decision: verdict, reasons, applied: false, result: null };
  }
  const result = await approveByRule(requestId, autoRuleText(facts.maxScrapPct), `${s.text} from stock → ${head.poNumber}`);
  return { ...head, decision: 'AUTO', reasons: '', applied: true, result };
}

// ------------------------------------------------------------------ undo (Puja's review "not OK")

/**
 * Undo of a met-from-stock allocation approved by the rule: bars back to the row they came from (or free), cut pieces
 * back to their row with a reversing "From stock" cutting entry, lines + request REJECTED (not offered again for the
 * order), the plan reduction reversed, cutting jobs re-planned, the order's draft met-from-stock cards re-made. Bars
 * already cut / moved = nothing undone ("correct by hand"). An issued indent that counted the pieces is short by them –
 * noted for Puja / Purchase (supplementary indent).
 */
export async function undoAutoAllocation(requestId: number, user: AuthUser, why: string | null): Promise<string> {
  const { isAutoApproved } = await import('@/modules/satya/server/stockAssignAuto');
  const r = await prisma.approvalRequest.findUnique({ where: { id: requestId } });
  if (!r || r.type !== 'STOCK_ALLOCATION' || !r.orderId) throw new UserError('Stock allocation request not found.');
  if (!isAutoApproved(r)) return `Request #${requestId} is ${r.status.toLowerCase()} (not approved by the rule) – nothing undone.`;
  const orderId = r.orderId;
  const p = obj(r.payload);
  const lines = await prisma.stockAllocation.findMany({ where: { approvalRequestId: requestId, status: 'APPROVED' }, orderBy: { id: 'asc' } });
  const tag = `Met-from-stock allocation #${requestId} undone by ${user.name}${why ? `: ${why}` : ''}`.slice(0, 500);
  const ind = `IND-${orderId}-STOCK`;
  const done: string[] = [];
  await prisma.$transaction(
    async (tx) => {
      for (const a of lines) {
        if (a.sourceKind === 'CUT_PIECE') {
          const c = await tx.cutPieceStock.findUnique({ where: { id: a.sourceId } });
          if (!c) throw new UserError(`Cut-piece row #${a.sourceId} is gone – correct by hand.`);
          await tx.cutPieceStock.update({ where: { id: c.id }, data: { pcs: c.pcs + a.pcs, active: true, updatedAt: new Date() } });
          await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: c.id, fieldName: 'pcs', oldValue: String(c.pcs), newValue: `${c.pcs + a.pcs} (${a.pcs} back from allocation #${a.id}; ${tag})`.slice(0, 500), ...auditUser(user) } });
          const pe = await tx.productionEntry.findFirst({ where: { orderId, remarks: { contains: `allocation #${a.id})` }, pieces: { gt: 0 } }, orderBy: { id: 'desc' } });
          if (pe) {
            const back = await tx.productionEntry.create({ data: { orderId, entryDate: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`), shift: pe.shift, machineId: pe.machineId, operation: pe.operation, markNo: pe.markNo, pieces: -a.pcs, remarks: `Reversed – From stock pieces of allocation #${a.id} back to stock (${tag})`.slice(0, 500), createdById: user.id || null, createdByName: user.name, sectionKey: pe.sectionKey, lengthMm: pe.lengthMm } });
            await tx.editLog.create({ data: { tableName: 'production_entries', recordId: back.id, fieldName: 'FROM_STOCK_UNDONE', oldValue: `entry #${pe.id}`, newValue: tag, ...auditUser(user) } });
          }
          done.push(`${a.markNo} ${a.pcs} pcs back to cut-piece row #${c.id}`);
        } else {
          const res = a.reservedStockId ? await tx.rmStoreStock.findUnique({ where: { id: a.reservedStockId } }) : null;
          if (!res || !res.active || res.qty !== a.bars || res.reservedIndentNo !== ind) throw new UserError(`The bars of allocation #${a.id} (${a.markNo}) are no longer reserved to the order as given (cut / moved) – nothing undone; correct the stock by hand.`);
          const cutOn = await tx.productionJobLine.findFirst({ where: { job: { sourceType: 'STOCK', sourceId: res.id }, bookings: { some: {} } }, select: { id: true } });
          if (cutOn) throw new UserError(`Bars of store row #${res.id} are already being cut for the order – nothing undone; correct the stock by hand.`);
          const src = await tx.rmStoreStock.findUnique({ where: { id: a.sourceId } });
          if (src && src.sectionKey === res.sectionKey && src.lengthMm === res.lengthMm && !src.reservedIndentNo && !src.notToCut) {
            await tx.rmStoreStock.update({ where: { id: src.id }, data: { qty: src.qty + res.qty, active: true, updatedByName: user.name } });
            await tx.rmStoreStock.update({ where: { id: res.id }, data: { active: false, qty: 0, updatedByName: user.name } });
            await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: src.id, fieldName: 'qty', oldValue: String(src.qty), newValue: `${src.qty + res.qty} (${res.qty} bar(s) back from row #${res.id}; ${tag})`.slice(0, 500), ...auditUser(user) } });
            await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: res.id, fieldName: 'active', oldValue: `true (${ind}, ${res.qty})`, newValue: `false – merged back into #${src.id} (${tag})`.slice(0, 500), ...auditUser(user) } });
            done.push(`${a.markNo}: ${res.qty} bar(s) back to store row #${src.id} (free)`);
          } else {
            await tx.rmStoreStock.update({ where: { id: res.id }, data: { reservedIndentNo: null, forPieceLengthMm: null, updatedByName: user.name } });
            await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: res.id, fieldName: 'reserved_indent_no', oldValue: ind, newValue: `NULL (free) – ${tag}`.slice(0, 500), ...auditUser(user) } });
            done.push(`${a.markNo}: ${res.qty} bar(s) on store row #${res.id} free again`);
          }
        }
        await tx.stockAllocation.update({ where: { id: a.id }, data: { status: 'REJECTED', decidedAt: new Date() } });
        await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: a.id, fieldName: 'status', oldValue: 'APPROVED (auto)', newValue: `REJECTED – ${tag}`.slice(0, 500), ...auditUser(user) } });
      }
      await tx.approvalRequest.update({ where: { id: requestId }, data: { status: 'REJECTED', remark: tag, result: `${r.result ?? ''} · UNDONE: ${done.join('; ')}`.slice(0, 1000) } });
      await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'status', oldValue: 'APPROVED (auto)', newValue: `REJECTED – ${tag}`.slice(0, 500), ...auditUser(user) } });
      if (p.indentNetted && p.indentNo) {
        const st = await tx.rmIndent.findFirst({ where: { orderId, indentNo: String(p.indentNo) }, select: { status: true } });
        const pcs = lines.reduce((s, a) => s + a.pcs, 0);
        await tx.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'UNDONE', recipient: 'Puja / Purchase', refId: requestId, message: `${String(p.indentNo)} (${(st?.status ?? '').toLowerCase()}) counted ${pcs} pcs from stock (request #${requestId}) that are now undone – ${st?.status === 'ISSUED' ? 'the issued indent is short by them: raise a supplementary indent' : 'generate the indent again'}.`.slice(0, 1000), createdByName: user.name } });
      }
    },
    { timeout: 60_000 },
  );
  const actor = { id: user.id, name: user.name };
  const notes: string[] = [];
  const { reverseCover } = await import('@/modules/production/server/stockPlanReduce');
  for (const a of lines) notes.push(await reverseCover('stock_allocations', a.id, actor).catch((e: Error) => `plan reduction of allocation #${a.id} not undone: ${e.message}`));
  const { dropDraftMfsPlans, planMetFromStock, planReportText } = await import('@/modules/production/server/metFromStock');
  const dropped = await dropDraftMfsPlans(orderId, user).catch((e: Error) => [`met-from-stock draft cards not removed: ${e.message}`]);
  const plan = await planMetFromStock(orderId, user).then(planReportText).catch((e: Error) => `production plan not refreshed: ${e.message}`);
  return [`${done.join('; ')}.`, ...notes.filter((n) => n && !/nothing to undo/.test(n)), ...dropped, plan].join(' ');
}

