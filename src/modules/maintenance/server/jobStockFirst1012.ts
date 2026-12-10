// STOCK_FIRST_1012 (Puja 10-12-2026: "Mapping of order to stock and uncut production plan also to be removed if stock
// available"). Two parts, dry run first:
//  (a) Proposal only: for every live order with an uncut plan (cutting job line not cut, open card line, Draft indent
//      line to buy), free stock that fits its open marks – cut pieces, offcuts, free bars of the section / length,
//      finished and galvanised parts of the same mark – by the open-stock match rules (src/lib/satya/openStock.ts: same
//      section / grade, length ≥ cut + allowance, best fit = least leftover, needs in priority High > Normal > Low, then
//      due date – never one order first). Apply = one STOCK_ALLOCATION request per order marked "Puja decides" (the
//      Start-from-stock request); never approved by the job (stock allocations have no auto rule).
//  (b) Allocations / stock assigns ALREADY approved whose uncut plan was never reduced: the plan reduction of
//      src/modules/production/server/stockPlanReduce.ts (jobs, cards, Draft indent; issued = excess listed).
//  (c) Job lines on hold only because the galvanised parts job wrote its stock note into hold_reason: the note moves to
//      edit_logs + the execution plan log, the hold is cleared (a real hold reason stays) – a reduced line is never held.
//  Undo: the run's pending requests / allocations / plan log rows go; its plan reductions are reversed from edit_logs; holds back.
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const STOCK_FIRST_LABEL =
  'Stock first (Puja 10-12-2026: "mapping of order to stock and uncut production plan also to be removed if stock available"): (a) every live order with an uncut plan (cutting job not cut, open card line, Draft indent line) – free stock for its open marks (cut pieces, offcuts, free bars of the section / length, finished / galvanised parts of the same mark) by the open-stock match rules (same section / grade, length ≥ cut + allowance, least leftover, priority High > Normal > Low then due date across all orders); apply = one stock allocation request per order for Puja ("Puja decides", never approved by the job); (b) allocations / stock assigns already approved whose plan was never reduced: cutting jobs, card lines and Draft indent lines come down by the pieces (never below cut; issued indent = excess listed for Puja / Purchase); (c) job lines put on hold only by the galvanised parts job\'s "from store" note: the note moves to the execution plan log and the line is bookable again (a real hold reason stays). Sheets: Summary, Proposed from stock, Plan reduced, Issued indent excess, Not matched, Hold cleared. Undo: the run\'s pending requests go, its plan reductions are reversed, the holds come back.';

type Row = Record<string, unknown>;
const PRIO = ['High', 'Normal', 'Low'];
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export async function runStockFirst1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);
  const { openStockInputs, raiseAllocationRequest } = await import('@/modules/satya/server/openStock');
  const { matchOpenStock } = await import('@/lib/satya/openStock');
  const { proposalScrap, whyNotMatched, coverLabel, STOCK_FIRST_JOB } = await import('@/lib/production/stockPlanReduce');
  const { pendingCovers, reduceCovers } = await import('@/modules/production/server/stockPlanReduce');
  const actor = user ? { id: user.id, name: user.name } : { id: null, name: 'dry run' };

  // ---------------------------------------------------------------- (a) proposals
  const uncut = new Set(
    (
      await q<{ id: number }>(
        `SELECT o.id FROM orders o WHERE o.cancel_status IS NULL AND (
            EXISTS (SELECT 1 FROM production_jobs j JOIN production_job_lines l ON l.job_id = j.id WHERE j.order_id = o.id
                     AND l.pieces_planned > coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0))
         OR EXISTS (SELECT 1 FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
                     WHERE l.order_id = o.id AND l.status = 'OPEN' AND p.status IN ('DRAFT', 'RELEASED'))
         OR EXISTS (SELECT 1 FROM rm_indents i JOIN rm_indent_lines il ON il.indent_id = i.id WHERE i.order_id = o.id AND i.status = 'DRAFT' AND il.ordered_to_kind <> 'STOCK'))`,
      )
    ).map((r) => Number(r.id)),
  );
  const pendingReq = new Map(
    (await q<{ order_id: number; req: number | null }>(`SELECT DISTINCT ON (order_id) order_id, approval_request_id AS req FROM stock_allocations WHERE status = 'PENDING' ORDER BY order_id, id DESC`)).map((r) => [Number(r.order_id), r.req]),
  );
  const { sources, needs, settings } = await openStockInputs();
  const notMatched: Row[] = [];
  const outOfScope = new Map<number, string>();
  for (const n of needs) {
    if (!uncut.has(n.orderId)) outOfScope.set(n.orderId, n.poNumber);
    else if (pendingReq.has(n.orderId)) outOfScope.set(n.orderId, n.poNumber);
  }
  const inScope = needs.filter((n) => uncut.has(n.orderId) && !pendingReq.has(n.orderId));
  const allocs = matchOpenStock(sources, inScope, settings);
  const label = new Map(sources.map((s) => [`${s.kind}|${s.id}`, s.label]));
  const got = new Map<string, number>();
  for (const a of allocs) got.set(`${a.orderId}|${a.bomPieceId}`, (got.get(`${a.orderId}|${a.bomPieceId}`) ?? 0) + a.pcs);
  const prioOf = new Map(needs.map((n) => [n.orderId, { rank: n.priorityRank, due: n.due }]));
  const proposed: Row[] = allocs.map((a) => {
    const sc = proposalScrap(a);
    const p = prioOf.get(a.orderId);
    return {
      'PO no.': a.poNumber, Priority: PRIO[(p?.rank ?? 2) - 1] ?? 'Normal', Due: p?.due ?? '–', Mark: a.markNo, 'Cut mm': a.cutLengthMm, 'Stock row': label.get(`${a.sourceKind}|${a.sourceId}`) ?? `${a.sourceKind} #${a.sourceId}`,
      Kind: a.sourceKind === 'CUT_PIECE' ? 'cut piece / finished part' : a.sourceKind === 'OFFCUT' ? 'offcut' : 'free bar', Bars: a.sourceKind === 'CUT_PIECE' ? '–' : a.bars, Pcs: a.pcs, Kg: a.kg ?? '–',
      'Scrap / offcut mm': sc.scrapMm, 'Scrap kg': sc.scrapKg ?? '–', 'Scrap %': sc.scrapPct, Request: apply ? 'raised (sheet Applied)' : 'to raise – Puja decides',
    };
  });
  for (const n of inScope) {
    const g = got.get(`${n.orderId}|${n.bomPieceId}`) ?? 0;
    if (g >= n.openPcs) continue;
    const takenBy = allocs.filter((a) => a.sectionKey === n.sectionKey && a.orderId !== n.orderId).map((a) => a.poNumber);
    notMatched.push({ 'PO no.': n.poNumber, Priority: PRIO[n.priorityRank - 1] ?? 'Normal', Mark: n.markNo, Section: n.sectionKey, 'Cut mm': n.cutLengthMm, 'Open pcs': n.openPcs, 'From stock': g, Why: whyNotMatched(n, g, sources, settings, takenBy) });
  }
  for (const [orderId, po] of outOfScope)
    notMatched.push({ 'PO no.': po, Mark: '(all)', Why: pendingReq.has(orderId) ? `stock allocation request #${pendingReq.get(orderId) ?? '–'} already waiting for Puja – decide it first (its pieces are held)` : 'no uncut plan (no cutting job / open card / Draft indent line) – not in scope' });

  // ---------------------------------------------------------------- (b) approved, plan never reduced
  const covers = await pendingCovers(null);
  const res = await reduceCovers(covers, { apply, actor });
  const planRows: Row[] = [];
  const excessRows: Row[] = [];
  for (const r of res) {
    const head = { Status: r.status, Cover: `${coverLabel(r.cover.table, r.cover.id)}`, 'Approved by / on': `${r.cover.approvedBy ?? '–'} ${r.cover.before.toISOString().slice(0, 10)}`, 'Result': r.note };
    const rows = [...r.jobs, ...r.cards, ...r.indent];
    if (!rows.length) planRows.push({ ...head, 'PO no.': r.cover.po, Mark: r.cover.marks.map((m) => `${m.mark} ×${m.pcs}`).join(', ') || '–' });
    for (const x of rows) planRows.push({ ...head, ...x });
    for (const e of r.excess) excessRows.push({ Status: r.status, ...e });
  }

  // ---------------------------------------------------------------- (c) job lines on hold only for a stock note
  // Puja 10-12-2026: a reduced job line is never on hold. The galvanised parts job wrote its "covered from stock" note
  // into production_job_lines.hold_reason – it moves to edit_logs + the order's execution plan log; a line whose hold
  // was only that note is bookable again (a real hold reason stays). The job's requests get the stock-first marker so
  // nothing reduces them again (its card / indent notes stay and are still read).
  const { stripAbsHoldNote, COVER_DONE } = await import('@/lib/production/stockPlanReduce');
  const { coverStates, planReducedLog } = await import('@/modules/production/server/stockPlanReduce');
  const held = await q<{ id: number; hold_reason: string; mark_no: string; job_no: string; order_id: number; po_number: string }>(
    `SELECT l.id, l.hold_reason, l.mark_no, j.job_no, j.order_id, o.po_number FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id JOIN orders o ON o.id = j.order_id
      WHERE strpos(coalesce(l.hold_reason, ''), '[ABS_PARTS_REUSE_0912 #') > 0 ORDER BY l.id`,
  );
  const holdRows: Row[] = [];
  const absReqs = new Set<number>();
  for (const h of held) {
    const s = stripAbsHoldNote(h.hold_reason);
    s.reqs.forEach((x) => absReqs.add(x));
    holdRows.push({ 'PO no.': h.po_number, Job: h.job_no, Mark: h.mark_no, Line: h.id, 'Old hold': h.hold_reason, 'New hold': s.hold ?? '– (none – bookable)', Note: s.hold ? 'real hold reason kept; stock note moved to the execution plan log' : 'hold was only the stock note – cleared; note moved to the execution plan log', Status: apply ? 'done' : 'on apply' });
  }
  const absAllocs = absReqs.size
    ? await q<{ id: number; req: number; mark_no: string }>(`SELECT id, approval_request_id AS req, mark_no FROM stock_allocations WHERE status = 'APPROVED' AND approval_request_id = ANY($1::int[])`, [...absReqs])
    : [];
  const absState = await coverStates('stock_allocations', absAllocs.map((a) => Number(a.id)));
  const absToMark = absAllocs.filter((a) => absState.get(Number(a.id))?.field !== COVER_DONE);
  if (apply && (held.length || absToMark.length)) {
    await prisma.$transaction(
      async (tx) => {
        for (const h of held) {
          const s = stripAbsHoldNote(h.hold_reason);
          const u = await tx.$executeRawUnsafe(`UPDATE production_job_lines SET hold_reason = $2 WHERE id = $1 AND hold_reason = $3`, h.id, s.hold, h.hold_reason);
          if (!u) continue;
          await tx.editLog.create({ data: { tableName: 'production_job_lines', recordId: h.id, fieldName: 'hold_reason', oldValue: h.hold_reason.slice(0, 4000), newValue: `${s.hold ?? 'NULL (bookable)'} – stock note moved to the execution plan log (${STOCK_FIRST_JOB}): ${s.notes.join(' | ')}`.slice(0, 4000), userId: actor.id, userName: actor.name } });
          await planReducedLog(tx, h.order_id, s.reqs[0] ?? null, `${h.job_no} ${h.mark_no}: ${s.notes.join(' | ')} (note moved off the hold – the line stays bookable)`, actor);
        }
        for (const a of absToMark)
          await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: Number(a.id), fieldName: COVER_DONE, oldValue: null, newValue: `reduced by the galvanised parts job ABS_PARTS_REUSE_0912 (request #${a.req}, ${a.mark_no}) – job-line hold note moved (${STOCK_FIRST_JOB})`, userId: actor.id, userName: actor.name } });
      },
      { timeout: 60_000 },
    );
  }

  // ---------------------------------------------------------------- apply (a): one request per order, Puja decides
  const applied: Row[] = [];
  if (apply) {
    const au = { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser;
    const byOrder = new Map<number, typeof allocs>();
    for (const a of allocs) byOrder.set(a.orderId, [...(byOrder.get(a.orderId) ?? []), a]);
    for (const [orderId, mine] of byOrder) {
      const pcs = mine.reduce((s, a) => s + a.pcs, 0);
      const kg = r3(mine.reduce((s, a) => s + (a.kg ?? 0), 0));
      try {
        const r = await raiseAllocationRequest(
          orderId,
          mine.map((a) => ({ ...a, sourceLabel: label.get(`${a.sourceKind}|${a.sourceId}`) ?? `#${a.sourceId}` })),
          `Stock first (${STOCK_FIRST_JOB}): ${mine.map((a) => `${a.markNo} ${a.pcs} pcs from ${label.get(`${a.sourceKind}|${a.sourceId}`) ?? `#${a.sourceId}`}`).join('; ')} = ${pcs} pcs / ${kg} kg. On approval the uncut plan of these marks (cutting jobs, cards, Draft indent) comes down by the pieces.`.slice(0, 1000),
          au,
          { job: STOCK_FIRST_JOB, pujaDecides: `Puja decides – stock first (${STOCK_FIRST_JOB})` },
        );
        applied.push({ Step: 'Request', 'PO no.': mine[0].poNumber, Marks: mine.map((a) => `${a.markNo} ${a.pcs}`).join(', '), Result: `stock allocation request #${r.requestId} waiting for Puja (${r.lines} line(s), ${r.pcs} pcs / ${r.kg} kg)` });
      } catch (e) {
        applied.push({ Step: 'Request', 'PO no.': mine[0].poNumber, Marks: mine.map((a) => `${a.markNo} ${a.pcs}`).join(', '), Result: `NOT raised: ${(e as Error).message}` });
      }
    }
  }

  const count = (s: string) => res.filter((r) => r.status === s).length;
  const orders = new Set(allocs.map((a) => a.orderId));
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY – requests raised for Puja, approved allocations\' plan reduced' : 'DRY RUN – nothing written' },
    { Item: 'Orders with an uncut plan', Value: `${uncut.size} live order(s) (cutting job not cut / open card line / Draft indent line)` },
    { Item: 'Proposed from stock', Value: `${allocs.length} line(s), ${allocs.reduce((s, a) => s + a.pcs, 0)} pcs / ${r3(allocs.reduce((s, a) => s + (a.kg ?? 0), 0))} kg for ${orders.size} order(s) – ${apply ? `${applied.filter((x) => String(x.Result).startsWith('stock allocation')).length} request(s) raised` : 'one request per order on apply'} ("Puja decides" – the job never approves; no auto rule for stock allocations)` },
    { Item: 'Match rules', Value: `open-stock match: same section${settings.sameGrade ? ' / grade' : ''}, length ≥ cut + ${settings.allowanceMm} mm allowance, finished / galvanised parts only for the same mark and length, least leftover, priority High > Normal > Low then due date across all orders` },
    { Item: 'Approved, plan not reduced', Value: `${covers.length} allocation(s) / stock assign(s): ${apply ? `${count('REDUCED')} reduced, ${count('NOTHING')} nothing to reduce, ${count('WAIT')} waiting, ${count('FAILED')} failed` : `${count('PREVIEW')} previewed, ${count('NOTHING')} already done, ${count('WAIT')} waiting`}` },
    { Item: 'Issued indent excess', Value: `${excessRows.length} line(s) – not changed; for Puja / Purchase (amend with the supplier if still to buy)` },
    { Item: 'Not matched', Value: `${notMatched.length} row(s) (why per mark / order)` },
    { Item: 'Job lines on hold for a stock note', Value: `${held.length} line(s) – the galvanised parts job's "from store" note ${apply ? 'moved' : 'moves'} off production_job_lines.hold_reason to the execution plan log (${holdRows.filter((r) => String(r.Note).startsWith('hold was only')).length} bookable again; a real hold reason stays); ${absToMark.length} allocation(s) of its requests ${apply ? 'marked' : 'to mark'} "plan reduced" (sheet Hold cleared)` },
    { Item: 'Daily job', Value: 'stock-first-plan reduces the plan of every new approval (since exec_settings STOCK_FIRST_FROM) the approval hook could not; it never raises a request' },
  ];
  return { Summary: summary, 'Proposed from stock': proposed, 'Plan reduced': planRows, 'Issued indent excess': excessRows, 'Not matched': notMatched, 'Hold cleared': holdRows, ...(apply ? { Applied: applied } : {}) };
}

/** Undo of an apply run: plan reductions written by the run reversed from edit_logs; its pending requests / lines / log rows deleted. */
export async function undoStockFirst(runUser: string, user: { id: number; name: string }): Promise<string[]> {
  const { prisma } = await import('@/lib/prisma');
  const { reverseCover } = await import('@/modules/production/server/stockPlanReduce');
  const { COVER_DONE } = await import('@/lib/production/stockPlanReduce');
  const done: string[] = [];
  const markers = await prisma.$queryRawUnsafe<{ table_name: string; record_id: number }[]>(`SELECT DISTINCT table_name, record_id FROM "edit-logs" WHERE field_name = $1 AND user_name = $2`, COVER_DONE, runUser);
  let n = 0;
  for (const m of markers) {
    if (m.table_name !== 'stock_allocations' && m.table_name !== 'approval_requests') continue;
    const t = await reverseCover(m.table_name as 'stock_allocations' | 'approval_requests', Number(m.record_id), { id: user.id, name: `${user.name} (undo of ${runUser})` }, { onlyBy: runUser }).catch((e: Error) => `#${m.record_id}: ${e.message}`);
    if (!t.includes('nothing to undo')) n++;
    done.push(t);
  }
  // Job-line holds the run cleared come back from its edit_logs (only where nobody changed the hold since).
  const holds = await prisma.$queryRawUnsafe<{ record_id: number; old_value: string | null; new_value: string | null }[]>(
    `SELECT record_id, old_value, new_value FROM "edit-logs" WHERE table_name = 'production_job_lines' AND field_name = 'hold_reason' AND user_name = $1 ORDER BY id DESC`,
    runUser,
  );
  const { stripAbsHoldNote } = await import('@/lib/production/stockPlanReduce');
  let hb = 0;
  for (const h of holds) {
    const now = stripAbsHoldNote(h.old_value).hold;
    hb += await prisma.$executeRawUnsafe(`UPDATE production_job_lines SET hold_reason = $2 WHERE id = $1 AND hold_reason IS NOT DISTINCT FROM $3`, Number(h.record_id), h.old_value, now);
  }
  const ar = await prisma.$executeRawUnsafe(`DELETE FROM approval_requests WHERE type = 'STOCK_ALLOCATION' AND status = 'PENDING' AND requested_by_name = $1`, runUser);
  const sa = await prisma.$executeRawUnsafe(`DELETE FROM stock_allocations WHERE created_by_name = $1 AND status IN ('PENDING', 'WITHDRAWN', 'REJECTED')`, runUser);
  const el = await prisma.$executeRawUnsafe(`DELETE FROM exec_plan_log WHERE created_by_name = $1 AND status IN ('REQUESTED', 'INDENT_EXCESS', 'PLAN_REDUCED', 'PLAN_REDUCED_UNDONE', 'INDENT_EXCESS_UNDONE')`, runUser);
  return [`${n} plan reduction(s) reversed`, `${hb} job-line hold note(s) put back`, ...done.slice(0, 50), `${ar} pending request(s), ${sa} allocation line(s), ${el} plan log row(s) of the run deleted (approved / decided ones kept)`];
}
